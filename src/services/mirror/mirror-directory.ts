/**
 * @fileoverview The mirror directory as a whole: where a schema version keeps its downloads, how
 * much space everything takes, and which directories of older schema versions can go.
 *
 * The directory is the operator's choice and can hold other things, so only files with a name that
 * this server gives are counted or deleted.
 * @module services/mirror/mirror-directory
 */

import { existsSync } from 'node:fs';
import { readdir, rm, rmdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { openSqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { errorCode } from './build-failure.js';
import { removeDownload } from './download.js';
import { type MirrorPaths, versionOfDirName } from './paths.js';
import { DATASETS } from './programmes.js';
import type { BuildLog } from './types.js';

/** An older schema version is kept this long after a server last used it. */
const KEEP_UNUSED_MS = 7 * 24 * 60 * 60_000;

/** Every file name in a version directory, of this schema version and of all before it. */
const VERSION_FILES = new Set(
  ['calls', 'cordis', 'state', 'build.lock'].flatMap((name) =>
    ['', '-wal', '-shm', '-journal'].map((suffix) => `${name}.sqlite${suffix}`),
  ),
);

/** Names of the version directories under a directory. Empty when it does not exist. */
async function versionDirectories(parent: string): Promise<string[]> {
  if (!existsSync(parent)) return [];
  const entries = await readdir(parent, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory() && versionOfDirName(entry.name) !== null)
    .map((entry) => entry.name);
}

/** Size of a file in bytes. 0 when it was deleted in the meantime. */
async function fileSize(filePath: string): Promise<number> {
  try {
    return (await stat(filePath)).size;
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return 0;
    throw error;
  }
}

/** Bytes that the copies and downloads of all schema versions take. */
export async function mirrorSize({ downloads, root }: MirrorPaths): Promise<number> {
  const allDownloads = path.dirname(downloads);
  let bytes = 0;
  for (const parent of [root, allDownloads]) {
    for (const version of await versionDirectories(parent)) {
      const directory = path.join(parent, version);
      for (const name of await readdir(directory)) {
        if (parent === allDownloads || VERSION_FILES.has(name)) {
          bytes += await fileSize(path.join(directory, name));
        }
      }
    }
  }
  return bytes;
}

/** When a server last wrote that it uses a version directory, or null when it does not say. */
async function statedUse(directory: string): Promise<number | null> {
  const statePath = path.join(directory, 'state.sqlite');
  if (!existsSync(statePath)) return null;
  const db = await openSqliteHandle(statePath);
  try {
    const row = db
      .prepare<{ value: string }>("SELECT value FROM meta WHERE key = 'last_used_at'")
      .get();
    return row ? Number(row.value) : null;
  } finally {
    db.close();
  }
}

/**
 * Whether no server has used a version directory for 7 days. When its state file is missing or
 * damaged, the newest change to a file counts as the last use.
 */
async function isUnused(directory: string, names: readonly string[]): Promise<boolean> {
  // Read first, since opening the state file changes the directory.
  const files = [directory, ...names.map((name) => path.join(directory, name))];
  const changes = await Promise.all(files.map(async (file) => (await stat(file)).mtimeMs));
  const usedAt = (await statedUse(directory).catch(() => null)) ?? Math.max(...changes);
  return Date.now() - usedAt > KEEP_UNUSED_MS;
}

/**
 * Deletes the directories of older schema versions that no server has used for 7 days, with their
 * downloads. Never one of a newer version, nor a directory that holds a file this server does not
 * write. One that cannot be deleted is logged and left for the next time.
 */
export async function removeOldVersions(paths: MirrorPaths, log: BuildLog): Promise<void> {
  const current = versionOfDirName(path.basename(paths.version)) ?? 0;
  for (const version of await versionDirectories(paths.root)) {
    if ((versionOfDirName(version) ?? current) >= current) continue;
    const directory = path.join(paths.root, version);
    try {
      const names = await readdir(directory);
      if (names.length === 0 || !names.every((name) => VERSION_FILES.has(name))) continue;
      if (!(await isUnused(directory, names))) continue;

      // The version goes last, since only its directory brings a failed attempt back here.
      const downloads = path.join(path.dirname(paths.downloads), version);
      if (existsSync(downloads)) {
        for (const dataset of DATASETS) await removeDownload(dataset, downloads);
        const isEmpty = (await readdir(downloads)).length === 0;
        if (isEmpty) await rmdir(downloads);
      }
      for (const name of await readdir(directory)) {
        if (VERSION_FILES.has(name)) await rm(path.join(directory, name), { force: true });
      }
      await rmdir(directory);
      log.info('Deleted the copy of an older schema version.', { version });
    } catch (error) {
      log.warning('The copy of an older schema version could not be deleted.', {
        version,
        problem: errorCode(error) ?? String(error),
      });
    }
  }
}
