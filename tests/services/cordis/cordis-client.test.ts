/**
 * @fileoverview Tests for the client of live CORDIS records: its requests, retries, and errors.
 * @module tests/services/cordis/cordis-client.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import type { FetchMockResponder } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCordisClient } from '@/services/cordis/cordis-client.js';
import { programmePart, projectRecord, reportRecord } from '../../fixtures/cordis.js';
import { allText, captureLog, linesWith } from '../../helpers/captured-text.js';
import { callScope, failureOf, settle } from '../../helpers/live-request.js';
import {
  answerRequests,
  htmlPage,
  installRoutes,
  noAnswer,
  oversized,
} from '../../helpers/upstream.js';

const START = Date.parse('2026-06-15T12:00:00Z');

const UNAVAILABLE = {
  code: JsonRpcErrorCode.ServiceUnavailable,
  data: { reason: 'cordis_unavailable' },
  message: 'CORDIS could not be read.',
};

let client: ReturnType<typeof createCordisClient>;
const record = () => Response.json(projectRecord());

beforeEach(() => {
  client = createCordisClient();
  vi.useFakeTimers({ now: START });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('getProject', () => {
  it('allows a slow project record beyond the report budget', async () => {
    const upstream = answerRequests(
      () =>
        new Promise<Response>((resolve) => {
          setTimeout(() => resolve(record()), 31_000);
        }),
    );
    expect((await settle(client.getProject('101000001', callScope())))?.project.id).toBe(
      '101000001',
    );
    expect(upstream.calls).toHaveLength(1);
  });

  it('expires from the successful read even when later pages hit, and honors cancellation on a hit', async () => {
    const upstream = answerRequests(htmlPage(404), record(), record());
    const read = () => settle(client.getProject('101000001', callScope()));
    expect(await read()).toBeNull();
    expect((await read())?.project.id).toBe('101000001');
    const reason = new Error('Cancelled');
    await expect(
      client.getProject('101000001', callScope({ signal: AbortSignal.abort(reason) })),
    ).rejects.toBe(reason);
    vi.advanceTimersByTime(599_000);
    await read();
    expect(upstream.calls).toHaveLength(2);
    vi.advanceTimersByTime(1_000);
    await read();
    expect(upstream.calls).toHaveLength(3);
  });

  it('evicts the least recently read grant after ten', async () => {
    const upstream = installRoutes({
      match: /^/,
      respond: (request) =>
        Response.json(projectRecord({ id: new URL(request.url).pathname.split('/').at(-1) })),
    });
    const read = (id: number) => settle(client.getProject(String(id), callScope()));
    for (let id = 1; id <= 10; id++) await read(id);
    await read(1);
    await read(11);
    await read(1);
    expect(upstream.calls).toHaveLength(11);
    await read(2);
    expect(upstream.calls).toHaveLength(12);
  });
  it('reads the JSON of the project page', async () => {
    const upstream = answerRequests(record());
    const live = await settle(client.getProject('101000001', callScope()));
    expect(live?.project).toMatchObject({ id: '101000001', programme: 'HORIZON' });
    const request = upstream.calls[0]?.request;
    expect(request?.url).toBe('https://cordis.europa.eu/project/id/101000001?format=json');
    expect(request?.headers.get('accept')).toBe('application/json');
  });

  it.each([
    ['ZZ*0381', 'ZZ*0381'],
    ['A1043+8222-', 'A1043%2B8222-'],
    ['../../admin?x=1#y', '..%2F..%2Fadmin%3Fx%3D1%23y'],
  ])('keeps the grant number %s one part of the address', async (id, part) => {
    const upstream = answerRequests(record());
    await settle(client.getProject(id, callScope()));
    expect(upstream.calls[0]?.request.url).toBe(
      `https://cordis.europa.eu/project/id/${part}?format=json`,
    );
  });

  it('gives null for the HTML page with status 404 of a project that does not exist', async () => {
    const upstream = answerRequests(htmlPage(404, 'CORDIS | European Commission'));
    expect(await settle(client.getProject('999999999', callScope()))).toBeNull();
    expect(upstream.calls).toHaveLength(1);
  });

  it('gives null for a project of no framework programme', async () => {
    const associations = [programmePart('ECSC', 'ECSC-1', null)];
    answerRequests(Response.json(projectRecord({ relations: { associations } })));
    expect(await settle(client.getProject('101000001', callScope()))).toBeNull();
  });

  it.each<[string, FetchMockResponder]>([
    ['an HTML page with status 200', htmlPage()],
    ['status 502', htmlPage(502)],
    ['status 429', new Response(null, { status: 429, headers: { 'retry-after': '2' } })],
    ['a broken connection', () => Promise.reject(new TypeError('fetch failed'))],
  ])('asks again after %s', async (_, failure) => {
    const upstream = answerRequests(failure, record());
    const live = await settle(client.getProject('101000001', callScope()));
    expect(live?.project.acronym).toBe('INVENT1');
    expect(upstream.calls).toHaveLength(2);
  });

  it.each([
    ['HTML pages with status 200', () => htmlPage()],
    ['status 500', () => htmlPage(500)],
  ])('fails after three times %s', async (_, failure) => {
    const upstream = answerRequests(failure(), failure(), failure());
    const error = await failureOf(client.getProject('101000001', callScope()));
    expect(error).toMatchObject(UNAVAILABLE);
    expect(upstream.calls).toHaveLength(3);
  });

  it('fails once for a refusal that another try cannot change', async () => {
    const upstream = answerRequests(htmlPage(403));
    const error = await failureOf(client.getProject('101000001', callScope()));
    expect(error).toMatchObject(UNAVAILABLE);
    expect(upstream.calls).toHaveLength(1);
  });

  it('fails once for a record above the largest size', async () => {
    const upstream = answerRequests(oversized(record()));
    const error = await failureOf(client.getProject('101000001', callScope()));
    expect(error).toMatchObject(UNAVAILABLE);
    expect(upstream.calls).toHaveLength(1);
  });

  it('fails once for a record in an unknown form, without its content in the message', async () => {
    const upstream = answerRequests(
      Response.json(projectRecord({ ecMaxContribution: 'one million', title: 'A secret title' })),
    );
    const error = await failureOf(client.getProject('101000001', callScope()));
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: { reason: 'cordis_unavailable', retryable: false },
      message: 'CORDIS answered with a record in an unknown form.',
    });
    expect(allText(error)).not.toContain('A secret title');
    expect(upstream.calls).toHaveLength(1);
  });

  it('keeps the deadline even when the first project attempt takes the full budget', async () => {
    installRoutes({ match: /^/, respond: noAnswer });
    const error = await failureOf(client.getProject('101000001', callScope()));
    expect(error).toMatchObject(UNAVAILABLE);
    expect(Date.now() - START).toBeGreaterThanOrEqual(50_000);
    expect(Date.now() - START).toBeLessThanOrEqual(50_100);
  });

  it('fails without a request when the call has no time left', async () => {
    const upstream = answerRequests();
    const error = await failureOf(client.getProject('101000001', callScope({ budgetMs: 0 })));
    expect(error).toMatchObject(UNAVAILABLE);
    expect(upstream.calls).toHaveLength(0);
  });

  it('ends with the reason of the signal when the call is cancelled', async () => {
    const reason = new Error('The caller left.');
    const controller = new AbortController();
    const upstream = answerRequests((request) => {
      setTimeout(() => controller.abort(reason), 300);
      return noAnswer(request);
    });
    const call = client.getProject('101000001', callScope({ signal: controller.signal }));
    expect(await failureOf(call)).toBe(reason);
    expect(upstream.calls).toHaveLength(1);

    const late = client.getProject('101000001', callScope({ signal: controller.signal }));
    expect(await failureOf(late)).toBe(reason);
    expect(upstream.calls).toHaveLength(1);
  });

  it('writes no page of an error to the log', async () => {
    const log = captureLog();
    answerRequests(htmlPage(500, 'Trace 1234'), htmlPage(500, 'Trace 1234'), htmlPage(404));
    await settle(client.getProject('101000001', callScope()));
    expect(log()).toContain('500');
    expect(linesWith(log(), /Trace 1234|<html/)).toEqual([]);
  });
});

describe('getReport', () => {
  const reportResponse = () => Response.json(reportRecord());

  it('reads the JSON of the result page and sets the project reporting URL', async () => {
    const upstream = answerRequests(reportResponse());
    const report = await settle(client.getReport('101136257_PSHORIZON', '101136257', callScope()));
    expect(report).toMatchObject({
      title: 'Periodic Reporting for period 1 - INVENT1 (Invented cells in the field)',
      period_from: '2022-09-01',
      period_to: '2024-08-31',
      url: 'https://cordis.europa.eu/project/id/101136257/reporting',
    });
    const request = upstream.calls[0]?.request;
    expect(request?.url).toBe('https://cordis.europa.eu/result/id/101136257_PSHORIZON?format=json');
    expect(request?.headers.get('accept')).toBe('application/json');
  });

  it('keeps the report ID one part of the address', async () => {
    const upstream = answerRequests(reportResponse());
    await settle(client.getReport('../../admin?x=1#y', '815012', callScope()));
    expect(upstream.calls[0]?.request.url).toBe(
      'https://cordis.europa.eu/result/id/..%2F..%2Fadmin%3Fx%3D1%23y?format=json',
    );
  });

  it('gives null for an HTML 404 page without retrying', async () => {
    const upstream = answerRequests(htmlPage(404, 'CORDIS | European Commission'));
    expect(await settle(client.getReport('999999999_PS', '999999999', callScope()))).toBeNull();
    expect(upstream.calls).toHaveLength(1);
  });

  it.each<[string, FetchMockResponder]>([
    ['an HTML page with status 200', htmlPage()],
    ['status 502', htmlPage(502)],
    ['status 429', new Response(null, { status: 429, headers: { 'retry-after': '2' } })],
    ['a broken connection', () => Promise.reject(new TypeError('fetch failed'))],
  ])('asks again after %s', async (_, failure) => {
    const upstream = answerRequests(failure, reportResponse());
    const report = await settle(client.getReport('815012_PS', '815012', callScope()));
    expect(report?.url).toBe('https://cordis.europa.eu/project/id/815012/reporting');
    expect(upstream.calls).toHaveLength(2);
  });

  it('fails once for a report in an unknown form, without leaking its content', async () => {
    const upstream = answerRequests(Response.json({ title: '', summary: 'Secret summary text' }));
    const error = await failureOf(client.getReport('815012_PS', '815012', callScope()));
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: { reason: 'cordis_unavailable', retryable: false },
      message: 'CORDIS answered with a report in an unknown form.',
    });
    expect(allText(error)).not.toContain('Secret summary text');
    expect(upstream.calls).toHaveLength(1);
  });

  it('fails within 25 seconds when CORDIS does not answer', async () => {
    installRoutes({ match: /^/, respond: noAnswer });
    const error = await failureOf(client.getReport('815012_PS', '815012', callScope()));
    expect(error).toMatchObject(UNAVAILABLE);
    expect(Date.now() - START).toBeLessThanOrEqual(25_100);
  });

  it('fails without a request when the call has no time left', async () => {
    const upstream = answerRequests();
    const error = await failureOf(
      client.getReport('815012_PS', '815012', callScope({ budgetMs: 0 })),
    );
    expect(error).toMatchObject(UNAVAILABLE);
    expect(upstream.calls).toHaveLength(0);
  });

  it('ends with the reason of the signal when cancelled', async () => {
    const reason = new Error('The caller left.');
    const controller = new AbortController();
    const upstream = answerRequests((request) => {
      setTimeout(() => controller.abort(reason), 300);
      return noAnswer(request);
    });
    const call = client.getReport('815012_PS', '815012', callScope({ signal: controller.signal }));
    expect(await failureOf(call)).toBe(reason);
    expect(upstream.calls).toHaveLength(1);
  });
});
