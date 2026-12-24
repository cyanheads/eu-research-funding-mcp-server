/**
 * @fileoverview Reads that make an answer better and must neither delay nor fail it.
 * @module mcp-server/tools/optional-read
 */

import type { CallScope } from '@/services/mirror/types.js';

/**
 * What `read` gives, or null when it fails or takes longer than `limitMs`. `what` names it in the
 * log. The tool has to say in its answer what is missing then.
 *
 * Rejects only when the call itself is cancelled.
 */
export async function readOptional<T>(
  what: string,
  limitMs: number,
  { context, signal }: CallScope,
  read: (signal: AbortSignal) => Promise<T>,
): Promise<T | null> {
  try {
    return await read(AbortSignal.any([signal, AbortSignal.timeout(limitMs)]));
  } catch (error) {
    signal.throwIfAborted();
    context.log.warning(`Left out of the answer: ${what}.`, { problem: String(error) });
    return null;
  }
}
