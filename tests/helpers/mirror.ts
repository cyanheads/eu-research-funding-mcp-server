/**
 * @fileoverview A mirror directory for one test, what its files hold, and a log that keeps what it is
 * told.
 * @module tests/helpers/mirror
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openSqliteHandle, type SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { onTestFinished } from 'vitest';
import { type JobLogRecord, relayingLog } from '@/services/mirror/build-job.js';
import { type MirrorPaths, mirrorPaths } from '@/services/mirror/paths.js';
import { findDataset } from '@/services/mirror/programmes.js';
import { CALLS_DDL, CORDIS_DDL } from '@/services/mirror/schema.js';
import { type BuildRecord, withStateStore } from '@/services/mirror/state-store.js';
import type { BuildLog, DatasetId, LoadedDataset } from '@/services/mirror/types.js';

/** Size of a page of SQLite, whose first one holds the header and the names of the tables. */
const PAGE_BYTES = 4096;

/** Paths in a mirror directory that does not exist yet. It is deleted when the test ends. */
export function tempMirror(): MirrorPaths {
  const parent = mkdtempSync(path.join(tmpdir(), 'mirror-'));
  onTestFinished(() => rmSync(parent, { recursive: true, force: true }));
  return mirrorPaths(path.join(parent, 'mirror'));
}

/** Opens a SQLite file for one use, and creates it when it is missing. */
export async function withFile<T>(filePath: string, use: (db: SqliteHandle) => T): Promise<T> {
  const db = await openSqliteHandle(filePath);
  try {
    return use(db);
  } finally {
    db.close();
  }
}

/** Every row of a query over a file. */
export function rowsOf<T = Record<string, unknown>>(filePath: string, sql: string): Promise<T[]> {
  return withFile(filePath, (db) => db.prepare<T>(sql).all());
}

/** Deletes a SQLite file and what SQLite keeps beside it. */
export function deleteFile(filePath: string): void {
  for (const suffix of ['', '-wal', '-shm']) rmSync(filePath + suffix, { force: true });
}

/** Overwrites the pages where a table and its indexes begin, and leaves the rest of the file whole. */
export async function damageTable(filePath: string, table: string): Promise<void> {
  const pages = await rowsOf<{ rootpage: number }>(
    filePath,
    `SELECT rootpage FROM sqlite_schema WHERE tbl_name = '${table}' AND rootpage > 0`,
  );
  const bytes = readFileSync(filePath);
  for (const { rootpage } of pages)
    bytes.fill(7, (rootpage - 1) * PAGE_BYTES, rootpage * PAGE_BYTES);
  writeFileSync(filePath, bytes);
}

/** What `state.sqlite` says about one dataset. */
export function stateOf(paths: MirrorPaths, dataset: DatasetId): Promise<BuildRecord | undefined> {
  return withStateStore(paths.state, (state) =>
    state.records().find((record) => record.dataset === dataset),
  );
}

/** Commits an empty copy of a dataset as a load does: the tables, and a row that says it is there. */
export async function putCopy(
  paths: MirrorPaths,
  dataset: DatasetId,
  copy: Partial<Pick<LoadedDataset, 'loaded_at' | 'rows'>> = {},
): Promise<void> {
  const file = findDataset(dataset)?.file ?? 'cordis';
  await withFile(paths[file], (db) =>
    db.transaction(() => {
      db.exec(file === 'calls' ? CALLS_DDL : CORDIS_DDL);
      db.prepare(`
        INSERT OR REPLACE INTO loaded (dataset, loaded_at, rows, revision)
        VALUES (?, ?, ?, (SELECT COALESCE(MAX(revision), 0) + 1 FROM loaded))
      `).run(dataset, copy.loaded_at ?? new Date().toISOString(), copy.rows ?? 1);
    }, 'immediate'),
  );
}

export interface RecordedLog extends BuildLog {
  readonly records: JobLogRecord[];
}

/** A log that keeps its records. */
export function recordedLog(): RecordedLog {
  const records: JobLogRecord[] = [];
  return { records, ...relayingLog((record) => records.push(record)) };
}
