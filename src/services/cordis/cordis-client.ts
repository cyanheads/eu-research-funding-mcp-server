/**
 * @fileoverview Reads one project's live record from CORDIS.
 * @module services/cordis/cordis-client
 */

import { JsonRpcErrorCode, McpError, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { fetchWithTimeout, withExtra, withRetry } from '@cyanheads/mcp-ts-core/utils';
import { readAnswer } from '@/services/mirror/live-answer.js';
import { cordisProjectUrl } from '@/services/mirror/programmes.js';
import {
  LIVE_REQUEST_BUDGET_MS,
  LIVE_REQUEST_RETRIES,
  type LiveRequest,
} from '@/services/mirror/types.js';
import { mapCordisRecord } from './cordis-record.js';
import type { CordisClient } from './types.js';

/** Longest one attempt may take, which leaves time for another within the budget. */
const ATTEMPT_TIMEOUT_MS = 12_000;

function unavailable(message: string, cause: unknown, data?: { retryable: false }) {
  return serviceUnavailable(message, { reason: 'cordis_unavailable', ...data }, { cause });
}

/** The body of a project's record, or null when CORDIS answers that there is no such project. */
async function fetchRecord(id: string, request: LiveRequest, signal: AbortSignal, timeMs: number) {
  const url = `${cordisProjectUrl(id)}?format=json`;
  let text: string;
  try {
    const response = await fetchWithTimeout(
      url,
      Math.min(ATTEMPT_TIMEOUT_MS, timeMs),
      withExtra(request.context, { endpoint: 'cordis-project' }),
      {
        headers: { accept: 'application/json' },
        signal,
        expectedStatuses: [404],
        errorBodyLimit: 0,
      },
    );
    text = await readAnswer(response);
  } catch (error) {
    if (error instanceof McpError && error.code === JsonRpcErrorCode.NotFound) return null;
    throw error;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (cause) {
    // An HTML page with status 200 is how CORDIS shows trouble of its own, so it is worth another try.
    throw serviceUnavailable('CORDIS answered with a page instead of a record.', undefined, {
      cause,
    });
  }
}

/** Creates the client. It holds no connection and no cache. */
export function createCordisClient(): CordisClient {
  return {
    async getProject(id, request) {
      const { signal, context } = request;
      signal.throwIfAborted();
      const deadlineMs = Math.min(LIVE_REQUEST_BUDGET_MS, request.deadlineAt - Date.now());
      let record: unknown;
      try {
        if (deadlineMs <= 0) throw new Error('The call has no time left.');
        record = await withRetry(
          (attempt) => fetchRecord(id, request, attempt.signal, attempt.remainingMs),
          {
            maxRetries: LIVE_REQUEST_RETRIES,
            deadlineMs,
            signal,
            context,
            operation: 'CORDIS project record',
          },
        );
      } catch (cause) {
        signal.throwIfAborted();
        throw unavailable('CORDIS could not be read.', cause);
      }
      if (record === null) return null;
      try {
        return mapCordisRecord(record);
      } catch (cause) {
        throw unavailable('CORDIS answered with a record in an unknown form.', cause, {
          retryable: false,
        });
      }
    },
  };
}
