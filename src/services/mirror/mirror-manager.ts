/**
 * @fileoverview Keeps the local copy: queues datasets, starts builds one at a time, refreshes what
 * is loaded, and tells tools what they can use.
 * @module services/mirror/mirror-manager
 */

import { setTimeout as delay } from 'node:timers/promises';
import { inspect } from 'node:util';
import { McpError, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { describeFailure } from './build-failure.js';
import { isBuildLockHeld } from './build-lock.js';
import { createBuildQueue, isWaitingForRetry } from './build-queue.js';
import type { BuildRunner } from './build-runner.js';
import { mirrorSize } from './mirror-directory.js';
import { mirrorBuilding, mirrorFailed, mirrorUnavailable } from './mirror-errors.js';
import type { MirrorPaths } from './paths.js';
import { DATASETS } from './programmes.js';
import type { ReaderPool } from './read-ops.js';
import { type BuildRecord, withStateStore } from './state-store.js';
import {
  type BuildLog,
  type BuildState,
  DATASET_WAIT_MS,
  type DatasetId,
  type DatasetNeed,
  type EnsuredDatasets,
  type LoadedDataset,
  type MirrorManager,
  type ProgrammeCode,
} from './types.js';

/** Time between two looks at a build that a call waits for. */
const POLL_MS = 500;

/** Age at which a source is compared with its copy again. */
const REFRESH_AFTER_MS = 24 * 60 * 60_000;

export interface MirrorManagerOptions {
  /**
   * Load and refresh every dataset from startup on, as an HTTP server does. Otherwise a dataset is
   * loaded when a tool call first needs it.
   */
  readonly eager: boolean;
  readonly log: BuildLog;
  readonly paths: MirrorPaths;
  /** Answers which datasets are loaded. */
  readonly reader: ReaderPool;
  readonly runner: BuildRunner;
}

const ALL_DATASETS = DATASETS.map(({ id }) => id);

/** Every dataset with a copy, and the revision of each file. */
interface Holdings {
  readonly loaded: ReadonlyMap<DatasetId, LoadedDataset>;
  readonly revisions: EnsuredDatasets['revisions'];
}

function inLoadOrder(datasets: Iterable<DatasetId>): DatasetId[] {
  const wanted = new Set(datasets);
  return ALL_DATASETS.filter((id) => wanted.has(id));
}

function isUnavailable(error: unknown): error is McpError {
  return error instanceof McpError && error.data?.reason === 'mirror_unavailable';
}

// --- What a call needs ---

/** What a call waits for. */
function awaitedBy({ all = [], any = [] }: DatasetNeed): DatasetId[] {
  return inLoadOrder([...all, ...any]);
}

function requestedBy({ all = [], also = [], any = [] }: DatasetNeed): DatasetId[] {
  return inLoadOrder([...all, ...also, ...any]);
}

function isMet({ all = [], any = [] }: DatasetNeed, { loaded }: Holdings): boolean {
  const isLoaded = (id: DatasetId) => loaded.has(id);
  return all.every(isLoaded) && (any.length === 0 || any.some(isLoaded));
}

/** Adds the call list to call details that are missing, since the list names the topics to read. */
function withCallList(missing: readonly DatasetId[], { loaded }: Holdings): DatasetId[] {
  const needsList = missing.includes('call_details') && !loaded.has('calls');
  return needsList ? inLoadOrder(['calls', ...missing]) : [...missing];
}

/** A failed dataset without which the need cannot be met before its next attempt. */
function blockerOf(
  { all = [], any = [] }: DatasetNeed,
  holdings: Holdings,
  records: readonly BuildRecord[],
): BuildRecord | undefined {
  const failed = new Map(
    records.filter(isWaitingForRetry).map((record) => [record.dataset, record] as const),
  );
  const blockersOf = (datasets: readonly DatasetId[]) =>
    datasets
      .filter((id) => !holdings.loaded.has(id))
      .flatMap((id) => {
        const cause = withCallList([id], holdings).find((needed) => failed.has(needed));
        return (cause && failed.get(cause)) ?? [];
      });
  const [blocker] = blockersOf(all);
  if (blocker) return blocker;
  const inAny = blockersOf(any);
  return inAny.length === any.length ? inAny[0] : undefined;
}

/** Programmes that have every dataset of the kinds that the need names. */
function usableProgrammes(need: DatasetNeed, { loaded }: Holdings): ProgrammeCode[] {
  if (!need.offerProgrammes) return [];
  const awaited = awaitedBy(need);
  const kinds = new Set(
    DATASETS.filter(({ id }) => awaited.includes(id)).map((dataset) => dataset.kind),
  );
  const relevant = DATASETS.filter(({ kind, programme }) => programme !== null && kinds.has(kind));
  return [...new Set(relevant.flatMap(({ programme }) => programme ?? []))].filter((programme) =>
    relevant.every((dataset) => dataset.programme !== programme || loaded.has(dataset.id)),
  );
}

// --- Status ---

function buildState(record: BuildRecord | undefined, isBuilding: boolean): BuildState | null {
  if (!record || record.state === 'done') return null;
  const { failure, state, step } = record;
  if (failure) return { state: 'failed', ...failure };
  // Without a holder of the lock, the build that wrote `running` has died.
  return state === 'running' && step && isBuilding ? { state, step } : { state: 'queued' };
}

/** Creates the manager. Nothing is read or written until `start()`. */
export function createMirrorManager(options: MirrorManagerOptions): MirrorManager {
  const { eager, log, paths, reader, runner } = options;
  const queue = createBuildQueue({ log, paths, runner });
  const stopping = new AbortController();
  /** Work that no caller waits for. `stop()` does. */
  const background = new Set<Promise<void>>();
  /** Set when the copy cannot be used in this process at all. */
  let unavailable: McpError | null = null;
  let dailyTimer: NodeJS.Timeout | undefined;

  async function readHoldings(signal: AbortSignal): Promise<Holdings> {
    const [calls, cordis] = await Promise.all([
      reader.read('calls.loaded', {}, signal),
      reader.read('cordis.loaded', {}, signal),
    ]);
    return {
      loaded: new Map(
        [...calls.datasets, ...cordis.datasets].map((entry) => [entry.dataset, entry]),
      ),
      revisions: { calls: calls.revision || null, cordis: cordis.revision || null },
    };
  }

  function inBackground(what: string, task: () => Promise<void>): void {
    const run = task()
      .catch((error: unknown) => {
        if (!stopping.signal.aborted) log.warning(what, { problem: String(error) });
      })
      .finally(() => background.delete(run));
    background.add(run);
  }

  /** Runs a step on the state file, whose failure means that nothing can be built. */
  async function onState<T>(step: Promise<T>): Promise<T> {
    try {
      return await step;
    } catch (error) {
      const { message } = describeFailure(error);
      throw mirrorUnavailable(`No local copy can be kept here. ${message}`, error);
    }
  }

  /** Queues what a call that can be answered would have liked to have, and what is due for a check. */
  async function followUp(requested: readonly DatasetId[], holdings: Holdings): Promise<void> {
    const missing = requested.filter((id) => !holdings.loaded.has(id));
    const wanted = withCallList(missing, holdings);
    if (!eager) {
      const checkedAt = new Map(
        (await queue.records()).map((record) => [record.dataset, record.checked_at]),
      );
      for (const id of requested) {
        const copy = holdings.loaded.get(id);
        if (!copy) continue;
        const age = Date.now() - (checkedAt.get(id) ?? Date.parse(copy.loaded_at));
        if (age > REFRESH_AFTER_MS) wanted.push(id);
      }
    }
    if (wanted.length > 0) await queue.request(wanted);
  }

  /** Waits until the need is met. */
  async function waitFor(
    need: DatasetNeed,
    before: Holdings,
    waitUntil: number,
    signal: AbortSignal,
  ): Promise<Holdings> {
    const awaited = awaitedBy(need);
    const missingOf = (holdings: Holdings, datasets = awaited) =>
      datasets.filter((id) => !holdings.loaded.has(id));
    const release = queue.prefer(withCallList(missingOf(before), before));
    try {
      for (;;) {
        // Read before the holdings, so that a dataset that is done but not there is really gone.
        const records = await onState(queue.records());
        const holdings = await readHoldings(signal);
        if (isMet(need, holdings)) return holdings;

        const blocker = blockerOf(need, holdings, records);
        if (blocker?.failure) throw mirrorFailed(blocker.dataset, blocker.failure);
        const pending = new Set(
          records.filter(({ state }) => state !== 'done').map(({ dataset }) => dataset),
        );
        const missing = withCallList(missingOf(holdings, requestedBy(need)), holdings);
        const unasked = missing.filter((id) => !pending.has(id));
        if (unasked.length > 0) await onState(queue.request(unasked));
        else queue.start();

        const wait = Math.min(POLL_MS, waitUntil - Date.now());
        if (wait <= 0) {
          const loaded = awaited.filter((id) => holdings.loaded.has(id));
          const loading = missingOf(holdings);
          throw mirrorBuilding({ loaded, loading, programmes: usableProgrammes(need, holdings) });
        }
        await delay(wait, undefined, { signal });
      }
    } catch (error) {
      signal.throwIfAborted();
      throw error;
    } finally {
      release();
    }
  }

  async function daily(): Promise<void> {
    await withStateStore(paths.state, (state) => state.touch());
    if (eager) await queue.request(ALL_DATASETS);
  }

  return {
    async start() {
      log.info('The local copy is kept in this directory.', { directory: paths.root });
      try {
        await onState(withStateStore(paths.state, (state) => state.touch()));
        if (eager) {
          // A server that loads everything finds out now whether it can read any of it.
          await readHoldings(stopping.signal).catch((error: unknown) => {
            if (isUnavailable(error)) throw error;
            log.error('The local copy could not be read.', { problem: inspect(error) });
          });
          await onState(queue.request(ALL_DATASETS));
        }
      } catch (error) {
        if (!isUnavailable(error)) throw error;
        unavailable = error;
        const { cause, message } = error;
        log.error('The local copy cannot be used.', {
          problem: message,
          ...(cause !== undefined && { cause: inspect(cause) }),
        });
        return;
      }
      dailyTimer = setInterval(
        () => inBackground('The daily check could not be queued.', daily),
        REFRESH_AFTER_MS,
      );
      dailyTimer.unref();
    },

    async ensure(need, call) {
      if (unavailable) throw unavailable;
      const waitUntil = Math.min(Date.now() + DATASET_WAIT_MS, call.deadlineAt);
      const signal = AbortSignal.any([call.signal, stopping.signal]);
      signal.throwIfAborted();
      let holdings = await readHoldings(signal);
      if (!isMet(need, holdings)) holdings = await waitFor(need, holdings, waitUntil, signal);

      const requested = requestedBy(need);
      inBackground('What a call needs next could not be queued.', () =>
        followUp(requested, holdings),
      );
      return {
        loaded: requested.flatMap((id) => holdings.loaded.get(id) ?? []),
        pending: requested.filter((id) => !holdings.loaded.has(id)),
        revisions: holdings.revisions,
      };
    },

    async loaded(signal) {
      if (unavailable) return [];
      try {
        const { loaded } = await readHoldings(signal);
        return inLoadOrder(loaded.keys()).flatMap((id) => loaded.get(id) ?? []);
      } catch (error) {
        if (isUnavailable(error)) return [];
        throw error;
      }
    },

    async status(signal) {
      const [holdings, records, size] = await Promise.allSettled([
        unavailable ? Promise.reject(unavailable) : readHoldings(signal),
        unavailable ? Promise.reject(unavailable) : onState(queue.records()),
        mirrorSize(paths),
      ]);
      const failures: unknown[] = [holdings, records].flatMap((result) =>
        result.status === 'rejected' ? [result.reason] : [],
      );
      const problem = failures.find(isUnavailable);
      if (!problem && failures.length > 0) throw failures[0];
      const loaded = holdings.status === 'fulfilled' ? holdings.value.loaded : undefined;
      const known = records.status === 'fulfilled' ? records.value : [];
      const isBuilding =
        known.some(({ state }) => state === 'running') &&
        (await isBuildLockHeld(paths.buildLock).catch(() => false));
      return {
        datasets: ALL_DATASETS.map((dataset) => ({
          dataset,
          loaded: loaded?.get(dataset) ?? null,
          build: buildState(
            known.find((record) => record.dataset === dataset),
            isBuilding,
          ),
        })),
        disk_bytes: size.status === 'fulfilled' ? size.value : null,
        unavailable: problem?.message ?? null,
      };
    },

    async stop() {
      stopping.abort(serviceUnavailable('The server is stopping.'));
      clearInterval(dailyTimer);
      await queue.stop();
      await Promise.all(background);
    },
  };
}
