/**
 * @fileoverview Tests for what a reader answers over real files: before there is one, while the first
 * load runs, when a load commits during a read, and when a file is damaged.
 * @module tests/services/mirror/read-worker.test
 */

import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { openSqliteHandle, type SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { loadProjects } from '@/services/cordis/load-projects.js';
import type { MirrorPaths } from '@/services/mirror/paths.js';
import { type ReadReply, type ReadRequest, resultOf } from '@/services/mirror/read-protocol.js';
import { createReadServer, type ReadServer, runRead } from '@/services/mirror/read-worker.js';
import { CORDIS_DDL } from '@/services/mirror/schema.js';
import { allText } from '../../helpers/captured-text.js';
import { wholeProgrammes } from '../../helpers/cohort.js';
import { projectBundle } from '../../helpers/cordis-bundle.js';
import { damageTable, putCopy, tempMirror, withFile } from '../../helpers/mirror.js';
import { zipOf } from '../../helpers/zip-file.js';

let paths: MirrorPaths;
let server: ReadServer;

beforeEach(() => {
  paths = tempMirror();
  server = createReadServer(paths);
  onTestFinished(() => server.close());
});

/** What the pool gets for a request, across the border between threads. */
async function ask(request: ReadRequest): Promise<any> {
  const reply: ReadReply = structuredClone(await server.answer(structuredClone(request)));
  return resultOf(reply);
}

const CALLS_LOADED: ReadRequest = { kind: 'read', op: 'calls.loaded', args: {} };
const CORDIS_LOADED: ReadRequest = { kind: 'read', op: 'cordis.loaded', args: {} };
const IDENTIFY: ReadRequest = {
  kind: 'read',
  op: 'cordis.identifyProjects',
  args: { projects: ['101000001'] },
};
const rowsAt = (revision: number): ReadRequest => ({
  kind: 'rows',
  op: 'cordis.projectRows',
  args: { cohort: wholeProgrammes(revision, 'HORIZON') },
});

const NOTHING = { datasets: [], revision: 0 };
const NOT_LOADED = {
  code: JsonRpcErrorCode.ServiceUnavailable,
  data: { reason: 'mirror_building' },
  message: 'The data for this has not been loaded yet.',
};

/** A connection to `cordis.sqlite` that stays open until the test ends. */
async function connection(): Promise<SqliteHandle> {
  const db = await openSqliteHandle(paths.cordis);
  onTestFinished(() => db.close());
  return db;
}

/** Loads this many projects into `cordis.sqlite`, and says so in `loaded` as the build job does. */
async function loadHorizon(count: number): Promise<void> {
  const bundle = path.join(path.dirname(paths.root), 'bundle.zip');
  const projects = Array.from({ length: count }, (_, index) => ({ id: String(101000001 + index) }));
  writeFileSync(bundle, zipOf(projectBundle(projects)));
  await withFile(paths.cordis, (db) =>
    db.transaction(() => {
      db.exec(CORDIS_DDL);
      loadProjects(db, bundle, 'HORIZON');
    }, 'immediate'),
  );
  await putCopy(paths, 'projects:HORIZON', { rows: count });
}

describe('a file without data', () => {
  it('that does not exist holds nothing, and is not created by asking', async () => {
    expect(await ask(CALLS_LOADED)).toEqual(NOTHING);
    expect(await ask(CORDIS_LOADED)).toEqual(NOTHING);
    await expect(ask(IDENTIFY)).rejects.toMatchObject(NOT_LOADED);
    await expect(ask(rowsAt(1))).rejects.toMatchObject(NOT_LOADED);
    expect(existsSync(paths.version)).toBe(false);
  });

  it('holds nothing until its first load commits, and then is read by the same reader', async () => {
    const loading = await connection();
    loading.exec('BEGIN IMMEDIATE');
    loading.exec(CORDIS_DDL);
    loading.exec("INSERT INTO loaded VALUES ('projects:HORIZON', NULL, NULL, '2026-06-15', 0, 1)");
    expect(await ask(CORDIS_LOADED)).toEqual(NOTHING);
    await expect(ask(IDENTIFY)).rejects.toMatchObject(NOT_LOADED);
    await expect(ask(rowsAt(1))).rejects.toMatchObject(NOT_LOADED);
    loading.exec('COMMIT');
    expect(await ask(CORDIS_LOADED)).toMatchObject({
      datasets: [{ dataset: 'projects:HORIZON' }],
      revision: 1,
    });
    expect(await ask(IDENTIFY)).toEqual({
      projects: [{ project: null, requested: '101000001' }],
      revision: 1,
    });
  });

  it('holds nothing when its tables are there and no load is', async () => {
    (await connection()).exec(CORDIS_DDL);
    expect(await ask(CORDIS_LOADED)).toEqual(NOTHING);
    await expect(ask(IDENTIFY)).rejects.toMatchObject(NOT_LOADED);
    await expect(ask(rowsAt(0))).rejects.toMatchObject(NOT_LOADED);
  });
});

describe('a read', () => {
  it('gives the datasets in load order, with the revision of the whole file', async () => {
    for (const dataset of ['reports:FP6', 'projects:FP7', 'projects:HORIZON'] as const) {
      await putCopy(paths, dataset);
    }
    const { datasets, revision } = await ask(CORDIS_LOADED);
    expect(datasets.map(({ dataset }: { dataset: string }) => dataset)).toEqual([
      'projects:HORIZON',
      'projects:FP7',
      'reports:FP6',
    ]);
    expect(revision).toBe(3);
    expect(await ask(CALLS_LOADED)).toEqual(NOTHING);
  });

  it('sees one copy from beginning to end when a load commits meanwhile', async () => {
    await putCopy(paths, 'projects:HORIZON');
    const [reading, loading] = [await connection(), await connection()];
    let statements = 0;
    const interrupted: SqliteHandle = {
      ...reading,
      prepare: (sql) => {
        statements += 1;
        // After the reader has looked at the revision, and before it reads what the load changes.
        if (statements === 3) loading.exec('UPDATE loaded SET revision = 2, rows = 99');
        return reading.prepare(sql);
      },
    };
    expect(runRead(interrupted, 'cordis.loaded', {})).toMatchObject({
      datasets: [{ revision: 1, rows: 1 }],
      revision: 1,
    });
    expect(statements).toBe(3);
    expect(runRead(reading, 'cordis.loaded', {})).toMatchObject({
      datasets: [{ revision: 2, rows: 99 }],
      revision: 2,
    });
  });

  it('that a store refuses rejects with the reason the store gives', async () => {
    await putCopy(paths, 'reports:HORIZON');
    const search: ReadRequest = {
      kind: 'read',
      op: 'cordis.searchDocuments',
      args: {
        kinds: ['report'],
        limit: 10,
        offset: 0,
        programmes: ['HORIZON'],
        project_ids: null,
        query: '?!',
      } as never,
    };
    await expect(ask(search)).rejects.toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'empty_query' },
    });
    // The transaction of the failed read is over.
    expect(await ask(CORDIS_LOADED)).toMatchObject({ revision: 1 });
  });

  it('that SQLite refuses rejects without what SQLite said', async () => {
    await putCopy(paths, 'projects:HORIZON');
    (await connection()).exec('DROP TABLE project');
    const error = await ask(IDENTIFY).catch((thrown: unknown) => thrown);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.DatabaseError,
      message: 'The local copy could not be read.',
    });
    expect(allText(error)).not.toContain('no such table');
  });
});

describe('a damaged file', () => {
  const WHAT_TO_DO =
    'The local copy is damaged. Stop the server and delete its mirror directory, and it loads everything again.';

  it('that cannot be opened says what to do', async () => {
    await putCopy(paths, 'projects:HORIZON');
    writeFileSync(paths.cordis, 'This was a database once. '.repeat(400));
    const error = await ask(CORDIS_LOADED).catch((thrown: unknown) => thrown);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ConfigurationError,
      data: { reason: 'mirror_unavailable' },
      message: WHAT_TO_DO,
    });
    expect(allText(error)).not.toContain(paths.root);
    expect(await ask(CALLS_LOADED)).toEqual(NOTHING);
  });

  it('that opens says what to do once a read meets the damage', async () => {
    await putCopy(paths, 'projects:HORIZON');
    await damageTable(paths.cordis, 'project');
    expect(await ask(CORDIS_LOADED)).toMatchObject({ revision: 1 });
    await expect(ask(IDENTIFY)).rejects.toMatchObject({
      code: JsonRpcErrorCode.DatabaseError,
      message: WHAT_TO_DO,
    });
  });

  it('is not what a directory in its place is called', async () => {
    await withFile(path.join(paths.cordis, 'inside'), () => undefined);
    await expect(ask(CORDIS_LOADED)).rejects.toMatchObject({
      data: { reason: 'mirror_unavailable' },
      message: 'The local copy cannot be opened on this server.',
    });
  });
});

describe('a batch read', () => {
  it('gives 2,000 rows at a time, all from one copy, and null after the last', async () => {
    await loadHorizon(4_100);
    const loading = await connection();
    const batches = [await ask(rowsAt(1))];
    loading.exec('UPDATE loaded SET revision = 2');
    loading.exec('DELETE FROM project');
    for (let batch = await ask({ kind: 'next' }); batch; batch = await ask({ kind: 'next' })) {
      batches.push(batch);
    }
    expect(batches.map((batch) => batch.length)).toEqual([2_000, 2_000, 100]);
    const numbers = batches.flat().map(({ project_id }: { project_id: string }) => project_id);
    expect(new Set(numbers).size).toBe(4_100);
    expect(numbers[0]).toBe('101000001');
    expect(numbers.at(-1)).toBe('101004100');
    expect(await ask({ kind: 'next' })).toBeNull();
    expect(await ask(CORDIS_LOADED)).toMatchObject({ revision: 2 });
  });

  it('that is stopped lets go of its copy, and the next read sees the new one', async () => {
    await loadHorizon(2_001);
    expect(await ask(rowsAt(1))).toHaveLength(2_000);
    (await connection()).exec('UPDATE loaded SET revision = 2');
    expect(await ask({ kind: 'stop' })).toBeNull();
    expect(await ask({ kind: 'stop' })).toBeNull();
    expect(await ask({ kind: 'next' })).toBeNull();
    expect(await ask(CORDIS_LOADED)).toMatchObject({ revision: 2 });
  });

  it('refuses keys of another revision before the first batch, and can be followed by a read', async () => {
    await loadHorizon(1);
    await expect(ask(rowsAt(2))).rejects.toMatchObject({
      code: JsonRpcErrorCode.Conflict,
      data: { reason: 'mirror_changed' },
    });
    expect(await ask({ kind: 'stop' })).toBeNull();
    expect(await ask(CORDIS_LOADED)).toMatchObject({ revision: 1 });
  });
});
