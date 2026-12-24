/**
 * @fileoverview Tests for what tools get from the manager: how long a call waits, for what, and which
 * error it gets otherwise. Files, lock, queue, and reads are real, and builds do what the test says.
 * @module tests/services/mirror/mirror-manager.test
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { acquireBuildLock } from '@/services/mirror/build-lock.js';
import { createMirrorManager } from '@/services/mirror/mirror-manager.js';
import type { MirrorPaths } from '@/services/mirror/paths.js';
import { DATASETS } from '@/services/mirror/programmes.js';
import type { ReaderPool } from '@/services/mirror/read-ops.js';
import { withStateStore } from '@/services/mirror/state-store.js';
import type { DatasetId, DatasetNeed, MirrorManager } from '@/services/mirror/types.js';
import { allText } from '../../helpers/captured-text.js';
import { FakeRunner, until } from '../../helpers/fake-builds.js';
import { delayBegun, FAKED, letTimePass } from '../../helpers/fake-delay.js';
import { createInProcessReaderPool } from '../../helpers/in-process-reader-pool.js';
import { callScope } from '../../helpers/live-request.js';
import {
  deleteFile,
  putCopy,
  type RecordedLog,
  recordedLog,
  rowsOf,
  stateOf,
  tempMirror,
} from '../../helpers/mirror.js';

vi.mock('node:timers/promises', () => import('../../helpers/fake-delay.js'));

const NOW = Date.parse('2026-06-15T12:00:00Z');
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const [HE, H2020, FP7] = ['projects:HORIZON', 'projects:H2020', 'projects:FP7'] as const;

interface Server {
  readonly log: RecordedLog;
  readonly manager: MirrorManager;
  readonly runner: FakeRunner;
}

let paths: MirrorPaths;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: [...FAKED] });
  paths = tempMirror();
});

afterEach(() => {
  vi.useRealTimers();
});

/** A started server on the directory of the test. It stops when the test ends. */
async function server({
  eager = false,
  reader = createInProcessReaderPool(paths),
}: {
  eager?: boolean;
  reader?: ReaderPool;
} = {}): Promise<Server> {
  const log = recordedLog();
  const runner = new FakeRunner(paths);
  const manager = createMirrorManager({ eager, log, paths, reader, runner });
  onTestFinished(async () => {
    await manager.stop();
    await reader.close();
  });
  await manager.start();
  return { log, manager, runner };
}

const ids = (datasets: readonly { dataset: DatasetId }[]) => datasets.map(({ dataset }) => dataset);

/** Marks datasets as loaded and checked at this moment, as finished builds leave them. */
async function given(...datasets: DatasetId[]): Promise<void> {
  for (const dataset of datasets) await putCopy(paths, dataset);
  await withStateStore(paths.state, (state) => {
    for (const dataset of datasets) state.finish(dataset);
  });
}

/** Records a failed build, which is tried again in a minute. */
const givenFailed = (...datasets: DatasetId[]) =>
  withStateStore(paths.state, (state) => {
    for (const dataset of datasets) {
      state.recordFailure(dataset, 'check', 'source_unreachable', 'It is down.');
    }
  });

/** The error of a call, once time has passed for as long as it waits. */
async function failureOf(call: Promise<unknown>): Promise<any> {
  return letTimePass(call).then(
    (value) => Promise.reject(new Error(`Expected a rejection, got ${JSON.stringify(value)}.`)),
    (error: unknown) => error,
  );
}

const failed = (dataset: DatasetId) => ({
  code: JsonRpcErrorCode.ServiceUnavailable,
  message: `The last build of ${dataset} failed: It is down. The next attempt is at 2026-06-15T12:01:00.000Z.`,
  data: {
    reason: 'mirror_failed',
    dataset,
    cause: 'source_unreachable',
    next_attempt_at: '2026-06-15T12:01:00.000Z',
  },
});

describe('a server on stdio', () => {
  it('builds nothing until a call needs it, and then answers that call', async () => {
    const { log, manager, runner } = await server();
    expect(log.records).toEqual([
      {
        level: 'info',
        message: 'The local copy is kept in this directory.',
        data: { directory: paths.root },
      },
    ]);
    expect(await manager.loaded(callScope().signal)).toEqual([]);
    expect(await withStateStore(paths.state, (state) => state.records())).toEqual([]);

    const call = manager.ensure({ all: [HE] }, callScope());
    const build = await runner.next();
    expect(build.dataset).toBe(HE);
    await build.succeed(24_628);
    expect(await letTimePass(call)).toEqual({
      loaded: [
        {
          dataset: HE,
          loaded_at: '2026-06-15T12:00:00.000Z',
          revision: 1,
          rows: 24_628,
          source_etag: null,
          source_last_modified: null,
        },
      ],
      pending: [],
      revisions: { calls: null, cordis: 1 },
    });
    expect(ids(await manager.loaded(callScope().signal))).toEqual([HE]);
  });

  it('answers from a loaded copy without waiting, and gives the revision of each whole file', async () => {
    await given('calls', HE, H2020);
    const { manager, runner } = await server();
    const { loaded, pending, revisions } = await manager.ensure({ all: [HE] }, callScope());
    expect(ids(loaded)).toEqual([HE]);
    expect(pending).toEqual([]);
    expect(revisions).toEqual({ calls: 1, cordis: 2 });
    await manager.stop();
    expect(runner.started).toEqual([]);
  });
});

describe('what a call needs', () => {
  it('of `all` has to be there whole', async () => {
    await given(H2020);
    const { manager, runner } = await server();
    const call = manager.ensure({ all: [FP7, HE, H2020] }, callScope());
    await (await runner.next()).succeed();
    let isAnswered = false;
    call.then(() => {
      isAnswered = true;
    });
    const last = await runner.next();
    await delayBegun();
    await vi.advanceTimersByTimeAsync(500);
    await Promise.race([call, delayBegun()]);
    expect(isAnswered).toBe(false);
    await last.succeed();
    expect(ids((await letTimePass(call)).loaded)).toEqual([HE, H2020, FP7]);
    expect(runner.started).toEqual([HE, FP7]);
  });

  it('of `any` is met by one, and the others are built behind the answer', async () => {
    await given(H2020);
    const { manager, runner } = await server();
    const { loaded, pending } = await manager.ensure({ any: [FP7, HE, H2020] }, callScope());
    expect(ids(loaded)).toEqual([H2020]);
    expect(pending).toEqual([HE, FP7]);
    expect((await runner.next()).dataset).toBe(HE);
  });

  it('of `any` is waited for while one is still coming, though another failed', async () => {
    await givenFailed(HE);
    const { manager, runner } = await server();
    const call = manager.ensure({ any: [HE, H2020] }, callScope());
    const build = await runner.next();
    expect(build.dataset).toBe(H2020);
    await build.succeed();
    const { loaded, pending } = await letTimePass(call);
    expect(ids(loaded)).toEqual([H2020]);
    expect(pending).toEqual([HE]);
  });

  it('of `also` is neither waited for nor able to fail the call, and is built behind the answer', async () => {
    await given(HE);
    await givenFailed(H2020);
    const { manager, runner } = await server();
    const need: DatasetNeed = { all: [HE], also: [H2020, FP7] };
    const { loaded, pending } = await manager.ensure(need, callScope());
    expect(ids(loaded)).toEqual([HE]);
    expect(pending).toEqual([H2020, FP7]);
    expect((await runner.next()).dataset).toBe(FP7);
  });

  it('brings the call list along with call details, whose build reads it', async () => {
    const { manager, runner } = await server();
    const call = manager.ensure({ all: ['call_details'] }, callScope());
    const list = await runner.next();
    expect(list.dataset).toBe('calls');
    await list.succeed();
    const details = await runner.next();
    expect(details.dataset).toBe('call_details');
    await details.succeed();
    expect(ids((await letTimePass(call)).loaded)).toEqual(['call_details']);
  });

  it('is built before what others asked for earlier', async () => {
    await withStateStore(paths.state, (state) => state.request(['calls', HE, H2020]));
    const { manager, runner } = await server();
    const call = manager.ensure({ all: [FP7] }, callScope());
    const build = await runner.next();
    expect(build.dataset).toBe(FP7);
    await build.succeed();
    await letTimePass(call);
    // The call waits no more, so the rest goes in load order.
    expect((await runner.next()).dataset).toBe('calls');
  });
});

describe('a failed build', () => {
  it('fails the call that waits for it', async () => {
    const { manager, runner } = await server();
    const call = manager.ensure({ all: [HE] }, callScope());
    await (await runner.next()).fail();
    expect(await failureOf(call)).toMatchObject(failed(HE));
    expect(Date.now() - NOW).toBeLessThanOrEqual(1_000);
  });

  it('fails a later call at once, which starts no attempt before its time', async () => {
    await givenFailed(HE);
    const { manager, runner } = await server();
    await expect(manager.ensure({ all: [HE] }, callScope())).rejects.toMatchObject(failed(HE));
    expect(Date.now()).toBe(NOW);
    expect((await stateOf(paths, HE))?.attempts).toBe(1);
    await manager.stop();
    expect(runner.started).toEqual([]);
  });

  it.each<[string, DatasetNeed, DatasetId]>([
    ['one of `all`, though another is still coming', { all: [H2020, HE] }, HE],
    ['one of `all`, though `any` is met', { all: [HE], any: [FP7] }, HE],
    ['every one of `any`', { any: ['calls', HE] }, 'calls'],
    ['the list that call details are read from', { all: ['call_details'] }, 'calls'],
  ])('fails a call when it is that of %s', async (_, need, dataset) => {
    await given(FP7);
    await givenFailed('calls', HE);
    const { manager } = await server();
    expect(await failureOf(manager.ensure(need, callScope()))).toMatchObject(failed(dataset));
  });

  it('is waited for once its next attempt is due', async () => {
    await givenFailed(HE);
    vi.setSystemTime(NOW + MINUTE);
    const { manager, runner } = await server();
    const call = manager.ensure({ all: [HE] }, callScope());
    await (await runner.next()).succeed();
    expect(ids((await letTimePass(call)).loaded)).toEqual([HE]);
  });

  it('of a refresh leaves the copy answering', async () => {
    await given(HE);
    await givenFailed(HE);
    const { manager } = await server();
    expect(ids((await manager.ensure({ all: [HE] }, callScope())).loaded)).toEqual([HE]);
  });
});

describe('a call that waits', () => {
  it('gives up after 40 seconds, and says what is loaded and what is not', async () => {
    await given(H2020);
    const { manager, runner } = await server();
    const call = manager.ensure({ all: [HE, H2020] }, callScope());
    await runner.next();
    await delayBegun();
    let isOver = false;
    call.catch(() => {
      isOver = true;
    });
    // The look that begins now sees 39.9 seconds gone, and waits for the rest.
    vi.setSystemTime(NOW + 39_400);
    await vi.advanceTimersByTimeAsync(500);
    await delayBegun();
    expect(isOver).toBe(false);
    expect(await failureOf(call)).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      message: 'Still loading: projects:HORIZON. Loaded: projects:H2020.',
      data: { reason: 'mirror_building', loaded: [H2020], loading: [HE] },
    });
    expect(Date.now()).toBe(NOW + 40_000);
  });

  it('has what it would also like built next, though it gives up before', async () => {
    const { manager, runner } = await server();
    const need: DatasetNeed = { all: ['calls'], also: ['call_details'] };
    const call = manager.ensure(need, callScope({ budgetMs: 1_200 }));
    const list = await runner.next();
    expect(list.dataset).toBe('calls');
    expect(await failureOf(call)).toMatchObject({
      data: { reason: 'mirror_building', loading: ['calls'] },
    });
    await list.succeed();
    expect((await runner.next()).dataset).toBe('call_details');
  });

  it('gives up at its own deadline when that comes first', async () => {
    const { manager } = await server();
    const error = await failureOf(manager.ensure({ all: [HE] }, callScope({ budgetMs: 1_200 })));
    expect(error).toMatchObject({
      message: 'Still loading: projects:HORIZON. Loaded: none.',
      data: { reason: 'mirror_building', loaded: [], loading: [HE] },
    });
    expect(Date.now()).toBe(NOW + 1_200);
  });

  it('without any time left still has its dataset built', async () => {
    const { manager, runner } = await server();
    const call = manager.ensure({ all: [HE] }, callScope({ budgetMs: -1 }));
    await expect(call).rejects.toMatchObject({ data: { reason: 'mirror_building' } });
    expect((await runner.next()).dataset).toBe(HE);
  });

  it('that is cancelled ends at once with the reason, and its dataset is built all the same', async () => {
    const { manager, runner } = await server();
    const reason = new Error('Not needed any more.');
    const stop = new AbortController();
    const call = manager.ensure({ all: [HE] }, callScope({ signal: stop.signal }));
    const build = await runner.next();
    await delayBegun();
    stop.abort(reason);
    await expect(call).rejects.toBe(reason);
    expect(Date.now()).toBe(NOW);
    await build.succeed();
    expect(ids(await manager.loaded(callScope().signal))).toEqual([HE]);

    const late = manager.ensure({ all: [HE] }, callScope({ signal: stop.signal }));
    await expect(late).rejects.toBe(reason);
  });

  it('goes on when `state.sqlite` is deleted, and has its dataset asked for again', async () => {
    const { log, manager, runner } = await server();
    const call = manager.ensure({ all: [H2020] }, callScope());
    const build = await runner.next();
    await build.at('download');
    await delayBegun();
    deleteFile(paths.state);
    await vi.advanceTimersByTimeAsync(500);
    await until(async () => (await stateOf(paths, H2020)) !== undefined);
    expect(await stateOf(paths, H2020)).toMatchObject({ state: 'queued' });
    await build.succeed();
    expect(ids((await letTimePass(call)).loaded)).toEqual([H2020]);
    expect(log.records.filter(({ level }) => level !== 'info')).toEqual([]);
  });

  it('is rejected when the server stops, which ends the build', async () => {
    const { manager, runner } = await server();
    const call = manager.ensure({ all: [HE] }, callScope());
    const build = await runner.next();
    await build.at('download');
    await delayBegun();
    const stopped = manager.stop();
    await expect(call).rejects.toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      message: 'The server is stopping.',
    });
    await stopped;
    expect(await build.ended).toBe('failed');
    expect(await stateOf(paths, HE)).toMatchObject({ state: 'running', attempts: 0 });
    await expect(manager.ensure({ all: [HE] }, callScope())).rejects.toThrow(
      'The server is stopping.',
    );
  });
});

describe('the programmes to name for an answer now', () => {
  const hintOf = async (need: DatasetNeed) => {
    const { manager } = await server();
    const error = await failureOf(manager.ensure(need, callScope({ budgetMs: 0 })));
    expect(error.data.reason).toBe('mirror_building');
    return error.data.recovery?.hint;
  };

  it('are the loaded ones, latest first, when the tool has such an input', async () => {
    await given('calls', FP7, H2020);
    expect(await hintOf({ all: [HE], offerProgrammes: true })).toBe(
      'Repeat this call in 30 seconds, or set programmes to H2020, FP7 to get an answer now.',
    );
  });

  it('are left out when the tool has no such input, or nothing is loaded', async () => {
    await given('calls', FP7);
    expect(await hintOf({ all: [HE] })).toBeUndefined();
    expect(await hintOf({ all: ['reports:HORIZON'], offerProgrammes: true })).toBeUndefined();
  });

  it('can be ones that the call would not read by itself', async () => {
    await given(FP7);
    expect(await hintOf({ any: [HE, H2020], offerProgrammes: true })).toBe(
      'Repeat this call in 30 seconds, or set programmes to FP7 to get an answer now.',
    );
  });

  it('have all that the call reads of a programme', async () => {
    await given(H2020, FP7, 'reports:FP7', 'deliverables:H2020');
    expect(await hintOf({ all: [HE, 'reports:HORIZON'], offerProgrammes: true })).toBe(
      'Repeat this call in 30 seconds, or set programmes to FP7 to get an answer now.',
    );
  });
});

describe('a check for a newer source', () => {
  it('runs on stdio behind the answer to a call that uses a copy last checked over a day ago', async () => {
    await given(HE, H2020, FP7);
    vi.setSystemTime(NOW + DAY);
    await withStateStore(paths.state, (state) => state.finish(H2020));
    const { manager, runner } = await server();
    const need: DatasetNeed = { all: [HE], also: [H2020, FP7] };
    await manager.ensure(need, callScope());

    vi.setSystemTime(NOW + DAY + 1);
    const { loaded, pending } = await manager.ensure(need, callScope());
    expect(ids(loaded)).toEqual([HE, H2020, FP7]);
    expect(pending).toEqual([]);
    const first = await runner.next();
    expect(first.dataset).toBe(HE);
    // The old copy goes on answering, and one that is being checked is not asked for again.
    await first.at('download');
    expect(ids((await manager.ensure(need, callScope())).loaded)).toEqual([HE, H2020, FP7]);
    await first.succeed();
    const second = await runner.next();
    expect(second.dataset).toBe(FP7);
    await second.succeed();
    await manager.ensure(need, callScope());
    await manager.stop();
    expect(runner.started).toEqual([HE, FP7]);
  });

  it('counts from the load when `state.sqlite` was lost', async () => {
    await putCopy(paths, HE);
    await putCopy(paths, H2020, { loaded_at: new Date(NOW - DAY - 1).toISOString() });
    const { manager, runner } = await server();
    await manager.ensure({ all: [HE, H2020] }, callScope());
    expect((await runner.next()).dataset).toBe(H2020);
    expect(await stateOf(paths, HE)).toBeUndefined();
  });

  it('comes over HTTP every 24 hours for every dataset, and not because a call uses one', async () => {
    const { manager, runner } = await server({ eager: true });
    const all = DATASETS.map(({ id }) => id);
    const buildAll = async () => {
      for (const _ of all) await (await runner.next()).succeed();
    };
    await buildAll();
    expect(runner.started).toEqual(all);
    await vi.advanceTimersByTimeAsync(DAY);
    await buildAll();
    expect(runner.started).toEqual([...all, ...all]);

    vi.setSystemTime(NOW + 3 * DAY);
    await manager.ensure({ all: [HE], also: all }, callScope());
    await manager.stop();
    const records = await withStateStore(paths.state, (state) => state.records());
    expect(records.filter(({ state }) => state !== 'done')).toEqual([]);
  });

  it('does not come by itself on stdio, where the day only marks the directory as used', async () => {
    await given(HE);
    const { manager, runner } = await server();
    const lastUse = async () =>
      (await rowsOf<{ value: string }>(paths.state, 'SELECT value FROM meta'))[0]?.value;
    expect(await lastUse()).toBe(String(NOW));
    await vi.advanceTimersByTimeAsync(DAY);
    await until(async () => (await lastUse()) === String(NOW + DAY));
    await manager.stop();
    expect(runner.started).toEqual([]);
    expect(await stateOf(paths, HE)).toMatchObject({ state: 'done' });
  });
});

describe('a server over HTTP', () => {
  it('builds everything from its start on, in load order, and does not wait for it', async () => {
    const { manager, runner } = await server({ eager: true });
    expect((await runner.next()).dataset).toBe('calls');
    const { datasets } = await manager.status(callScope().signal);
    expect(ids(datasets)).toEqual(DATASETS.map(({ id }) => id));
    expect(datasets.every(({ build }) => build?.state === 'queued')).toBe(true);
  });

  it('checks what is loaded at its start', async () => {
    await given(...DATASETS.map(({ id }) => id));
    const { runner } = await server({ eager: true });
    expect((await runner.next()).dataset).toBe('calls');
  });
});

describe('a copy that is gone', () => {
  it('while the state says it is done is built again', async () => {
    await given(HE);
    deleteFile(paths.cordis);
    const { manager, runner } = await server();
    const call = manager.ensure({ all: [HE] }, callScope());
    const build = await runner.next();
    expect(build.dataset).toBe(HE);
    await build.succeed();
    expect(ids((await letTimePass(call)).loaded)).toEqual([HE]);
  });
});

describe('two servers on one directory', () => {
  it('build one after the other, and answer both callers from the same builds', async () => {
    const [a, b] = [await server(), await server()];
    const need: DatasetNeed = { all: [HE, H2020] };
    const calls = [a, b].map(({ manager }) => manager.ensure(need, callScope()));
    const build = await Promise.race([a.runner.next(), b.runner.next()]);
    expect(build.dataset).toBe(HE);
    const [builder, other] = a.runner.started.length > 0 ? [a, b] : [b, a];
    await build.succeed();
    const last = await builder.runner.next();
    expect(last.dataset).toBe(H2020);
    expect(other.runner.started).toEqual([]);
    await last.succeed();
    for (const call of calls) {
      expect(ids((await letTimePass(call)).loaded)).toEqual([HE, H2020]);
    }
  });

  it('take over what the other one leaves when it stops', async () => {
    const [a, b] = [await server(), await server()];
    const first = a.manager.ensure({ all: [HE] }, callScope());
    const build = await a.runner.next();
    await build.at('load');
    const second = b.manager.ensure({ all: [HE] }, callScope());
    await Promise.all([a.manager.stop(), expect(first).rejects.toThrow('stopping')]);
    const again = await Promise.race([b.runner.next(), letTimePass(second)]);
    if (!('dataset' in again)) throw new Error('The call was answered before its data was there.');
    await again.succeed();
    expect(ids((await letTimePass(second)).loaded)).toEqual([HE]);
  });
});

describe('a directory that cannot be used', () => {
  it.each([false, true])(
    'has calls fail with the reason, and does not keep the server from starting (eager: %s)',
    async (eager) => {
      mkdirSync(paths.root, { recursive: true });
      writeFileSync(paths.version, 'A file where a directory has to be.');
      const { log, manager, runner } = await server({ eager });
      const message = expect.stringMatching(
        /^No local copy can be kept here\. The mirror directory cannot be used \(E[A-Z]+\)\.$/,
      );
      await expect(manager.ensure({ all: [HE] }, callScope())).rejects.toMatchObject({
        code: JsonRpcErrorCode.ConfigurationError,
        data: { reason: 'mirror_unavailable' },
        message,
      });
      expect(await manager.loaded(callScope().signal)).toEqual([]);
      const status = await manager.status(callScope().signal);
      expect(status.unavailable).toEqual(message);
      expect(status.datasets).toHaveLength(17);
      expect(status.datasets.every(({ build, loaded }) => !build && !loaded)).toBe(true);
      expect(log.records.at(-1)).toMatchObject({ level: 'error', data: { problem: message } });
      expect(allText(status)).not.toContain(paths.root);
      expect(runner.started).toEqual([]);
    },
  );
});

describe('a damaged data file', () => {
  it('has calls fail with what to do about it', async () => {
    await given(HE);
    writeFileSync(paths.cordis, 'This was a database once. '.repeat(400));
    const { manager } = await server();
    const error = await failureOf(manager.ensure({ all: [HE] }, callScope()));
    expect(error.message).toContain('Stop the server and delete its mirror directory');
    expect(allText({ data: error.data, message: error.message })).not.toContain(paths.root);
  });
});

describe('status', () => {
  const statusOf = async (manager: MirrorManager, dataset: DatasetId) => {
    const { datasets } = await manager.status(callScope().signal);
    return datasets.find((entry) => entry.dataset === dataset);
  };

  it('shows a build at its step only while a process builds, and as queued when that has died', async () => {
    const { manager } = await server();
    const lock = await acquireBuildLock(paths.buildLock);
    onTestFinished(() => lock?.release());
    await withStateStore(paths.state, (state) => state.setStep(HE, 'load'));
    expect(await statusOf(manager, HE)).toEqual({
      dataset: HE,
      loaded: null,
      build: { state: 'running', step: 'load' },
    });
    lock?.release();
    expect((await statusOf(manager, HE))?.build).toEqual({ state: 'queued' });
  });

  it('shows a failure beside the copy that still answers, and nothing for what was never asked for', async () => {
    await given(HE);
    await givenFailed(HE);
    const { manager } = await server();
    const status = await manager.status(callScope().signal);
    expect(status.unavailable).toBeNull();
    expect(status.disk_bytes).toBeGreaterThan(4096);
    expect(await statusOf(manager, HE)).toMatchObject({
      loaded: { dataset: HE, rows: 1 },
      build: {
        state: 'failed',
        step: 'check',
        code: 'source_unreachable',
        message: 'It is down.',
        next_attempt_at: '2026-06-15T12:01:00.000Z',
      },
    });
    expect(await statusOf(manager, 'calls')).toEqual({
      dataset: 'calls',
      loaded: null,
      build: null,
    });
  });

  it('rejects rather than show nothing loaded when what is loaded could not be read', async () => {
    await given(HE);
    const { manager } = await server();
    const failure = new Error('The read did not finish.');
    await expect(manager.status(AbortSignal.abort(failure))).rejects.toBe(failure);
  });
});
