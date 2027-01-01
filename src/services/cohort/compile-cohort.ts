/**
 * @fileoverview Compiles resolved filters to SQL conditions with bound parameters.
 *
 * A list of values goes in as one JSON parameter, so the SQL text does not depend on how many there
 * are. A filter that names several values of an indexed column selects its projects through that
 * index, as `p.pk IN (SELECT …)`. The same filter as a correlated `EXISTS` makes SQLite look up
 * every value for every project, which takes seconds for a field of science with its sub-fields.
 * @module services/cohort/compile-cohort
 */

import type { SqlValue } from '@cyanheads/mcp-ts-core/mirror';
import { type KeyRange, programmeKeyRange } from '@/services/mirror/programmes.js';
import { matchText } from '@/services/mirror/text-match.js';
import type { ProgrammeCode } from '@/services/mirror/types.js';
import { LAST_CHARACTER } from '@/services/text/normalize.js';
import { IS_NAMED } from './cohort-table.js';
import type {
  CallFilter,
  CompiledCohort,
  NameFilter,
  PlaceFilter,
  ResolvedCohort,
} from './types.js';

/** A condition and the values of its placeholders, in order. */
interface Condition {
  params: SqlValue[];
  sql: string;
}

/** Columns of `project_fts` that `focus` searches: all but the objective. */
const FOCUS_COLUMNS = '{acronym title keywords topic field}';

function condition(sql: string, ...params: SqlValue[]): Condition {
  return { sql, params };
}

function allOf(conditions: readonly Condition[]): Condition {
  return {
    sql: conditions.map(({ sql }) => sql).join(' AND '),
    params: conditions.flatMap(({ params }) => params),
  };
}

function inList(column: string, values: readonly (number | string)[]): Condition {
  return condition(`${column} IN (SELECT value FROM json_each(?))`, JSON.stringify(values));
}

function startsWith(column: string, prefix: string): Condition {
  return condition(`${column} >= ? AND ${column} < ?`, prefix, prefix + LAST_CHARACTER);
}

// --- Projects ---

/** The key blocks of programmes, given oldest first, as few ranges: neighbouring blocks are one. */
function keyRanges(programmes: readonly ProgrammeCode[]): KeyRange[] {
  const ranges: KeyRange[] = [];
  for (const { first, last } of programmes.map(programmeKeyRange)) {
    const before = ranges.at(-1);
    if (before?.last === first - 1) before.last = last;
    else ranges.push({ first, last });
  }
  return ranges;
}

/** The programmes covered, over a column that holds project keys. Without any, no row is in them. */
function inProgrammes(column: string, programmes: readonly ProgrammeCode[]): Condition {
  const ranges = keyRanges(programmes);
  return {
    sql: `(${ranges.map(() => `${column} BETWEEN ? AND ?`).join(' OR ') || '0'})`,
    params: ranges.flatMap(({ first, last }) => [first, last]),
  };
}

/** Projects whose text matches. The key ranges let the index skip the programmes left out. */
function textMatches(expression: string, programmes: readonly ProgrammeCode[]): Condition {
  const scope = inProgrammes('rowid', programmes);
  return condition(
    `p.pk IN (SELECT rowid FROM project_fts WHERE project_fts MATCH ? AND ${scope.sql})`,
    expression,
    ...scope.params,
  );
}

/** The expression of a query, limited to the columns that its scope searches. */
function queryExpression({ scope, text }: NonNullable<ResolvedCohort['query']>): string {
  const { expression } = matchText(text);
  return scope === 'focus' ? `${FOCUS_COLUMNS} : (${expression})` : expression;
}

function callCondition(call: CallFilter, programmes: readonly ProgrammeCode[]): Condition {
  if (call.kind === 'words') return textMatches(`{topic} : (${call.match})`, programmes);
  const { params, sql } = startsWith('l.code_key', call.prefix);
  return condition(`p.pk IN (SELECT l.project_pk FROM project_code l WHERE ${sql})`, ...params);
}

/** Earlier of `end_date` and `termination_date`, or whichever one is published. Null when neither is. */
const EFFECTIVE_END_DATE =
  'COALESCE(MIN(p.end_date, p.termination_date), p.end_date, p.termination_date)';

/** Inclusive date predicates for both selection and the count of rows missing a date. */
function dateConditions(cohort: ResolvedCohort): Condition[] {
  const dates: Condition[] = [];
  const bound = (column: string, operator: '<=' | '>=', day: string | null) => {
    if (day !== null) dates.push(condition(`${column} ${operator} ?`, day));
  };
  bound('p.start_date', '<=', cohort.active_on);
  bound(EFFECTIVE_END_DATE, '>=', cohort.active_on);
  bound('p.start_date', '>=', cohort.start_from);
  bound('p.start_date', '<=', cohort.start_to);
  bound(EFFECTIVE_END_DATE, '>=', cohort.end_from);
  bound(EFFECTIVE_END_DATE, '<=', cohort.end_to);
  bound('p.signed_date', '>=', cohort.signed_from);
  bound('p.signed_date', '<=', cohort.signed_to);
  return dates;
}

/** Conditions over the project alone, with the alias `p`. */
function projectConditions(cohort: ResolvedCohort, match: string | null): Condition[] {
  const { programmes } = cohort;
  const conditions = [inProgrammes('p.pk', programmes)];
  const add = <T>(value: T | null, toCondition: (value: T) => Condition) => {
    if (value !== null) conditions.push(toCondition(value));
  };
  const compare = (column: string, operator: '=' | '<=' | '>=', value: number | string | null) =>
    add(value, (bound) => condition(`${column} ${operator} ?`, bound));

  add(cohort.project_pks, (pks) => inList('p.pk', pks));
  add(match, (expression) => textMatches(expression, programmes));
  add(cohort.call, (call) => callCondition(call, programmes));
  add(cohort.topic, (key) =>
    condition(
      "p.pk IN (SELECT project_pk FROM project_code WHERE code_key = ? AND kind = 'topic')",
      key,
    ),
  );
  add(cohort.part_codes, (codes) => {
    const { params, sql } = inList('s.code', codes);
    return condition(
      `p.pk IN (SELECT s.project_pk FROM project_part s WHERE ${sql} AND s.counted = 1)`,
      ...params,
    );
  });
  add(cohort.field_ids, (ids) => {
    const { params, sql } = inList('f.field_id', ids);
    return condition(`p.pk IN (SELECT f.project_pk FROM project_field f WHERE ${sql})`, ...params);
  });
  add(cohort.policy_priority, (priority) =>
    condition(
      'EXISTS (SELECT 1 FROM project_priority w WHERE w.project_pk = p.pk AND w.priority = ? AND w.weight > 0)',
      priority,
    ),
  );
  add(cohort.schemes, (schemes) => inList('p.scheme', schemes));
  compare('p.status', '=', cohort.status);
  compare('p.grant_cents', '>=', cohort.min_grant_cents);
  compare('p.grant_cents', '<=', cohort.max_grant_cents);
  return conditions;
}

/** Projects in which any of these records takes part. */
function hasRecordOf(orgIds: readonly number[]): Condition {
  const { params, sql } = inList('y.org_id', orgIds);
  return condition(`p.pk IN (SELECT y.project_pk FROM participation y WHERE ${sql})`, ...params);
}

/** Who has to be in the project, whether or not their participation is counted. */
function partnerConditions(cohort: ResolvedCohort): Condition[] {
  const { partner_of_org_ids, with_countries, with_org_ids } = cohort;
  return [
    ...with_countries.map((country) =>
      condition(
        'EXISTS (SELECT 1 FROM participation y WHERE y.project_pk = p.pk AND y.country = ?)',
        country,
      ),
    ),
    ...with_org_ids.map(hasRecordOf),
    ...(partner_of_org_ids ? [hasRecordOf(partner_of_org_ids)] : []),
  ];
}

// --- Participations ---

/** A region by the start of its code, or a city under each name it was found under. */
function inPlace(place: PlaceFilter): Condition {
  return place.kind === 'nuts'
    ? startsWith('x.nuts', place.prefix)
    : inList('x.city_key', place.city_keys);
}

/** Conditions that one participation has to meet together, with the alias `x`. */
function participationConditions(cohort: ResolvedCohort, name: NameFilter | null): Condition[] {
  const { participant, partner_of_org_ids } = cohort;
  const conditions: Condition[] = [];
  const equals = (column: string, value: SqlValue) => {
    if (value !== null) conditions.push(condition(`${column} = ?`, value));
  };
  if (name) conditions.push(condition(IS_NAMED));
  if (partner_of_org_ids) {
    const { params, sql } = inList('x.org_id', partner_of_org_ids);
    conditions.push(condition(`NOT ${sql}`, ...params));
  }
  if (participant) {
    const { activity_type, country, org_ids, place, role, sme } = participant;
    if (org_ids) conditions.push(inList('x.org_id', org_ids));
    if (place) conditions.push(inPlace(place));
    equals('x.country', country);
    equals('x.activity_type', activity_type);
    equals('x.role', role);
    equals('x.sme', sme === null ? null : Number(sme));
  }
  return conditions;
}

/**
 * Projects with a participation that counts. Those of named organizations are found through the
 * organizations, and any other through the project.
 */
function hasCounted({ params, sql }: Condition, areOrganizationsNamed: boolean): Condition {
  return condition(
    areOrganizationsNamed
      ? `p.pk IN (SELECT x.project_pk FROM participation x WHERE ${sql})`
      : `EXISTS (SELECT 1 FROM participation x WHERE x.project_pk = p.pk AND ${sql})`,
    ...params,
  );
}

// --- Cohort ---

function compile(
  cohort: ResolvedCohort,
  name: NameFilter | null,
  dates = dateConditions(cohort),
): CompiledCohort {
  const { applied_filters, participant, programmes, query } = cohort;
  const match = query && queryExpression(query);
  const required = participationConditions(cohort, name);
  const counted = required.length > 0 ? allOf(required) : null;
  const areOrganizationsNamed = name !== null || Boolean(participant?.org_ids);
  const projects = allOf([
    ...projectConditions(cohort, match),
    ...dates,
    ...partnerConditions(cohort),
    ...(counted ? [hasCounted(counted, areOrganizationsNamed)] : []),
  ]);
  return {
    appliedFilters: query ? { ...applied_filters, query: query.text } : applied_filters,
    match,
    nameMatch: name?.match ?? null,
    participantParams: counted?.params ?? [],
    participantWhere: counted?.sql ?? null,
    programmes,
    projectParams: projects.params,
    projectWhere: projects.sql,
    query: query?.text ?? null,
  };
}

/**
 * Compiles the filters. Pure. The conditions of a participant filter all apply to one participation
 * row, and with `partner_of_org_ids` the organization's own participations fail them.
 *
 * Throws `ValidationError`, reason `empty_query` or `query_too_long`, for a query that `parseQuery`
 * does not take.
 */
export function compileCohort(cohort: ResolvedCohort): CompiledCohort {
  return compile(cohort, null);
}

/**
 * In SQL an AND of comparisons is NULL exactly when at least one date is missing and
 * no known date fails a bound. Contradictory bounds cannot be satisfied even by filling a gap.
 */
export function compileUndatedProjects(
  cohort: ResolvedCohort,
  name: NameFilter | null,
): CompiledCohort | null {
  const { active_on, start_from, end_to } = cohort;
  if (
    active_on !== null &&
    ((start_from !== null && start_from > active_on) || (end_to !== null && end_to < active_on))
  )
    return null;
  const dates = dateConditions(cohort);
  if (dates.length === 0) return null;
  const { sql, params } = allOf(dates);
  return compile(cohort, name, [condition(`(${sql}) IS NULL`, ...params)]);
}

/**
 * Compiles the filters as {@link compileCohort} does, with one more on the participation: its
 * organization has every word of the name. All records of such an organization count, so that it
 * has the same figures as when it is named in a filter. They are in `named_org` once
 * `fillCohort()` has run.
 */
export function compileNamedOrganizations(
  cohort: ResolvedCohort,
  name: NameFilter,
): CompiledCohort {
  return compile(cohort, name);
}
