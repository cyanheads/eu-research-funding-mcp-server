/**
 * @fileoverview Requests to the hosts the source files come from. A request may take any time as
 * long as the source keeps sending, so it is bounded by silence and not by its length.
 * @module services/mirror/source-request
 */

import { McpError, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { errorCode } from './build-failure.js';
import type { SourceVersion } from './types.js';

/** Longest wait for the headers of an answer. */
const HEADERS_TIMEOUT_MS = 30_000;

/** Longest wait for the next part of a body. */
const IDLE_TIMEOUT_MS = 60_000;

const REDIRECT_STATUSES = [301, 302, 303, 307, 308];

/** Most redirects that a request follows. */
const MAX_REDIRECTS = 5;

export interface SourceRequest {
  /** Statuses the caller deals with. Any other one counts as a failure of the source. */
  readonly expected: readonly number[];
  readonly headers: Readonly<Record<string, string>>;
  readonly method: 'GET' | 'HEAD';
  readonly signal: AbortSignal;
  readonly url: string;
}

export interface SourceAnswer {
  /** The body as it arrives, with any compression undone. Rejects as the request does. */
  body(): AsyncIterable<Uint8Array>;
  /** Ends the transfer of a body that nobody reads. */
  discard(): Promise<void>;
  readonly headers: Headers;
  readonly status: number;
}

function sourceUnreachable(url: string, problem: string, cause?: unknown): McpError {
  const { host } = new URL(url);
  return serviceUnavailable(
    `${host} could not be read: ${problem}.`,
    { reason: 'source_unreachable' },
    { cause },
  );
}

/** Whether an address belongs to the EU, as those of every source do. */
function isAddressOfEu({ hostname, protocol }: URL): boolean {
  return protocol === 'https:' && (hostname === 'europa.eu' || hostname.endsWith('.europa.eu'));
}

/** `fetch` that follows redirects within the addresses of the EU. */
async function fetchFromEu(url: string, init: RequestInit): Promise<Response> {
  let address = url;
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const response = await fetch(address, { ...init, redirect: 'manual' });
    const location = response.headers.get('location');
    if (!REDIRECT_STATUSES.includes(response.status) || location === null) return response;
    await response.body?.cancel();
    const next = new URL(location, address);
    if (!isAddressOfEu(next)) {
      throw sourceUnreachable(
        url,
        `it redirected to ${next.host}, which is not an address of the EU`,
      );
    }
    address = next.href;
  }
  throw sourceUnreachable(url, `it redirected more than ${MAX_REDIRECTS} times`);
}

/** Ends a request when nothing arrives for a while. */
class SilenceTimer {
  readonly #controller = new AbortController();
  #timer: NodeJS.Timeout | undefined;

  readonly signal = this.#controller.signal;

  restart(limitMs: number): void {
    this.stop();
    this.#timer = setTimeout(() => this.#controller.abort(), limitMs);
  }

  stop(): void {
    clearTimeout(this.#timer);
  }
}

/**
 * Sends a request and resolves with the headers of the answer. Redirects are followed within the
 * addresses of the EU.
 *
 * Rejects with `ServiceUnavailable`, reason `source_unreachable`, when the source does not answer,
 * stops sending, redirects elsewhere, or answers with an error or a web page, and with the signal's
 * reason when it aborts.
 */
export async function requestSource(request: SourceRequest): Promise<SourceAnswer> {
  const { expected, headers, method, signal, url } = request;
  signal.throwIfAborted();
  const silence = new SilenceTimer();

  const failure = (error: unknown, limitMs: number): unknown => {
    if (signal.aborted) return signal.reason;
    if (error instanceof McpError) return error;
    if (silence.signal.aborted) {
      return sourceUnreachable(url, `it sent nothing for ${limitMs / 1000} seconds`, error);
    }
    const code = errorCode(error);
    return sourceUnreachable(url, `the connection failed${code ? ` (${code})` : ''}`, error);
  };

  let response: Response;
  silence.restart(HEADERS_TIMEOUT_MS);
  try {
    const either = AbortSignal.any([signal, silence.signal]);
    response = await fetchFromEu(url, { method, headers, signal: either });
  } catch (error) {
    throw failure(error, HEADERS_TIMEOUT_MS);
  } finally {
    silence.stop();
  }

  const { status } = response;
  const discard = async () => {
    await response.body?.cancel();
  };
  if (!expected.includes(status)) {
    await discard();
    throw sourceUnreachable(url, `it answered with status ${status}`);
  }
  // Answers without a file, such as a 416, can come with a page that explains them.
  if (response.ok && response.headers.get('content-type')?.includes('html')) {
    await discard();
    throw sourceUnreachable(url, 'it answered with a web page');
  }

  return {
    discard,
    headers: response.headers,
    status,
    async *body() {
      if (!response.body) return;
      silence.restart(IDLE_TIMEOUT_MS);
      try {
        for await (const chunk of response.body) {
          silence.stop();
          yield chunk;
          silence.restart(IDLE_TIMEOUT_MS);
        }
      } catch (error) {
        throw failure(error, IDLE_TIMEOUT_MS);
      } finally {
        silence.stop();
      }
    },
  };
}

/** Validators of an answer, exactly as received. */
export function versionOf(headers: Headers): SourceVersion {
  return { etag: headers.get('etag'), last_modified: headers.get('last-modified') };
}

/** Whether two versions are known to be of the same file. False when the source gave no validator. */
export function isSameVersion(a: SourceVersion, b: SourceVersion): boolean {
  if (a.etag !== null && b.etag !== null) return a.etag === b.etag;
  return a.last_modified !== null && a.last_modified === b.last_modified;
}
