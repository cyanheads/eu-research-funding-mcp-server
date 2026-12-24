/**
 * @fileoverview Runs the build job away from the serving thread: in a child process that ends with
 * this one, or in a worker thread when the host is an Electron app.
 * @module services/mirror/build-runner
 */

import { spawn } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import {
  EXIT_CODES,
  JobLogRecord,
  type JobMessage,
  type JobWorkerData,
  STOP_MESSAGE,
} from './build-job.js';
import type { BuildLog, DatasetId } from './types.js';

/** How a build ended. `lock_busy` means that another process is building in the same directory. */
export type BuildExit = 'failed' | 'finished' | 'lock_busy';

export interface BuildRunner {
  /**
   * Builds one dataset and resolves when the job has ended, however it ended. The job marks a
   * finished dataset as done in `state.sqlite` and writes the cause of a failure there, unless it
   * died before it could. One job runs at a time, and a call during another job throws.
   */
  run(dataset: DatasetId): Promise<BuildExit>;
  /** Asks the running job to stop, ends it by force after 5 seconds, and resolves once it is gone. */
  stop(): Promise<void>;
}

export interface BuildRunnerOptions {
  /** Receives the job's log lines. */
  readonly log: BuildLog;
}

/** How long a job has to end by itself once it is asked to. */
const STOP_GRACE_MS = 5_000;

/** How long it has after that before it is killed. */
const TERMINATE_GRACE_MS = 1_000;

interface Job {
  askToStop(): void;
  /** Resolves when nothing of the job is left. */
  readonly ended: Promise<BuildExit>;
  kill(): void;
  terminate(): void;
}

/** The job's entry file: compiled beside this file's own output, or its source when that runs. */
const JOB_FILE = fileURLToPath(
  new URL(`../../jobs/build-dataset${path.extname(import.meta.url)}`, import.meta.url),
);

/**
 * The environment of a job, without the OpenAIRE credentials. They are blank instead of absent, since
 * the job reads `.env` too, and only a variable that exists is not filled from there.
 */
function jobEnvironment(): NodeJS.ProcessEnv {
  return { ...process.env, OPENAIRE_CLIENT_ID: '', OPENAIRE_CLIENT_SECRET: '' };
}

/** Passes a line of the job's stderr on. One that is no log record comes from the runtime itself. */
function relayLine(line: string, log: BuildLog): void {
  let content: unknown;
  try {
    content = JSON.parse(line);
  } catch {
    content = null;
  }
  const record = JobLogRecord.safeParse(content).data;
  if (record) log[record.level](record.message, record.data);
  else if (line.trim()) log.warning('The build job wrote to stderr.', { line });
}

function startProcess(dataset: DatasetId, log: BuildLog): Job {
  const child = spawn(process.execPath, [...process.execArgv, JOB_FILE, dataset], {
    env: jobEnvironment(),
    stdio: ['pipe', 'ignore', 'pipe'],
    windowsHide: true,
  });
  // The pipe breaks when the job ends first.
  child.stdin.on('error', () => {});
  createInterface({ input: child.stderr }).on('line', (line) => relayLine(line, log));

  let isStopping = false;

  const { promise: ended, resolve } = Promise.withResolvers<BuildExit>();
  child.on('error', (error) => {
    if (child.pid !== undefined) return;
    log.error('The build job could not be started.', { dataset, problem: error.message });
    resolve('failed');
  });
  child.on('close', (code, signal) => {
    if (code === EXIT_CODES.finished) resolve('finished');
    else if (code === EXIT_CODES.lock_busy) resolve('lock_busy');
    else {
      if (code !== EXIT_CODES.failed && !isStopping) {
        log.warning('The build job ended without a result.', { dataset, code, signal });
      }
      resolve('failed');
    }
  });
  return {
    ended,
    askToStop() {
      isStopping = true;
      child.stdin.end();
    },
    terminate: () => child.kill('SIGTERM'),
    kill: () => child.kill('SIGKILL'),
  };
}

function startWorker(dataset: DatasetId, log: BuildLog): Job {
  const workerData: JobWorkerData = { job: 'build-dataset', dataset };
  const worker = new Worker(JOB_FILE, { env: jobEnvironment(), workerData });
  // `ended` waits for the thread's exit, however it comes about.
  const terminate = () => {
    void worker.terminate();
  };
  let exit: BuildExit | undefined;

  const { promise: ended, resolve } = Promise.withResolvers<BuildExit>();
  worker.on('message', (message: JobMessage) => {
    if ('log' in message) {
      const { data, level, message: text } = message.log;
      log[level](text, data);
      return;
    }
    exit = message.exit;
    terminate();
  });
  worker.on('error', (error) => {
    log.error('The build job stopped on an error.', { dataset, problem: String(error) });
  });
  worker.on('exit', () => resolve(exit ?? 'failed'));
  return { ended, askToStop: () => worker.postMessage(STOP_MESSAGE), terminate, kill: terminate };
}

async function endsWithin(job: Job, limitMs: number): Promise<boolean> {
  const timer = new AbortController();
  try {
    return await Promise.race([
      job.ended.then(() => true),
      delay(limitMs, false, { signal: timer.signal }),
    ]);
  } finally {
    timer.abort();
  }
}

/** Creates a runner. It starts nothing until `run()`. */
export function createBuildRunner({ log }: BuildRunnerOptions): BuildRunner {
  let job: Job | undefined;
  return {
    run(dataset) {
      if (job) throw new Error('A build job is already running.');
      // The executable of an Electron app is the app itself, so nothing is started from it.
      const started = process.versions.electron
        ? startWorker(dataset, log)
        : startProcess(dataset, log);
      job = started;
      return started.ended.finally(() => {
        job = undefined;
      });
    },

    async stop() {
      if (!job) return;
      const running = job;
      running.askToStop();
      if (await endsWithin(running, STOP_GRACE_MS)) return;
      running.terminate();
      if (await endsWithin(running, TERMINATE_GRACE_MS)) return;
      running.kill();
      await running.ended;
    },
  };
}
