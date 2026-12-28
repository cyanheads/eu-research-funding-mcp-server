/**
 * @fileoverview Client for the OpenAIRE Graph API: products by project, organization, author, or
 * text, and organization records.
 *
 * Products are read by page number. OpenAIRE's own cursor orders every search by record ID, whatever
 * order is asked for.
 * @module services/openaire/openaire-client
 */

import { z } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { logger } from '@cyanheads/mcp-ts-core/utils';
import { ExpiringCache } from '@/services/expiring-cache.js';
import { LIVE_REQUEST_BUDGET_MS, type LiveRequest } from '@/services/mirror/types.js';
import { brusselsDate } from '@/services/text/dates.js';
import { decodeCursor, encodeCursor } from './openaire-cursor.js';
import { mapOrganization, mapProduct } from './openaire-map.js';
import { type OpenAireParams, organizationParams, productParams } from './openaire-params.js';
import { createOpenAireRequester, type OpenAireGet } from './openaire-request.js';
import {
  MAX_PRODUCTS_PER_PAGE,
  type OpenAireAuth,
  type OpenAireClient,
  type OpenAireOrganization,
  PRODUCT_TYPES,
  type Product,
  type ProductPage,
  type ProductQuery,
  type SearchProductsOptions,
} from './types.js';

/** Products of one search that can be paged through, in any order. OpenAIRE's own limit. */
const MAX_REACHABLE_PRODUCTS = 10_000;

/** Products of a query that can be paged through, all of them in whole pages of this size. */
export function reachableProducts(limit: number): number {
  return Math.floor(MAX_REACHABLE_PRODUCTS / limit) * limit;
}

/** Longest an optional OpenAIRE lookup may take, including queue wait and fetch. */
const OPTIONAL_REQUEST_BUDGET_MS = 10_000;

const HOUR_MS = 3_600_000;
const PRODUCTS_TTL_MS = HOUR_MS;
const ORGANIZATIONS_TTL_MS = 24 * HOUR_MS;
const MAX_CACHED_ANSWERS = 200;

const ResponseSchema = z.object({
  header: z.object({
    countsByType: z.record(z.string(), z.number()).nullish(),
    numFound: z.number().int().nonnegative(),
    totalCitationsCount: z.number().nullish(),
  }),
  results: z.array(z.unknown()).nullish(),
});

type ResponseHeader = z.infer<typeof ResponseSchema>['header'];

/** One answer of OpenAIRE. A record that cannot be mapped keeps its place as null. */
interface Answer<T> {
  header: ResponseHeader;
  records: (T | null)[];
}

/** Everything that stays the same over the pages of one search. */
interface Search {
  isOptional: boolean;
  limit: number;
  params: OpenAireParams;
  request: LiveRequest;
}

interface OpenAireClientOptions {
  /** Null to send requests without credentials. */
  readonly auth: OpenAireAuth | null;
}

/** Creates the client with its own queue and cache, so a process needs exactly one. */
export function createOpenAireClient({ auth }: OpenAireClientOptions): OpenAireClient {
  const send = createOpenAireRequester(auth);
  const cache = new ExpiringCache<Answer<unknown>>(MAX_CACHED_ANSWERS);

  async function ask<T>(
    get: OpenAireGet,
    map: (record: unknown) => T,
    ttlMs: number,
    request: LiveRequest,
  ): Promise<Answer<T>> {
    const key = `${get.entity}?${new URLSearchParams(get.params)}`;
    const cached = cache.get(key) as Answer<T> | undefined;
    if (cached) return cached;
    const response = ResponseSchema.safeParse(await send(get, request));
    if (!response.success) {
      throw serviceUnavailable(
        'OpenAIRE answered in an unknown form.',
        { reason: 'openaire_unavailable', retryable: false },
        { cause: response.error },
      );
    }
    const { header, results } = response.data;
    const records = (results ?? []).map((record) => {
      try {
        return map(record);
      } catch {
        // One odd record does not take the others with it, and is counted below.
        return null;
      }
    });
    const unreadable = records.filter((record) => record === null).length;
    if (unreadable > 0) {
      logger.warning(`OpenAIRE sent ${unreadable} records in an unknown form.`, request.context);
    }
    const answer = { header, records };
    cache.set(key, answer, ttlMs);
    return answer;
  }

  /** Reads `count` products from a position in OpenAIRE's order. Its pages start at multiples of their size. */
  async function read(
    { isOptional, limit, params, request }: Search,
    start: number,
    count: number,
  ): Promise<Answer<Product>> {
    const first = Math.floor(start / limit);
    const lastReachable = Math.floor(MAX_REACHABLE_PRODUCTS / limit) - 1;
    const last = Math.min(Math.floor((start + count - 1) / limit), lastReachable);
    const page = (index: number) =>
      ask(
        {
          entity: 'research-products',
          isOptional,
          params: {
            ...params,
            includeStats: 'true',
            page: String(index + 1),
            pageSize: String(limit),
          },
          isPrivate: false,
        },
        mapProduct,
        PRODUCTS_TTL_MS,
        request,
      );
    // A position past the limit is one from a cursor used with a larger page. The totals still hold.
    if (first > lastReachable) return { header: (await page(0)).header, records: [] };
    const head = await page(first);
    const records = [...head.records];
    if (last > first) records.push(...(await page(last)).records);
    return { header: head.header, records: records.slice(start - first * limit).slice(0, count) };
  }

  /**
   * How many products carry a date too late to be true, such as 9999-01-01 for an unknown one. In
   * order of date they come first, so a search for the newest serves them last.
   */
  async function countPostponed(
    { isOptional, params, request }: Search,
    lastYear: number,
  ): Promise<number> {
    const later = { ...params, fromPublicationDate: `${lastYear + 1}-01-01` };
    return (await read({ isOptional, params: later, request, limit: 1 }, 0, 1)).header.numFound;
  }

  async function searchProducts(
    query: ProductQuery,
    call: LiveRequest,
    options?: SearchProductsOptions,
  ): Promise<ProductPage> {
    const isOptional = options?.isOptional === true;
    const params = productParams(query);
    const queryKey = new URLSearchParams(params).toString();
    const request = withLookupBudget(call, isOptional);
    const search: Search = {
      isOptional,
      limit: Math.min(query.limit, MAX_PRODUCTS_PER_PAGE),
      params,
      request,
    };
    const { limit } = search;
    const position = query.cursor ? decodeCursor(query.cursor, queryKey) : null;
    const offset = position?.offset ?? 0;
    let postponed = position?.postponed ?? 0;

    let answer = await read(search, offset + postponed, limit);
    if (!position && query.sort === 'newest') {
      // Forthcoming issues are dated up to a year ahead.
      const lastYear = Number(brusselsDate().slice(0, 4)) + 1;
      const newest = answer.records.find((record) => record !== null);
      const isDated = newest?.published && newest.published <= `${lastYear}-12-31`;
      if (newest && !isDated && !((query.published_from ?? '') > `${lastYear}-12-31`)) {
        postponed = await countPostponed(search, lastYear);
        if (postponed > 0) answer = await read(search, postponed, limit);
      }
    }

    const { header } = answer;
    const total = header.numFound;
    const records = [...answer.records];
    const missing = Math.min(offset + limit, total) - offset - records.length;
    // Past the last dated product come the postponed ones, from the start of OpenAIRE's order.
    const postponedFrom = offset + records.length - (total - postponed);
    if (missing > 0 && postponedFrom >= 0) {
      records.push(...(await read(search, postponedFrom, missing)).records);
    }

    const next = offset + limit;
    const reachable = reachableProducts(limit);
    const hasNext = next < total && (total <= reachable || next + postponed + limit <= reachable);
    return {
      counts_by_type: Object.fromEntries(
        PRODUCT_TYPES.map((type) => [type, header.countsByType?.[type] ?? 0]),
      ) as ProductPage['counts_by_type'],
      next_cursor: hasNext ? encodeCursor({ offset: next, postponed }, queryKey) : null,
      products: records.filter((record) => record !== null),
      unreadable: records.filter((record) => record === null).length,
      total,
      total_citations: header.totalCitationsCount ?? null,
    };
  }

  return {
    searchProducts,
    async findOrganizations(query, call) {
      const { records } = await ask(
        {
          entity: 'organizations',
          params: { ...organizationParams(query), pageSize: '100' },
          isPrivate: true,
        },
        mapOrganization,
        ORGANIZATIONS_TTL_MS,
        withLookupBudget(call),
      );
      const found = records.filter((record): record is OpenAireOrganization => record !== null);
      // The number of a PIC can be another organization's number in another register.
      return 'pic' in query ? found.filter(({ pics }) => pics.includes(query.pic)) : found;
    },
  };
}

/** The request with the time one lookup may take, over all its requests, retries, and waits. */
function withLookupBudget(request: LiveRequest, isOptional = false): LiveRequest {
  const budgetMs = isOptional ? OPTIONAL_REQUEST_BUDGET_MS : LIVE_REQUEST_BUDGET_MS;
  const deadlineAt = Math.min(request.deadlineAt, Date.now() + budgetMs);
  return { ...request, deadlineAt };
}
