/**
 * @fileoverview Everything an error or the server log holds as one text, to prove that a value is
 * not in it.
 * @module tests/helpers/captured-text
 */

import { logger } from '@cyanheads/mcp-ts-core/utils';
import { onTestFinished, vi } from 'vitest';

const LEVELS = [
  'debug',
  'info',
  'notice',
  'warning',
  'error',
  'crit',
  'alert',
  'emerg',
  'fatal',
] as const satisfies readonly (keyof typeof logger)[];

function isReadable(value: unknown): value is object {
  if (typeof value !== 'object' || value === null) return false;
  if (Array.isArray(value) || value instanceof Error) return true;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}

/** Every string and number in a value, with the messages, stacks, data, and causes of errors. */
export function allText(value: unknown, seen: Set<object> = new Set()): string {
  if (!isReadable(value)) return /^(?:object|function)$/.test(typeof value) ? '' : String(value);
  if (seen.has(value)) return '';
  seen.add(value);
  // Own keys of an error include its message, stack, and cause, which `Object.keys` leaves out.
  return Reflect.ownKeys(value)
    .map((key) => `${String(key)}=${allText(Reflect.get(value, key), seen)}`)
    .join('\n');
}

/** The lines of a text that match, so a failed test shows them and not the whole text. */
export function linesWith(text: string, pattern: RegExp): string[] {
  return text.split('\n').filter((line) => pattern.test(line));
}

/** Records the server log until the test ends. The returned function gives everything in it so far. */
export function captureLog(): () => string {
  const records: unknown[] = [];
  const spies = LEVELS.map((level) =>
    vi.spyOn(logger, level).mockImplementation((...record: unknown[]) => {
      records.push([level, ...record]);
    }),
  );
  onTestFinished(() => {
    for (const spy of spies) spy.mockRestore();
  });
  return () => allText(records);
}
