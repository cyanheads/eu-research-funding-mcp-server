/**
 * @fileoverview The scope of one tool call for tests of the live clients, and fake time for their
 * retries, pauses, and timeouts.
 * @module tests/helpers/live-request
 */

import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { vi } from 'vitest';
import type { CallScope } from '@/services/mirror/types.js';

/** Fake time that passes in one step of {@link settle}. */
const STEP_MS = 50;

/** Longest fake time that {@link settle} lets pass. No call may take this long. */
const MAX_MS = 120_000;

/** One tool call with `budgetMs` left to finish. */
export function callScope({
  budgetMs = 50_000,
  signal = new AbortController().signal,
}: {
  budgetMs?: number;
  signal?: AbortSignal;
} = {}): CallScope {
  return { context: createMockContext({ signal }), deadlineAt: Date.now() + budgetMs, signal };
}

/**
 * Lets fake time pass until a call settles, and settles the same way. Needs `vi.useFakeTimers()`.
 */
export async function settle<T>(call: Promise<T>): Promise<T> {
  let isSettled = false;
  const outcome = call.finally(() => {
    isSettled = true;
  });
  // The rejection is for the caller, who reads it only once time has passed.
  outcome.catch(() => undefined);
  for (let passed = 0; !isSettled; passed += STEP_MS) {
    if (passed > MAX_MS) throw new Error(`The call did not settle within ${MAX_MS} ms.`);
    await vi.advanceTimersByTimeAsync(STEP_MS);
  }
  return outcome;
}

/** The error a call rejects with, once fake time has let it. Throws when the call succeeds. */
export async function failureOf(call: Promise<unknown>): Promise<unknown> {
  let value: unknown;
  try {
    value = await settle(call);
  } catch (error) {
    return error;
  }
  throw new Error(`Expected a rejection, and got ${JSON.stringify(value)}.`);
}
