/**
 * @fileoverview Tests for the caps on counts, lists, and offsets, with clamping on and off.
 * @module tests/mcp-server/tools/count-limit.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
  // The setting is read once per module instance.
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function withClamping(value: '' | 'false') {
  vi.stubEnv('EURESEARCH_CLAMP_LIMITS', value);
  return import('@/mcp-server/tools/count-limit.js');
}

describe('applyCountLimit', () => {
  it.each([
    [1, 1, null],
    [200, 200, null],
    [2.9, 2, null],
    [200.9, 200, null],
    [201, 200, 'Requested 201, returned at most 200 per call.'],
    [5000, 200, 'Requested 5000, returned at most 200 per call.'],
  ])('serves %d as %i of at most 200', async (requested, limit, notice) => {
    const { applyCountLimit } = await withClamping('');
    expect(applyCountLimit(requested, 200)).toEqual({ limit, notice });
  });

  it('refuses a count above the cap when clamping is off', async () => {
    const { applyCountLimit } = await withClamping('false');
    expect(applyCountLimit(200.9, 200)).toEqual({ limit: 200, notice: null });
    expect(() => applyCountLimit(201, 200, 'partners')).toThrow(
      expect.objectContaining({
        code: JsonRpcErrorCode.ValidationError,
        data: { cap: 200, field: 'partners', reason: 'limit_above_cap' },
        message: 'partners is 201, above the cap of 200.',
      }),
    );
  });
});

describe('applyListLimit', () => {
  it('reads all of a list up to the cap', async () => {
    const { applyListLimit } = await withClamping('');
    const all = { deferred: [], notice: null };
    expect(applyListLimit([], 2, 'projects')).toEqual({ ...all, read: [] });
    expect(applyListLimit(['a', 'b'], 2, 'projects')).toEqual({ ...all, read: ['a', 'b'] });
  });

  it('hands back the entries past the cap in order, and says so', async () => {
    const { applyListLimit } = await withClamping('');
    expect(applyListLimit(['c', 'a', 'b', 'a'], 2, 'projects')).toEqual({
      deferred: ['b', 'a'],
      notice: 'Read the first 2 of 4 projects. Send the entries in deferred in another call.',
      read: ['c', 'a'],
    });
  });

  it('refuses a longer list when clamping is off', async () => {
    const { applyListLimit } = await withClamping('false');
    expect(() => applyListLimit(['a', 'b', 'c'], 2, 'topics')).toThrow(
      expect.objectContaining({ data: { cap: 2, field: 'topics', reason: 'limit_above_cap' } }),
    );
  });
});

describe('offsets', () => {
  it('are whole and small enough for SQLite', async () => {
    const { applyOffset } = await withClamping('');
    expect([0, 10.7, 1e300].map(applyOffset)).toEqual([0, 10, 9_007_199_254_740_991]);
  });

  it.each([
    [0, 10, 25, 10],
    [20, 5, 25, undefined],
    [20, 4, 25, 24],
    [30, 0, 25, undefined],
    [0, 0, 0, undefined],
  ])('continue from %i with %i rows of %i at %j', async (offset, returned, total, next) => {
    const { nextOffset } = await withClamping('');
    expect(nextOffset(offset, returned, total)).toBe(next);
  });
});
