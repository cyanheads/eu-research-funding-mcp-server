/**
 * @fileoverview Tests for a request to a source: how long it may be silent, and what counts as a
 * failure.
 * @module tests/services/mirror/source-request.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isSameVersion,
  requestSource,
  type SourceRequest,
  versionOf,
} from '@/services/mirror/source-request.js';
import { allText } from '../../helpers/captured-text.js';
import { connectionLost, Silence, sourceAnswer } from '../../helpers/fake-source.js';
import { answerRequests, htmlPage, noAnswer } from '../../helpers/upstream.js';

const URL_ = 'https://cordis.europa.eu/data/cordis-fp7projects-csv.zip?key=secret-value';

const ask = (overrides: Partial<SourceRequest> = {}) =>
  requestSource({
    url: URL_,
    method: 'GET',
    headers: {},
    expected: [200],
    signal: new AbortController().signal,
    ...overrides,
  });

async function failureOf(work: Promise<unknown>): Promise<unknown> {
  return work.then(
    () => Promise.reject(new Error('Expected a rejection.')),
    (error: unknown) => error,
  );
}

const unreachable = (problem: string) => ({
  code: JsonRpcErrorCode.ServiceUnavailable,
  data: { reason: 'source_unreachable' },
  message: `cordis.europa.eu could not be read: ${problem}.`,
});

const text = async (body: AsyncIterable<Uint8Array>) => {
  const parts: Uint8Array[] = [];
  for await (const part of body) parts.push(part);
  return Buffer.concat(parts).toString();
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('an answer', () => {
  it('has the status, the headers, and the body in the parts that arrive', async () => {
    const upstream = answerRequests((request) =>
      sourceAnswer(request, { etag: '"1"' }, ['one ', 'two ', 'three'], 206),
    );
    const answer = await ask({ expected: [206], headers: { range: 'bytes=4-' } });
    expect(answer.status).toBe(206);
    expect(answer.headers.get('etag')).toBe('"1"');
    expect(await text(answer.body())).toBe('one two three');
    expect(upstream.calls[0]?.request.headers.get('range')).toBe('bytes=4-');
  });

  it('has an empty body when the source sends none', async () => {
    answerRequests(new Response(null, { status: 304 }));
    const answer = await ask({ expected: [200, 304] });
    expect(await text(answer.body())).toBe('');
    await answer.discard();
  });

  it('is a failure when its status is not expected or it is a web page', async () => {
    answerRequests(new Response('No.', { status: 503 }), htmlPage());
    expect(await failureOf(ask())).toMatchObject(unreachable('it answered with status 503'));
    expect(await failureOf(ask())).toMatchObject(unreachable('it answered with a web page'));
  });

  it('may explain an expected refusal with a web page', async () => {
    answerRequests(htmlPage(416));
    expect((await ask({ expected: [200, 416] })).status).toBe(416);
  });
});

describe('a redirect', () => {
  const to = (location: string, status = 302) =>
    new Response('Over there.', { status, headers: { location } });
  const DATA = 'https://ec.europa.eu/other/file.zip';

  it('is followed to another address of the EU, with the same method and headers', async () => {
    const upstream = answerRequests(to(DATA), to('/final.zip', 308), (request) =>
      sourceAnswer(request, {}, ['content']),
    );
    const answer = await ask({ headers: { range: 'bytes=4-' } });
    expect(await text(answer.body())).toBe('content');
    expect(upstream.calls.map(({ request }) => request.url)).toEqual([
      URL_,
      DATA,
      'https://ec.europa.eu/final.zip',
    ]);
    expect(upstream.calls.at(-1)?.request.headers.get('range')).toBe('bytes=4-');
  });

  it.each([
    'https://files.example/data.zip',
    'https://europa.eu.example/data.zip',
    'https://noteuropa.eu/data.zip',
    'http://cordis.europa.eu/data.zip',
    'http://127.0.0.1:8080/',
  ])('to %s is not followed', async (location) => {
    const upstream = answerRequests(to(location));
    const { host } = new URL(location);
    expect(await failureOf(ask())).toMatchObject(
      unreachable(`it redirected to ${host}, which is not an address of the EU`),
    );
    expect(upstream.calls).toHaveLength(1);
  });

  it('is not followed for the sixth time', async () => {
    const upstream = answerRequests(...Array.from({ length: 6 }, () => () => to(DATA)));
    expect(await failureOf(ask())).toMatchObject(unreachable('it redirected more than 5 times'));
    expect(upstream.calls).toHaveLength(6);
  });
});

describe('silence', () => {
  it('ends a request 30 seconds after it was sent when no headers arrive', async () => {
    answerRequests(noAnswer);
    let isOver = false;
    const failure = failureOf(ask()).finally(() => {
      isOver = true;
    });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(isOver).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await failure).toMatchObject(unreachable('it sent nothing for 30 seconds'));
  });

  it('ends a transfer 60 seconds after the last part, however long it has been going', async () => {
    const silence = new Silence();
    // Each part comes 50 seconds after the one before.
    const wait = () => vi.advanceTimersByTime(50_000);
    answerRequests((request) =>
      sourceAnswer(request, {}, ['a', wait, 'b', wait, 'c', wait, 'd', silence]),
    );
    const { body } = await ask();
    const received: string[] = [];
    let isOver = false;
    const failure = failureOf(
      (async () => {
        for await (const part of body()) received.push(Buffer.from(part).toString());
      })(),
    ).finally(() => {
      isOver = true;
    });
    await silence.begun;
    expect(received).toEqual(['a', 'b', 'c', 'd']);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(isOver).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await failure).toMatchObject(unreachable('it sent nothing for 60 seconds'));
  });

  it('does not count the time that the reader takes over a part', async () => {
    answerRequests((request) => sourceAnswer(request, {}, ['a', 'b']));
    const { body } = await ask();
    let received = '';
    for await (const part of body()) {
      received += Buffer.from(part).toString();
      await vi.advanceTimersByTimeAsync(600_000);
    }
    expect(received).toBe('ab');
  });

  it('is not waited for once the reader leaves', async () => {
    answerRequests((request) => sourceAnswer(request, {}, ['a', 'b']));
    const { body } = await ask();
    for await (const _ of body()) break;
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('a broken connection', () => {
  it('is a failure with the code of the system, before the answer and in the middle of it', async () => {
    answerRequests(
      () => Promise.reject(connectionLost()),
      (request) => sourceAnswer(request, {}, ['a', connectionLost()]),
      () => Promise.reject(new TypeError(`Failed to fetch ${URL_}`)),
    );
    const lost = unreachable('the connection failed (ECONNRESET)');
    expect(await failureOf(ask())).toMatchObject(lost);
    const { body } = await ask();
    expect(await failureOf(text(body()))).toMatchObject(lost);
    expect(await failureOf(ask())).toMatchObject(unreachable('the connection failed'));
  });

  it('is described without the address and its query', async () => {
    answerRequests(() => Promise.reject(new TypeError(`Failed to fetch ${URL_}`)));
    const { data, message } = (await failureOf(ask())) as { data: unknown; message: string };
    expect(allText({ data, message })).not.toMatch(/secret-value|\/data\//);
  });
});

describe('a cancelled request', () => {
  const reason = new Error('Not needed any more.');

  it('is not sent when it was cancelled before', async () => {
    const upstream = answerRequests();
    expect(await failureOf(ask({ signal: AbortSignal.abort(reason) }))).toBe(reason);
    expect(upstream.calls).toHaveLength(0);
  });

  it('rejects with the reason, before the answer and in the middle of it', async () => {
    const silence = new Silence();
    const stop = new AbortController();
    answerRequests(noAnswer, (request) => sourceAnswer(request, {}, ['a', silence]));
    const before = failureOf(ask({ signal: stop.signal }));
    stop.abort(reason);
    expect(await before).toBe(reason);

    const stopLater = new AbortController();
    const { body } = await ask({ signal: stopLater.signal });
    const during = failureOf(text(body()));
    await silence.begun;
    stopLater.abort(reason);
    expect(await during).toBe(reason);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('versions', () => {
  it('are the validators as received', () => {
    const headers = new Headers({
      etag: 'W/"abc--gzip"',
      'last-modified': 'Mon, 14 Dec 2026 16:56:42 GMT',
    });
    expect(versionOf(headers)).toEqual({
      etag: 'W/"abc--gzip"',
      last_modified: 'Mon, 14 Dec 2026 16:56:42 GMT',
    });
    expect(versionOf(new Headers())).toEqual({ etag: null, last_modified: null });
  });

  const MONDAY = 'Mon, 14 Dec 2026 16:56:42 GMT';
  const TUESDAY = 'Tue, 15 Dec 2026 10:00:00 GMT';

  it.each([
    [
      true,
      'the same ETag',
      { etag: '"1"', last_modified: MONDAY },
      { etag: '"1"', last_modified: TUESDAY },
    ],
    [
      false,
      'another ETag',
      { etag: '"1"', last_modified: MONDAY },
      { etag: '"2"', last_modified: MONDAY },
    ],
    [
      true,
      'the same date',
      { etag: null, last_modified: MONDAY },
      { etag: null, last_modified: MONDAY },
    ],
    [
      true,
      'one ETag and the same date',
      { etag: '"1"', last_modified: MONDAY },
      { etag: null, last_modified: MONDAY },
    ],
    [
      false,
      'another date',
      { etag: null, last_modified: MONDAY },
      { etag: null, last_modified: TUESDAY },
    ],
    [
      false,
      'no validator',
      { etag: null, last_modified: null },
      { etag: null, last_modified: null },
    ],
  ])('are the same: %s, for %s', (expected, _, a, b) => {
    expect(isSameVersion(a, b)).toBe(expected);
    expect(isSameVersion(b, a)).toBe(expected);
  });
});
