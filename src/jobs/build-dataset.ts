/**
 * @fileoverview Builds one dataset of the local copy: checks its source, downloads it, and loads it
 * in one transaction. Runs as its own process, or as a worker thread inside an Electron app.
 * @module jobs/build-dataset
 */

import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { isMainThread, type MessagePort, parentPort, workerData } from 'node:worker_threads';
import { McpError, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { openSqliteHandle, type SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { requestContextService } from '@cyanheads/mcp-ts-core/utils';
import { getServerConfig } from '@/config/server-config.js';
import { loadCallDetails } from '@/services/calls/load-call-details.js';
import { createPortalClient } from '@/services/calls/portal-client.js';
import { loadProjectCalls, readProjectCalls } from '@/services/calls/project-calls.js';
import { describeFailure } from '@/services/mirror/build-failure.js';
import {
  EXIT_CODES,
  giveSignsOfLife,
  type JobLogRecord,
  type JobMessage,
  type JobWorkerData,
  relayingLog,
  type SignOfLife,
  STOP_MESSAGE,
} from '@/services/mirror/build-job.js';
import { acquireBuildLock, type BuildLock } from '@/services/mirror/build-lock.js';
import type { BuildExit } from '@/services/mirror/build-runner.js';
import { loadDownload } from '@/services/mirror/dataset-loaders.js';
import { downloadSource, removeDownload } from '@/services/mirror/download.js';
import { removeOldVersions } from '@/services/mirror/mirror-directory.js';
import { type MirrorPaths, mirrorPaths } from '@/services/mirror/paths.js';
import { type Dataset, findDataset } from '@/services/mirror/programmes.js';
import { CALLS_DDL, CORDIS_DDL, fileRevision, hasLoadedTable } from '@/services/mirror/schema.js';
import { withStateStore } from '@/services/mirror/state-store.js';
import type {
  BuildLog,
  BuildStep,
  DatasetId,
  LoadResult,
  MirrorFile,
  SourceVersion,
} from '@/services/mirror/types.js';

const DDL = { calls: CALLS_DDL, cordis: CORDIS_DDL } as const satisfies Record<MirrorFile, string>;

/** `call_details` compares every topic with a validator of its own, so the dataset has none. */
const NO_VERSION: SourceVersion = { etag: null, last_modified: null };

/** How long a job process may take to end once its parent is gone. */
const EXIT_GRACE_MS = 5_000;

export interface BuildContext {
  readonly log: BuildLog;
  readonly signal: AbortSignal;
}

/** One build: what it works on, and the step it is at. */
interface Build extends BuildContext {
  readonly dataset: Dataset;
  readonly paths: MirrorPaths;
  /** Records the step for this and other processes, and for the failure if there is one. */
  setStep(step: BuildStep): Promise<void>;
}

// --- The data file ---

async function withDataFile<T>(
  { dataset, paths }: Build,
  use: (db: SqliteHandle) => Promise<T> | T,
): Promise<T> {
  const db = await openSqliteHandle(paths[dataset.file]);
  try {
    return await use(db);
  } finally {
    db.close();
  }
}

/** Validators of the copy of a dataset, or null when it has none. Creates no file. */
async function loadedVersion(build: Build, id: DatasetId): Promise<SourceVersion | null> {
  const { dataset, paths } = build;
  if (!existsSync(paths[dataset.file])) return null;
  return await withDataFile(build, (db) => {
    if (!hasLoadedTable(db)) return null;
    const row = db
      .prepare<SourceVersion>(
        'SELECT source_etag AS etag, source_last_modified AS last_modified FROM loaded WHERE dataset = ?',
      )
      .get(id);
    return row ?? null;
  });
}

/** Writes the dataset's `loaded` row. Runs in a transaction. */
function recordLoaded(
  db: SqliteHandle,
  { id }: Dataset,
  { etag, last_modified }: SourceVersion,
  rows: number,
): void {
  db.prepare(`
    INSERT OR REPLACE INTO loaded (
      dataset, source_last_modified, source_etag, loaded_at, rows, revision
    ) VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, last_modified, etag, new Date().toISOString(), rows, fileRevision(db) + 1);
}

/** Empties the write-ahead log. SQLite only does so by itself once no other connection is open. */
function emptyLog(db: SqliteHandle): void {
  db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
}

/** Gives the query planner its statistics and empties the write-ahead log. */
function tidy(db: SqliteHandle): void {
  db.exec('PRAGMA analysis_limit = 1000; ANALYZE;');
  emptyLog(db);
}

// --- Steps ---

/**
 * Replaces the dataset's rows with those of the file. Readers see the old ones until it commits. A
 * load that fails gives back the space of what it wrote, which on a full disk is what filled it.
 */
async function replaceDataset(
  build: Build,
  version: SourceVersion,
  load: (db: SqliteHandle) => LoadResult,
): Promise<number> {
  const { dataset, setStep, signal } = build;
  await setStep('load');
  signal.throwIfAborted();
  return withDataFile(build, (db) => {
    let rows: number;
    try {
      rows = db.transaction(() => {
        db.exec(DDL[dataset.file]);
        const result = load(db);
        recordLoaded(db, dataset, version, result.rows);
        return result.rows;
      }, 'immediate');
    } catch (error) {
      emptyLog(db);
      throw error;
    }
    tidy(db);
    return rows;
  });
}

/** Builds a dataset that is one file. Null when its source has not changed. */
async function buildFromFile(build: Build): Promise<number | null> {
  const { dataset, paths, setStep, signal } = build;
  const directory = paths.downloads;
  const download = await downloadSource({
    dataset,
    directory,
    loaded: await loadedVersion(build, dataset.id),
    onTransfer: () => setStep('download'),
    signal,
  });
  if (!download) return null;
  const rows = await replaceDataset(build, download.version, (db) =>
    loadDownload(db, dataset, download.path),
  );
  await setStep('remove');
  await removeDownload(dataset, directory);
  return rows;
}

/** Brings the details of the open and upcoming topics up to date. */
async function buildCallDetails(build: Build): Promise<number> {
  const { dataset, log, setStep, signal } = build;
  if (!(await loadedVersion(build, 'calls'))) {
    throw serviceUnavailable('The call list, which names the topics to read, is not loaded.', {
      reason: 'calls_not_loaded',
    });
  }
  await setStep('download');
  return withDataFile(build, async (db) => {
    const { rows } = await loadCallDetails(db, { log, portal: createPortalClient(), signal });
    await setStep('load');
    db.transaction(() => recordLoaded(db, dataset, NO_VERSION, rows), 'immediate');
    tidy(db);
    return rows;
  });
}

/** Unlike a topic file, Search API pages have no validators. Read a complete set every day. */
async function buildProjectCalls(build: Build): Promise<number> {
  await build.setStep('download');
  const calls = await readProjectCalls({
    context: requestContextService.createRequestContext({ operation: 'loadProjectCalls' }),
    signal: build.signal,
    deadlineAt: Date.now() + 5 * 60_000,
  });
  return replaceDataset(build, NO_VERSION, (db) => loadProjectCalls(db, calls));
}

// --- Failures ---

function reasonOf(error: unknown): unknown {
  return error instanceof McpError ? error.data?.reason : undefined;
}

/** What the log says about an error. It can name files, so nothing else gets it. */
function detailsOf(error: unknown): Record<string, unknown> {
  if (!(error instanceof McpError)) return { problem: inspect(error) };
  return {
    problem: error.message,
    ...(error.cause !== undefined && { cause: String(error.cause) }),
  };
}

/** Runs the steps and records how they went. The caller holds the build lock. */
async function runSteps(
  dataset: Dataset,
  paths: MirrorPaths,
  { log, signal }: BuildContext,
): Promise<BuildExit> {
  const { id } = dataset;
  const startedAt = Date.now();
  let step = 'check' as BuildStep;
  const setStep = async (next: BuildStep) => {
    step = next;
    await withStateStore(paths.state, (state) => state.setStep(id, next));
  };
  try {
    await setStep('check');
    const build: Build = { dataset, log, paths, setStep, signal };
    const rows =
      dataset.kind === 'call_details'
        ? await buildCallDetails(build)
        : dataset.kind === 'project_calls'
          ? await buildProjectCalls(build)
          : await buildFromFile(build);
    if (rows !== null) await removeOldVersions(paths, log);
    await withStateStore(paths.state, (state) => state.finish(id));
    const facts = { dataset: id, duration_ms: Date.now() - startedAt };
    if (rows === null) log.info('The source of a dataset has not changed.', facts);
    else log.info('Loaded a dataset.', { ...facts, rows });
    return 'finished';
  } catch (error) {
    if (signal.aborted) {
      log.info('Stopped a build.', { dataset: id, step });
      return 'failed';
    }
    const reason = reasonOf(error);
    if (reason === 'corrupt_download') await removeDownload(dataset, paths.downloads);
    // A loader reads the file and writes its rows in one go, and its reason tells which one failed.
    const isFileAtFault = reason === 'corrupt_download' || reason === 'unexpected_format';
    const failedStep = step === 'load' && isFileAtFault ? 'read' : step;
    const { code, message } = describeFailure(error);
    log.error('A build failed.', { dataset: id, step: failedStep, code, ...detailsOf(error) });
    await withStateStore(paths.state, (state) =>
      state.recordFailure(id, failedStep, code, message),
    );
    return 'failed';
  }
}

/**
 * Builds one dataset in the configured mirror directory. A failure is recorded in `state.sqlite`,
 * logged, and returned as `failed`; it does not reject. A build that the signal stops also returns
 * `failed` and records nothing, so its dataset is still wanted.
 */
export async function buildDataset(id: DatasetId, context: BuildContext): Promise<BuildExit> {
  let lock: BuildLock | null = null;
  try {
    const dataset = findDataset(id);
    if (!dataset) throw new Error(`There is no dataset ${id}.`);
    const paths = mirrorPaths(getServerConfig().mirrorDir);
    lock = await acquireBuildLock(paths.buildLock);
    return lock ? await runSteps(dataset, paths, context) : 'lock_busy';
  } catch (error) {
    context.log.error('A build failed, and its cause could not be recorded.', {
      dataset: id,
      ...detailsOf(error),
    });
    return 'failed';
  } finally {
    lock?.release();
  }
}

// --- As a process or a worker thread ---

/** Whether this file is what the process was started with, and not an import of something else. */
function isEntryFile(): boolean {
  const entry = process.argv[1];
  return (
    entry !== undefined &&
    existsSync(entry) &&
    realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))
  );
}

/**
 * Builds the dataset named by the first argument and ends the process with the matching exit code.
 * The parent holds the other end of stdin, which closes however the parent ends. A load that is
 * running then is finished first, since nothing interrupts it.
 */
async function runAsProcess(): Promise<never> {
  const stopping = new AbortController();
  const stop = () => {
    stopping.abort();
    setTimeout(() => process.exit(EXIT_CODES.failed), EXIT_GRACE_MS).unref();
  };
  process.stdin.once('end', stop).once('error', stop).resume();
  // Without a parent nobody reads the log.
  process.stderr.on('error', () => {});

  const send = (line: JobLogRecord | SignOfLife) =>
    process.stderr.write(`${JSON.stringify(line)}\n`);
  giveSignsOfLife(send);
  const exit = await buildDataset(process.argv[2] as DatasetId, {
    log: relayingLog(send),
    signal: stopping.signal,
  });
  await new Promise((resolve) => process.stderr.write('', resolve));
  process.exit(EXIT_CODES[exit]);
}

function isJobData(data: unknown): data is JobWorkerData {
  return typeof data === 'object' && data !== null && 'job' in data && data.job === 'build-dataset';
}

/** Builds the dataset named in `workerData`. The server ends the thread after the last message. */
async function runAsWorker(server: MessagePort, dataset: DatasetId): Promise<void> {
  const send = (message: JobMessage) => server.postMessage(message);
  const stopping = new AbortController();
  server.on('message', (message) => {
    if (message === STOP_MESSAGE) stopping.abort();
  });
  giveSignsOfLife(send);
  const exit = await buildDataset(dataset, {
    log: relayingLog((log) => send({ log })),
    signal: stopping.signal,
  });
  send({ exit });
}

if (isMainThread) {
  if (isEntryFile()) await runAsProcess();
} else if (parentPort && isJobData(workerData)) {
  await runAsWorker(parentPort, workerData.dataset);
}
