/**
 * @fileoverview Tests for the file that says which datasets are wanted and how their builds went.
 * @module tests/services/mirror/state-store.test
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MirrorPaths } from '@/services/mirror/paths.js';
import { withStateStore } from '@/services/mirror/state-store.js';
import type { BuildFailure } from '@/services/mirror/types.js';
import {
  damageTable,
  deleteFile,
  rowsOf,
  stateOf,
  tempMirror,
  withFile,
} from '../../helpers/mirror.js';

const NOW = Date.parse('2026-06-15T12:00:00Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

let paths: MirrorPaths;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  paths = tempMirror();
});

afterEach(() => {
  vi.useRealTimers();
});

const fail = (code = 'source_unreachable') =>
  withStateStore(paths.state, (state) =>
    state.recordFailure('projects:HORIZON', 'download', code, `It failed: ${code}.`),
  );

const FAILURE: BuildFailure = {
  step: 'download',
  code: 'source_unreachable',
  message: 'It failed: source_unreachable.',
  next_attempt_at: '2026-06-15T12:01:00.000Z',
};

describe('retries', () => {
  /** Records failures with these codes, each at the time the one before said to try again. */
  const waitsAfter = async (codes: readonly string[]) => {
    const waits: number[] = [];
    for (const code of codes) {
      await fail(code);
      const failure = (await stateOf(paths, 'projects:HORIZON'))?.failure;
      const attemptAt = Date.parse(failure?.next_attempt_at ?? '');
      waits.push(attemptAt - Date.now());
      vi.setSystemTime(attemptAt);
    }
    return waits;
  };

  it('come after 1, 5, 15, and 60 minutes, then every 6 hours, and after 1 minute again once a build worked', async () => {
    const codes = Array.from({ length: 7 }, () => 'unexpected_format');
    expect(await waitsAfter(codes)).toEqual([
      MINUTE,
      5 * MINUTE,
      15 * MINUTE,
      60 * MINUTE,
      6 * HOUR,
      6 * HOUR,
      6 * HOUR,
    ]);
    expect((await stateOf(paths, 'projects:HORIZON'))?.attempts).toBe(7);

    await withStateStore(paths.state, (state) => state.finish('projects:HORIZON'));
    expect(await waitsAfter(codes.slice(0, 2))).toEqual([MINUTE, 5 * MINUTE]);
  });

  it.each([
    'source_unreachable',
    'portal_unavailable',
    'calls_not_loaded',
    'disk_full',
    'storage_error',
  ])('stay an hour apart after %s, which can end at any time', async (code) => {
    const waits = await waitsAfter(Array.from({ length: 6 }, () => code));
    expect(waits.slice(3)).toEqual([HOUR, HOUR, HOUR]);
  });

  it('go by the cause of the last failure', async () => {
    const early = Array.from({ length: 4 }, () => 'source_unreachable');
    const waits = await waitsAfter([...early, 'corrupt_download', 'source_unreachable']);
    expect(waits.slice(4)).toEqual([6 * HOUR, HOUR]);
  });

  it('count the attempt that runs in between, and show no failure while it runs', async () => {
    await fail();
    await withStateStore(paths.state, (state) => state.setStep('projects:HORIZON', 'check'));
    expect(await stateOf(paths, 'projects:HORIZON')).toEqual({
      dataset: 'projects:HORIZON',
      state: 'running',
      step: 'check',
      attempts: 1,
      checked_at: null,
      failure: null,
    });
    await fail('corrupt_download');
    expect(await stateOf(paths, 'projects:HORIZON')).toMatchObject({
      state: 'failed',
      attempts: 2,
      failure: { code: 'corrupt_download', next_attempt_at: '2026-06-15T12:05:00.000Z' },
    });
  });
});

describe('finish', () => {
  it('clears the failures and says when the source was checked', async () => {
    await fail();
    vi.setSystemTime(NOW + HOUR);
    await withStateStore(paths.state, (state) => {
      state.setStep('projects:HORIZON', 'remove');
      state.finish('projects:HORIZON');
    });
    expect(await stateOf(paths, 'projects:HORIZON')).toEqual({
      dataset: 'projects:HORIZON',
      state: 'done',
      step: null,
      attempts: 0,
      checked_at: NOW + HOUR,
      failure: null,
    });
  });
});

describe('request', () => {
  const request = () =>
    withStateStore(paths.state, (state) => state.request(['projects:HORIZON', 'calls']));

  it('queues what was never asked for, in load order', async () => {
    await request();
    const records = await withStateStore(paths.state, (state) => state.records());
    expect(records.map(({ dataset, state }) => [dataset, state])).toEqual([
      ['calls', 'queued'],
      ['projects:HORIZON', 'queued'],
    ]);
  });

  it('queues a dataset that is done again, and remembers its last check', async () => {
    await withStateStore(paths.state, (state) => state.finish('projects:HORIZON'));
    vi.setSystemTime(NOW + HOUR);
    await request();
    expect(await stateOf(paths, 'projects:HORIZON')).toMatchObject({
      state: 'queued',
      checked_at: NOW,
    });
  });

  it('leaves a failed dataset waiting for its next attempt', async () => {
    await fail();
    await request();
    expect(await stateOf(paths, 'projects:HORIZON')).toMatchObject({
      state: 'failed',
      attempts: 1,
      failure: FAILURE,
    });
  });

  it('leaves a running dataset at its step', async () => {
    await withStateStore(paths.state, (state) => state.setStep('projects:HORIZON', 'load'));
    await request();
    expect(await stateOf(paths, 'projects:HORIZON')).toMatchObject({
      state: 'running',
      step: 'load',
    });
  });
});

describe('setStep', () => {
  it('queues what a build that died left running, and touches nothing else', async () => {
    await withStateStore(paths.state, (state) => {
      state.recordFailure('calls', 'check', 'source_unreachable', 'It failed.');
      state.finish('projects:FP7');
      state.setStep('projects:H2020', 'load');
      state.setStep('projects:HORIZON', 'check');
    });
    const records = await withStateStore(paths.state, (state) => state.records());
    expect(records.map(({ dataset, state, step }) => [dataset, state, step])).toEqual([
      ['calls', 'failed', 'check'],
      ['projects:HORIZON', 'running', 'check'],
      ['projects:H2020', 'queued', null],
      ['projects:FP7', 'done', null],
    ]);
  });
});

describe('the file', () => {
  it('leaves out a dataset that this version does not know', async () => {
    await withStateStore(paths.state, (state) => state.request(['calls']));
    await withFile(paths.state, (db) =>
      db.exec(
        "INSERT INTO build (dataset, state, updated_at) VALUES ('projects:FP10', 'queued', 1)",
      ),
    );
    const records = await withStateStore(paths.state, (state) => state.records());
    expect(records.map(({ dataset }) => dataset)).toEqual(['calls']);
  });

  it('keeps the time a server last used it', async () => {
    const lastUse = () => rowsOf(paths.state, 'SELECT key, value FROM meta');
    await withStateStore(paths.state, (state) => state.touch());
    expect(await lastUse()).toEqual([{ key: 'last_used_at', value: String(NOW) }]);
    vi.setSystemTime(NOW + HOUR);
    await withStateStore(paths.state, (state) => state.touch());
    expect(await lastUse()).toEqual([{ key: 'last_used_at', value: String(NOW + HOUR) }]);
  });

  it('starts empty after it was deleted', async () => {
    await withStateStore(paths.state, (state) => state.request(['calls']));
    deleteFile(paths.state);
    expect(await withStateStore(paths.state, (state) => state.records())).toEqual([]);
    await withStateStore(paths.state, (state) => state.request(['calls']));
    expect(await stateOf(paths, 'calls')).toMatchObject({ state: 'queued' });
  });

  it('is replaced by an empty one when it is no database', async () => {
    mkdirSync(paths.version, { recursive: true });
    writeFileSync(paths.state, 'This was a database once. '.repeat(400));
    writeFileSync(`${paths.state}-wal`, 'So was this.');
    expect(await withStateStore(paths.state, (state) => state.records())).toEqual([]);
    await withStateStore(paths.state, (state) => state.request(['calls']));
    expect(await stateOf(paths, 'calls')).toMatchObject({ state: 'queued' });
  });

  it('is replaced by an empty one when its rows are damaged and its header is not', async () => {
    await withStateStore(paths.state, (state) => state.request(['calls']));
    await damageTable(paths.state, 'build');
    expect(await withStateStore(paths.state, (state) => state.records())).toEqual([]);
    await withStateStore(paths.state, (state) => state.request(['calls']));
    expect(await stateOf(paths, 'calls')).toMatchObject({ state: 'queued' });
  });

  it('is not deleted when it cannot be opened for another reason', async () => {
    mkdirSync(path.join(paths.state, 'inside'), { recursive: true });
    await expect(withStateStore(paths.state, (state) => state.records())).rejects.toThrow();
    expect(existsSync(path.join(paths.state, 'inside'))).toBe(true);
  });
});
