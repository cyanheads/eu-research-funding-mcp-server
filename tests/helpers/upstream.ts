/**
 * @fileoverview Stands in for the network: answers to outgoing requests, and a failed test for every
 * request that has none.
 * @module tests/helpers/upstream
 */

import {
  createFetchMock,
  type FetchMockHarness,
  type FetchMockResponder,
  type FetchMockRoute,
} from '@cyanheads/mcp-ts-core/testing';
import { expect, onTestFinished } from 'vitest';
import { MAX_ANSWER_BYTES } from '@/services/mirror/live-answer.js';

/**
 * Replaces `fetch` until the test ends.
 *
 * A request without a route is rejected. The code under test can turn that rejection into an error
 * of its own, so the test also fails at its end, naming the request.
 */
export function installRoutes(...routes: FetchMockRoute[]): FetchMockHarness {
  const upstream = createFetchMock(routes);
  upstream.install();
  onTestFinished(() => {
    upstream.restore();
    const unexpected = upstream.calls
      .filter(({ route }) => !route)
      .map(({ request }) => `${request.method} ${request.url}`);
    expect(unexpected, 'requests that this test does not expect').toEqual([]);
  });
  return upstream;
}

/** {@link installRoutes} for requests that get the answers in the order given, one each. */
export function answerRequests(...answers: FetchMockResponder[]): FetchMockHarness {
  return installRoutes(...answers.map((respond) => ({ match: /^/, once: true, respond })));
}

/** The parameters of a request, decoded. */
export function paramsOf(request: Request | undefined): Record<string, string> {
  if (!request) throw new Error('There was no such request.');
  return Object.fromEntries(new URL(request.url).searchParams);
}

/** An HTML page, as both services send in place of data when they are in trouble. */
export function htmlPage(status = 200, text = 'Service temporarily unavailable'): Response {
  const body = `<!DOCTYPE html>\n<html lang="en"><head><title>${text}</title></head><body>${text}</body></html>`;
  return new Response(body, { status, headers: { 'content-type': 'text/html; charset=UTF-8' } });
}

/** An answer with so much white space behind it that it is above the limit. No byte of it is wrong. */
export function oversized(answer: Response): Response {
  const space = new Uint8Array(10_000_000).fill(0x20);
  let left = Math.ceil(MAX_ANSWER_BYTES / space.length);
  const padding = new TransformStream<Uint8Array, Uint8Array>({
    flush(controller) {
      while (left-- > 0) controller.enqueue(space);
    },
  });
  return new Response(answer.body?.pipeThrough(padding), answer);
}

/** A request that gets no answer until its caller gives up. */
export function noAnswer(request: Request): Promise<Response> {
  return new Promise((_, reject) => {
    request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true });
  });
}
