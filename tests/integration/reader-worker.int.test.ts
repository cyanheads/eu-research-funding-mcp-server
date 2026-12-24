/**
 * @fileoverview Tests for reads in the compiled worker threads, over the same pool that the server
 * uses.
 *
 * Runs the compiled server. `bun run rebuild` compiles it.
 * @module tests/integration/reader-worker.int.test
 */

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { beforeAll, beforeEach, expect, it, onTestFinished } from 'vitest';
import { loadProjects } from '@/services/cordis/load-projects.js';
import type { MirrorPaths } from '@/services/mirror/paths.js';
import type { ReaderPool } from '@/services/mirror/read-ops.js';
import { CORDIS_DDL } from '@/services/mirror/schema.js';
import { wholeProgrammes } from '../helpers/cohort.js';
import { compiled } from '../helpers/compiled.js';
import { projectBundle } from '../helpers/cordis-bundle.js';
import { putCopy, tempMirror, withFile } from '../helpers/mirror.js';
import { zipOf } from '../helpers/zip-file.js';

let poolFile: string;
let paths: MirrorPaths;

beforeAll(() => {
  poolFile = pathToFileURL(compiled('services/mirror/reader-pool.js')).href;
});

beforeEach(() => {
  paths = tempMirror();
});

const patient = new AbortController().signal;

async function poolOf(workers: number): Promise<ReaderPool> {
  const { createReaderPool } = await import(poolFile);
  const pool: ReaderPool = createReaderPool({ paths, workers });
  onTestFinished(() => pool.close());
  return pool;
}

/** Loads this many projects of Horizon Europe. */
async function load(count: number): Promise<void> {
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

const identify = (pool: ReaderPool, id: string) =>
  pool.read('cordis.identifyProjects', { projects: [id] }, patient);

it('answers from a file that is loaded after its workers have started', async () => {
  const pool = await poolOf(1);
  expect(await pool.read('cordis.loaded', {}, patient)).toEqual({ datasets: [], revision: 0 });
  await expect(identify(pool, '101000001')).rejects.toMatchObject({
    code: JsonRpcErrorCode.ServiceUnavailable,
    data: { reason: 'mirror_building' },
  });
  await load(1);
  expect(await identify(pool, '101000001')).toMatchObject({
    projects: [{ requested: '101000001', project: { id: '101000001' } }],
    revision: 1,
  });
});

it('answers many reads over three workers, each with its own answer', async () => {
  await load(30);
  const pool = await poolOf(3);
  const wanted = Array.from({ length: 30 }, (_, index) => String(101000001 + index));
  const answers = await Promise.all(wanted.map((id) => identify(pool, id)));
  expect(answers.map(({ projects }) => projects[0]?.project?.id)).toEqual(wanted);
});

it('sends rows in batches, and lets a caller leave early', async () => {
  await load(2_500);
  const pool = await poolOf(1);
  const cohort = wholeProgrammes(1, 'HORIZON');
  const sizes: number[] = [];
  for await (const rows of pool.readRows('cordis.projectRows', { cohort }, patient)) {
    sizes.push(rows.length);
  }
  expect(sizes).toEqual([2_000, 500]);
  for await (const _ of pool.readRows('cordis.projectRows', { cohort }, patient)) break;
  expect((await identify(pool, '101000001')).revision).toBe(1);
});

it('rejects with the error that the read threw, its reason included', async () => {
  await load(1);
  const pool = await poolOf(1);
  const cohort = wholeProgrammes(7, 'HORIZON');
  const rows = pool.readRows('cordis.projectRows', { cohort }, patient);
  await expect(rows[Symbol.asyncIterator]().next()).rejects.toMatchObject({
    name: 'McpError',
    code: JsonRpcErrorCode.Conflict,
    data: { reason: 'mirror_changed' },
  });
  await withFile(paths.cordis, (db) => db.exec('DROP TABLE project'));
  await expect(identify(pool, '101000001')).rejects.toMatchObject({
    code: JsonRpcErrorCode.DatabaseError,
    message: 'The local copy could not be read.',
  });
});

it('ends its workers when it is closed', async () => {
  await load(1);
  const pool = await poolOf(2);
  const reads = Promise.allSettled([identify(pool, '1'), identify(pool, '2'), identify(pool, '3')]);
  await pool.close();
  for (const read of await reads) expect(read.status).toBe('rejected');
  await expect(identify(pool, '1')).rejects.toThrow('The server is shutting down.');
});
