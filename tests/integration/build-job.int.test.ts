/**
 * @fileoverview Tests for the compiled build job in a process of its own and in a thread: what it
 * inherits, the lock it holds, and what is left when it, or the server that started it, is gone.
 *
 * Runs the compiled server. `bun run rebuild` compiles it.
 * @module tests/integration/build-job.int.test
 */

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { acquireBuildLock, isBuildLockHeld } from '@/services/mirror/build-lock.js';
import { type BuildRunner, createBuildRunner } from '@/services/mirror/build-runner.js';
import { type MirrorPaths, mirrorPaths } from '@/services/mirror/paths.js';
import { compiled } from '../helpers/compiled.js';
import { deliverableBundle } from '../helpers/cordis-bundle.js';
import { type RecordedLog, recordedLog, rowsOf, stateOf } from '../helpers/mirror.js';
import { type SourceServer, startSourceServer } from '../helpers/source-server.js';
import { zipOf } from '../helpers/zip-file.js';

/** Starts the thread of a job at an entry file that keeps it from the hosts of the sources. */
vi.mock('node:worker_threads', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:worker_threads')>();
  class RedirectedWorker extends actual.Worker {
    constructor(_file: string | URL, options?: import('node:worker_threads').WorkerOptions) {
      super(new URL('../fixtures/redirected-job.ts', import.meta.url), options);
    }
  }
  return { ...actual, Worker: RedirectedWorker };
});

const MONDAY = 'Mon, 14 Dec 2026 16:56:42 GMT';
const DATASET = 'deliverables:HORIZON';
const FILE = 'cordis-HORIZONprojectDeliverables-csv.zip';
const PLANS = zipOf(
  deliverableBundle([
    { projectID: '101000001', description: 'Plan A' },
    { projectID: '101000001', description: 'Plan B' },
  ]),
);

const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));

let compiledRunner: string;
let jobFile: string;
let paths: MirrorPaths;
let source: SourceServer;
let log: RecordedLog;

beforeAll(() => {
  compiledRunner = pathToFileURL(compiled('services/mirror/build-runner.js')).href;
  jobFile = pathToFileURL(compiled('jobs/build-dataset.js')).href;
});

beforeEach(async () => {
  const directory = realpathSync(mkdtempSync(path.join(tmpdir(), 'job-')));
  const { execArgv } = process;
  const cwd = process.cwd();
  onTestFinished(() => {
    process.chdir(cwd);
    process.execArgv = execArgv;
    vi.unstubAllEnvs();
    rmSync(directory, { recursive: true, force: true });
  });
  // A job gets the options of this process, which is how the redirect gets into it.
  process.execArgv = [...execArgv, '--import', pathToFileURL(fixture('redirect-fetch.ts')).href];
  // Whatever goes wrong, no job writes to the copy of whoever runs the tests.
  for (const name of ['HOME', 'LOCALAPPDATA', 'XDG_CACHE_HOME']) vi.stubEnv(name, directory);
  process.chdir(directory);
  paths = mirrorPaths(path.join(directory, 'mirror'));
  vi.stubEnv('EURESEARCH_MIRROR_DIR', paths.root);
  source = await startSourceServer();
  log = recordedLog();
});

const serve = (silentAfter?: number) =>
  source.files.set(`cordis.europa.eu/data/${FILE}`, {
    content: PLANS,
    modified: MONDAY,
    ...(silentAfter !== undefined && { silentAfter }),
  });

/** The runner of the compiled server, whose jobs are ended with the test. */
async function runnerOfServer(): Promise<BuildRunner> {
  const { createBuildRunner: create } = await import(compiledRunner);
  const runner: BuildRunner = create({ log });
  onTestFinished(() => runner.stop());
  return runner;
}

/** Waits for something another process does. */
const eventually = (check: () => void | Promise<void>) =>
  vi.waitFor(check, { interval: 20, timeout: 25_000 });

/** Waits until the first bytes of the file are on disk, after which the source is silent. */
const partialOf = (bytes: number) =>
  eventually(() => expect(statSync(path.join(paths.downloads, `${FILE}.part`)).size).toBe(bytes));

const titles = () => rowsOf(paths.cordis, 'SELECT title FROM doc ORDER BY pk');

const isRunning = (pid: number): boolean => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

describe('a build job in a process', () => {
  it('loads a dataset, and has no OpenAIRE credentials even where a `.env` file holds them', async () => {
    serve();
    // The directory of the copy comes from the same file, which proves that the job has read it.
    vi.stubEnv('EURESEARCH_MIRROR_DIR', undefined);
    for (const name of ['OPENAIRE_CLIENT_ID', 'OPENAIRE_CLIENT_SECRET'])
      vi.stubEnv(name, undefined);
    writeFileSync(
      '.env',
      `EURESEARCH_MIRROR_DIR=${paths.root}\nOPENAIRE_CLIENT_ID=id-value\nOPENAIRE_CLIENT_SECRET=secret-value\n`,
    );
    const runner = await runnerOfServer();
    expect(await runner.run(DATASET)).toBe('finished');
    expect(await titles()).toEqual([{ title: 'Plan A' }, { title: 'Plan B' }]);
    expect(source.requests).toMatchObject([{ credentials: ['', ''], status: 200 }]);
    expect(source.requests[0]?.pid).not.toBe(process.pid);
    expect(log.records).toMatchObject([
      { level: 'info', message: 'Loaded a dataset.', data: { dataset: DATASET, rows: 2 } },
    ]);
    expect(readdirSync(paths.downloads)).toEqual([]);
  });

  it('gives a sign of life at its start', async () => {
    serve(100);
    const job = spawn(process.execPath, [...process.execArgv, fileURLToPath(jobFile), DATASET], {
      stdio: ['pipe', 'ignore', 'pipe'],
    });
    onTestFinished(() => {
      job.kill('SIGKILL');
    });
    const [first] = await once(createInterface({ input: job.stderr }), 'line');
    expect(JSON.parse(first)).toEqual({ alive: true });
  });

  it('holds the lock until it is killed, and the next one goes on where the download ended', async () => {
    serve(100);
    const runner = await runnerOfServer();
    const run = runner.run(DATASET);
    await partialOf(100);
    expect(await isBuildLockHeld(paths.buildLock)).toBe(true);
    const other = createBuildRunnerOf(compiledRunner);
    expect(await (await other).run('reports:HORIZON')).toBe('lock_busy');
    expect(await stateOf(paths, 'reports:HORIZON')).toBeUndefined();

    process.kill(source.requests[0]?.pid ?? 0, 'SIGKILL');
    expect(await run).toBe('failed');
    expect(await isBuildLockHeld(paths.buildLock)).toBe(false);
    expect(await stateOf(paths, DATASET)).toMatchObject({ state: 'running', step: 'download' });
    expect(log.records).toMatchObject([
      { level: 'warning', data: { dataset: DATASET, code: null, signal: 'SIGKILL' } },
    ]);

    serve();
    expect(await runner.run(DATASET)).toBe('finished');
    expect(source.requests[1]).toMatchObject({ range: 'bytes=100-', status: 206 });
    expect(await titles()).toHaveLength(2);
    expect(await stateOf(paths, DATASET)).toMatchObject({ state: 'done' });
  });

  it('ends when it is asked to, and leaves no failure behind', async () => {
    serve(100);
    const runner = await runnerOfServer();
    const run = runner.run(DATASET);
    await partialOf(100);
    await runner.stop();
    expect(await run).toBe('failed');
    expect(isRunning(source.requests[0]?.pid ?? 0)).toBe(false);
    expect(await stateOf(paths, DATASET)).toMatchObject({ attempts: 0, failure: null });
    expect(log.records).toEqual([
      {
        level: 'info',
        message: 'Stopped a build.',
        data: { dataset: DATASET, step: 'download' },
      },
    ]);
  });

  it('ends with the server that started it, however that ends', async () => {
    serve(100);
    const parent = spawn(
      process.execPath,
      [...process.execArgv, fixture('job-parent.ts'), compiledRunner, DATASET],
      { stdio: 'ignore' },
    );
    onTestFinished(() => {
      parent.kill('SIGKILL');
    });
    await partialOf(100);
    const [request] = source.requests;
    expect(request?.pid).not.toBe(parent.pid);
    parent.kill('SIGKILL');
    await request?.gone;
    await eventually(() => expect(isRunning(request?.pid ?? 0)).toBe(false));
    const lock = await acquireBuildLock(paths.buildLock);
    expect(lock).not.toBeNull();
    lock?.release();
  });

  it('says what went wrong through its exit code, its log, and the state', async () => {
    source.files.set(`cordis.europa.eu/data/${FILE}`, {
      content: Buffer.from('This is no archive.'),
      modified: MONDAY,
    });
    const runner = await runnerOfServer();
    expect(await runner.run(DATASET)).toBe('failed');
    expect(await stateOf(paths, DATASET)).toMatchObject({
      state: 'failed',
      failure: { step: 'read', code: 'corrupt_download' },
    });
    expect(log.records).toMatchObject([
      { level: 'error', message: 'A build failed.', data: { code: 'corrupt_download' } },
    ]);
  });
});

/** A second runner, as another server on the same directory has. */
async function createBuildRunnerOf(file: string): Promise<BuildRunner> {
  const { createBuildRunner: create } = await import(file);
  return create({ log: recordedLog() });
}

describe('a build job in a thread, as inside an Electron app', () => {
  let runner: BuildRunner;

  beforeEach(() => {
    const { versions } = process;
    Object.defineProperty(process, 'versions', { value: { ...versions, electron: '39.0.0' } });
    vi.stubEnv('TEST_JOB', jobFile);
    vi.stubEnv('OPENAIRE_CLIENT_ID', 'id-value');
    vi.stubEnv('OPENAIRE_CLIENT_SECRET', 'secret-value');
    runner = createBuildRunner({ log });
    onTestFinished(async () => {
      await runner.stop();
      Object.defineProperty(process, 'versions', { value: versions });
    });
  });

  it('loads a dataset without a process, and without the credentials', async () => {
    serve();
    expect(await runner.run(DATASET)).toBe('finished');
    expect(await titles()).toEqual([{ title: 'Plan A' }, { title: 'Plan B' }]);
    expect(source.requests).toMatchObject([
      { credentials: ['', ''], pid: process.pid, status: 200 },
    ]);
    expect(log.records).toMatchObject([
      { level: 'info', message: 'Loaded a dataset.', data: { dataset: DATASET, rows: 2 } },
    ]);
  });

  it('holds the lock against its own process, and ends when it is asked to', async () => {
    serve(100);
    const run = runner.run(DATASET);
    await partialOf(100);
    expect(await isBuildLockHeld(paths.buildLock)).toBe(true);
    await runner.stop();
    expect(await run).toBe('failed');
    expect(await isBuildLockHeld(paths.buildLock)).toBe(false);
    expect(await stateOf(paths, DATASET)).toMatchObject({ attempts: 0, failure: null });
  });
});
