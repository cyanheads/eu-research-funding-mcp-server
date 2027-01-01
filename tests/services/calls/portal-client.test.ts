/**
 * @fileoverview Tests for the client of live topic files: its requests, retries, and errors.
 * @module tests/services/calls/portal-client.test
 */

import { JsonRpcErrorCode, type McpError } from '@cyanheads/mcp-ts-core/errors';
import type { FetchMockResponder } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPortalClient } from '@/services/calls/portal-client.js';
import { topicFile } from '../../fixtures/portal.js';
import { allText } from '../../helpers/captured-text.js';
import { callScope, failureOf, settle } from '../../helpers/live-request.js';
import {
  answerRequests,
  htmlPage,
  installRoutes,
  noAnswer,
  oversized,
} from '../../helpers/upstream.js';

const START = Date.parse('2026-06-15T12:00:00Z');
const TOPIC = 'HORIZON-INV-2026-01-01';
const ADDRESS =
  'https://ec.europa.eu/info/funding-tenders/opportunities/data/topicDetails/horizon-inv-2026-01-01.json';

const UNAVAILABLE = {
  code: JsonRpcErrorCode.ServiceUnavailable,
  data: { reason: 'portal_unavailable', topic: TOPIC },
};

const client = createPortalClient();
const file = () => Response.json(topicFile());
const validators = (headers: Record<string, string>) => new Response(null, { headers });

beforeEach(() => {
  vi.useFakeTimers({ now: START });
});

afterEach(() => {
  vi.useRealTimers();
});

describe.each([
  ['getTopic', 'GET', () => file()],
  ['getVersion', 'HEAD', () => validators({ etag: '"1"' })],
] as const)('%s', (name, method, answer) => {
  const ask = (scope = callScope(), topic = TOPIC): Promise<unknown> => client[name](topic, scope);

  it(`sends one ${method} request for the file named after the topic in lower case`, async () => {
    const upstream = answerRequests(answer());
    expect(await settle(ask())).not.toBeNull();
    expect(upstream.calls.map(({ request }) => [request.method, request.url])).toEqual([
      [method, ADDRESS],
    ]);
  });

  it('keeps a topic code one part of the address', async () => {
    const upstream = answerRequests(htmlPage(404));
    await settle(ask(callScope(), '../A B/C?x#y'));
    expect(upstream.calls[0]?.request.url).toBe(
      ADDRESS.replace('horizon-inv-2026-01-01', '..%2Fa%20b%2Fc%3Fx%23y'),
    );
  });

  it('gives null for the HTML page with status 404 of an unknown topic', async () => {
    const upstream = answerRequests(htmlPage(404, 'Page not found'));
    expect(await settle(ask())).toBeNull();
    expect(upstream.calls).toHaveLength(1);
  });

  it.each<[string, () => FetchMockResponder]>([
    ['an HTML page with status 200', () => htmlPage()],
    ['status 503', () => htmlPage(503)],
    ['a broken connection', () => () => Promise.reject(new TypeError('fetch failed'))],
  ])('asks again after %s, and fails after three', async (_, failure) => {
    const once = answerRequests(failure(), answer());
    expect(await settle(ask())).not.toBeNull();
    expect(once.calls).toHaveLength(2);

    once.restore();
    const always = answerRequests(failure(), failure(), failure());
    expect(await failureOf(ask())).toMatchObject(UNAVAILABLE);
    expect(always.calls).toHaveLength(3);
  });

  it('says which status it met', async () => {
    answerRequests(htmlPage(403));
    expect(await failureOf(ask())).toMatchObject({
      ...UNAVAILABLE,
      data: { ...UNAVAILABLE.data, status: 403 },
      message: expect.stringContaining('it answered with status 403'),
    });
  });

  it('fails within 25 seconds when the portal does not answer', async () => {
    installRoutes({ match: /^/, respond: noAnswer });
    expect(await failureOf(ask())).toMatchObject({
      ...UNAVAILABLE,
      message: expect.stringContaining('it did not answer in time'),
    });
    expect(Date.now() - START).toBeLessThanOrEqual(25_100);
  });

  it('fails without a request when the call has no time left', async () => {
    const upstream = answerRequests();
    expect(await failureOf(ask(callScope({ budgetMs: 0 })))).toMatchObject(UNAVAILABLE);
    expect(upstream.calls).toHaveLength(0);
  });

  it('ends with the reason of the signal when the call is cancelled', async () => {
    const reason = new Error('The caller left.');
    const controller = new AbortController();
    const upstream = answerRequests((request) => {
      setTimeout(() => controller.abort(reason), 300);
      return noAnswer(request);
    });
    expect(await failureOf(ask(callScope({ signal: controller.signal })))).toBe(reason);
    expect(await failureOf(ask(callScope({ signal: controller.signal })))).toBe(reason);
    expect(upstream.calls).toHaveLength(1);
  });
});

describe('getTopic', () => {
  it('fails once for a file above the largest size', async () => {
    const upstream = answerRequests(oversized(file()));
    expect(await failureOf(client.getTopic(TOPIC, callScope()))).toMatchObject(UNAVAILABLE);
    expect(upstream.calls).toHaveLength(1);
  });

  it('fails once for a file in an unknown form, without its content in the message', async () => {
    const upstream = answerRequests(
      Response.json({ TopicDetails: { title: 'A secret title', identifier: 5 } }),
    );
    const error = await failureOf(client.getTopic(TOPIC, callScope()));
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: { reason: 'unsupported_topic_format', topic: TOPIC, retryable: false },
      message: expect.stringContaining('unknown format'),
    });
    expect(allText(error)).not.toContain('A secret title');
    expect(upstream.calls).toHaveLength(1);
  });

  it('keeps the page of an error out of what a caller sees', async () => {
    answerRequests(
      htmlPage(500, 'Trace 1234'),
      htmlPage(200, 'Trace 1234'),
      htmlPage(500, 'Trace 1234'),
    );
    const error = await failureOf(client.getTopic(TOPIC, callScope()));
    expect(error).toMatchObject({
      ...UNAVAILABLE,
      data: { reason: 'portal_unavailable', status: 500 },
    });
    const { data, message } = error as McpError;
    expect(allText({ data, message })).not.toMatch(/Trace 1234|<html/);
  });
});

describe('getVersion', () => {
  it.each([
    [
      { etag: '"a-1"', 'last-modified': 'Tue, 22 Dec 2026 10:00:00 GMT' },
      '"a-1"',
      'Tue, 22 Dec 2026 10:00:00 GMT',
    ],
    [{ etag: 'W/"a-1"' }, 'W/"a-1"', null],
    [{}, null, null],
  ])('gives the validators exactly as sent: %j', async (headers, etag, last_modified) => {
    answerRequests(validators({ 'content-type': 'application/json', ...headers }));
    expect(await settle(client.getVersion(TOPIC, callScope()))).toEqual({ etag, last_modified });
  });
});
