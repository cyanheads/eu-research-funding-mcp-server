/**
 * @fileoverview Exchanges the operator's OpenAIRE credentials for bearer tokens.
 * @module services/openaire/openaire-auth
 */

import { z } from '@cyanheads/mcp-ts-core';
import {
  configurationError,
  JsonRpcErrorCode,
  McpError,
  serviceUnavailable,
} from '@cyanheads/mcp-ts-core/errors';
import { createPacer, fetchWithTimeout, withExtra, withRetry } from '@cyanheads/mcp-ts-core/utils';
import { readAnswer } from '@/services/mirror/live-answer.js';
import {
  LIVE_REQUEST_BUDGET_MS,
  LIVE_REQUEST_RETRIES,
  type LiveRequest,
} from '@/services/mirror/types.js';
import type { OpenAireAuth } from './types.js';

const TOKEN_URL = 'https://aai.openaire.eu/oidc/token';

const ATTEMPT_TIMEOUT_MS = 10_000;

/** How long before its end a token is replaced. */
const RENEW_BEFORE_MS = 60_000;

/** Answers that mean the credentials are wrong. OAuth servers use 400 as well as 401 for it. */
const REFUSALS: ReadonlySet<number> = new Set([
  JsonRpcErrorCode.InvalidParams,
  JsonRpcErrorCode.Unauthorized,
  JsonRpcErrorCode.Forbidden,
]);

const TokenSchema = z.object({
  access_token: z.string().min(1),
  /** Seconds. */
  expires_in: z.coerce.number().positive(),
});

interface OpenAireCredentials {
  readonly clientId: string;
  readonly clientSecret: string;
}

/** The error for refused credentials. It names the variables and never their values. */
export function credentialsRefused(cause: unknown): McpError {
  return configurationError(
    'OpenAIRE refused the credentials in OPENAIRE_CLIENT_ID and OPENAIRE_CLIENT_SECRET.',
    undefined,
    { cause },
  );
}

/** Creates the token source. It makes no request until the first `getToken()`. */
export function createOpenAireAuth({ clientId, clientSecret }: OpenAireCredentials): OpenAireAuth {
  const authorization = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
  // Callers without a token queue here, so the first one fetches it for all of them.
  const queue = createPacer({ name: 'openaire-token', maxConcurrent: 1 });
  let held: { renewAt: number; value: string } | null = null;

  async function exchange(request: LiveRequest, signal: AbortSignal, timeoutMs: number) {
    const response = await fetchWithTimeout(
      TOKEN_URL,
      Math.min(ATTEMPT_TIMEOUT_MS, timeoutMs),
      withExtra(request.context, { endpoint: 'openaire-token' }),
      {
        method: 'POST',
        headers: { accept: 'application/json', authorization },
        body: new URLSearchParams({ grant_type: 'client_credentials' }),
        // A redirect would carry the grant to an address that was not chosen here.
        redirect: 'error',
        signal,
        // The answer can repeat the client ID, so it stays out of errors and logs.
        errorBodyLimit: 0,
      },
    );
    const answer = await readAnswer(response)
      .then((text): unknown => JSON.parse(text))
      .catch(() => null);
    const token = TokenSchema.safeParse(answer);
    if (!token.success) throw serviceUnavailable('OpenAIRE sent no token.');
    const { access_token, expires_in } = token.data;
    held = { value: access_token, renewAt: Date.now() + expires_in * 1000 - RENEW_BEFORE_MS };
    return access_token;
  }

  return {
    discard(token) {
      if (held?.value === token) held = null;
    },
    async getToken(request) {
      const { context, deadlineAt, signal } = request;
      signal.throwIfAborted();
      if (held && Date.now() < held.renewAt) return held.value;
      const deadlineMs = Math.min(LIVE_REQUEST_BUDGET_MS, deadlineAt - Date.now());
      try {
        if (deadlineMs <= 0) throw new Error('The call has no time left.');
        return await withRetry(
          (attempt) =>
            queue.run(
              async (queued) =>
                held && Date.now() < held.renewAt
                  ? held.value
                  : exchange(request, queued, attempt.remainingMs),
              { signal: attempt.signal },
            ),
          {
            maxRetries: LIVE_REQUEST_RETRIES,
            deadlineMs,
            signal,
            context,
            operation: 'OpenAIRE token',
          },
        );
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof McpError && REFUSALS.has(error.code)) throw credentialsRefused(error);
        throw serviceUnavailable(
          'The token service of OpenAIRE could not be reached.',
          { reason: 'openaire_unavailable' },
          { cause: error },
        );
      }
    },
  };
}
