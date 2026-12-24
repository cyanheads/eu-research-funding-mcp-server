/**
 * @fileoverview Tests for the signs of life that a build job gives while it waits.
 * @module tests/services/mirror/build-job.test
 */

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { giveSignsOfLife } from '@/services/mirror/build-job.js';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

it('come at the start and every 10 seconds', () => {
  const signs: unknown[] = [];
  giveSignsOfLife((sign) => signs.push(sign));
  expect(signs).toEqual([{ alive: true }]);
  vi.advanceTimersByTime(9_999);
  expect(signs).toHaveLength(1);
  vi.advanceTimersByTime(20_001);
  expect(signs).toEqual(Array.from({ length: 4 }, () => ({ alive: true })));
});
