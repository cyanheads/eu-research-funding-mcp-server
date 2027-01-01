/**
 * @fileoverview Reads and writes `state.sqlite`: which datasets are wanted, what is being built, and
 * how the last attempt went. Several processes share the file, and losing it loses no data.
 * @module services/mirror/state-store
 */

import { rm } from 'node:fs/promises';
import { databaseError } from '@cyanheads/mcp-ts-core/errors';
import { openSqliteHandle, type SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { isDamaged } from './build-failure.js';
import { DATASETS } from './programmes.js';
import { STATE_DDL } from './schema.js';
import type { BuildFailure, BuildStep, DatasetId } from './types.js';

/** Waits after the first, second, third, and fourth failure in a row. */
const RETRY_DELAYS_MS = [1, 5, 15, 60].map((minutes) => minutes * 60_000);

/** Wait after every later failure. The other causes repeat a whole download or load. */
const LAST_RETRY_DELAY_MS = 6 * 60 * 60_000;

/** The same for a cause in {@link PASSING_CAUSES}. */
const LAST_PASSING_DELAY_MS = 60 * 60_000;

/** Causes that can end at any time: the source answers again, or the operator frees the disk. */
const PASSING_CAUSES: ReadonlySet<string> = new Set([
  'calls_not_loaded',
  'disk_full',
  'portal_unavailable',
  'portal_search_unavailable',
  'source_unreachable',
  'storage_error',
]);

/** A row of the `build` table. Times are milliseconds since the epoch. */
export interface BuildRecord {
  /** Failed attempts in a row. 0 after a success. */
  attempts: number;
  /** When the source was last compared with the loaded copy, or null before the first time. */
  checked_at: number | null;
  dataset: DatasetId;
  /** The last failure, while the dataset waits for its next attempt. Null in every other state. */
  failure: BuildFailure | null;
  state: 'done' | 'failed' | 'queued' | 'running';
  step: BuildStep | null;
}

/** Synchronous, on small tables. */
export interface StateStore {
  close(): void;
  /** Marks a dataset as built or found unchanged, and as checked now. */
  finish(dataset: DatasetId): void;
  /**
   * Records a failure and when to try again: after 1, 5, 15, and 60 minutes, then every hour for a
   * cause that can end at any time, such as a source that does not answer, and every 6 hours for the
   * others.
   */
  recordFailure(dataset: DatasetId, step: BuildStep, code: string, message: string): void;
  /** Every dataset that was ever requested, in load order. */
  records(): BuildRecord[];
  /** Queues datasets. A failed one keeps its next attempt, and a running one is left alone. */
  request(datasets: readonly DatasetId[]): void;
  /**
   * Marks a dataset as running at this step. Only the holder of the build lock calls this, so any
   * other running dataset is left from a build that died, and is queued again.
   */
  setStep(dataset: DatasetId, step: BuildStep): void;
  /** Records that a server uses this schema version now. */
  touch(): void;
}

interface BuildRow {
  attempts: number;
  checked_at: number | null;
  dataset: string;
  error_code: string | null;
  error_message: string | null;
  next_attempt_at: number | null;
  state: BuildRecord['state'];
  step: BuildStep | null;
}

function failureOf(row: BuildRow): BuildFailure | null {
  const { error_code, error_message, next_attempt_at, state, step } = row;
  if (state !== 'failed' || !error_code || !error_message || !step || next_attempt_at === null) {
    return null;
  }
  return {
    code: error_code,
    message: error_message,
    next_attempt_at: new Date(next_attempt_at).toISOString(),
    step,
  };
}

/** Opens the file as it is, with its tables. Null when the file is damaged. */
async function openIntact(statePath: string): Promise<SqliteHandle | null> {
  let db: SqliteHandle | undefined;
  try {
    db = await openSqliteHandle(statePath);
    db.exec(STATE_DDL);
    // Damaged rows show only when they are read. The file has a few pages, so all are checked.
    const check = db.prepare<{ quick_check: string }>('PRAGMA quick_check(1)').get();
    if (check?.quick_check === 'ok') return db;
  } catch (error) {
    if (!isDamaged(error)) {
      db?.close();
      throw error;
    }
  }
  db?.close();
  return null;
}

/** Deletes a damaged file and opens an empty one in its place. */
async function openInstead(statePath: string): Promise<SqliteHandle> {
  for (const suffix of ['', '-wal', '-shm']) await rm(statePath + suffix, { force: true });
  const db = await openIntact(statePath);
  if (!db) throw databaseError('The state file is damaged again right after it was replaced.');
  return db;
}

/**
 * Opens the file, creating it and its tables when missing. A damaged file is replaced by an empty
 * one. Rejects with the errors of `openSqliteHandle`.
 */
async function openStateStore(statePath: string): Promise<StateStore> {
  const db = (await openIntact(statePath)) ?? (await openInstead(statePath));

  return {
    close: () => db.close(),

    finish(dataset) {
      const now = Date.now();
      db.prepare(`
        INSERT INTO build (dataset, state, checked_at, updated_at) VALUES (?, 'done', ?, ?)
        ON CONFLICT (dataset) DO UPDATE SET
          state = 'done', step = NULL, checked_at = excluded.checked_at, attempts = 0,
          next_attempt_at = NULL, error_code = NULL, error_message = NULL,
          updated_at = excluded.updated_at
      `).run(dataset, now, now);
    },

    recordFailure(dataset, step, code, message) {
      db.transaction(() => {
        const failedBefore =
          db
            .prepare<{ attempts: number }>('SELECT attempts FROM build WHERE dataset = ?')
            .get(dataset)?.attempts ?? 0;
        const now = Date.now();
        const lastDelay = PASSING_CAUSES.has(code) ? LAST_PASSING_DELAY_MS : LAST_RETRY_DELAY_MS;
        const nextAttemptAt = now + (RETRY_DELAYS_MS[failedBefore] ?? lastDelay);
        db.prepare(`
          INSERT INTO build (
            dataset, state, step, attempts, next_attempt_at, error_code, error_message, updated_at
          ) VALUES (?, 'failed', ?, ?, ?, ?, ?, ?)
          ON CONFLICT (dataset) DO UPDATE SET
            state = 'failed', step = excluded.step, attempts = excluded.attempts,
            next_attempt_at = excluded.next_attempt_at, error_code = excluded.error_code,
            error_message = excluded.error_message, updated_at = excluded.updated_at
        `).run(dataset, step, failedBefore + 1, nextAttemptAt, code, message, now);
      }, 'immediate');
    },

    records() {
      const rows = db
        .prepare<BuildRow>(`
          SELECT dataset, state, step, checked_at, attempts, next_attempt_at, error_code,
            error_message
          FROM build
        `)
        .all();
      const byDataset = new Map(rows.map((row) => [row.dataset, row]));
      return DATASETS.flatMap(({ id }) => {
        const row = byDataset.get(id);
        if (!row) return [];
        const { attempts, checked_at, state, step } = row;
        return [{ dataset: id, state, step, attempts, checked_at, failure: failureOf(row) }];
      });
    },

    request(datasets) {
      const queue = db.prepare(`
        INSERT INTO build (dataset, state, requested_at, updated_at) VALUES (?, 'queued', ?, ?)
        ON CONFLICT (dataset) DO UPDATE SET
          state = 'queued', requested_at = excluded.requested_at, updated_at = excluded.updated_at
        WHERE build.state = 'done'
      `);
      db.transaction(() => {
        const now = Date.now();
        for (const dataset of datasets) queue.run(dataset, now, now);
      }, 'immediate');
    },

    setStep(dataset, step) {
      db.transaction(() => {
        const now = Date.now();
        db.prepare(`
          UPDATE build SET state = 'queued', step = NULL, updated_at = ?
          WHERE state = 'running' AND dataset <> ?
        `).run(now, dataset);
        db.prepare(`
          INSERT INTO build (dataset, state, step, updated_at) VALUES (?, 'running', ?, ?)
          ON CONFLICT (dataset) DO UPDATE SET
            state = 'running', step = excluded.step, updated_at = excluded.updated_at
        `).run(dataset, step, now);
      }, 'immediate');
    },

    touch() {
      db.prepare(`
        INSERT INTO meta (key, value) VALUES ('last_used_at', ?)
        ON CONFLICT (key) DO UPDATE SET value = excluded.value
      `).run(String(Date.now()));
    },
  };
}

/**
 * Opens the file for one use. Nothing keeps it open between uses, so a server goes on when the file
 * is deleted under it.
 */
export async function withStateStore<T>(
  statePath: string,
  use: (state: StateStore) => T,
): Promise<T> {
  const state = await openStateStore(statePath);
  try {
    return use(state);
  } finally {
    state.close();
  }
}
