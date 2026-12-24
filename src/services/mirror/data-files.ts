/**
 * @fileoverview The connections of one reader to the data files.
 * @module services/mirror/data-files
 */

import { existsSync } from 'node:fs';
import { openSqliteHandle, type SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { DAMAGED_COPY, errorCode, isDamaged } from './build-failure.js';
import { mirrorUnavailable } from './mirror-errors.js';
import type { ReaderWorkerData } from './read-protocol.js';
import type { MirrorFile } from './types.js';

/** 64 MB of pages, which SQLite takes as a negative number of KiB. */
const READER_PRAGMAS = 'PRAGMA cache_size = -65536; PRAGMA temp_store = MEMORY';

/** One connection per file, opened by the first read that finds the file and kept from then on. */
export class DataFiles {
  readonly #open = new Map<MirrorFile, SqliteHandle>();
  readonly #paths: ReaderWorkerData['readerPaths'];

  constructor(paths: ReaderWorkerData['readerPaths']) {
    this.#paths = paths;
  }

  /**
   * The connection to a file, or null while the file does not exist. A reader never creates one,
   * since opening a missing file would.
   *
   * Rejects with `ConfigurationError`, reason `mirror_unavailable`, when the file or the SQLite driver
   * cannot be used, and with `DatabaseError` when another process keeps the file locked.
   */
  async connect(file: MirrorFile): Promise<SqliteHandle | null> {
    const open = this.#open.get(file);
    if (open) return open;
    const path = this.#paths[file];
    if (!existsSync(path)) return null;
    const db = await openForReading(path);
    this.#open.set(file, db);
    return db;
  }

  close(): void {
    for (const db of this.#open.values()) db.close();
    this.#open.clear();
  }
}

async function openForReading(path: string): Promise<SqliteHandle> {
  try {
    const db = await openSqliteHandle(path);
    db.exec(READER_PRAGMAS);
    return db;
  } catch (error) {
    if (errorCode(error)?.startsWith('SQLITE_BUSY')) throw error;
    const message = isDamaged(error)
      ? DAMAGED_COPY
      : 'The local copy cannot be opened on this server.';
    throw mirrorUnavailable(message, error);
  }
}
