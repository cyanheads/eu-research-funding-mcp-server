/**
 * @fileoverview Reads the reference lists whose rows come from `cordis.sqlite`.
 *
 * The count of a programme part or a field of science covers everything below it, as the filter with
 * that code does, so a broad code does not look empty when projects are filed further down.
 * @module services/cordis/cordis-reference
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { PROGRAMMES, programmeOfKey } from '@/services/mirror/programmes.js';
import { PROGRAMME_CODES, type ProgrammeCode } from '@/services/mirror/types.js';
import type { CordisReferenceTopic, ReferenceEntry } from '@/services/reference/types.js';
import { nearestPartAbove, partKey } from './part-tree.js';

/** Every row of a list, in display order. */
export function readReferenceEntries(
  db: SqliteHandle,
  topic: CordisReferenceTopic,
): ReferenceEntry[] {
  switch (topic) {
    case 'programmes':
      return readProgrammes(db);
    case 'programme_parts':
      return readProgrammeParts(db);
    case 'calls_and_topics':
      return readCallsAndTopics(db);
    case 'funding_schemes':
      return readFundingSchemes(db);
    case 'fields_of_science':
      return readFieldsOfScience(db);
  }
}

/** All nine programmes. The count is null for one whose projects are not loaded. */
function readProgrammes(db: SqliteHandle): ReferenceEntry[] {
  const rows = db
    .prepare<{ count: number; prog: ProgrammeCode }>(
      'SELECT prog, COUNT(*) AS count FROM project GROUP BY prog',
    )
    .all();
  const counts = new Map(rows.map(({ count, prog }) => [prog, count]));
  return PROGRAMME_CODES.map((code) => ({
    code,
    label: PROGRAMMES[code].name,
    meaning: null,
    parent: null,
    count: counts.get(code) ?? null,
  }));
}

/** Schemes have no published title, so each stands for itself. */
function readFundingSchemes(db: SqliteHandle): ReferenceEntry[] {
  return db
    .prepare<{ code: string; count: number }>(
      `SELECT scheme AS code, COUNT(*) AS count FROM project WHERE scheme IS NOT NULL
       GROUP BY scheme ORDER BY scheme`,
    )
    .all()
    .map(({ code, count }) => ({ code, label: code, meaning: null, parent: null, count }));
}

/** Topics with their titles, and calls, which CORDIS publishes no title for. */
function readCallsAndTopics(db: SqliteHandle): ReferenceEntry[] {
  const topics = db
    .prepare<{ code: string; count: number; prog: ProgrammeCode; title: string | null }>(
      `SELECT t.code, t.title, t.prog, COUNT(p.pk) AS count
       FROM topic t LEFT JOIN project_topic l ON l.code_key = t.code_key
         LEFT JOIN project p ON p.pk = l.project_pk AND p.prog = t.prog
       GROUP BY t.code_key, t.prog`,
    )
    .all()
    .map(({ code, count, prog, title }) => ({
      code,
      label: title ?? code,
      meaning: `Topic in ${prog}`,
      parent: null,
      count,
    }));
  const calls = db
    .prepare<{ code: string; count: number; first_pk: number }>(
      `SELECT code_key AS code, COUNT(*) AS count, MIN(project_pk) AS first_pk
       FROM project_code WHERE kind = 'call' GROUP BY code_key`,
    )
    .all()
    .map(({ code, count, first_pk }) => ({
      code,
      label: code,
      meaning: `Call in ${programmeOfKey(first_pk)}`,
      parent: null,
      count,
    }));
  return [...topics, ...calls].sort(
    (a, b) => b.count - a.count || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0),
  );
}

// --- Trees ---

interface TreeRow<Key> {
  key: Key;
  parent: Key | null;
}

/**
 * Counts the projects under each code and everything below it, each project once per code. `links`
 * lists the codes of projects, with those of one project in a row.
 */
function countSubtrees<Key>(
  rows: readonly TreeRow<Key>[],
  links: Iterable<{ key: Key; project_pk: number }>,
): Map<Key, number> {
  const parents = new Map(rows.map(({ key, parent }) => [key, parent]));
  const counts = new Map<Key, number>();
  const lastCounted = new Map<Key, number>();
  for (const { key, project_pk } of links) {
    for (let at: Key | null = key; at !== null; at = parents.get(at) ?? null) {
      // Whatever is above a code that this project has been counted for has it counted too.
      if (lastCounted.get(at) === project_pk) break;
      lastCounted.set(at, project_pk);
      counts.set(at, (counts.get(at) ?? 0) + 1);
    }
  }
  return counts;
}

function readProgrammeParts(db: SqliteHandle): ReferenceEntry[] {
  const parts = db
    .prepare<{ code: string; title: string | null }>('SELECT code, title FROM part ORDER BY code')
    .all();
  const codeOfKey = new Map(parts.map(({ code }) => [partKey(code), code]));
  const rows = parts.map((part) => {
    const above = nearestPartAbove(partKey(part.code), codeOfKey.keys());
    return { ...part, parent: above === null ? null : (codeOfKey.get(above) ?? null) };
  });
  const links = db
    .prepare<{ key: string; project_pk: number }>(
      'SELECT project_pk, code AS key FROM project_part WHERE counted = 1 ORDER BY project_pk',
    )
    .all();
  const counts = countSubtrees(
    rows.map(({ code, parent }) => ({ key: code, parent })),
    links,
  );
  return rows.map(({ code, parent, title }) => ({
    code,
    label: title ?? code,
    meaning: null,
    parent,
    count: counts.get(code) ?? 0,
  }));
}

function readFieldsOfScience(db: SqliteHandle): ReferenceEntry[] {
  const fields = db
    .prepare<{ code: string; field_id: number; path: string; title: string }>(
      'SELECT field_id, code, title, path FROM field ORDER BY code',
    )
    .all();
  const idOfCode = new Map(fields.map(({ code, field_id }) => [code, field_id]));
  const codeAbove = (code: string) => code.slice(0, code.lastIndexOf('/')) || null;
  const links = db
    .prepare<{ key: number; project_pk: number }>(
      'SELECT project_pk, field_id AS key FROM project_field ORDER BY project_pk',
    )
    .all();
  const counts = countSubtrees(
    fields.map(({ code, field_id }) => ({
      key: field_id,
      parent: idOfCode.get(codeAbove(code) ?? '') ?? null,
    })),
    links,
  );
  return fields.map(({ code, field_id, path, title }) => ({
    code,
    label: title,
    meaning: path,
    parent: codeAbove(code),
    count: counts.get(field_id) ?? 0,
  }));
}
