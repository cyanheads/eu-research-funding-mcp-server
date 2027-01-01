/**
 * @fileoverview Reads live topic details from the EU Funding & Tenders Portal.
 * @module services/calls/portal-client
 */

import { JsonRpcErrorCode, McpError, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { fetchWithTimeout, withRetry } from '@cyanheads/mcp-ts-core/utils';
import { readAnswer } from '@/services/mirror/live-answer.js';
import { topicDetailsUrl } from '@/services/mirror/programmes.js';
import {
  LIVE_REQUEST_BUDGET_MS,
  LIVE_REQUEST_RETRIES,
  type LiveRequest,
} from '@/services/mirror/types.js';
import { readTopicDetails, TopicFile } from './topic-details.js';
import type { PortalClient } from './types.js';

/** Longest one attempt may take. The portal answers in about half a second. */
const ATTEMPT_TIMEOUT_MS = 10_000;

const RETRY_DELAY_MS = 500;

function portalUnavailable(topic: string, problem: string, cause?: unknown): McpError {
  const status = cause instanceof McpError ? cause.data?.status : undefined;
  const permanent =
    (typeof status === 'number' &&
      status >= 400 &&
      status < 500 &&
      ![408, 425, 429].includes(status)) ||
    (cause instanceof McpError && cause.code === JsonRpcErrorCode.SerializationError);
  return serviceUnavailable(
    `The EU Funding & Tenders Portal could not be read for topic ${topic}: ${problem}.`,
    {
      reason: 'portal_unavailable',
      topic,
      ...(status !== undefined && { status }),
      ...(permanent && {
        retryable: false,
        recovery: { hint: 'Check the topic directly on the EU Funding & Tenders Portal.' },
      }),
    },
    { cause },
  );
}

/** What went wrong, for the error's message. */
function describe(error: unknown): string {
  if (!(error instanceof McpError)) return 'the request failed';
  if (typeof error.data?.status === 'number') return `it answered with status ${error.data.status}`;
  if (error.data?.reason === 'not_a_topic_file') return 'it sent something other than a topic file';
  return error.code === JsonRpcErrorCode.Timeout
    ? 'it did not answer in time'
    : 'the request failed';
}

/** An answer that is not a topic file, such as an HTML page sent with status 200. */
function notATopicFile(cause?: unknown): McpError {
  return serviceUnavailable(
    'The portal sent something other than a topic file.',
    { reason: 'not_a_topic_file' },
    { cause },
  );
}

/** Sends a request for a topic's file and reads the answer, both within the retries. Null for a 404. */
async function requestFile<T>(
  method: 'GET' | 'HEAD',
  topic: string,
  { context, deadlineAt, signal }: LiveRequest,
  read: (response: Response) => Promise<T> | T,
): Promise<T | null> {
  signal.throwIfAborted();
  const deadlineMs = Math.min(LIVE_REQUEST_BUDGET_MS, deadlineAt - Date.now());
  if (deadlineMs <= 0) throw portalUnavailable(topic, 'no time was left to ask it');
  try {
    return await withRetry(
      async (attempt) => {
        const timeoutMs = Math.min(ATTEMPT_TIMEOUT_MS, attempt.remainingMs);
        const response = await fetchWithTimeout(topicDetailsUrl(topic), timeoutMs, context, {
          method,
          signal: attempt.signal,
          expectedStatuses: [404],
          // An error is a page of the site, which says nothing about the request.
          errorBodyLimit: 0,
        });
        return read(response);
      },
      {
        operation: `portal ${method} topic file`,
        context,
        signal,
        deadlineMs,
        maxRetries: LIVE_REQUEST_RETRIES,
        baseDelayMs: RETRY_DELAY_MS,
      },
    );
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof McpError && error.code === JsonRpcErrorCode.NotFound) return null;
    throw portalUnavailable(topic, describe(error), error);
  }
}

async function readJson(response: Response): Promise<object> {
  const text = await readAnswer(response);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw notATopicFile(error);
  }
  if (typeof json !== 'object' || json === null) throw notATopicFile();
  return json;
}

/** Creates the client. It holds no connection and no cache. */
export function createPortalClient(): PortalClient {
  return {
    async getTopic(topic, request) {
      const json = await requestFile('GET', topic, request, readJson);
      if (json === null) return null;
      const file = TopicFile.safeParse(json);
      if (!file.success) {
        throw serviceUnavailable(
          `The portal file for ${topic} has an unknown format.`,
          { reason: 'unsupported_topic_format', topic, retryable: false },
          { cause: file.error },
        );
      }
      return readTopicDetails(file.data.TopicDetails);
    },

    getVersion(topic, request) {
      return requestFile('HEAD', topic, request, ({ headers }) => {
        if (headers.get('content-type')?.includes('html')) throw notATopicFile();
        return { etag: headers.get('etag'), last_modified: headers.get('last-modified') };
      });
    },
  };
}
