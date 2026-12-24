/**
 * @fileoverview Builds what `state.sqlite` says is wanted, one dataset after the other. Every server
 * on a mirror directory works through the same rows, and the build lock keeps them from building at
 * the same time.
 * @module services/mirror/build-queue
 */

import { isBuildLockHeld } from './build-lock.js';
import { BUSY_LIMIT_MINUTES, type BuildRunner } from './build-runner.js';
import type { MirrorPaths } from './paths.js';
import { type BuildRecord, withStateStore } from './state-store.js';
import type { BuildLog, DatasetId } from './types.js';

/** Wait before looking again while another process builds. */
const LOCK_RECHECK_MS = 5_000;

/** Wait after an error of the queue itself, such as a state file that cannot be written. */
const PAUSE_AFTER_ERROR_MS = 60_000;

export interface BuildQueue {
  /**
   * Builds these before others that are due, until the returned function is called. For datasets
   * that a caller waits for.
   */
  prefer(datasets: readonly DatasetId[]): () => void;
  /** What is known about each dataset that was ever requested, in load order. */
  records(): Promise<BuildRecord[]>;
  /** Queues datasets and starts building. */
  request(datasets: readonly DatasetId[]): Promise<void>;
  /** Builds what is due, unless that is going on already. */
  start(): void;
  /** Ends the running build and starts no other. */
  stop(): Promise<void>;
}

export interface BuildQueueOptions {
  readonly log: BuildLog;
  readonly paths: MirrorPaths;
  readonly runner: BuildRunner;
}

/** Whether a failed dataset has to wait for its next attempt. */
export function isWaitingForRetry({ failure }: BuildRecord): boolean {
  return failure !== null && Date.parse(failure.next_attempt_at) > Date.now();
}

/** Creates a queue. It reads and builds nothing until `request()` or `start()`. */
export function createBuildQueue({ log, paths, runner }: BuildQueueOptions): BuildQueue {
  const preferred = new Set<readonly DatasetId[]>();
  /** Set while the queue is at work. */
  let working: Promise<void> | undefined;
  /** Something may be due that the running pass has not seen. */
  let isLookNeeded = false;
  let isStopped = false;
  let timer: NodeJS.Timeout | undefined;

  function start(): void {
    if (isStopped) return;
    isLookNeeded = true;
    working ??= work();
  }

  function startIn(waitMs: number): void {
    clearTimeout(timer);
    if (isStopped) return;
    timer = setTimeout(start, waitMs);
    timer.unref();
  }

  async function work(): Promise<void> {
    while (isLookNeeded && !isStopped) {
      isLookNeeded = false;
      try {
        await buildWhatIsDue();
      } catch (error) {
        log.error('The build queue failed.', { problem: String(error) });
        startIn(PAUSE_AFTER_ERROR_MS);
      }
    }
    working = undefined;
  }

  async function buildWhatIsDue(): Promise<void> {
    while (!isStopped) {
      const dataset = await nextDataset();
      if (dataset === null || isStopped) return;
      const exit = await runner.run(dataset);
      if (isStopped) return;
      if (exit === 'lock_busy') return startIn(LOCK_RECHECK_MS);
      if (exit !== 'finished') await recordDeath(dataset, exit);
    }
  }

  /** The dataset to build now. Null when there is none, after setting a timer for the next look. */
  async function nextDataset(): Promise<DatasetId | null> {
    const wanted = (await records()).filter(({ state }) => state !== 'done');
    // A row in state `running` belongs to the holder of the lock, or to a build that died.
    const due = wanted.filter((record) => !isWaitingForRetry(record)).map(({ dataset }) => dataset);
    const [first] = due;
    if (first === undefined) {
      const attempts = wanted.flatMap(({ failure }) => failure?.next_attempt_at ?? []).sort();
      if (attempts[0]) startIn(Math.max(Date.parse(attempts[0]) - Date.now(), 0));
      return null;
    }
    if (await isBuildLockHeld(paths.buildLock)) {
      startIn(LOCK_RECHECK_MS);
      return null;
    }
    const awaited = new Set([...preferred].flat());
    return due.find((dataset) => awaited.has(dataset)) ?? first;
  }

  /**
   * Records the failure of a job that ended without a last word of its own, as one that was ended
   * by force does. A job that crashed after it wrote that the dataset is done has not failed.
   */
  async function recordDeath(dataset: DatasetId, exit: 'failed' | 'overdue'): Promise<void> {
    await withStateStore(paths.state, (state) => {
      const record = state.records().find((entry) => entry.dataset === dataset);
      if (record && (record.state === 'done' || isWaitingForRetry(record))) return;
      const step = record?.step ?? 'check';
      if (exit === 'overdue') {
        const message = `The build was ended at the step "${step}", after ${BUSY_LIMIT_MINUTES} minutes without progress.`;
        state.recordFailure(dataset, step, 'build_overdue', message);
        return;
      }
      const message = `The build process ended without a result at the step "${step}".`;
      state.recordFailure(dataset, step, 'build_ended', message);
    });
  }

  function records(): Promise<BuildRecord[]> {
    return withStateStore(paths.state, (state) => state.records());
  }

  return {
    records,
    start,

    prefer(datasets) {
      const entry = [...datasets];
      preferred.add(entry);
      return () => {
        preferred.delete(entry);
      };
    },

    async request(datasets) {
      await withStateStore(paths.state, (state) => state.request(datasets));
      start();
    },

    async stop() {
      isStopped = true;
      clearTimeout(timer);
      await runner.stop();
      await working;
    },
  };
}
