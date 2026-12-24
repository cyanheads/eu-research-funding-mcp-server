/**
 * @fileoverview Stands in for `node:timers/promises`, which fake timers leave alone, and lets fake
 * time pass while something waits.
 *
 * ```ts
 * vi.mock('node:timers/promises', () => import('../../helpers/fake-delay.js'));
 * ```
 *
 * Time only moves while code under test waits in a delay. What it does between two delays, such as
 * reading files, takes no fake time however long it takes.
 * @module tests/helpers/fake-delay
 */

import { vi } from 'vitest';

/** The timers to fake: those that code under test sets, and the clock. */
export const FAKED = [
  'Date',
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
] as const;

/** How many delays are under way. */
let waiting = 0;
let begun = Promise.withResolvers<void>();

/** `setTimeout` of `node:timers/promises`, over the global one that fake timers replace. */
export async function setTimeout<T>(
  delayMs: number,
  value?: T,
  { signal }: { signal?: AbortSignal } = {},
): Promise<T | undefined> {
  const { promise, reject, resolve } = Promise.withResolvers<T | undefined>();
  const abort = () =>
    reject(
      Object.assign(new Error('The operation was aborted', { cause: signal?.reason }), {
        code: 'ABORT_ERR',
        name: 'AbortError',
      }),
    );
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = globalThis.setTimeout(() => resolve(value), delayMs);
  waiting += 1;
  begun.resolve();
  try {
    return await promise;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    waiting -= 1;
    if (waiting === 0) begun = Promise.withResolvers();
  }
}

/** Resolves once something waits in a delay. */
export function delayBegun(): Promise<void> {
  return begun.promise;
}

/** Lets fake time pass until a call settles, and settles as it does. Needs {@link FAKED} timers. */
export async function letTimePass<T>(call: Promise<T>): Promise<T> {
  let isSettled = false;
  const settled = call.then(
    () => {
      isSettled = true;
    },
    () => {
      isSettled = true;
    },
  );
  for (;;) {
    await Promise.race([settled, delayBegun()]);
    if (isSettled) return call;
    await vi.advanceTimersToNextTimerAsync();
  }
}
