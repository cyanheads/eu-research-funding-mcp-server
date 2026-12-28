/**
 * @fileoverview Tests for the OpenAIRE client: pages and their order, cursors, the cache, and
 * organization lookups, against answers in OpenAIRE's own form.
 * @module tests/services/openaire/openaire-client.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOpenAireClient } from '@/services/openaire/openaire-client.js';
import { type CursorPosition, encodeCursor } from '@/services/openaire/openaire-cursor.js';
import { productParams } from '@/services/openaire/openaire-params.js';
import type { OpenAireClient, ProductQuery } from '@/services/openaire/types.js';
import {
  answerPage,
  organizationRecord,
  productQuery,
  productRecord,
} from '../../fixtures/openaire.js';
import { captureLog } from '../../helpers/captured-text.js';
import { type FakeProduct, searchOver } from '../../helpers/fake-openaire.js';
import { callScope, failureOf, settle } from '../../helpers/live-request.js';
import { answerRequests, installRoutes, paramsOf } from '../../helpers/upstream.js';

const HOUR_MS = 3_600_000;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-06-15T12:00:00Z') });
});

afterEach(() => {
  vi.useRealTimers();
});

/** A client over a fake OpenAIRE that holds these products and nothing else. */
function clientOver(products: readonly FakeProduct[]) {
  const upstream = installRoutes({ match: /^/, respond: searchOver(products) });
  return { client: createOpenAireClient({ auth: null }), upstream };
}

function search(client: OpenAireClient, query: Partial<ProductQuery> = {}) {
  return settle(client.searchProducts(productQuery(query), callScope()));
}

/** The IDs on every page of a search from its cursor on. Takes the limits in turn. */
async function walk(
  client: OpenAireClient,
  query: Partial<ProductQuery>,
  limits: readonly [number, ...number[]],
): Promise<string[][]> {
  const pages: string[][] = [];
  let cursor = query.cursor ?? null;
  do {
    const limit = limits[pages.length % limits.length] ?? limits[0];
    const page = await search(client, { ...query, cursor, limit });
    pages.push(page.products.map(({ openaire_id }) => openaire_id));
    cursor = page.next_cursor;
  } while (cursor !== null);
  return pages;
}

/** The cursor that a search gives after its products up to `offset`. */
function cursorAt(query: Partial<ProductQuery>, position: CursorPosition): string {
  const params = productParams(productQuery(query));
  return encodeCursor(position, new URLSearchParams(params).toString());
}

/** `count` products named by their place in order, from the place `first` on. */
const places = (first: number, count: number) =>
  Array.from({ length: count }, (_, index) => `p${first + index}`);

/** `count` products a day apart, latest first, named by their place in that order from 0. */
function dailyProducts(count: number): FakeProduct[] {
  const latest = Date.parse('2026-06-01T00:00:00Z');
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index}`,
    date: new Date(latest - index * 86_400_000).toISOString().slice(0, 10),
  }));
}

describe('searchProducts sorted by newest', () => {
  /** In no order. The three dates past 2027 cannot be true in June 2026. */
  const PRODUCTS: FakeProduct[] = [
    { id: 'undated-a', date: null },
    { id: 'may-2025', date: '2025-05-02' },
    { id: 'year-9999-a', date: '9999-01-01' },
    { id: 'forthcoming', date: '2027-12-31' },
    { id: 'year-2028', date: '2028-01-01' },
    { id: 'jan-2024', date: '2024-01-01' },
    { id: 'year-9999-b', date: '9999-01-01' },
    { id: 'june-2026', date: '2026-06-14' },
    { id: 'undated-b', date: null },
  ];
  const IN_ORDER = [
    'forthcoming',
    'june-2026',
    'may-2025',
    'jan-2024',
    'undated-a',
    'undated-b',
    'year-9999-a',
    'year-9999-b',
    'year-2028',
  ];

  it.each([1, 2, 3, 4, 5, 9, 100])(
    'serves impossible dates after the undated products, %i at a time',
    async (limit) => {
      const { client } = clientOver(PRODUCTS);
      const pages = await walk(client, { sort: 'newest' }, [limit]);
      expect(pages.flat()).toEqual(IN_ORDER);
      expect(pages.slice(0, -1).every((page) => page.length === limit)).toBe(true);
      expect(pages).toHaveLength(Math.ceil(9 / limit));
    },
  );

  it('continues from the same place when the limit changes between pages', async () => {
    const { client } = clientOver(PRODUCTS);
    const pages = await walk(client, { sort: 'newest' }, [3, 5, 2]);
    expect(pages.map((page) => page.length)).toEqual([3, 5, 1]);
    expect(pages.flat()).toEqual(IN_ORDER);
  });

  it('counts every product in the totals of every page', async () => {
    const { client } = clientOver(PRODUCTS);
    const first = await search(client, { sort: 'newest', limit: 8 });
    const second = await search(client, { sort: 'newest', limit: 8, cursor: first.next_cursor });
    for (const page of [first, second]) {
      expect(page.total).toBe(9);
      expect(page.counts_by_type).toEqual({ publication: 9, dataset: 0, software: 0, other: 0 });
      expect(page.total_citations).toBe(7);
    }
  });

  it('returns products of which every one has an impossible date', async () => {
    const { client } = clientOver([
      { id: 'a', date: '9999-01-01' },
      { id: 'b', date: '2925-01-01' },
      { id: 'c', date: '2300-06-01' },
    ]);
    expect(await walk(client, { sort: 'newest' }, [2])).toEqual([['a', 'b'], ['c']]);
  });

  it('returns products of which none has a date', async () => {
    const { client } = clientOver([
      { id: 'a', date: null },
      { id: 'b', date: null },
      { id: 'c', date: null },
    ]);
    expect(await walk(client, { sort: 'newest' }, [2])).toEqual([['a', 'b'], ['c']]);
  });

  it('keeps the order by date when the caller asks for dates that far ahead', async () => {
    const { client } = clientOver(PRODUCTS.filter(({ date }) => date !== null && date >= '2028'));
    const pages = await walk(client, { sort: 'newest', published_from: '2028-01-01' }, [2]);
    expect(pages).toEqual([['year-9999-a', 'year-9999-b'], ['year-2028']]);
  });

  it('serves impossible dates last when the first record of the page cannot be read', async () => {
    const { client } = clientOver([
      { id: 'unreadable', date: '9999-01-01', record: { type: 'hologram' } },
      { id: 'year-9999', date: '9999-01-01' },
      { id: 'june-2026', date: '2026-06-14' },
      { id: 'may-2025', date: '2025-05-02' },
    ]);
    const pages = await walk(client, { sort: 'newest' }, [2]);
    expect(pages.flat()).toEqual(['june-2026', 'may-2025', 'year-9999']);
  });

  it('asks once for a page whose first date is possible', async () => {
    const { client, upstream } = clientOver(dailyProducts(5));
    await search(client, { sort: 'newest', limit: 2 });
    expect(upstream.calls).toHaveLength(1);
    expect(paramsOf(upstream.calls[0]?.request)).toMatchObject({
      page: '1',
      pageSize: '2',
      sortBy: 'publicationDate DESC,citationCount DESC,popularity DESC',
    });
  });
});

describe('searchProducts at the limit of 10,000 products', () => {
  /** Where the searches below start, a few pages before the limit. */
  const NEAR_LIMIT = { offset: 9700, postponed: 0 };

  it('serves all of exactly 10,000 products', async () => {
    const { client } = clientOver(dailyProducts(10_000));
    const pages = await walk(client, { cursor: cursorAt({}, NEAR_LIMIT) }, [100]);
    expect(pages).toEqual([places(9700, 100), places(9800, 100), places(9900, 100)]);
  });

  it('ends after 10,000 of more products and still gives the whole total', async () => {
    const { client } = clientOver(dailyProducts(10_001));
    const pages = await walk(client, { cursor: cursorAt({}, NEAR_LIMIT) }, [100]);
    expect(pages.flat()).toEqual(places(9700, 300));
    expect((await search(client)).total).toBe(10_001);
  });

  it('leaves no gap and repeats nothing when impossible dates shift the pages', async () => {
    const { client } = clientOver([
      ...dailyProducts(10_050),
      { id: 'late-a', date: '9999-01-01' },
      { id: 'late-b', date: '2059-01-01' },
      { id: 'late-c', date: '2030-01-01' },
    ]);
    const query = { limit: 100, sort: 'newest' } as const;
    const first = await search(client, query);
    expect(first.products.map(({ openaire_id }) => openaire_id)).toEqual(places(0, 100));
    expect(first.next_cursor).toBe(cursorAt(query, { offset: 100, postponed: 3 }));

    const cursor = cursorAt(query, { offset: 9700, postponed: 3 });
    // The three late ones take up places in OpenAIRE's order, so the last whole page ends before 9,997.
    expect((await walk(client, { ...query, cursor }, [100])).flat()).toEqual(places(9700, 200));
  });

  it('ends early when a cursor from small pages is used with a larger limit', async () => {
    const { client } = clientOver(dailyProducts(12_000));
    const idsFrom = async (offset: number, limit: number) => {
      const cursor = cursorAt({}, { offset, postponed: 0 });
      const { next_cursor, products, total } = await search(client, { cursor, limit });
      return { ids: products.map(({ openaire_id }) => openaire_id), next_cursor, total };
    };
    expect(await idsFrom(9900, 30)).toMatchObject({
      ids: places(9900, 30),
      next_cursor: cursorAt({}, { offset: 9930, postponed: 0 }),
    });
    // OpenAIRE's last whole page of 70 ends at 9,940.
    const end = { next_cursor: null, total: 12_000 };
    expect(await idsFrom(9930, 70)).toEqual({ ids: places(9930, 10), ...end });
    expect(await idsFrom(9960, 70)).toEqual({ ids: [], ...end });
  });
});

describe('the cursor of a product search', () => {
  const PRODUCTS = dailyProducts(8);

  async function firstCursor(client: OpenAireClient, query: Partial<ProductQuery> = {}) {
    const { next_cursor } = await search(client, { limit: 3, ...query });
    if (next_cursor === null) throw new Error('The first page of eight products is not the last.');
    return next_cursor;
  }

  it('is null on a page that ends with the last product', async () => {
    const { client } = clientOver(PRODUCTS);
    expect((await search(client, { limit: 8 })).next_cursor).toBeNull();
    expect((await search(client, { limit: 7 })).next_cursor).not.toBeNull();
  });

  it('is accepted with white space around it, as a copy can carry', async () => {
    const { client } = clientOver(PRODUCTS);
    const cursor = await firstCursor(client);
    const page = await search(client, { limit: 3, cursor: ` ${cursor}\n` });
    expect(page.products.map(({ openaire_id }) => openaire_id)).toEqual(['p3', 'p4', 'p5']);
  });

  it('is refused with an edited offset, without a request', async () => {
    const { client, upstream } = clientOver(PRODUCTS);
    const cursor = await firstCursor(client);
    const requests = upstream.calls.length;
    const edited = cursor.replace(/^3\./, '4.');
    expect(edited).not.toBe(cursor);
    const error = await failureOf(
      client.searchProducts(productQuery({ limit: 3, cursor: edited }), callScope()),
    );
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'invalid_cursor' },
    });
    expect(upstream.calls).toHaveLength(requests);
  });

  it('is refused with an edited count of late products', async () => {
    const { client } = clientOver([...PRODUCTS, { id: 'late', date: '9999-01-01' }]);
    const cursor = await firstCursor(client, { sort: 'newest' });
    const edited = cursor.replace(/^3\.1\./, '3.0.');
    expect(edited).not.toBe(cursor);
    const query = productQuery({ limit: 3, sort: 'newest', cursor: edited });
    expect(await failureOf(client.searchProducts(query, callScope()))).toMatchObject({
      data: { reason: 'invalid_cursor' },
    });
  });

  it.each<[string, Partial<ProductQuery>]>([
    ['another project', { project_ids: ['101000002'] }],
    ['another programme', { programmes: ['H2020'] }],
    ['another order', { sort: 'relevance' }],
    ['a search text', { query: 'hydrogen' }],
    ['a type', { type: 'dataset' }],
    ['a date', { published_from: '2020-01-01' }],
    ['open access only', { open_access: true }],
    ['deliverables only', { project_deliverables: true }],
    ['without deliverables', { project_deliverables: false }],
    ['an instance label', { resource_type: 'Article' }],
  ])('is refused with %s', async (_, change) => {
    const { client } = clientOver(PRODUCTS);
    const cursor = await firstCursor(client);
    const query = productQuery({ limit: 3, cursor, ...change });
    expect(await failureOf(client.searchProducts(query, callScope()))).toMatchObject({
      data: { reason: 'invalid_cursor' },
    });
  });

  it.each([
    '3',
    '3.0',
    '3.0.',
    '-3.0.aaaaaaaaaaaaaaaaaaaaaa',
    '3.0.aaaaaaaaaaaaaaaaaaaaaa',
    'null',
  ])('is refused when it is %j', async (cursor) => {
    const { client } = clientOver([]);
    const call = client.searchProducts(productQuery({ cursor }), callScope());
    expect(await failureOf(call)).toMatchObject({ data: { reason: 'invalid_cursor' } });
  });
});

describe('the answers of a product search', () => {
  it('leaves an odd record off its page, counts it in the log, and keeps the pages in step', async () => {
    const log = captureLog();
    const { client } = clientOver([
      { id: 'a', date: '2026-01-04' },
      { id: '', date: '2026-01-03', record: { mainTitle: 'A record without an ID' } },
      { id: 'c', date: '2026-01-02' },
      { id: 'd', date: '2026-01-01' },
    ]);
    const first = await search(client, { limit: 3 });
    expect(first.products.map(({ openaire_id }) => openaire_id)).toEqual(['a', 'c']);
    expect(first.total).toBe(4);
    const second = await search(client, { limit: 3, cursor: first.next_cursor });
    expect(second.products.map(({ openaire_id }) => openaire_id)).toEqual(['d']);
    expect(log()).toContain('OpenAIRE sent 1 records in an unknown form.');
    expect(log()).not.toContain('A record without an ID');
  });

  it('returns an empty page when nothing matches', async () => {
    const { client } = clientOver([]);
    for (const sort of ['citations', 'newest', 'relevance'] as const) {
      expect(await search(client, { sort })).toEqual({
        counts_by_type: { publication: 0, dataset: 0, software: 0, other: 0 },
        next_cursor: null,
        products: [],
        total: 0,
        total_citations: 7,
        unreadable: 0,
      });
    }
  });

  it('accepts an answer without results, counts, or citations', async () => {
    answerRequests(answerPage(null));
    expect(await search(createOpenAireClient({ auth: null }))).toEqual({
      counts_by_type: { publication: 0, dataset: 0, software: 0, other: 0 },
      next_cursor: null,
      products: [],
      total: 0,
      total_citations: null,
      unreadable: 0,
    });
  });

  it('gives the counts of each type as OpenAIRE does', async () => {
    const countsByType = { publication: 171_848, dataset: 19_174, other: 13_888, software: 2155 };
    answerRequests(
      answerPage([productRecord()], {
        numFound: 207_065,
        countsByType,
        totalCitationsCount: 1_230_429,
      }),
    );
    const page = await search(createOpenAireClient({ auth: null }), { limit: 1 });
    expect(page.counts_by_type).toEqual(countsByType);
    expect(page.total).toBe(207_065);
    expect(page.total_citations).toBe(1_230_429);
  });

  it.each([
    ['a list', []],
    ['an answer without a total', { header: {}, results: [] }],
    ['a total that is no count', { header: { numFound: -1 }, results: [] }],
    ['null', null],
  ])('fails once, as an outage, for %s', async (_, body) => {
    const upstream = answerRequests(Response.json(body));
    const client = createOpenAireClient({ auth: null });
    expect(await failureOf(client.searchProducts(productQuery(), callScope()))).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: { reason: 'openaire_unavailable', retryable: false },
    });
    expect(upstream.calls).toHaveLength(1);
  });

  it('asks for at most 100 products', async () => {
    const { client, upstream } = clientOver(dailyProducts(120));
    expect((await search(client, { limit: 500 })).products).toHaveLength(100);
    expect(paramsOf(upstream.calls[0]?.request)).toMatchObject({ pageSize: '100' });
  });
});

describe('the cache of product searches', () => {
  it('answers the same page for an hour without a request', async () => {
    const { client, upstream } = clientOver(dailyProducts(5));
    const first = await search(client, { limit: 2 });
    vi.advanceTimersByTime(HOUR_MS - 60_000);
    expect(await search(client, { limit: 2 })).toEqual(first);
    expect(upstream.calls).toHaveLength(1);
    vi.advanceTimersByTime(60_000);
    expect(await search(client, { limit: 2 })).toEqual(first);
    expect(upstream.calls).toHaveLength(2);
  });

  it('keeps no failure', async () => {
    const refusal = Response.json({ message: 'Not a valid calendar date.' }, { status: 400 });
    const upstream = answerRequests(refusal, answerPage([productRecord()]));
    const client = createOpenAireClient({ auth: null });
    await failureOf(client.searchProducts(productQuery(), callScope()));
    expect((await search(client)).products).toHaveLength(1);
    expect(upstream.calls).toHaveLength(2);
  });

  it('caches project_deliverables unset, true, and false separately', async () => {
    const { client, upstream } = clientOver([
      { id: 'art', date: '2025-05-01', record: { instances: [{ type: 'Article' }] } },
      { id: 'deliv', date: '2025-04-01', record: { instances: [{ type: 'Project deliverable' }] } },
    ]);
    const all = await search(client);
    const onlyDeliverables = await search(client, { project_deliverables: true });
    const noDeliverables = await search(client, { project_deliverables: false });
    expect([all.total, onlyDeliverables.total, noDeliverables.total]).toEqual([2, 1, 1]);
    expect(upstream.calls).toHaveLength(3);
    // Repeated calls hit cache with zero extra requests.
    expect((await search(client, { project_deliverables: true })).total).toBe(1);
    expect((await search(client, { project_deliverables: false })).total).toBe(1);
    expect(upstream.calls).toHaveLength(3);
    const articles = await search(client, { resource_type: 'Article', type: 'publication' });
    expect(articles.products.map((product) => product.openaire_id)).toEqual(['art']);
    expect((await search(client, { resource_type: 'Book', type: 'publication' })).total).toBe(0);
    expect(await search(client, { resource_type: 'Article', type: 'publication' })).toEqual(
      articles,
    );
    expect(upstream.calls).toHaveLength(5);
  });
});

describe('findOrganizations', () => {
  function clientAnswering(...pages: unknown[][]) {
    const upstream = answerRequests(...pages.map((page) => answerPage(page)));
    return { client: createOpenAireClient({ auth: null }), upstream };
  }

  it('looks a name up as a phrase in the legal name', async () => {
    const { client, upstream } = clientAnswering([organizationRecord()]);
    const found = await settle(
      client.findOrganizations({ name: 'Example "West" University' }, callScope()),
    );
    expect(found.map(({ legal_name }) => legal_name)).toEqual(['Example University']);
    const url = new URL(upstream.calls[0]?.request.url ?? '');
    expect(url.origin + url.pathname).toBe('https://api.openaire.eu/graph/v3/organizations');
    expect(paramsOf(upstream.calls[0]?.request)).toEqual({
      legalName: '"Example  West  University"',
      pageSize: '100',
    });
  });

  it.each(['00example1', 'https://ror.org/00example1', ' HTTPS://ROR.ORG/00EXAMPLE1 '])(
    'looks a ROR ID given as %j up as the URL that OpenAIRE stores',
    async (ror) => {
      const { client, upstream } = clientAnswering([organizationRecord()]);
      expect(await settle(client.findOrganizations({ ror }, callScope()))).toHaveLength(1);
      expect(paramsOf(upstream.calls[0]?.request)).toEqual({
        pageSize: '100',
        pid: '"https://ror.org/00example1"',
      });
    },
  );

  it('leaves out a record that holds the number of a PIC under another scheme', async () => {
    const { client, upstream } = clientAnswering([
      organizationRecord({
        id: 'other',
        legalName: 'Unrelated Institute',
        pids: [
          { scheme: 'mag_id', value: '900000001' },
          { scheme: 'PIC', value: '900000002' },
        ],
      }),
      organizationRecord({ id: 'right' }),
    ]);
    const found = await settle(client.findOrganizations({ pic: '900000001' }, callScope()));
    expect(found.map(({ id }) => id)).toEqual(['right']);
    expect(paramsOf(upstream.calls[0]?.request)).toMatchObject({ pid: '"900000001"' });
  });

  it('gives every identifier of a record that merges several institutions', async () => {
    const { client } = clientAnswering([
      organizationRecord({
        pids: [
          { scheme: 'ROR', value: 'https://ror.org/00example1' },
          { scheme: 'ROR', value: 'https://ror.org/00example2' },
          { scheme: 'ROR', value: 'https://ror.org/00example1' },
          { scheme: 'PIC', value: '900000001' },
          { scheme: 'PIC', value: '900000003' },
        ],
      }),
    ]);
    const [found] = await settle(client.findOrganizations({ name: 'Example' }, callScope()));
    expect(found?.ror).toEqual(['https://ror.org/00example1', 'https://ror.org/00example2']);
    expect(found?.pics).toEqual(['900000001', '900000003']);
  });

  it('leaves out a record that it cannot read', async () => {
    const { client } = clientAnswering([
      organizationRecord({ id: null }),
      organizationRecord({ id: 'readable' }),
    ]);
    const found = await settle(client.findOrganizations({ name: 'Example' }, callScope()));
    expect(found.map(({ id }) => id)).toEqual(['readable']);
  });

  it('answers the same lookup for a day without a request', async () => {
    const { client, upstream } = clientAnswering([organizationRecord()], []);
    const lookup = () => settle(client.findOrganizations({ pic: '900000001' }, callScope()));
    expect(await lookup()).toHaveLength(1);
    vi.advanceTimersByTime(24 * HOUR_MS - 60_000);
    expect(await lookup()).toHaveLength(1);
    expect(upstream.calls).toHaveLength(1);
    vi.advanceTimersByTime(60_000);
    expect(await lookup()).toEqual([]);
  });
});
