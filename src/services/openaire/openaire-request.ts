/**
 * @fileoverview Sends requests to the OpenAIRE Graph API: credentials, pacing, quota, retries, and
 * errors.
 * @module services/openaire/openaire-request
 */

import {
  JsonRpcErrorCode,
  McpError,
  rateLimited,
  serviceUnavailable,
  validationError,
} from '@cyanheads/mcp-ts-core/errors';
import { createPacer, fetchWithTimeout, withExtra, withRetry } from '@cyanheads/mcp-ts-core/utils';
import { readAnswer } from '@/services/mirror/live-answer.js';
import { LIVE_REQUEST_RETRIES, type LiveRequest } from '@/services/mirror/types.js';
import { credentialsRefused } from './openaire-auth.js';
import type { OpenAireParams } from './openaire-params.js';
import type { OpenAireAuth } from './types.js';

const BASE_URL = 'https://api.openaire.eu/graph/v3';

/** Longest one attempt may take, which leaves time for another within a lookup's budget. */
const ATTEMPT_TIMEOUT_MS = 12_000;

/** How long no request starts once the quota is spent. OpenAIRE does not say when it renews. */
const QUOTA_PAUSE_MS = 60_000;

const QUOTA_HEADERS = ['x-ratelimit-limit', 'x-ratelimit-used'] as const;

/** Bytes of a refusal to read, enough for its message and the request it repeats. */
const REFUSAL_BYTES = 4000;

export interface OpenAireGet {
  readonly entity: 'organizations' | 'research-products';
  /**
   * The parameters hold text that a caller typed for an organization. A refusal repeats the whole
   * request, so then none of it reaches an error or a log.
   */
  readonly isPrivate: boolean;
  readonly params: OpenAireParams;
}

/** Sends one request and returns the JSON of the answer. Rejects as `OpenAireClient` describes. */
type OpenAireRequester = (get: OpenAireGet, request: LiveRequest) => Promise<unknown>;

/** The wait in whole seconds that a rate limit asks for. */
function retryAfterSeconds(value: unknown, cooldownMs: number): number {
  const stated =
    typeof value === 'number' || /^\d+$/.test(String(value))
      ? Number(value)
      : (Date.parse(String(value)) - Date.now()) / 1000;
  return Math.max(1, Math.ceil(Number.isFinite(stated) ? stated : 0), Math.ceil(cooldownMs / 1000));
}

/** The reason OpenAIRE gives for refusing a request, or null when it gives none. */
function refusalOf(error: McpError): string | null {
  try {
    const { message } = JSON.parse(String(error.data?.body)) as { message?: unknown };
    return typeof message === 'string' ? message : null;
  } catch {
    // Only the wording is lost: the caller still learns that the request was refused.
    return null;
  }
}

/** Creates the requester with its own queue, so a process needs exactly one. */
export function createOpenAireRequester(auth: OpenAireAuth | null): OpenAireRequester {
  const pacer = createPacer({
    name: 'openaire',
    maxConcurrent: 2,
    minStartGapMs: 500,
    limits: [{ requests: 7000, perMs: 3_600_000 }],
    cooldown: { baseMs: 5000, maxMs: 60_000 },
  });
  let quotaOpensAt = 0;

  function noteQuota(read: (name: string) => unknown): void {
    const [limit, used] = QUOTA_HEADERS.map((name) => Number(read(name) ?? Number.NaN));
    if (limit !== undefined && used !== undefined && used >= limit) {
      quotaOpensAt = Date.now() + QUOTA_PAUSE_MS;
    }
  }

  async function send(
    { entity, isPrivate, params }: OpenAireGet,
    { context, deadlineAt }: LiveRequest,
    signal: AbortSignal,
    token: string | null,
  ): Promise<unknown> {
    const pauseMs = quotaOpensAt - Date.now();
    if (pauseMs > 0) {
      const retryAfter = Math.ceil(pauseMs / 1000);
      throw rateLimited('The request quota is spent.', { retryAfter, retryable: false });
    }
    const url = `${BASE_URL}/${entity}?${new URLSearchParams(params)}`;
    const timeoutMs = Math.max(1, Math.min(ATTEMPT_TIMEOUT_MS, deadlineAt - Date.now()));
    let text: string;
    try {
      const response = await fetchWithTimeout(
        url,
        timeoutMs,
        withExtra(context, { endpoint: `openaire-${entity}` }),
        {
          headers: {
            accept: 'application/json',
            ...(token && { authorization: `Bearer ${token}` }),
          },
          signal,
          expectedStatuses: [400],
          errorBodyLimit: isPrivate ? 0 : REFUSAL_BYTES,
          errorHeaders: [...QUOTA_HEADERS],
        },
      );
      noteQuota((name) => response.headers.get(name));
      text = await readAnswer(response);
    } catch (error) {
      const headers = error instanceof McpError ? error.data?.headers : undefined;
      if (headers) noteQuota((name) => (headers as Record<string, string>)[name]);
      throw error;
    }
    try {
      return JSON.parse(text) as unknown;
    } catch (cause) {
      // The parser's message quotes the start of the text.
      throw serviceUnavailable(
        'OpenAIRE answered with a page instead of data.',
        undefined,
        isPrivate ? undefined : { cause },
      );
    }
  }

  function toClientError(error: unknown, isPrivate: boolean): McpError {
    const code = error instanceof McpError ? error.code : undefined;
    const data = error instanceof McpError ? error.data : undefined;
    if (code === JsonRpcErrorCode.RateLimited) {
      return rateLimited(
        'The request quota of OpenAIRE is used up for now.',
        {
          reason: 'rate_limited',
          retryAfter: retryAfterSeconds(data?.retryAfter, pacer.cooldown.remainingMs),
        },
        { cause: error },
      );
    }
    if (auth && (code === JsonRpcErrorCode.Unauthorized || code === JsonRpcErrorCode.Forbidden)) {
      return credentialsRefused(error);
    }
    if (error instanceof McpError && data?.status === 400) {
      const refusal = isPrivate ? null : refusalOf(error);
      return validationError(
        refusal ? `OpenAIRE refused the request: ${refusal}` : 'OpenAIRE refused the request.',
      );
    }
    return serviceUnavailable(
      'OpenAIRE could not be read.',
      { reason: 'openaire_unavailable' },
      { cause: error },
    );
  }

  function attempt(get: OpenAireGet, request: LiveRequest, token: string | null): Promise<unknown> {
    const { context, deadlineAt, signal } = request;
    const deadlineMs = deadlineAt - Date.now();
    if (deadlineMs <= 0) return Promise.reject(new Error('The call has no time left.'));
    return withRetry(
      (current) =>
        pacer.run((queued) => send(get, request, queued, token), {
          signal: current.signal,
          maxWaitMs: current.remainingMs,
        }),
      {
        maxRetries: LIVE_REQUEST_RETRIES,
        deadlineMs,
        signal,
        context,
        operation: 'OpenAIRE request',
      },
    );
  }

  return async (get, request) => {
    const { signal } = request;
    signal.throwIfAborted();
    let token = auth ? await auth.getToken(request) : null;
    try {
      return await attempt(get, request, token);
    } catch (error) {
      signal.throwIfAborted();
      const isRefused = error instanceof McpError && error.code === JsonRpcErrorCode.Unauthorized;
      if (!auth || !token || !isRefused) throw toClientError(error, get.isPrivate);
      auth.discard(token);
    }
    // A token can be revoked before its time, so a new one gets one try.
    token = await auth.getToken(request);
    try {
      return await attempt(get, request, token);
    } catch (error) {
      signal.throwIfAborted();
      throw toClientError(error, get.isPrivate);
    }
  };
}
