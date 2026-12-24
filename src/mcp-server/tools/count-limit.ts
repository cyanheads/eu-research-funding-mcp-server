/**
 * @fileoverview Applies the caps on counts, lists, and offsets that a caller sends.
 * @module mcp-server/tools/count-limit
 */

import { validationError } from '@cyanheads/mcp-ts-core/errors';
import { getServerConfig } from '@/config/server-config.js';

/** A count to use, and what to tell the caller when it is not the one they sent. */
export interface AppliedLimit {
  limit: number;
  /** Null when the count was used as sent. */
  notice: string | null;
}

/** The entries of a list input that one call reads. */
export interface AppliedList<T> {
  /** Entries past the cap, in order, for the caller to send again. */
  deferred: T[];
  /** Null when every entry is read. */
  notice: string | null;
  read: T[];
}

function rejectAboveCap(field: string, requested: number, cap: number): void {
  if (getServerConfig().clampLimits) return;
  throw validationError(`${field} is ${requested}, above the cap of ${cap}.`, {
    reason: 'limit_above_cap',
    field,
    cap,
  });
}

/**
 * The count to serve for a `limit` of at least 1: whole, and at most the cap.
 *
 * Throws `ValidationError` with reason `limit_above_cap` for a count above the cap when
 * `EURESEARCH_CLAMP_LIMITS` is off.
 */
export function applyCountLimit(requested: number, cap: number, field = 'limit'): AppliedLimit {
  const whole = Math.floor(requested);
  if (whole <= cap) return { limit: whole, notice: null };
  rejectAboveCap(field, whole, cap);
  return { limit: cap, notice: `Requested ${whole}, returned at most ${cap} per call.` };
}

/**
 * Splits a list that names records to read into the first `cap` entries and the rest.
 *
 * Throws as {@link applyCountLimit} does.
 */
export function applyListLimit<T>(
  values: readonly T[],
  cap: number,
  field: string,
): AppliedList<T> {
  if (values.length <= cap) return { read: [...values], deferred: [], notice: null };
  rejectAboveCap(field, values.length, cap);
  return {
    read: values.slice(0, cap),
    deferred: values.slice(cap),
    notice: `Read the first ${cap} of ${values.length} ${field}. Send the entries in deferred in another call.`,
  };
}

/** The row to start at for an `offset` of at least 0: whole, and small enough for SQLite to take. */
export function applyOffset(requested: number): number {
  return Math.min(Math.floor(requested), Number.MAX_SAFE_INTEGER);
}

/** Where the next page starts, or undefined when this page reaches the last row or is empty. */
export function nextOffset(offset: number, returned: number, total: number): number | undefined {
  const next = offset + returned;
  return returned > 0 && next < total ? next : undefined;
}
