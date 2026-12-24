/**
 * @fileoverview Tests for the accessor of the services and the clock of a tool call.
 * @module tests/services/services.test
 */

import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Services } from '@/services/services.js';

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.useRealTimers();
});

it('throws until the services are set, and gives the latest ones after', async () => {
  const { getServices, initServices } = await import('@/services/services.js');
  expect(() => getServices()).toThrow('Services are not initialized.');
  const [first, second] = [{}, {}] as [Services, Services];
  initServices(first);
  expect(getServices()).toBe(first);
  initServices(second);
  expect(getServices()).toBe(second);
});

it('gives a call 50 seconds and the signal of its context', async () => {
  vi.useFakeTimers({ now: 1_000_000 });
  const { startCall } = await import('@/services/services.js');
  const ctx = createMockContext();
  expect(startCall(ctx)).toEqual({ context: ctx, deadlineAt: 1_050_000, signal: ctx.signal });
});
