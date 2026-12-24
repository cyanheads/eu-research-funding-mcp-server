/**
 * @fileoverview Tests for how requests to OpenAIRE are sent and how their failures are reported:
 * retries, the quota, credentials, cancellation, and what may not reach an error or the log.
 * @module tests/services/openaire/openaire-request.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import type { FetchMockResponder } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOpenAireAuth } from '@/services/openaire/openaire-auth.js';
import { createOpenAireClient } from '@/services/openaire/openaire-client.js';
import type { OpenAireClient } from '@/services/openaire/types.js';
import {
  answerPage,
  errorAnswer,
  organizationRecord,
  productQuery,
  productRecord,
} from '../../fixtures/openaire.js';
import { allText, captureLog, linesWith } from '../../helpers/captured-text.js';
import { callScope, failureOf, settle } from '../../helpers/live-request.js';
import {
  answerRequests,
  htmlPage,
  installRoutes,
  noAnswer,
  oversized,
} from '../../helpers/upstream.js';

const UNAVAILABLE = {
  code: JsonRpcErrorCode.ServiceUnavailable,
  data: { reason: 'openaire_unavailable' },
};
const RATE_LIMITED = { code: JsonRpcErrorCode.RateLimited, data: { reason: 'rate_limited' } };

const START = Date.parse('2026-06-15T12:00:00Z');

beforeEach(() => {
  vi.useFakeTimers({ now: START });
});

afterEach(() => {
  vi.useRealTimers();
});

const onePage = () => answerPage([productRecord()]);
const tooMany = (headers: Record<string, string> = {}) =>
  errorAnswer(429, 'Too many requests', '/graph/v3/research-products', headers);
const networkError = (message: string) => () => Promise.reject(new TypeError(message));

/** Searches for the products of one project, a different one for each `project`. */
function search(client: OpenAireClient, scope = callScope(), project = '101000001') {
  return client.searchProducts(productQuery({ project_ids: [project] }), scope);
}

describe('a request to OpenAIRE', () => {
  it('goes to version 3 of the Graph API, asks for JSON, and carries no credentials', async () => {
    const upstream = answerRequests(onePage());
    await settle(search(createOpenAireClient({ auth: null })));
    const request = upstream.calls[0]?.request;
    const url = new URL(request?.url ?? '');
    expect(url.origin + url.pathname).toBe('https://api.openaire.eu/graph/v3/research-products');
    expect(request?.headers.get('accept')).toBe('application/json');
    expect(request?.headers.has('authorization')).toBe(false);
  });

  it.each<[string, FetchMockResponder]>([
    ['status 500', errorAnswer(500, 'Internal server error')],
    ['status 503', errorAnswer(503, 'Unavailable')],
    ['an HTML page with status 200', htmlPage()],
    ['an empty body', new Response('')],
    ['a broken connection', networkError('fetch failed')],
  ])('is repeated after %s', async (_, failure) => {
    const upstream = answerRequests(failure, onePage());
    const page = await settle(search(createOpenAireClient({ auth: null })));
    expect(page.products).toHaveLength(1);
    expect(upstream.calls).toHaveLength(2);
  });

  it.each<[string, () => FetchMockResponder]>([
    ['status 500', () => errorAnswer(500, 'Internal server error')],
    ['an HTML page with status 200', () => htmlPage()],
    ['a broken connection', () => networkError('fetch failed')],
  ])('is an outage after three times %s', async (_, failure) => {
    const upstream = answerRequests(failure(), failure(), failure());
    const error = await failureOf(search(createOpenAireClient({ auth: null })));
    expect(error).toMatchObject({ ...UNAVAILABLE, message: 'OpenAIRE could not be read.' });
    expect(upstream.calls).toHaveLength(3);
  });

  it('is an outage after one answer above the largest size', async () => {
    const upstream = answerRequests(oversized(onePage()));
    const error = await failureOf(search(createOpenAireClient({ auth: null })));
    expect(error).toMatchObject(UNAVAILABLE);
    expect(upstream.calls).toHaveLength(1);
  });

  it('is an outage when OpenAIRE does not answer, within 25 seconds', async () => {
    installRoutes({ match: /^/, respond: noAnswer });
    const error = await failureOf(search(createOpenAireClient({ auth: null })));
    expect(error).toMatchObject(UNAVAILABLE);
    expect(Date.now() - START).toBeLessThanOrEqual(25_100);
  });

  it('ends with the time that is left to the call when that is less', async () => {
    installRoutes({ match: /^/, respond: noAnswer });
    const scope = callScope({ budgetMs: 3000 });
    expect(await failureOf(search(createOpenAireClient({ auth: null }), scope))).toMatchObject(
      UNAVAILABLE,
    );
    expect(Date.now() - START).toBeLessThanOrEqual(3100);
  });

  it.each([0, -5000])('is not sent with %i ms left', async (budgetMs) => {
    const upstream = answerRequests();
    const client = createOpenAireClient({ auth: null });
    expect(await failureOf(search(client, callScope({ budgetMs })))).toMatchObject(UNAVAILABLE);
    expect(upstream.calls).toHaveLength(0);
  });

  it('is one of at most two at a time, and starts half a second after the one before', async () => {
    const starts: number[] = [];
    let open = 0;
    let mostOpen = 0;
    installRoutes({
      match: /^/,
      respond: async () => {
        starts.push(Date.now());
        open += 1;
        mostOpen = Math.max(mostOpen, open);
        await new Promise((resolve) => setTimeout(resolve, 2000));
        open -= 1;
        return onePage();
      },
    });
    const client = createOpenAireClient({ auth: null });
    const projects = ['101000001', '101000002', '101000003', '101000004', '101000005'];
    await settle(Promise.all(projects.map((project) => search(client, callScope(), project))));
    expect(starts).toHaveLength(5);
    expect(mostOpen).toBe(2);
    for (const [index, start] of starts.slice(1).entries()) {
      expect(start - (starts[index] ?? 0)).toBeGreaterThanOrEqual(500);
    }
  });
});

describe('a request that OpenAIRE refuses', () => {
  it('fails once, as an input error with the reason given', async () => {
    const message = 'Too many logical operators found. Max allowed is 4, found: 5.';
    const upstream = answerRequests(errorAnswer(400, message));
    const error = await failureOf(search(createOpenAireClient({ auth: null })));
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      message: `OpenAIRE refused the request: ${message}`,
    });
    expect(error).not.toMatchObject({ data: { reason: expect.anything() } });
    expect(upstream.calls).toHaveLength(1);
  });

  it.each([
    ['a page', () => htmlPage(400)],
    ['no message', () => Response.json({ code: 400 }, { status: 400 })],
    ['nothing', () => new Response(null, { status: 400 })],
  ])('is an input error without a reason when the answer is %s', async (_, answer) => {
    answerRequests(answer());
    expect(await failureOf(search(createOpenAireClient({ auth: null })))).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      message: 'OpenAIRE refused the request.',
    });
  });
});

describe('the quota of OpenAIRE', () => {
  it('is waited for when the answer says how long and the call has the time', async () => {
    const sentAt: number[] = [];
    const at = (answer: () => Response) => () => {
      sentAt.push(Date.now());
      return answer();
    };
    answerRequests(
      at(() => tooMany({ 'retry-after': '8' })),
      at(onePage),
    );
    const page = await settle(search(createOpenAireClient({ auth: null })));
    expect(page.products).toHaveLength(1);
    expect((sentAt[1] ?? 0) - (sentAt[0] ?? 0)).toBeGreaterThanOrEqual(8000);
  });

  it.each([
    ['seconds', '90'],
    ['a date', 'Mon, 15 Jun 2026 12:01:30 GMT'],
  ])('fails at once with the wait that the answer gives in %s', async (_, retryAfter) => {
    const upstream = answerRequests(tooMany({ 'retry-after': retryAfter }));
    const error = await failureOf(search(createOpenAireClient({ auth: null })));
    expect(error).toMatchObject({
      ...RATE_LIMITED,
      data: { reason: 'rate_limited', retryAfter: 90 },
    });
    expect(upstream.calls).toHaveLength(1);
  });

  it('gives a wait in whole seconds when no answer names one', async () => {
    const upstream = answerRequests(tooMany(), tooMany(), tooMany());
    const error = await failureOf(search(createOpenAireClient({ auth: null })));
    expect(error).toMatchObject(RATE_LIMITED);
    const { retryAfter } = (error as { data: { retryAfter: number } }).data;
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);
    expect(upstream.calls).toHaveLength(3);
  });

  it('holds back other calls too, and says for how long', async () => {
    const upstream = answerRequests(tooMany({ 'retry-after': '45' }));
    const client = createOpenAireClient({ auth: null });
    await failureOf(search(client));
    vi.advanceTimersByTime(5000);
    const error = await failureOf(search(client, callScope(), '101000002'));
    expect(error).toMatchObject(RATE_LIMITED);
    const { retryAfter } = (error as { data: { retryAfter: number } }).data;
    expect(retryAfter).toBeGreaterThanOrEqual(35);
    expect(retryAfter).toBeLessThanOrEqual(45);
    expect(upstream.calls).toHaveLength(1);
  });

  it.each<[string, FetchMockResponder, boolean]>([
    ['an answer', () => withQuota(onePage(), '7199', '7199'), true],
    ['a refusal', () => withQuota(errorAnswer(400, 'Unknown parameter: x'), '60', '61'), false],
  ])('stops requests for a minute once %s says that it is spent', async (_, last, isAnswer) => {
    const upstream = answerRequests(last, onePage());
    const client = createOpenAireClient({ auth: null });
    const first = search(client);
    if (isAnswer) expect((await settle(first)).products).toHaveLength(1);
    else expect(await failureOf(first)).toMatchObject({ code: JsonRpcErrorCode.ValidationError });

    const refused = await failureOf(search(client, callScope(), '101000002'));
    expect(refused).toMatchObject(RATE_LIMITED);
    expect((refused as { data: { retryAfter: number } }).data.retryAfter).toBeLessThanOrEqual(60);
    expect(upstream.calls).toHaveLength(1);

    vi.advanceTimersByTime(121_000);
    expect((await settle(search(client, callScope(), '101000002'))).products).toHaveLength(1);
  });

  it('does not keep an answer in the cache from being served', async () => {
    const upstream = answerRequests(() => withQuota(onePage(), '60', '60'));
    const client = createOpenAireClient({ auth: null });
    const first = await settle(search(client));
    expect(await settle(search(client))).toEqual(first);
    expect(upstream.calls).toHaveLength(1);
  });

  it('counts as open while some of it is left', async () => {
    answerRequests(() => withQuota(onePage(), '7199', '7198'), onePage());
    const client = createOpenAireClient({ auth: null });
    await settle(search(client));
    expect((await settle(search(client, callScope(), '101000002'))).products).toHaveLength(1);
  });

  function withQuota(answer: Response, limit: string, used: string): Response {
    answer.headers.set('x-ratelimit-limit', limit);
    answer.headers.set('x-ratelimit-used', used);
    return answer;
  }
});

describe('a cancelled call', () => {
  const reason = new Error('The caller left.');

  it('sends no request when it was cancelled before', async () => {
    const upstream = answerRequests();
    const scope = callScope({ signal: AbortSignal.abort(reason) });
    const client = createOpenAireClient({ auth: null });
    expect(await failureOf(search(client, scope))).toBe(reason);
    expect(await failureOf(client.findOrganizations({ name: 'Example' }, scope))).toBe(reason);
    expect(upstream.calls).toHaveLength(0);
  });

  it('ends an open request with the reason of the signal and does not repeat it', async () => {
    const controller = new AbortController();
    const upstream = answerRequests((request) => {
      setTimeout(() => controller.abort(reason), 300);
      return noAnswer(request);
    });
    const scope = callScope({ signal: controller.signal });
    expect(await failureOf(search(createOpenAireClient({ auth: null }), scope))).toBe(reason);
    expect(upstream.calls).toHaveLength(1);
  });

  it('ends the pause before a repeated request', async () => {
    const controller = new AbortController();
    const upstream = answerRequests(() => {
      setTimeout(() => controller.abort(reason), 100);
      return errorAnswer(500, 'Internal server error');
    });
    const scope = callScope({ signal: controller.signal });
    expect(await failureOf(search(createOpenAireClient({ auth: null }), scope))).toBe(reason);
    expect(upstream.calls).toHaveLength(1);
  });

  it('leaves the queue to the other calls', async () => {
    const controller = new AbortController();
    const upstream = answerRequests(onePage(), onePage());
    const client = createOpenAireClient({ auth: null });
    const first = search(client);
    const cancelled = search(client, callScope({ signal: controller.signal }), '101000002');
    const last = search(client, callScope(), '101000003');
    controller.abort(reason);
    expect(await failureOf(cancelled)).toBe(reason);
    expect((await settle(first)).total).toBe(1);
    expect((await settle(last)).total).toBe(1);
    expect(upstream.calls).toHaveLength(2);
  });
});

describe('the name in an organization lookup', () => {
  // A participant can be one person, listed under a name of their own.
  const NAME = 'Zzyzx Quibblewick Consulting';
  const PATH = `/graph/v3/organizations?legalName=%22Zzyzx+Quibblewick+Consulting%22&pageSize=100`;
  const PARTS = /zzyzx|quibblewick/i;

  /** The lines with the name in the error of a lookup and in everything logged meanwhile. */
  async function tracesOf(...answers: FetchMockResponder[]): Promise<string[]> {
    const log = captureLog();
    answerRequests(...answers);
    const client = createOpenAireClient({ auth: null });
    const error = await failureOf(client.findOrganizations({ name: NAME }, callScope()));
    // The texts that must not hold the name are there to be searched.
    expect(allText(error)).toMatch(/OpenAIRE/);
    expect(log()).not.toBe('');
    return linesWith(`${allText(error)}\n${log()}`, PARTS);
  }

  it('stays out of the error and the log when OpenAIRE refuses the request', async () => {
    const refusal = errorAnswer(400, `Mismatched quotes in input: "${NAME}`, PATH);
    expect(await tracesOf(refusal)).toEqual([]);
  });

  it('stays out of the error and the log when OpenAIRE fails', async () => {
    const failure = () => errorAnswer(500, `No result for ${NAME}`, PATH);
    expect(await tracesOf(failure, failure, failure)).toEqual([]);
  });

  it('stays out of the error and the log when the quota is used up', async () => {
    const refusal = errorAnswer(429, `Slow down: ${NAME}`, PATH, { 'retry-after': '90' });
    expect(await tracesOf(refusal)).toEqual([]);
  });

  it('stays out of the error and the log when the connection breaks', async () => {
    const failure = networkError(`Malformed response fetching "https://api.openaire.eu${PATH}"`);
    expect(await tracesOf(failure, failure, failure)).toEqual([]);
  });

  it.each([
    ['a page', () => htmlPage(200, NAME)],
    ['a line of text', () => new Response(`${NAME}: try again later`)],
    ['a quoted text', () => new Response(`"${NAME}" not found`)],
    ['data in an unknown form', () => Response.json({ header: { numFound: NAME }, results: NAME })],
  ])('stays out of the error and the log when the answer is %s', async (_, answer) => {
    const log = captureLog();
    installRoutes({ match: /^/, respond: answer });
    const client = createOpenAireClient({ auth: null });
    const error = await failureOf(client.findOrganizations({ name: NAME }, callScope()));
    expect(error).toMatchObject(UNAVAILABLE);
    expect(linesWith(`${allText(error)}\n${log()}`, PARTS)).toEqual([]);
  });
});

describe('credentials', () => {
  const CLIENT_ID = 'example-service-id';
  const CLIENT_SECRET = 's3cret-Example-Value';
  const BASIC = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64');
  const SECRETS = new RegExp([CLIENT_ID, CLIENT_SECRET, BASIC, 'token-[a-z]'].join('|'));
  const REFUSED = {
    code: JsonRpcErrorCode.ConfigurationError,
    message: 'OpenAIRE refused the credentials in OPENAIRE_CLIENT_ID and OPENAIRE_CLIENT_SECRET.',
  };

  const isTokenRequest = (request: Request) =>
    new URL(request.url).origin === 'https://aai.openaire.eu';
  const token =
    (value: string, expiresIn = 3600) =>
    () =>
      Response.json({ access_token: value, expires_in: expiresIn, token_type: 'Bearer' });

  /** A client with credentials. `tokens` and `answers` are served in order, one each. */
  function clientWith(tokens: FetchMockResponder[], answers: FetchMockResponder[]) {
    const upstream = installRoutes(
      ...tokens.map((respond) => ({ match: isTokenRequest, once: true, respond })),
      ...answers.map((respond) => ({
        match: (request: Request) => !isTokenRequest(request),
        once: true,
        respond,
      })),
    );
    const auth = createOpenAireAuth({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
    const client = createOpenAireClient({ auth });
    const sent = (isToken: boolean) =>
      upstream.calls.map(({ request }) => request).filter((it) => isTokenRequest(it) === isToken);
    return { client, exchanges: () => sent(true), requests: () => sent(false) };
  }

  it('are exchanged for a token, which goes with the request', async () => {
    const { client, exchanges, requests } = clientWith([token('token-a')], [onePage()]);
    await settle(search(client));
    const [exchange] = exchanges();
    expect(exchange?.url).toBe('https://aai.openaire.eu/oidc/token');
    expect(exchange?.method).toBe('POST');
    expect(exchange?.headers.get('authorization')).toBe(`Basic ${BASIC}`);
    expect(await exchange?.text()).toBe('grant_type=client_credentials');
    expect(requests()[0]?.headers.get('authorization')).toBe('Bearer token-a');
    expect(requests()[0]?.url).not.toMatch(SECRETS);
  });

  it('are of no use when the answer to them is above the largest size', async () => {
    const { client, exchanges, requests } = clientWith(
      Array.from({ length: 3 }, () => () => oversized(token('token-a')())),
      [],
    );
    expect(await failureOf(search(client))).toMatchObject(UNAVAILABLE);
    expect(exchanges()).toHaveLength(3);
    expect(requests()).toEqual([]);
  });

  it('are exchanged once for four calls at the same time', async () => {
    const { client, exchanges, requests } = clientWith(
      [token('token-a')],
      [onePage(), onePage(), onePage(), onePage()],
    );
    const projects = ['101000001', '101000002', '101000003', '101000004'];
    const pages = await settle(
      Promise.all(projects.map((project) => search(client, callScope(), project))),
    );
    expect(pages.map(({ total }) => total)).toEqual([1, 1, 1, 1]);
    expect(exchanges()).toHaveLength(1);
    expect(requests().map((it) => it.headers.get('authorization'))).toEqual(
      Array.from({ length: 4 }, () => 'Bearer token-a'),
    );
  });

  it('are exchanged again a minute before the token ends, and not earlier', async () => {
    const { client, exchanges, requests } = clientWith(
      [token('token-a', 600), token('token-b', 600)],
      [onePage(), onePage(), onePage()],
    );
    await settle(search(client));
    vi.setSystemTime(START + 535_000);
    await settle(search(client, callScope(), '101000002'));
    expect(exchanges()).toHaveLength(1);
    vi.setSystemTime(START + 541_000);
    await settle(search(client, callScope(), '101000003'));
    expect(exchanges()).toHaveLength(2);
    expect(requests()[2]?.headers.get('authorization')).toBe('Bearer token-b');
  });

  it('replace a token once that OpenAIRE refuses before its end', async () => {
    const { client, exchanges, requests } = clientWith(
      [token('token-a'), token('token-b')],
      [errorAnswer(401, 'Invalid token'), onePage(), onePage()],
    );
    expect((await settle(search(client))).products).toHaveLength(1);
    expect(requests().map((it) => it.headers.get('authorization'))).toEqual([
      'Bearer token-a',
      'Bearer token-b',
    ]);
    await settle(search(client, callScope(), '101000002'));
    expect(exchanges()).toHaveLength(2);
  });

  it('replace a refused token once for all calls that used it', async () => {
    const { client, exchanges } = clientWith(
      [token('token-a'), token('token-b')],
      [errorAnswer(401, 'Invalid token'), errorAnswer(401, 'Invalid token'), onePage(), onePage()],
    );
    const pages = await settle(
      Promise.all([search(client), search(client, callScope(), '101000002')]),
    );
    expect(pages.map(({ total }) => total)).toEqual([1, 1]);
    expect(exchanges()).toHaveLength(2);
  });

  it.each([
    ['twice with 401', [401, 401], 2],
    ['once with 403', [403], 1],
  ])('are at fault when OpenAIRE refuses a new token %s', async (_, statuses, exchanged) => {
    const log = captureLog();
    const { client, exchanges } = clientWith(
      [token('token-a'), token('token-b')].slice(0, exchanged),
      statuses.map((status) => errorAnswer(status, 'Invalid token')),
    );
    const error = await failureOf(search(client));
    expect(error).toMatchObject(REFUSED);
    expect(exchanges()).toHaveLength(exchanged);
    expect(linesWith(`${allText(error)}\n${log()}`, SECRETS)).toEqual([]);
  });

  it.each([400, 401, 403])(
    'are at fault when the token service answers %i, and stay out of the error and the log',
    async (status) => {
      const log = captureLog();
      const refusal = Response.json(
        { error: 'invalid_client', error_description: `Bad credentials for ${CLIENT_ID}` },
        { status },
      );
      const { client, exchanges, requests } = clientWith([refusal], []);
      const error = await failureOf(search(client));
      expect(error).toMatchObject(REFUSED);
      expect(exchanges()).toHaveLength(1);
      expect(requests()).toHaveLength(0);
      expect(linesWith(`${allText(error)}\n${log()}`, SECRETS)).toEqual([]);
    },
  );

  it('are exchanged again when the token service fails for a moment', async () => {
    const { client } = clientWith([htmlPage(503), token('token-a')], [onePage()]);
    expect((await settle(search(client))).products).toHaveLength(1);
  });

  it.each<[string, () => Response]>([
    ['fails', () => htmlPage(500)],
    ['sends a page', () => htmlPage()],
    ['sends no token', () => Response.json({ token_type: 'Bearer', expires_in: 3600 })],
    ['sends a token without an end', () => Response.json({ access_token: 'token-a' })],
  ])('are not at fault when the token service %s', async (_, answer) => {
    const log = captureLog();
    const { client, requests } = clientWith([answer(), answer(), answer()], []);
    const error = await failureOf(search(client));
    expect(error).toMatchObject(UNAVAILABLE);
    expect(requests()).toHaveLength(0);
    expect(linesWith(`${allText(error)}\n${log()}`, SECRETS)).toEqual([]);
  });

  it('go to no other address, even when the token service redirects', async () => {
    const redirect = new Response(null, {
      status: 307,
      headers: { location: 'https://login.example.org/token' },
    });
    const { client, exchanges, requests } = clientWith([redirect], []);
    expect(await failureOf(search(client))).toMatchObject(UNAVAILABLE);
    expect(exchanges()).toHaveLength(1);
    expect(requests()).toHaveLength(0);
  });

  it('still reach the other calls when the one that fetches the token is cancelled', async () => {
    const controller = new AbortController();
    const reason = new Error('The caller left.');
    const { client, exchanges } = clientWith([noAnswer, token('token-a')], [onePage()]);
    const cancelled = search(client, callScope({ signal: controller.signal }));
    const other = search(client, callScope(), '101000002');
    setTimeout(() => controller.abort(reason), 200);
    expect(await failureOf(cancelled)).toBe(reason);
    expect((await settle(other)).products).toHaveLength(1);
    expect(exchanges()).toHaveLength(2);
  });

  it('are not sent when the call has no time left', async () => {
    const { client, exchanges } = clientWith([], []);
    expect(await failureOf(search(client, callScope({ budgetMs: 0 })))).toMatchObject(UNAVAILABLE);
    expect(exchanges()).toHaveLength(0);
  });

  it('are not asked for when OpenAIRE refuses a request that never had any', async () => {
    const upstream = answerRequests(errorAnswer(401, 'Authentication required'));
    expect(await failureOf(search(createOpenAireClient({ auth: null })))).toMatchObject(
      UNAVAILABLE,
    );
    expect(upstream.calls).toHaveLength(1);
  });
});

describe('organization lookups', () => {
  it('share the queue and the errors of product searches', async () => {
    answerRequests(answerPage([organizationRecord()]), tooMany({ 'retry-after': '90' }));
    const client = createOpenAireClient({ auth: null });
    expect(await settle(client.findOrganizations({ name: 'Example' }, callScope()))).toHaveLength(
      1,
    );
    expect(
      await failureOf(client.findOrganizations({ name: 'Another' }, callScope())),
    ).toMatchObject(RATE_LIMITED);
  });
});

describe('primary-over-optional priority', () => {
  function searchOptional(client: OpenAireClient, scope = callScope(), project = '101000001') {
    return client.searchProducts(productQuery({ project_ids: [project] }), scope, {
      isOptional: true,
    });
  }

  function projectCodeOf(request: Request): string {
    return new URL(request.url).searchParams.get('relProjectCode')?.replaceAll('"', '') ?? '';
  }

  it('runs sustained primary arrivals ahead of queued optional calls and caps optional concurrency at 1', async () => {
    const order: string[] = [];
    let optionalOpen = 0;
    let maxOptionalOpen = 0;
    installRoutes({
      match: /^/,
      respond: async (request) => {
        const code = projectCodeOf(request);
        const isOpt = code.startsWith('opt');
        order.push(code);
        if (isOpt) {
          optionalOpen += 1;
          maxOptionalOpen = Math.max(maxOptionalOpen, optionalOpen);
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
        if (isOpt) optionalOpen -= 1;
        return onePage();
      },
    });
    const client = createOpenAireClient({ auth: null });
    const p1 = search(client, callScope(), 'p1');
    const p2 = search(client, callScope(), 'p2');
    const opt1 = searchOptional(client, callScope(), 'opt1');
    const opt2 = searchOptional(client, callScope(), 'opt2');
    const p3 = search(client, callScope(), 'p3');
    const p4 = search(client, callScope(), 'p4');
    await settle(Promise.all([p1, p2, opt1, opt2, p3, p4]));
    expect(order).toEqual(['p1', 'p2', 'p3', 'p4', 'opt1', 'opt2']);
    expect(maxOptionalOpen).toBe(1);
  });

  it('lets a primary start immediately in the reserved second slot while an optional is in flight', async () => {
    const events: string[] = [];
    const { promise: opt1Gate, resolve: releaseOpt1 } = Promise.withResolvers<void>();
    installRoutes({
      match: /^/,
      respond: async (request) => {
        const code = projectCodeOf(request);
        events.push(`start:${code}`);
        if (code === 'opt1') {
          await opt1Gate;
        } else {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        events.push(`end:${code}`);
        return onePage();
      },
    });
    const client = createOpenAireClient({ auth: null });
    const opt1 = searchOptional(client, callScope(), 'opt1');
    const opt2 = searchOptional(client, callScope(), 'opt2');
    // Let opt1 enter flight; opt2 must wait to reserve slot 2 for arriving primaries.
    await vi.advanceTimersByTimeAsync(100);
    expect(events).toEqual(['start:opt1']);

    const p1 = search(client, callScope(), 'p1');
    await vi.advanceTimersByTimeAsync(700);
    // Primary finished in slot 2 while opt1 was still in flight; opt2 has not started.
    expect(events).toEqual(['start:opt1', 'start:p1', 'end:p1']);
    await p1;

    releaseOpt1();
    await settle(Promise.all([opt1, opt2]));
    expect(events).toEqual([
      'start:opt1',
      'start:p1',
      'end:p1',
      'end:opt1',
      'start:opt2',
      'end:opt2',
    ]);
  });

  it('sheds queued and arriving optional calls on 429 cooldown without stalling primary recovery', async () => {
    const sent: string[] = [];
    let primaryHits = 0;
    installRoutes({
      match: /^/,
      respond: (request) => {
        const code = projectCodeOf(request);
        sent.push(code);
        if (code === 'p1' && primaryHits === 0) {
          primaryHits += 1;
          return tooMany({ 'retry-after': '8' });
        }
        return onePage();
      },
    });
    const client = createOpenAireClient({ auth: null });
    const p1 = search(client, callScope(), 'p1');
    const queuedOptError = failureOf(searchOptional(client, callScope(), 'opt-queued'));

    // Queued optional fails fast as soon as p1 hits 429; never sent to OpenAIRE.
    expect(await queuedOptError).toMatchObject(RATE_LIMITED);
    // An optional arriving mid-cooldown also fails fast with zero HTTP requests.
    expect(await failureOf(searchOptional(client, callScope(), 'opt-arriving'))).toMatchObject(
      RATE_LIMITED,
    );
    // Primary still waits out the 8 s cooldown and succeeds.
    expect((await settle(p1)).products).toHaveLength(1);
    expect(sent).toEqual(['p1', 'p1']);
  });

  it('sheds queued and arriving optional calls when quota headers report exhaustion', async () => {
    const sent: string[] = [];
    installRoutes({
      match: /^/,
      respond: (request) => {
        const code = projectCodeOf(request);
        sent.push(code);
        const answer = onePage();
        answer.headers.set('x-ratelimit-limit', '60');
        answer.headers.set('x-ratelimit-used', '60');
        return answer;
      },
    });
    const client = createOpenAireClient({ auth: null });
    const p1 = search(client, callScope(), 'p1');
    const queuedOptError = failureOf(searchOptional(client, callScope(), 'opt-queued'));

    expect((await settle(p1)).products).toHaveLength(1);
    expect(await queuedOptError).toMatchObject(RATE_LIMITED);
    expect(await failureOf(searchOptional(client, callScope(), 'opt-arriving'))).toMatchObject(
      RATE_LIMITED,
    );
    expect(sent).toEqual(['p1']);
  });

  it('removes an aborted optional call from the wait queue cleanly without stranding others', async () => {
    const controller = new AbortController();
    const reason = new Error('Caller left while optional was queued.');
    const sent: string[] = [];
    installRoutes({
      match: /^/,
      respond: async (request) => {
        const code = projectCodeOf(request);
        sent.push(code);
        await new Promise((resolve) => setTimeout(resolve, 1000));
        return onePage();
      },
    });
    const client = createOpenAireClient({ auth: null });
    const p1 = search(client, callScope(), 'p1');
    const aborted = searchOptional(client, callScope({ signal: controller.signal }), 'opt-aborted');
    const survivor = searchOptional(client, callScope(), 'opt-survivor');

    controller.abort(reason);
    expect(await failureOf(aborted)).toBe(reason);
    await settle(Promise.all([p1, survivor]));
    expect(sent).toEqual(['p1', 'opt-survivor']);
  });

  it('expires a queued optional call at its own deadline without stranding later optionals', async () => {
    const sent: string[] = [];
    installRoutes({
      match: /^/,
      respond: async (request) => {
        const code = projectCodeOf(request);
        sent.push(code);
        await new Promise((resolve) => setTimeout(resolve, 3000));
        return onePage();
      },
    });
    const client = createOpenAireClient({ auth: null });
    const p1 = search(client, callScope(), 'p1');
    const shortOpt = searchOptional(client, callScope({ budgetMs: 500 }), 'opt-short');
    const patientOpt = searchOptional(client, callScope({ budgetMs: 10_000 }), 'opt-patient');

    expect(await failureOf(shortOpt)).toMatchObject(UNAVAILABLE);
    await settle(Promise.all([p1, patientOpt]));
    expect(sent).toEqual(['p1', 'opt-patient']);
  });
});
