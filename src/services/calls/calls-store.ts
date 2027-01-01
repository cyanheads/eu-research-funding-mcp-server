/**
 * @fileoverview Reads over `calls.sqlite`.
 * @module services/calls/calls-store
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { readLoadedDatasets } from '@/services/mirror/loaded-datasets.js';
import { pageOfEntries } from '@/services/reference/reference-page.js';
import type { ReferenceEntry } from '@/services/reference/types.js';
import { codeKey, LAST_CHARACTER } from '@/services/text/normalize.js';
import { isProjectCallKey } from '@/services/text/topic-code.js';
import { STORED_CALL_COLUMNS, type StoredCallRow, toStoredCall } from './call-rows.js';
import { isOver, searchCalls } from './call-search.js';
import type { CallsStore, CallUpdate, StoredCallLookup } from './types.js';

/** Most topic codes that are offered for one that does not exist. */
const NEAREST_TOPICS = 5;

/** Creates the store over an open handle. It keeps no state of its own. */
export function createCallsStore(db: SqliteHandle): CallsStore {
  return {
    get: ({ today, topics, membership }) => ({
      lookups: topics.map((topic) => lookUp(db, topic, today, membership)),
    }),
    loaded: () => ({ datasets: readLoadedDatasets(db) }),
    reference: (args) => pageOfEntries(readActionTypes(db, args.today), args),
    search: (args) => searchCalls(db, args),
  };
}

/** Only grant topics of this exact listed call can draw on its total. */
export function callMembers(db: SqliteHandle, code: string): string[] {
  return db
    .prepare<{ topic: string }>(
      "SELECT topic FROM call_topic WHERE run_by='eu' AND call_code = ? COLLATE NOCASE ORDER BY topic",
    )
    .all(code)
    .map(({ topic }) => topic);
}

function lookUp(
  db: SqliteHandle,
  requested: string,
  today: string,
  membership = false,
): StoredCallLookup {
  if (isProjectCallKey(requested)) {
    const page = requested.startsWith('page:');
    const choices = db
      .prepare<{ topic: string; title: string }>(
        `SELECT topic,title FROM call_topic WHERE run_by='projects' AND ${page ? 'project_page' : 'topic_key'}=? ORDER BY topic`,
      )
      .all(page ? requested.slice(5) : requested);
    const [choice] = choices;
    if (!choice || choices.length !== 1)
      return { requested, call: null, choices, nearest: choices.map(({ topic }) => topic) };
    const row = db
      .prepare<StoredCallRow>(
        `SELECT ${STORED_CALL_COLUMNS} FROM call_topic t JOIN call_detail d USING(pk) WHERE run_by='projects' AND topic_key=?`,
      )
      .get(choice.topic);
    if (!row) throw new Error('Missing project call detail.');
    return { requested, call: toStoredCall(row, [], today), nearest: [] };
  }
  const key = codeKey(requested).toLowerCase();
  const row = db
    .prepare<StoredCallRow>(
      `SELECT ${STORED_CALL_COLUMNS}
       FROM call_topic t LEFT JOIN call_detail d ON d.pk = t.pk WHERE t.run_by='eu' AND t.topic_key = ?`,
    )
    .get(key);
  if (!row) return { requested, call: null, nearest: nearestTopics(db, key, today) };
  const updates = db
    .prepare<CallUpdate>(
      `SELECT l.date, u.text FROM call_topic_update l JOIN call_update u ON u.update_id = l.update_id
       WHERE l.call_pk = ? ORDER BY l.ord`,
    )
    .all(row.pk);
  return {
    requested,
    call: toStoredCall(row, updates, today),
    nearest: [],
    ...(membership && { members: callMembers(db, row.call_code) }),
  };
}

/** Number of characters that two texts have in common from the start. */
function sharedStart(a: string, b: string): number {
  let length = 0;
  while (length < a.length && a[length] === b[length]) length += 1;
  return length;
}

/**
 * The codes that share the longest start with a key that is no topic, those an applicant can still
 * use first. In sorted order the code before the key or the one after it shares the most.
 */
function nearestTopics(db: SqliteHandle, key: string, today: string): string[] {
  const neighbours = [
    "SELECT topic_key FROM call_topic WHERE run_by='eu' AND topic_key < ? ORDER BY topic_key DESC LIMIT 1",
    "SELECT topic_key FROM call_topic WHERE run_by='eu' AND topic_key > ? ORDER BY topic_key LIMIT 1",
  ].map((sql) => db.prepare<{ topic_key: string }>(sql).get(key)?.topic_key ?? '');
  const start = key.slice(0, Math.max(...neighbours.map((code) => sharedStart(code, key))));
  if (start === '') return [];
  const over = isOver(today);
  return db
    .prepare<{ topic: string }>(
      `SELECT topic FROM call_topic t WHERE run_by='eu' AND topic_key >= ? AND topic_key < ?
       ORDER BY ${over.sql}, opens DESC, topic LIMIT ?`,
    )
    .all(start, start + LAST_CHARACTER, ...over.params, NEAREST_TOPICS)
    .map(({ topic }) => topic);
}

/** Types of action of all topics, with how many of the open ones have each. */
function readActionTypes(db: SqliteHandle, today: string): ReferenceEntry[] {
  const over = isOver(today);
  return db
    .prepare<{ code: string; count: number; label: string }>(
      `SELECT a.value AS code, COALESCE(l.label, a.value) AS label,
         SUM(t.status = 'open' AND NOT ${over.sql}) AS count
       FROM call_topic t, json_each(t.action_types) a LEFT JOIN action_type l ON l.code = a.value
       GROUP BY a.value ORDER BY count DESC, code`,
    )
    .all(...over.params)
    .map((row) => ({ ...row, meaning: null, parent: null }));
}
