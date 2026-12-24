/**
 * @fileoverview Keeps an answer that takes several reads on one copy of the data. A build can replace
 * a dataset between two reads, and what they return then does not belong together.
 * @module services/mirror/one-copy
 */

import { conflict, McpError, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';

const MIRROR_CHANGED = 'mirror_changed';

/** Throws `Conflict`, reason `mirror_changed`, when a read saw another copy than the expected one. */
export function assertSameCopy(read: { readonly revision: number }, revision: number): void {
  if (read.revision === revision) return;
  throw conflict('The local copy was replaced between two reads.', { reason: MIRROR_CHANGED });
}

function isCopyChange(error: unknown): boolean {
  return error instanceof McpError && error.data?.reason === MIRROR_CHANGED;
}

/**
 * Runs `answer`, and once more from the start when the data was replaced between its reads, as
 * {@link assertSameCopy} and `ReaderPool.readRows()` report it.
 *
 * Rejects with `ServiceUnavailable`, reason `mirror_building`, when that happens again.
 */
export async function onOneCopy<T>(answer: () => Promise<T>): Promise<T> {
  try {
    return await answer();
  } catch (error) {
    if (!isCopyChange(error)) throw error;
  }
  try {
    return await answer();
  } catch (error) {
    if (!isCopyChange(error)) throw error;
    throw serviceUnavailable(
      'The local copy was replaced while this call read it.',
      { reason: 'mirror_building' },
      { cause: error },
    );
  }
}
