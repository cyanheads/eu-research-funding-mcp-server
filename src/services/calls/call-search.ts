/**
 * @fileoverview Searches the stored calls. The filters are SQL conditions over `call_topic`. There
 * are some ten thousand topics, and every answer counts all matches by programme, so the matches are
 * read once, with the few columns that sorting needs, and only a page of them in full.
 * @module services/calls/call-search
 */

import type { SqliteHandle, SqlValue } from '@cyanheads/mcp-ts-core/mirror';
import { matchText, type TextMatch } from '@/services/mirror/text-match.js';
import { codeKey } from '@/services/text/normalize.js';
import {
  CALL_SUMMARY_COLUMNS,
  type CallSummaryRow,
  nextDeadline,
  toCallSummary,
} from './call-rows.js';
import { resolveActionTypes, resolveCallProgrammes } from './call-vocabulary.js';
import {
  CALL_FILTERS_TO_RELAX,
  type CallHit,
  type CallSearchArgs,
  type CallSearchValue,
  type CallSort,
  type CallStatus,
  type CallTextField,
} from './types.js';

/** A condition over `call_topic` with the alias `t`. */
interface Condition {
  params: SqlValue[];
  sql: string;
}

/** What a search asks for, by filter. A filter that is not used is null. */
type Conditions = Record<
  | 'run_by'
  | 'action_type'
  | 'call'
  | 'deadline'
  | 'expiry'
  | 'grant_size'
  | 'programmes'
  | 'query'
  | 'status',
  Condition | null
>;

/** Why a topic matches a query. A lower tier comes first, and within one a lower score. */
interface Rank {
  hasCode: boolean;
  score: number;
  tier: number;
}

/** A topic that matches every filter, with what sorting and counting need. */
interface Match {
  next_deadline: string | null;
  opens: string | null;
  pk: number;
  programme: string;
  programme_name: string;
  topic: string;
}

/** Column of `call_fts` behind each field that a query can match in. */
const TEXT_COLUMNS = {
  title: 'title',
  call: 'call_title',
  tags: 'tags',
  description: 'description',
} as const satisfies Record<CallTextField, string>;

// --- Conditions ---

function inList(column: string, values: readonly (number | string)[]): Condition {
  return {
    sql: `${column} IN (SELECT value FROM json_each(?))`,
    params: [JSON.stringify(values)],
  };
}

function programmeCondition(codes: readonly string[] | null): Condition | null {
  return codes && inList('t.programme', codes);
}

function actionTypeCondition(codes: readonly string[] | null): Condition | null {
  if (!codes) return null;
  const list = JSON.stringify(codes);
  const holds = (column: string) =>
    `EXISTS (SELECT 1 FROM json_each(t.${column}) a WHERE a.value IN (SELECT value FROM json_each(?)))`;
  return { sql: `(${holds('action_types')} OR ${holds('mga')})`, params: [list, list] };
}

/**
 * Nobody can apply any more: the portal has closed the call, or its last deadline is past. The portal
 * keeps some open or upcoming long after that, and they count as closed. One without a deadline does
 * not. The column lists the deadlines in order.
 */
export const isOver = (today: string): Condition => ({
  sql: "(t.status = 'closed' OR COALESCE(json_extract(t.deadlines, '$[#-1]') < ?, 0))",
  params: [today],
});

/** The statuses asked for. Closed calls bring every other one that is over with them. */
function statusCondition(statuses: readonly CallStatus[], today: string): Condition {
  const listed = inList('t.status', statuses);
  if (!statuses.includes('closed')) return listed;
  const over = isOver(today);
  return { sql: `(${listed.sql} OR ${over.sql})`, params: [...listed.params, ...over.params] };
}

/** Leaves out the calls that are over, unless closed ones are asked for. */
function expiryCondition(statuses: readonly CallStatus[], today: string): Condition | null {
  if (statuses.includes('closed')) return null;
  const { params, sql } = isOver(today);
  return { sql: `NOT ${sql}`, params };
}

/** Any deadline in the range counts, but of a call that is not over only a coming one. */
function deadlineCondition({
  deadline_from,
  deadline_to,
  today,
}: CallSearchArgs): Condition | null {
  if (deadline_from === null && deadline_to === null) return null;
  const over = isOver(today);
  return {
    sql: `EXISTS (
      SELECT 1 FROM json_each(t.deadlines) d
      WHERE d.value >= ? AND d.value <= ? AND (d.value >= ? OR ${over.sql})
    )`,
    // Every date is between these two texts.
    params: [deadline_from ?? '0', deadline_to ?? '9', today, ...over.params],
  };
}

/** The range a call states overlaps the one asked for. It can be open at one end. */
function grantSizeCondition({ max_grant_eur, min_grant_eur }: CallSearchArgs): Condition | null {
  if (min_grant_eur === null && max_grant_eur === null) return null;
  return {
    sql: `(COALESCE(t.min_grant_eur, t.max_grant_eur) IS NOT NULL
      AND COALESCE(t.max_grant_eur >= ?, 1) AND COALESCE(t.min_grant_eur <= ?, 1))`,
    params: [min_grant_eur ?? 0, max_grant_eur ?? Number.MAX_SAFE_INTEGER],
  };
}

const STATES_NO_GRANT_SIZE: Condition = {
  sql: '(t.min_grant_eur IS NULL AND t.max_grant_eur IS NULL)',
  params: [],
};

/** The start of a topic or call code. Text without a letter or digit starts none. */
function codeCondition(call: string | null): Condition | null {
  if (call === null) return null;
  const start = codeKey(call).toLowerCase();
  if (start === '') return { sql: '0', params: [] };
  const startsWith = (column: string) => `substr(${column}, 1, length(?)) = ?`;
  return {
    sql: `(${startsWith('t.topic_key')} OR ${startsWith('lower(t.call_code)')})`,
    params: [start, start, start, start],
  };
}

function select(columns: string, conditions: Conditions): { params: SqlValue[]; sql: string } {
  const used = Object.values(conditions).filter((condition) => condition !== null);
  return {
    sql: `SELECT ${columns} FROM call_topic t WHERE ${used.map(({ sql }) => sql).join(' AND ')}`,
    params: used.flatMap(({ params }) => params),
  };
}

function countMatches(db: SqliteHandle, conditions: Conditions): number {
  const { sql, params } = select('COUNT(*) AS matches', conditions);
  return db.prepare<{ matches: number }>(sql).get(...params)?.matches ?? 0;
}

// --- Query ---

type Index = 'call_fts' | 'project_call_fts';

/**
 * The topics that match a query, by key. A topic whose own code the query is comes first, then the
 * topics whose title it is, then those of the call whose code it is, then the rest by `bm25`. The
 * codes are not in the full-text index, so the first and third would otherwise not be found at all.
 */
function rankTopics(
  db: SqliteHandle,
  query: string,
  text: TextMatch,
  indexes: Index[],
): Map<number, Rank> {
  const ranks = new Map<number, Rank>();
  for (const index of indexes) {
    const scored = db
      .prepare<{ pk: number; score: number }>(
        `SELECT rowid AS pk, bm25(${index}, 8, 4, 4, 1) AS score
       FROM ${index} WHERE ${index} MATCH ?`,
      )
      .all(text.expression);
    for (const { pk, score } of scored) ranks.set(pk, { hasCode: false, score, tier: 3 });

    const titled = db
      .prepare<{ pk: number; title: string }>(
        `SELECT t.pk, t.title FROM ${index} f JOIN call_topic t ON t.pk = f.rowid
       WHERE ${index} MATCH ?`,
      )
      .all(text.titled);
    for (const { pk, title } of titled) {
      const rank = ranks.get(pk);
      if (rank && text.isTitle(title)) rank.tier = 1;
    }
  }

  const code = codeKey(query).toLowerCase();
  const coded = db
    .prepare<{ is_topic: number; pk: number }>(
      `SELECT pk, topic_key = ? AS is_topic FROM call_topic
       WHERE topic_key = ? OR lower(call_code) = ?`,
    )
    .all(code, code, code);
  for (const { pk, is_topic } of coded) {
    const { score, tier } = ranks.get(pk) ?? { score: 0, tier: 3 };
    ranks.set(pk, { hasCode: true, score, tier: is_topic === 1 ? 0 : Math.min(tier, 2) });
  }
  return ranks;
}

/**
 * The fields in which each topic of a page matches: those that hold all the query asks for, or where
 * no single field does, those that hold any of its words. A match on a code counts as `call`.
 */
function matchedFields(
  db: SqliteHandle,
  text: TextMatch,
  pks: readonly number[],
  ranks: ReadonlyMap<number, Rank>,
  indexes: Index[],
): Map<number, CallTextField[]> {
  const search = indexes.map((index) =>
    db.prepare<{ pk: number }>(`SELECT rowid AS pk FROM ${index} WHERE ${index} MATCH ?`),
  );
  const holders = (expression: string) =>
    Object.entries(TEXT_COLUMNS).map(([field, column]) => ({
      field: field as CallTextField,
      pks: new Set(
        search.flatMap((statement) =>
          statement.all(`{${column}} : (${expression})`).map(({ pk }) => pk),
        ),
      ),
    }));
  const inFull = holders(text.expression);
  const inPart = holders(text.anyTerm);
  const fieldsOf = (pk: number) => {
    const fields = inFull.filter((holder) => holder.pks.has(pk));
    const found = fields.length > 0 ? fields : inPart.filter((holder) => holder.pks.has(pk));
    return Object.keys(TEXT_COLUMNS).filter(
      (field): field is CallTextField =>
        found.some((holder) => holder.field === field) ||
        (field === 'call' && ranks.get(pk)?.hasCode === true),
    );
  };
  return new Map(pks.map((pk) => [pk, fieldsOf(pk)]));
}

// --- Order ---

type Comparison = (a: Match, b: Match) => number;

function compareText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** Earliest first, and null last. */
const byDeadline: Comparison = (a, b) =>
  compareText(a.next_deadline ?? '9', b.next_deadline ?? '9');

/** Latest first, and null last. */
const byOpening: Comparison = (a, b) => compareText(b.opens ?? '', a.opens ?? '');

function comparison(sort: CallSort, ranks: ReadonlyMap<number, Rank> | null): Comparison {
  if (sort === 'newest') return byOpening;
  if (sort === 'deadline' || !ranks) return byDeadline;
  const rankOf = ({ pk }: Match) => ranks.get(pk) ?? { score: 0, tier: 3 };
  return (a, b) =>
    rankOf(a).tier - rankOf(b).tier || rankOf(a).score - rankOf(b).score || byDeadline(a, b);
}

// --- Search ---

function readMatches(db: SqliteHandle, conditions: Conditions, today: string): Match[] {
  const { sql, params } = select(
    't.pk, t.topic, t.programme, t.programme_name, t.opens, t.deadlines',
    conditions,
  );
  return db
    .prepare<Omit<Match, 'next_deadline'> & { deadlines: string }>(sql)
    .all(...params)
    .map(({ deadlines, ...match }) => ({
      ...match,
      next_deadline: nextDeadline(deadlines, today),
    }));
}

function readPage(
  db: SqliteHandle,
  pks: readonly number[],
  fields: ReadonlyMap<number, CallTextField[]>,
  today: string,
): CallHit[] {
  const rows = db
    .prepare<CallSummaryRow>(
      `SELECT ${CALL_SUMMARY_COLUMNS} FROM call_topic t
       WHERE t.pk IN (SELECT value FROM json_each(?))`,
    )
    .all(JSON.stringify(pks));
  const byPk = new Map(rows.map((row) => [row.pk, row]));
  return pks.flatMap((pk) => {
    const row = byPk.get(pk);
    return row ? [{ ...toCallSummary(row, today), matched_in: fields.get(pk) ?? [] }] : [];
  });
}

/** Matches by programme, most first. Every topic of a programme has the same name for it. */
function countByProgramme(matches: readonly Match[]): CallSearchValue['counts_by_programme'] {
  const counts = new Map<string, { count: number; name: string; programme: string }>();
  for (const { programme, programme_name: name } of matches) {
    const entry = counts.get(programme) ?? { programme, name, count: 0 };
    entry.count += 1;
    counts.set(programme, entry);
  }
  return [...counts.values()].sort(
    (a, b) => b.count - a.count || compareText(a.programme, b.programme),
  );
}

/** What a caller can change about a search that found nothing. */
function explainNoMatch(
  db: SqliteHandle,
  conditions: Conditions,
  { statuses, today }: CallSearchArgs,
  expired: number,
): NonNullable<CallSearchValue['zero_hits']> {
  const relaxes = (filter: 'action_type' | 'deadline' | 'grant_size' | 'programmes') =>
    conditions[filter] !== null && countMatches(db, { ...conditions, [filter]: null }) > 0;
  const closed = { ...conditions, status: statusCondition(['closed'], today), expiry: null };
  return {
    closed_matches: statuses.includes('closed') ? 0 : countMatches(db, closed) - expired,
    relax: CALL_FILTERS_TO_RELAX.find(relaxes) ?? null,
  };
}

function countDetails(db: SqliteHandle, scope: string[]): CallSearchValue['details_loaded'] {
  const counts = db
    .prepare<{ loaded: number; topics: number }>(
      `SELECT COUNT(*) AS topics, COALESCE(SUM(detail_loaded), 0) AS loaded
       FROM call_topic WHERE status IN ('open', 'upcoming') AND run_by IN (SELECT value FROM json_each(?))`,
    )
    .get(JSON.stringify(scope));
  return { loaded: counts?.loaded ?? 0, of: counts?.topics ?? 0 };
}

/** Answers `CallsStore.search`. */
export function searchCalls(db: SqliteHandle, args: CallSearchArgs): CallSearchValue {
  const { limit, offset, query, sort, statuses, today } = args;
  const text = query === null ? null : matchText(query);
  const applied = {
    programmes:
      args.programmes &&
      resolveCallProgrammes(db, args.programmes, args.run_by?.includes('projects') ?? false),
    action_types: args.action_type === null ? null : resolveActionTypes(db, args.action_type),
  };
  const scope = args.run_by ?? ['eu'];
  const indexes: Index[] = scope.map((kind) =>
    kind === 'projects' ? 'project_call_fts' : 'call_fts',
  );
  const rankedIndexes: Index[] = args.count_projects ? [...indexes, 'project_call_fts'] : indexes;
  const ranks = text && query !== null ? rankTopics(db, query, text, rankedIndexes) : null;
  const conditions: Conditions = {
    run_by: inList('t.run_by', scope),
    status: statusCondition(statuses, today),
    expiry: expiryCondition(statuses, today),
    query: ranks && inList('t.pk', [...ranks.keys()]),
    programmes: programmeCondition(applied.programmes),
    action_type: actionTypeCondition(applied.action_types),
    deadline: deadlineCondition(args),
    grant_size: grantSizeCondition(args),
    call: args.project_page
      ? { sql: 't.project_page=?', params: [args.project_page] }
      : codeCondition(args.call),
  };

  const compare = comparison(sort, ranks);
  const matches = readMatches(db, conditions, today).sort(
    (a, b) => compare(a, b) || compareText(a.topic, b.topic),
  );
  const pks = matches.slice(offset, offset + limit).map(({ pk }) => pk);
  const fields = text && ranks ? matchedFields(db, text, pks, ranks, indexes) : new Map();
  let project_matches: CallSearchValue['project_matches'];
  if (args.count_projects) {
    const { sql, params } = select('COUNT(*) AS calls, COUNT(DISTINCT project_id) AS projects', {
      ...conditions,
      run_by: { sql: "t.run_by='projects'", params: [] },
      expiry: expiryCondition(['open', 'upcoming'], today),
    });
    project_matches = db.prepare<{ calls: number; projects: number }>(sql).get(...params);
  }
  const expired = conditions.expiry
    ? countMatches(db, { ...conditions, expiry: isOver(today) })
    : 0;
  return {
    applied,
    ...(project_matches && { project_matches }),
    calls: readPage(db, pks, fields, today),
    counts_by_programme: countByProgramme(matches),
    details_loaded: countDetails(db, scope),
    expired,
    no_grant_size:
      conditions.grant_size === null
        ? 0
        : countMatches(db, { ...conditions, grant_size: STATES_NO_GRANT_SIZE }),
    total: matches.length,
    zero_hits: matches.length === 0 ? explainNoMatch(db, conditions, args, expired) : null,
  };
}
