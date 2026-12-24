/**
 * @fileoverview Tests for the mirror directory as a whole: its size, and which directories of older
 * schema versions go.
 * @module tests/services/mirror/mirror-directory.test
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { mirrorSize, removeOldVersions } from '@/services/mirror/mirror-directory.js';
import { type MirrorPaths, mirrorPaths } from '@/services/mirror/paths.js';
import { withStateStore } from '@/services/mirror/state-store.js';
import { type RecordedLog, recordedLog, tempMirror, withFile } from '../../helpers/mirror.js';

const DAY_MS = 86_400_000;

let root: string;
let log: RecordedLog;

beforeEach(() => {
  ({ root } = tempMirror());
  log = recordedLog();
});

/** Gives a file or a directory the age of a last change. */
function age(filePath: string, days: number): void {
  const at = (Date.now() - days * DAY_MS) / 1000;
  utimesSync(filePath, at, at);
}

interface VersionOptions {
  /** Days since a file last changed. */
  changedDaysAgo?: number;
  /** Days since a server last wrote that it uses the version, or null for one without a state file. */
  usedDaysAgo: number | null;
}

/** Writes the directory of a schema version with a kilobyte in each data file. */
async function writeVersion(
  version: number,
  { usedDaysAgo, changedDaysAgo = usedDaysAgo ?? 0 }: VersionOptions,
): Promise<MirrorPaths> {
  const paths = mirrorPaths(root, version);
  mkdirSync(paths.version, { recursive: true });
  for (const file of [paths.calls, paths.cordis, paths.buildLock]) {
    writeFileSync(file, 'x'.repeat(1000));
  }
  if (usedDaysAgo !== null) {
    await withStateStore(paths.state, (state) => state.touch());
    const at = String(Date.now() - usedDaysAgo * DAY_MS);
    await withFile(paths.state, (db) => db.prepare('UPDATE meta SET value = ?').run(at));
  }
  for (const name of readdirSync(paths.version)) {
    age(path.join(paths.version, name), changedDaysAgo);
  }
  age(paths.version, changedDaysAgo);
  return paths;
}

function writeDownload(version: number, name: string): string {
  const { downloads } = mirrorPaths(root, version);
  mkdirSync(downloads, { recursive: true });
  const file = path.join(downloads, name);
  writeFileSync(file, 'x'.repeat(100));
  return file;
}

const namesIn = (...parts: string[]) => readdirSync(path.join(root, ...parts)).sort();

describe('removeOldVersions', () => {
  it('deletes an older version that was unused for 8 days, with its downloads, and no other', async () => {
    await writeVersion(1, { usedDaysAgo: 8 });
    await writeVersion(2, { usedDaysAgo: 6 });
    const current = await writeVersion(3, { usedDaysAgo: 30 });
    await writeVersion(4, { usedDaysAgo: 100 });
    for (const version of [1, 2, 3]) {
      writeDownload(version, 'cordis-HORIZONprojects-csv.zip.part');
      writeDownload(version, 'cordis-HORIZONprojects-csv.zip.note');
      writeDownload(version, 'grantsTenders.json');
    }

    await removeOldVersions(current, log);
    expect(namesIn()).toEqual(['downloads', 'v2', 'v3', 'v4']);
    expect(namesIn('downloads')).toEqual(['v2', 'v3']);
    expect(log.records).toEqual([
      {
        level: 'info',
        message: 'Deleted the copy of an older schema version.',
        data: { version: 'v1' },
      },
    ]);
  });

  it('goes by what a server wrote, and not by the files, when both say something', async () => {
    await writeVersion(1, { usedDaysAgo: 6, changedDaysAgo: 100 });
    await writeVersion(2, { usedDaysAgo: 8, changedDaysAgo: 1 });
    const current = await writeVersion(3, { usedDaysAgo: 0 });
    await removeOldVersions(current, log);
    expect(namesIn()).toEqual(['v1', 'v3']);
  });

  it('goes by the newest change to a file when the state file is missing or damaged', async () => {
    await writeVersion(1, { usedDaysAgo: null, changedDaysAgo: 8 });
    const recent = await writeVersion(2, { usedDaysAgo: null, changedDaysAgo: 8 });
    age(recent.calls, 6);
    const damaged = await writeVersion(3, { usedDaysAgo: null, changedDaysAgo: 8 });
    writeFileSync(damaged.state, 'This was a database once. '.repeat(400));
    age(damaged.state, 8);
    age(damaged.version, 8);
    const current = await writeVersion(4, { usedDaysAgo: 0 });
    await removeOldVersions(current, log);
    expect(namesIn()).toEqual(['v2', 'v4']);
  });

  it('keeps a directory with a file that this server does not write, whole', async () => {
    const { version } = await writeVersion(1, { usedDaysAgo: 30 });
    writeFileSync(path.join(version, 'notes.txt'), 'Mine.');
    age(version, 30);
    const before = readdirSync(version);
    const current = await writeVersion(2, { usedDaysAgo: 0 });
    await removeOldVersions(current, log);
    expect(readdirSync(version)).toEqual(before);
  });

  it('keeps an empty directory, a link, and every name that is not one of a version', async () => {
    const current = await writeVersion(9, { usedDaysAgo: 0 });
    const elsewhere = tempMirror().root;
    mkdirSync(elsewhere, { recursive: true });
    writeFileSync(path.join(elsewhere, 'calls.sqlite'), 'x');
    symlinkSync(elsewhere, path.join(root, 'v5'));
    for (const name of ['v1', 'v02', 'v3-backup', 'photos']) mkdirSync(path.join(root, name));
    writeFileSync(path.join(root, 'v02', 'calls.sqlite'), 'x');
    writeFileSync(path.join(root, 'v4'), 'A file.');
    for (const name of ['v1', 'v02', 'v3-backup', 'photos', 'v4']) age(path.join(root, name), 30);
    age(path.join(root, 'v02', 'calls.sqlite'), 30);

    await removeOldVersions(current, log);
    expect(namesIn()).toEqual(['photos', 'v02', 'v1', 'v3-backup', 'v4', 'v5', 'v9']);
    expect(existsSync(path.join(elsewhere, 'calls.sqlite'))).toBe(true);
    expect(log.records).toEqual([]);
  });

  it('keeps a file of someone else among the downloads', async () => {
    await writeVersion(1, { usedDaysAgo: 30 });
    writeDownload(1, 'grantsTenders.json');
    const photo = writeDownload(1, 'photo.jpg');
    const current = await writeVersion(2, { usedDaysAgo: 0 });
    await removeOldVersions(current, log);
    expect(existsSync(photo)).toBe(true);
    expect(namesIn('downloads', 'v1')).toEqual(['photo.jpg']);
    expect(namesIn()).toEqual(['downloads', 'v2']);
    expect(log.records.map(({ data, level }) => [level, data])).toEqual([
      ['info', { version: 'v1' }],
    ]);
  });

  it('tries a version again whose downloads could not be deleted', async () => {
    await writeVersion(1, { usedDaysAgo: 30 });
    const download = writeDownload(1, 'grantsTenders.json');
    rmSync(download);
    mkdirSync(download);
    const current = await writeVersion(2, { usedDaysAgo: 0 });

    await removeOldVersions(current, log);
    expect(log.records.map(({ data, level }) => [level, data?.version])).toEqual([
      ['warning', 'v1'],
    ]);

    rmSync(download, { recursive: true });
    writeFileSync(download, 'x');
    await removeOldVersions(current, log);
    expect(namesIn()).toEqual(['downloads', 'v2']);
    expect(namesIn('downloads')).toEqual([]);
  });

  it('logs a version that cannot be deleted, goes on with the others, and tries it again', async () => {
    const stuck = await writeVersion(1, { usedDaysAgo: 30 });
    // A directory in place of a file cannot be deleted as one.
    rmSync(stuck.calls);
    mkdirSync(stuck.calls);
    age(stuck.calls, 30);
    age(stuck.version, 30);
    await writeVersion(2, { usedDaysAgo: 30 });
    const current = await writeVersion(3, { usedDaysAgo: 0 });

    await removeOldVersions(current, log);
    expect(namesIn()).toEqual(['v1', 'v3']);
    expect(log.records.map(({ data, level }) => [level, data?.version])).toEqual([
      ['warning', 'v1'],
      ['info', 'v2'],
    ]);

    rmSync(stuck.calls, { recursive: true });
    writeFileSync(stuck.calls, 'x');
    for (const name of readdirSync(stuck.version)) age(path.join(stuck.version, name), 30);
    age(stuck.version, 30);
    await removeOldVersions(current, log);
    expect(namesIn()).toEqual(['v3']);
  });
});

describe('mirrorSize', () => {
  it('counts the copies and downloads of all versions, and nothing else in the directory', async () => {
    const one = await writeVersion(1, { usedDaysAgo: null });
    await writeVersion(2, { usedDaysAgo: null });
    writeDownload(1, 'grantsTenders.json');
    writeDownload(2, 'cordis-fp7projects-csv.zip.part');
    writeFileSync(path.join(root, 'photo.jpg'), 'x'.repeat(5000));
    writeFileSync(path.join(one.version, 'notes.txt'), 'x'.repeat(5000));
    expect(await mirrorSize(one)).toBe(2 * 3000 + 2 * 100);
  });

  it('is 0 before anything is there', async () => {
    expect(await mirrorSize(mirrorPaths(root))).toBe(0);
  });
});
