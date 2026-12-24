/**
 * @fileoverview An empty data file of the local copy for one test, and loads into it as the build job
 * runs them.
 * @module tests/helpers/data-file
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openSqliteHandle, type SqliteHandle, type SqlValue } from '@cyanheads/mcp-ts-core/mirror';
import { onTestFinished } from 'vitest';
import { CALLS_DDL, CORDIS_DDL } from '@/services/mirror/schema.js';
import type { MirrorFile } from '@/services/mirror/types.js';

export type Row = Record<string, SqlValue>;

export interface DataFile {
  readonly db: SqliteHandle;
  /** Directory of the file, where a test can put what it loads. */
  readonly directory: string;
  /** Every row of every table, and the words of every full-text index with where they stand. */
  dump(): Record<string, Row[]>;
  /** Path of the SQLite file. */
  readonly path: string;
  /** Rows of a query. */
  rows<T = Row>(sql: string, ...values: SqlValue[]): T[];
  /** Runs a load in one transaction, which is undone when it throws. */
  transaction<T>(load: (db: SqliteHandle) => T): T;
  /** The first column of the first row of a query. */
  value(sql: string, ...values: SqlValue[]): SqlValue | undefined;
}

const DDL = { calls: CALLS_DDL, cordis: CORDIS_DDL } as const satisfies Record<MirrorFile, string>;

/** Tables that a file consists of, without those that SQLite keeps for the full-text indexes. */
function tablesOf(db: SqliteHandle): { isIndex: boolean; name: string }[] {
  const names = db
    .prepare<{ name: string; sql: string }>(
      "SELECT name, sql FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    )
    .all()
    .map(({ name, sql }) => ({ name, isIndex: sql.startsWith('CREATE VIRTUAL TABLE') }));
  const indexes = names.filter(({ isIndex }) => isIndex);
  return names.filter(({ name }) => !indexes.some((index) => name.startsWith(`${index.name}_`)));
}

/** A data file in a directory of its own, which is deleted when the test ends. */
export async function createDataFile(file: MirrorFile): Promise<DataFile> {
  const directory = mkdtempSync(path.join(tmpdir(), `${file}-file-`));
  const location = path.join(directory, `${file}.sqlite`);
  const db = await openSqliteHandle(location);
  onTestFinished(() => {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  });
  db.exec(DDL[file]);
  for (const { isIndex, name } of tablesOf(db)) {
    if (isIndex)
      db.exec(`CREATE VIRTUAL TABLE temp.${name}_words USING fts5vocab(main, ${name}, instance)`);
  }

  function rows<T = Row>(sql: string, ...values: SqlValue[]): T[] {
    return db.prepare<T>(sql).all(...values);
  }

  return {
    db,
    directory,
    path: location,
    rows,
    value: (sql, ...values) => Object.values(rows(sql, ...values)[0] ?? {})[0],
    transaction: (load) => db.transaction(() => load(db), 'immediate'),
    dump: () =>
      Object.fromEntries(
        tablesOf(db).map(({ isIndex, name }) => [
          name,
          isIndex
            ? rows(`SELECT doc, col, "offset", term FROM temp.${name}_words ORDER BY 1, 2, 3, 4`)
            : rows(`SELECT * FROM ${name} ORDER BY 1, 2`),
        ]),
      ),
  };
}
