/**
 * @fileoverview Tests for record expiry and least-recently-used eviction.
 * @module tests/services/expiring-cache.test
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpiringCache } from '@/services/expiring-cache.js';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ExpiringCache', () => {
  it('isolates a saved record from both the initial caller and later readers', () => {
    const cache = new ExpiringCache<{ topics: { code: string }[] }>(2);
    const record = { topics: [{ code: 'ERC-SG-PE1' }] };
    cache.set('project', record, 1_000);
    record.topics.length = 0;
    const hit = cache.get('project');
    expect(hit?.topics).toEqual([{ code: 'ERC-SG-PE1' }]);
    hit?.topics.push({ code: 'ERC-SG-PE10' });
    expect(cache.get('project')?.topics).toEqual([{ code: 'ERC-SG-PE1' }]);
  });

  it('keeps each entry for its own time', () => {
    const cache = new ExpiringCache<string>(10);
    cache.set('short', 'a', 1000);
    cache.set('long', 'b', 5000);
    vi.advanceTimersByTime(999);
    expect(cache.get('short')).toBe('a');
    vi.advanceTimersByTime(1);
    expect(cache.get('short')).toBeUndefined();
    expect(cache.get('long')).toBe('b');
    expect(cache.get('never set')).toBeUndefined();
  });

  it('drops the entry that was used longest ago when it is full', () => {
    const cache = new ExpiringCache<number>(3);
    cache.set('a', 1, 1000);
    cache.set('b', 2, 1000);
    cache.set('c', 3, 1000);
    expect(cache.get('a')).toBe(1);
    cache.set('d', 4, 1000);
    expect(cache.get('b')).toBeUndefined();
    expect([cache.get('a'), cache.get('c'), cache.get('d')]).toEqual([1, 3, 4]);
  });

  it('replaces an entry without dropping another, and starts its time again', () => {
    const cache = new ExpiringCache<number>(2);
    cache.set('a', 1, 1000);
    cache.set('b', 2, 1000);
    vi.advanceTimersByTime(900);
    cache.set('a', 10, 1000);
    expect(cache.get('b')).toBe(2);
    vi.advanceTimersByTime(900);
    expect(cache.get('a')).toBe(10);
    expect(cache.get('b')).toBeUndefined();
  });
});
