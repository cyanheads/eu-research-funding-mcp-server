/**
 * @fileoverview The lock that lets one build run at a time per mirror directory. The operating
 * system releases it when the process that holds it ends, for whatever reason.
 * @module services/mirror/build-lock
 */

import { existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { openSqliteHandle, type SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { errorCode } from './build-failure.js';

export interface BuildLock {
  release(): void;
}

/**
 * Connections that hold a lock. Garbage collection closes a connection that nothing refers to, and
 * the lock goes with it, so they are referenced from here until they are released.
 */
const held = new Set<SqliteHandle>();

/** How long a taken lock is tried again before it counts as held. */
const ACQUIRE_LIMIT_MS = 250;

/** Takes the lock if it is free at this moment. A busy file that cannot be opened counts as taken. */
async function tryLock(lockPath: string): Promise<BuildLock | null> {
  let db: SqliteHandle | undefined;
  try {
    db = await openSqliteHandle(lockPath, { busyTimeoutMs: 0 });
    db.exec('BEGIN IMMEDIATE');
  } catch (error) {
    db?.close();
    if (errorCode(error)?.startsWith('SQLITE_BUSY')) return null;
    throw error;
  }
  const connection = db;
  held.add(connection);
  return {
    release() {
      if (!held.delete(connection)) return;
      connection.exec('ROLLBACK');
      connection.close();
    },
  };
}

/**
 * Takes the lock, creating its file when it is missing. Null when another process holds it. The
 * lock is held until `release()` or the end of the process.
 *
 * Two processes that open the file at the same moment can both find it busy, and
 * {@link isBuildLockHeld} takes the lock for a moment, so a taken one is tried again for a quarter
 * of a second, at random times.
 *
 * Rejects with the errors of `openSqliteHandle` other than a busy one.
 */
export async function acquireBuildLock(lockPath: string): Promise<BuildLock | null> {
  const giveUpAt = Date.now() + ACQUIRE_LIMIT_MS;
  for (;;) {
    const lock = await tryLock(lockPath);
    if (lock || Date.now() >= giveUpAt) return lock;
    await delay(10 + Math.random() * 40);
  }
}

/**
 * Whether a process holds the lock right now. False when the file does not exist. SQLite can only
 * tell by trying, so a free lock is taken for a moment.
 */
export async function isBuildLockHeld(lockPath: string): Promise<boolean> {
  if (!existsSync(lockPath)) return false;
  const lock = await tryLock(lockPath);
  lock?.release();
  return lock === null;
}
