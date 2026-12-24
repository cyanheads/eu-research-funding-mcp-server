/**
 * @fileoverview Tests for the queue: what is built next, when a failed build is tried again, and what
 * happens when a build ends in an odd way.
 * @module tests/services/mirror/build-queue.test
 */

import { mkdirSync, rmSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { acquireBuildLock } from '@/services/mirror/build-lock.js';
import { type BuildQueue, createBuildQueue } from '@/services/mirror/build-queue.js';
import type { MirrorPaths } from '@/services/mirror/paths.js';
import { withStateStore } from '@/services/mirror/state-store.js';
import { FakeRunner, until } from '../../helpers/fake-builds.js';
import { FAKED } from '../../helpers/fake-delay.js';
import { type RecordedLog, recordedLog, stateOf, tempMirror } from '../../helpers/mirror.js';

vi.mock('node:timers/promises', () => import('../../helpers/fake-delay.js'));

const NOW = Date.parse('2026-06-15T12:00:00Z');
const MINUTE = 60_000;

let paths: MirrorPaths;
let runner: FakeRunner;
let log: RecordedLog;
let queue: BuildQueue;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: [...FAKED] });
  paths = tempMirror();
  runner = new FakeRunner(paths);
  log = recordedLog();
  queue = createBuildQueue({ log, paths, runner });
});

afterEach(async () => {
  await queue.stop();
  vi.useRealTimers();
});

/** Waits until the queue has set its timer for the next look, and so does nothing any more. */
const isWaiting = () => until(() => vi.getTimerCount() === 1);

describe('the order', () => {
  it('is that of loading, one build after the other', async () => {
    await queue.request(['projects:H2020', 'projects:HORIZON', 'calls']);
    for (const dataset of ['calls', 'projects:HORIZON', 'projects:H2020']) {
      const build = await runner.next();
      expect(build.dataset).toBe(dataset);
      await build.succeed();
    }
    expect(runner.started).toHaveLength(3);
  });

  it('puts a dataset first that a caller waits for, until the caller stops waiting', async () => {
    const release = queue.prefer(['projects:FP7', 'projects:FP6']);
    const releaseOther = queue.prefer(['projects:FP7']);
    await queue.request(['calls', 'projects:FP6', 'projects:FP7', 'projects:HORIZON']);
    const first = await runner.next();
    expect(first.dataset).toBe('projects:FP7');
    // FP6 is awaited no more, and somebody else still waits for FP7.
    release();
    await first.succeed();
    const second = await runner.next();
    expect(second.dataset).toBe('calls');
    await queue.request(['projects:FP7']);
    await second.succeed();
    const third = await runner.next();
    expect(third.dataset).toBe('projects:FP7');
    releaseOther();
    await third.succeed();
    expect((await runner.next()).dataset).toBe('projects:HORIZON');
  });

  it('leaves out what is done', async () => {
    await withStateStore(paths.state, (state) => state.finish('calls'));
    await queue.request(['projects:HORIZON']);
    expect((await runner.next()).dataset).toBe('projects:HORIZON');
  });
});

describe('a request that comes while a build runs', () => {
  it('for another dataset is built next, even between the last thing it writes and its end', async () => {
    await queue.request(['calls']);
    const build = await runner.next();
    await build.at('load');
    await build.finish();
    await queue.request(['projects:HORIZON']);
    build.exit('finished');
    expect((await runner.next()).dataset).toBe('projects:HORIZON');
  });

  it('for the same dataset is a new build once it is done, and none before', async () => {
    await queue.request(['calls', 'projects:HORIZON']);
    const first = await runner.next();
    await first.at('download');
    await queue.request(['calls']);
    await first.succeed();
    const second = await runner.next();
    expect(second.dataset).toBe('projects:HORIZON');

    await second.finish();
    await queue.request(['projects:HORIZON']);
    second.exit('finished');
    expect((await runner.next()).dataset).toBe('projects:HORIZON');
  });
});

describe('a build that ends without saying how', () => {
  it('before it wrote anything counts as failed, and is not started again before its time', async () => {
    await queue.request(['calls']);
    (await runner.next()).exit('failed');
    await isWaiting();
    expect(runner.started).toEqual(['calls']);
    expect(await stateOf(paths, 'calls')).toMatchObject({
      state: 'failed',
      attempts: 1,
      failure: {
        step: 'check',
        code: 'build_ended',
        message: 'The build process ended without a result at the step "check".',
        next_attempt_at: '2026-06-15T12:01:00.000Z',
      },
    });

    await vi.advanceTimersByTimeAsync(MINUTE);
    (await runner.next()).exit('failed');
    await isWaiting();
    expect(await stateOf(paths, 'calls')).toMatchObject({
      attempts: 2,
      failure: { next_attempt_at: '2026-06-15T12:06:00.000Z' },
    });
  });

  it('later names the step it had reached', async () => {
    await queue.request(['calls']);
    const build = await runner.next();
    await build.at('load');
    build.exit('failed');
    await isWaiting();
    expect((await stateOf(paths, 'calls'))?.failure).toMatchObject({
      step: 'load',
      code: 'build_ended',
      message: 'The build process ended without a result at the step "load".',
    });
  });

  it('because it was overdue says so, and the next dataset has its turn', async () => {
    await queue.request(['calls', 'projects:HORIZON']);
    const build = await runner.next();
    await build.at('load');
    build.exit('overdue');
    expect((await runner.next()).dataset).toBe('projects:HORIZON');
    expect((await stateOf(paths, 'calls'))?.failure).toMatchObject({
      step: 'load',
      code: 'build_overdue',
      message: 'The build was ended at the step "load", after 30 minutes without progress.',
    });
  });

  it('is not counted twice when it did record its failure', async () => {
    await queue.request(['calls']);
    await (await runner.next()).fail();
    await isWaiting();
    expect(await stateOf(paths, 'calls')).toMatchObject({
      attempts: 1,
      failure: { code: 'source_unreachable' },
    });
  });

  it('is no failure when it had written that the dataset is done', async () => {
    await queue.request(['calls', 'projects:HORIZON']);
    const build = await runner.next();
    await build.at('load');
    await build.load();
    await build.finish();
    build.exit('failed');
    expect((await runner.next()).dataset).toBe('projects:HORIZON');
    expect(await stateOf(paths, 'calls')).toMatchObject({ state: 'done', failure: null });
  });

  it('does not keep the next dataset from being built', async () => {
    await queue.request(['calls', 'projects:HORIZON']);
    (await runner.next()).exit('failed');
    expect((await runner.next()).dataset).toBe('projects:HORIZON');
  });

  it('in a server that is gone is built by the next one', async () => {
    await withStateStore(paths.state, (state) => state.setStep('projects:HORIZON', 'load'));
    queue.start();
    expect((await runner.next()).dataset).toBe('projects:HORIZON');
  });
});

describe('a failed build', () => {
  it('is tried again by itself when its time has come, while others go on', async () => {
    await queue.request(['calls', 'projects:HORIZON']);
    await (await runner.next()).fail();
    await (await runner.next()).succeed();
    await isWaiting();
    await queue.request(['calls']);
    await vi.advanceTimersByTimeAsync(MINUTE - 1);
    await isWaiting();
    expect(runner.started).toEqual(['calls', 'projects:HORIZON']);

    await vi.advanceTimersByTimeAsync(1);
    const again = await runner.next();
    expect(again.dataset).toBe('calls');
    await again.succeed();
    expect(await stateOf(paths, 'calls')).toMatchObject({ state: 'done', attempts: 0 });
  });
});

describe('a directory where another process builds', () => {
  it('is looked at again every 5 seconds until the lock is free', async () => {
    const lock = await acquireBuildLock(paths.buildLock);
    onTestFinished(() => lock?.release());
    await queue.request(['calls']);
    await isWaiting();
    await vi.advanceTimersByTimeAsync(5_000);
    await isWaiting();
    expect(runner.started).toEqual([]);
    lock?.release();
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await runner.next()).dataset).toBe('calls');
  });

  it('is looked at again when a build was too late for the lock, without counting it as failed', async () => {
    const late = vi.spyOn(runner, 'run').mockResolvedValueOnce('lock_busy');
    await queue.request(['calls']);
    await isWaiting();
    expect(late).toHaveBeenCalledTimes(1);
    expect(await stateOf(paths, 'calls')).toMatchObject({ state: 'queued', attempts: 0 });
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await runner.next()).dataset).toBe('calls');
  });
});

describe('an error of the queue itself', () => {
  it('is logged, and the queue looks again after a minute', async () => {
    mkdirSync(paths.state, { recursive: true });
    queue.start();
    await isWaiting();
    expect(log.records).toMatchObject([{ level: 'error', message: 'The build queue failed.' }]);

    rmSync(paths.state, { recursive: true });
    await withStateStore(paths.state, (state) => state.request(['calls']));
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect((await runner.next()).dataset).toBe('calls');
  });
});

describe('stop', () => {
  it('ends the running build, starts no other, and records no failure', async () => {
    await queue.request(['calls', 'projects:HORIZON']);
    const build = await runner.next();
    await build.at('download');
    await queue.stop();
    expect(await build.ended).toBe('failed');
    queue.start();
    await queue.request(['projects:FP7']);
    await queue.stop();
    expect(runner.started).toEqual(['calls']);
    expect(vi.getTimerCount()).toBe(0);
    const records = await queue.records();
    expect(records.map(({ dataset, state }) => [dataset, state])).toEqual([
      ['calls', 'running'],
      ['projects:HORIZON', 'queued'],
      ['projects:FP7', 'queued'],
    ]);
  });

  it('drops the timer of a build that waits for its next attempt', async () => {
    await queue.request(['calls']);
    await (await runner.next()).fail();
    await isWaiting();
    await queue.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});
