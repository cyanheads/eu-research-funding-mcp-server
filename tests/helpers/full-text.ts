/**
 * @fileoverview Real full-text tables with the tokenizers of the local copy, to compare the rows that
 * an expression finds instead of the expression itself.
 * @module tests/helpers/full-text
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openSqliteHandle, type SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { afterAll, beforeAll } from 'vitest';
import { CORDIS_DDL } from '@/services/mirror/schema.js';
import { organizationKey, searchForm } from '@/services/text/normalize.js';

export interface FullText {
  /** Texts that match an FTS5 expression, in the order they were given. */
  find(expression: string): string[];
  /** The words of a text as the index holds them, in order. */
  indexed(text: string): string[];
  /** Replaces the texts to search, folded as the loaders fold them. */
  load(texts: readonly string[]): void;
}

/**
 * An index for the tests of a file or a `describe`: `doc_fts` for project, document, and call text,
 * or `org_fts` for names of organizations. Call it outside of hooks and tests. It opens before the
 * first test with `texts` in it, and is deleted after the last.
 */
export function useFullText(table: 'doc_fts' | 'org_fts', texts: readonly string[] = []): FullText {
  const [column, form] =
    table === 'doc_fts' ? (['title', searchForm] as const) : (['name', organizationKey] as const);
  let directory: string;
  let db: SqliteHandle;
  let loaded: readonly string[] = [];

  function load(next: readonly string[]): void {
    const insert = db.prepare(`INSERT INTO ${table} (rowid, ${column}) VALUES (?, ?)`);
    db.transaction(() => {
      db.exec(`INSERT INTO ${table} (${table}) VALUES ('delete-all')`);
      for (const [index, text] of next.entries()) insert.run(index + 1, form(text));
    });
    loaded = next;
  }

  beforeAll(async () => {
    directory = mkdtempSync(path.join(tmpdir(), 'full-text-'));
    db = await openSqliteHandle(path.join(directory, 'index.sqlite'));
    db.exec(CORDIS_DDL);
    db.exec(`CREATE VIRTUAL TABLE temp.word USING fts5vocab(main, ${table}, instance)`);
    load(texts);
  });
  afterAll(() => {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  });

  return {
    load,
    find: (expression) =>
      db
        .prepare<{ rowid: number }>(
          `SELECT rowid FROM ${table} WHERE ${table} MATCH ? ORDER BY rowid`,
        )
        .all(expression)
        .map(({ rowid }) => loaded[rowid - 1] ?? ''),
    indexed(text) {
      const before = loaded;
      load([text]);
      const words = db.prepare<{ term: string }>('SELECT term FROM temp.word ORDER BY "offset"');
      const terms = words.all().map(({ term }) => term);
      load(before);
      return terms;
    },
  };
}
