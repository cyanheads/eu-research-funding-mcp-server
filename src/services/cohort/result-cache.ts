/**
 * @fileoverview Keeps recent rankings and totals in memory, since they change only when data is
 * loaded.
 * @module services/cohort/result-cache
 */

import type { CachedOp, ReadArgs, ReadResult, ResultCache } from '@/services/mirror/read-ops.js';

/** Most answers kept at a time. */
export const RESULT_CACHE_ENTRIES = 100;

/** JSON with the fields of every object in one order, and the entries of every list where `sortLists`. */
function canonicalJson(value: unknown, sortLists: boolean): string {
  if (Array.isArray(value)) {
    const entries = value.map((entry) => canonicalJson(entry, sortLists));
    return `[${(sortLists ? entries.sort() : entries).join()}]`;
  }
  if (typeof value === 'object' && value !== null) {
    const fields = Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([name, field]) => `${JSON.stringify(name)}:${canonicalJson(field, sortLists)}`);
    return `{${fields.join()}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * What tells one question from another. A list in the filters means any or all of its values, so its
 * order says nothing, while `group_by` decides the order of the keys in the answer.
 */
function keyOf<Op extends CachedOp>(op: Op, args: ReadArgs<Op>, revision: number): string {
  const { cohort, ...rest } = args;
  return [op, revision, canonicalJson(cohort, true), canonicalJson(rest, false)].join(' ');
}

/** Creates an empty cache. Equal arguments share an entry, whatever the order of their fields. */
export function createResultCache(maxEntries = RESULT_CACHE_ENTRIES): ResultCache {
  /** The most recently used answers are at the end. */
  const entries = new Map<string, ReadResult<CachedOp>>();
  return {
    get<Op extends CachedOp>(op: Op, args: ReadArgs<Op>, revision: number) {
      const key = keyOf(op, args, revision);
      const result = entries.get(key);
      if (!result) return;
      entries.delete(key);
      entries.set(key, result);
      return result as ReadResult<Op>;
    },
    set<Op extends CachedOp>(op: Op, args: ReadArgs<Op>, result: ReadResult<Op>) {
      const key = keyOf(op, args, result.revision);
      entries.delete(key);
      entries.set(key, result);
      const [oldest] = entries.keys();
      if (entries.size > maxEntries && oldest !== undefined) entries.delete(oldest);
    },
  };
}
