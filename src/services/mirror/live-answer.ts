/**
 * @fileoverview Reads the body of an answer to a live request.
 * @module services/mirror/live-answer
 */

import { serializationError } from '@cyanheads/mcp-ts-core/errors';

/**
 * Longest body that is read. The largest one measured has 25 MB: a page of 100 papers that name
 * hundreds of authors each.
 */
export const MAX_ANSWER_BYTES = 100_000_000;

/**
 * The body as text. Rejects with `SerializationError`, and ends the transfer, once a body is longer
 * than {@link MAX_ANSWER_BYTES}. Another try would not change that.
 */
export async function readAnswer(response: Response): Promise<string> {
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  // Leaving the loop early cancels the body.
  for await (const chunk of response.body ?? []) {
    bytes += chunk.length;
    if (bytes > MAX_ANSWER_BYTES) {
      throw serializationError(`The answer is larger than ${MAX_ANSWER_BYTES / 1_000_000} MB.`);
    }
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}
