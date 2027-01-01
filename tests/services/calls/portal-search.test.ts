/**
 * @fileoverview The portal's Search API, including page drift and interrupted transfers.
 * @module tests/services/calls/portal-search.test
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { portalFacets, searchPortal } from '@/services/calls/portal-search.js';
import { callScope, failureOf, settle } from '../../helpers/live-request.js';
import {
  answerRequests,
  htmlPage,
  installRoutes,
  noAnswer,
  paramsOf,
} from '../../helpers/upstream.js';

const TOPIC = 'I3-2026-INV2a';
const UNAVAILABLE = { data: { reason: 'portal_search_unavailable' } };
const projectCalls = { kind: 'project_calls' } as const;
const hit = (id: number) => ({
  reference: String(id),
  url: `https://example.org/${id}`,
  metadata: { title: ['A', 'B'] },
});
const first = Array.from({ length: 100 }, (_, i) => hit(i));
function page(results: unknown[], totalResults = results.length, pageNumber = 1) {
  return Response.json({
    results,
    totalResults,
    pageNumber,
    pageSize: 100,
    sort: '[REFERENCE:ASC]',
    warnings: [],
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('portal searches', () => {
  it.each([
    [projectCalls, 'SEDIA', [{ terms: { type: ['8'] } }]],
    [{ kind: 'questions', topic: TOPIC }, 'SEDIA_FAQ', [{ terms: { keyword: [TOPIC] } }]],
    [
      { kind: 'projects', topic: TOPIC },
      'SEDIA_NONH2020_PROD',
      [{ terms: { topicAbbreviation: [TOPIC] } }],
    ],
    [
      { kind: 'partners', topic: TOPIC },
      'SEDIA_PERSON',
      [{ terms: { topics: [TOPIC] } }, { terms: { type: ['ANNOUNCEMENT'] } }],
    ],
  ] as const)('uses the published case and exact terms in %s', async (query, key, must) => {
    const upstream = answerRequests(page([hit(1)]));
    expect(await settle(searchPortal(query, callScope()))).toEqual([hit(1)]);
    const request = upstream.calls[0]?.request;
    expect(request?.method).toBe('POST');
    expect(paramsOf(request)).toEqual({
      apiKey: key,
      pageSize: '100',
      pageNumber: '1',
      text: '***',
    });
    const body = await request?.formData();
    for (const [name, value] of Object.entries({
      languages: ['en'],
      query: { bool: { must } },
      sort: { field: 'REFERENCE', order: 'ASC' },
    })) {
      const part = body?.get(name);
      if (!(part instanceof Blob)) throw Error(name);
      expect(part.type.split(';')[0]).toBe('application/json');
      expect(JSON.parse(await part.text())).toEqual(value);
    }
  });

  it('keeps every row of a three-page search and retries only the failed page', async () => {
    const next = Array.from({ length: 100 }, (_, i) => hit(i + 100));
    const upstream = answerRequests(
      page(first, 201),
      htmlPage(503),
      page(next, 201, 2),
      page([hit(200)], 201, 3),
    );
    const rows = await settle(searchPortal(projectCalls, callScope()));
    expect(rows).toHaveLength(201);
    expect(rows.map((row) => row.reference)).toEqual(
      Array.from({ length: 201 }, (_, i) => String(i)),
    );
    expect(upstream.calls.map(({ request }) => paramsOf(request).pageNumber)).toEqual([
      '1',
      '2',
      '2',
      '3',
    ]);
  });

  it('accepts a complete empty search', async () => {
    answerRequests(page([]));
    expect(await settle(searchPortal({ kind: 'questions', topic: TOPIC }, callScope()))).toEqual(
      [],
    );
  });

  it.each([
    ['duplicate', () => page([hit(1)], 101, 2)],
    ['skipped', () => page([hit(100)], 101, 3)],
    ['empty', () => page([], 101, 2)],
    ['changed total', () => page([hit(100), hit(101)], 102, 2)],
    ['missing metadata', () => page([{ reference: 'z' }], 101, 2)],
    ['unexpected extra row', () => page([hit(100), hit(101)], 101, 2)],
  ] as const)('discards the whole set on a %s page', async (_, second) => {
    const upstream = answerRequests(page(first, 101), second());
    expect(await failureOf(searchPortal(projectCalls, callScope()))).toMatchObject({
      data: { reason: 'portal_search_unavailable', incomplete: true },
    });
    expect(upstream.calls).toHaveLength(2);
  });

  it('recovers from a body read error and HTML, never a rejected request', async () => {
    const broken = new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new TypeError('fetch failed'));
        },
      }),
    );
    const upstream = answerRequests(broken, htmlPage(), page([hit(1)]), htmlPage(400));
    expect(await settle(searchPortal(projectCalls, callScope()))).toHaveLength(1);
    expect(await failureOf(searchPortal(projectCalls, callScope()))).toMatchObject(UNAVAILABLE);
    expect(upstream.calls).toHaveLength(4);
  });

  it('shares the deadline across pages and never attempts a late request', async () => {
    const upstream = installRoutes(
      { match: /./, once: true, respond: page(first, 101) },
      { match: /./, respond: noAnswer },
    );
    expect(
      await failureOf(searchPortal(projectCalls, callScope({ budgetMs: 1500 }))),
    ).toMatchObject(UNAVAILABLE);
    expect(await failureOf(searchPortal(projectCalls, callScope({ budgetMs: 0 })))).toMatchObject(
      UNAVAILABLE,
    );
    expect(upstream.calls).toHaveLength(2);
  });

  it('propagates the caller’s abort while waiting for a page', async () => {
    const abort = new AbortController();
    const upstream = answerRequests((request) => {
      const pending = noAnswer(request);
      abort.abort();
      return pending;
    });
    expect(await failureOf(searchPortal(projectCalls, callScope({ signal: abort.signal })))).toBe(
      abort.signal.reason,
    );
    expect(upstream.calls).toHaveLength(1);
  });
});

describe('portal facets', () => {
  it('maps country identifiers separately from programme and status codes', async () => {
    const facet = {
      rawName: 'country',
      values: [{ rawValue: '20000872', value: 'Czech Republic' }],
    };
    const upstream = answerRequests(
      Response.json({ facets: [facet] }),
      Response.json({
        facets: [{ rawName: 'status', values: [{ rawValue: '31094503', value: 'Closed' }] }],
      }),
    );
    expect(
      (await settle(portalFacets('partners', callScope()))).get('country')?.get('20000872'),
    ).toBe('Czech Republic');
    expect(
      (await settle(portalFacets('project_calls', callScope()))).get('status')?.get('31094503'),
    ).toBe('Closed');
    expect(upstream.calls.map(({ request }) => new URL(request.url).pathname)).toEqual([
      '/search-api/prod/rest/facet',
      '/search-api/prod/rest/facet',
    ]);
    expect(upstream.calls.map(({ request }) => paramsOf(request).apiKey)).toEqual([
      'SEDIA_PERSON',
      'SEDIA',
    ]);
  });
});
