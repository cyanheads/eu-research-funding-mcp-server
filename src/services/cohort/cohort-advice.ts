/**
 * @fileoverview What an answer says about its own filters: projects matched by name alone, projects
 * that the query scope leaves out, and the filter that empties a result.
 * @module services/cohort/cohort-advice
 */

import type { SqliteHandle, SqlValue } from '@cyanheads/mcp-ts-core/mirror';
import { readLoadedDatasets } from '@/services/mirror/loaded-datasets.js';
import { programmesWithout, projectProgrammes } from '@/services/mirror/programmes.js';
import { countedOnly } from './cohort-table.js';
import { compileCohort, compileNamedOrganizations, EFFECTIVE_END_DATE } from './compile-cohort.js';
import {
  COHORT_FILTERS_TO_RELAX,
  type CompiledCohort,
  type NameFilter,
  type ParticipantFilter,
  type ResolvedCohort,
} from './types.js';

type RelaxableFilter = (typeof COHORT_FILTERS_TO_RELAX)[number];

/**
 * Projects of the materialized cohort in which only records joined by name count, so that they would
 * be missing without the join.
 */
export function countJoinedProjects(
  db: SqliteHandle,
  { joined_org_ids }: ResolvedCohort,
  compiled: CompiledCohort,
): number {
  if (joined_org_ids.length === 0) return 0;
  const row = db
    .prepare<{ projects: number }>(
      `SELECT COUNT(*) AS projects FROM coh c WHERE NOT EXISTS (
         SELECT 1 FROM participation x INDEXED BY participation_project
         WHERE x.project_pk = c.project_pk AND ${countedOnly(compiled)}
           AND x.org_id NOT IN (SELECT value FROM json_each(?))
       )`,
    )
    .get(...compiled.participantParams, JSON.stringify(joined_org_ids));
  return row?.projects ?? 0;
}

/** Projects that `any` finds and the materialized cohort, which has `focus`, does not have. */
export function countObjectiveOnly(db: SqliteHandle, cohort: ResolvedCohort): number {
  if (cohort.query?.scope !== 'focus') return 0;
  const { projectParams, projectWhere } = compileCohort({
    ...cohort,
    query: { ...cohort.query, scope: 'any' },
  });
  const row = db
    .prepare<{ projects: number }>(
      `SELECT COUNT(*) AS projects FROM project p
       WHERE ${projectWhere} AND p.pk NOT IN (SELECT project_pk FROM coh)`,
    )
    .get(...projectParams);
  return row?.projects ?? 0;
}

/** The cohort without one of its filters, or null when that filter is not set. */
function without(
  db: SqliteHandle,
  cohort: ResolvedCohort,
  filter: RelaxableFilter,
): ResolvedCohort | null {
  switch (filter) {
    case 'with_countries':
      return cohort.with_countries.length > 0 ? { ...cohort, with_countries: [] } : null;
    case 'with_organizations':
      return cohort.with_org_ids.length > 0 ? { ...cohort, with_org_ids: [] } : null;
    case 'call':
      return cohort.call ? { ...cohort, call: null } : null;
    case 'topic':
      return cohort.topic ? { ...cohort, topic: null } : null;
    case 'programmes': {
      const loaded = projectProgrammes(readLoadedDatasets(db).map(({ dataset }) => dataset));
      return loaded.length > cohort.programmes.length ? { ...cohort, programmes: loaded } : null;
    }
    case 'place':
    case 'role':
    case 'activity_type':
    case 'country': {
      const { participant } = cohort;
      if (participant?.[filter] == null) return null;
      const others: ParticipantFilter = { ...participant, [filter]: null };
      const isEmpty = Object.values(others).every((value) => value === null);
      return { ...cohort, participant: isEmpty ? null : others };
    }
  }
}

/** The first filter without which the cohort has a project. Null when no single one keeps them out. */
export function findFilterToRelax(
  db: SqliteHandle,
  cohort: ResolvedCohort,
): RelaxableFilter | null {
  const isKeepingOut = (filter: RelaxableFilter) => {
    const relaxed = without(db, cohort, filter);
    if (!relaxed) return false;
    const { projectParams, projectWhere } = compileCohort(relaxed);
    const found = db.prepare(`SELECT 1 FROM project p WHERE ${projectWhere} LIMIT 1`);
    return found.get(...projectParams) !== undefined;
  };
  return COHORT_FILTERS_TO_RELAX.find(isKeepingOut) ?? null;
}

/** Whether any cohort date filter is active. */
function hasDateFilter(cohort: ResolvedCohort): boolean {
  return (
    cohort.active_on !== null ||
    cohort.start_from !== null ||
    cohort.start_to !== null ||
    cohort.signed_from !== null ||
    cohort.signed_to !== null
  );
}

/**
 * Projects that meet every non-date filter, do not contradict any date bound they carry, and are
 * left out because at least one date required by an active date filter is missing.
 *
 * When `signed_from` or `signed_to` is set, programmes that do not publish signature dates
 * (FP1 to FP7) are skipped because they are already covered by the `signature_date` notice and
 * cannot match even when they carry a start date.
 */
export function countUndatedProjects(
  db: SqliteHandle,
  cohort: ResolvedCohort,
  name: NameFilter | null = null,
): number {
  if (!hasDateFilter(cohort)) return 0;
  // An active_on day before start_from cannot match any start_date, even if filled.
  if (
    cohort.active_on !== null &&
    cohort.start_from !== null &&
    cohort.start_from > cohort.active_on
  ) {
    return 0;
  }

  const hasSigned = cohort.signed_from !== null || cohort.signed_to !== null;
  const withoutSigned = hasSigned
    ? new Set(programmesWithout('signature_date', cohort.programmes))
    : null;
  const programmes = withoutSigned
    ? cohort.programmes.filter((code) => !withoutSigned.has(code))
    : cohort.programmes;
  if (programmes.length === 0) return 0;

  const undatedCohort: ResolvedCohort = {
    ...cohort,
    programmes,
    active_on: null,
    start_from: null,
    start_to: null,
    signed_from: null,
    signed_to: null,
  };
  const { projectParams, projectWhere } = name
    ? compileNamedOrganizations(undatedCohort, name)
    : compileCohort(undatedCohort);

  const consistentSql: string[] = [];
  const consistentParams: SqlValue[] = [];
  const missingSql: string[] = [];
  const bound = (expr: string, operator: '<=' | '>=', value: string | null) => {
    if (value === null) return;
    consistentSql.push(`(${expr} IS NULL OR ${expr} ${operator} ?)`);
    consistentParams.push(value);
  };

  bound('p.start_date', '>=', cohort.start_from);
  bound('p.start_date', '<=', cohort.start_to);
  bound('p.start_date', '<=', cohort.active_on);
  bound(EFFECTIVE_END_DATE, '>=', cohort.active_on);
  bound('p.signed_date', '>=', cohort.signed_from);
  bound('p.signed_date', '<=', cohort.signed_to);

  if (cohort.start_from !== null || cohort.start_to !== null || cohort.active_on !== null) {
    missingSql.push('p.start_date IS NULL');
  }
  if (cohort.active_on !== null) {
    missingSql.push('(p.end_date IS NULL AND p.termination_date IS NULL)');
  }
  if (hasSigned) {
    missingSql.push('p.signed_date IS NULL');
  }

  const row = db
    .prepare<{ projects: number }>(
      `SELECT COUNT(*) AS projects FROM project p
       WHERE ${projectWhere}
         AND ${consistentSql.join(' AND ')}
         AND (${missingSql.join(' OR ')})`,
    )
    .get(...projectParams, ...consistentParams);
  return row?.projects ?? 0;
}
