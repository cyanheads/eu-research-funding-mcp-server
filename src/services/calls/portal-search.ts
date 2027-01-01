/**
 * @fileoverview Search and facet reads from the Funding & Tenders Portal.
 * @module services/calls/portal-search
 */

import { z } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { fetchWithTimeout, withRetry } from '@cyanheads/mcp-ts-core/utils';
import { readAnswer } from '@/services/mirror/live-answer.js';
import {
  LIVE_REQUEST_BUDGET_MS,
  LIVE_REQUEST_RETRIES,
  type LiveRequest,
} from '@/services/mirror/types.js';

const API = 'https://api.tech.ec.europa.eu/search-api/prod/rest/';
const PAGE_SIZE = 100;
const INDEX = {
  project_calls: 'SEDIA',
  projects: 'SEDIA_NONH2020_PROD',
  questions: 'SEDIA_FAQ',
  partners: 'SEDIA_PERSON',
} as const;

/** Topic codes must retain the spelling in the portal's own record. */
export type PortalQuery =
  { kind: 'project_calls' } | { kind: 'projects' | 'questions' | 'partners'; topic: string };

const Hit = z.object({
  reference: z.string().min(1),
  url: z.string(),
  metadata: z.record(z.string(), z.array(z.string())),
});

/** One search result. A metadata field can hold several values, including topic codes. */
export type PortalHit = z.infer<typeof Hit>;

const Page = z.object({
  totalResults: z.int().nonnegative(),
  pageSize: z.int().positive(),
  pageNumber: z.int().positive(),
  results: z.array(Hit),
});

const Facets = z.object({
  facets: z.array(
    z.object({
      rawName: z.string(),
      values: z.array(z.object({ rawValue: z.string(), value: z.string() })),
    }),
  ),
});

function termsFor(query: PortalQuery) {
  switch (query.kind) {
    case 'project_calls':
      return { type: '8' };
    case 'projects':
      return { topicAbbreviation: query.topic };
    case 'questions':
      return { keyword: query.topic };
    case 'partners':
      return { topics: query.topic, type: 'ANNOUNCEMENT' };
  }
}

function jsonPart(value: unknown): Blob {
  return new Blob([JSON.stringify(value)], { type: 'application/json' });
}

function incomplete() {
  return serviceUnavailable('The portal returned an incomplete or inconsistent search result.', {
    reason: 'portal_search_unavailable',
    incomplete: true,
  });
}

/** Each POST is a read. Retry the exchange, including the body, within the caller's remaining time. */
async function readPortal(
  kind: keyof typeof INDEX,
  filters: Readonly<Record<string, string>>,
  page: number | null,
  { context, deadlineAt, signal }: LiveRequest,
): Promise<unknown> {
  signal.throwIfAborted();
  const deadlineMs = Math.min(LIVE_REQUEST_BUDGET_MS, deadlineAt - Date.now());
  if (deadlineMs <= 0)
    throw serviceUnavailable('No time remained to search the portal.', {
      reason: 'portal_search_unavailable',
    });
  const url = new URL(page === null ? 'facet' : 'search', API);
  url.searchParams.set('apiKey', INDEX[kind]);
  url.searchParams.set('text', '***');
  const body = new FormData();
  const must = Object.entries(filters).map(([key, value]) => ({ terms: { [key]: [value] } }));
  body.append('query', jsonPart({ bool: { must } }));
  body.append('languages', jsonPart(['en']));
  if (page !== null) {
    url.searchParams.set('pageNumber', String(page));
    url.searchParams.set('pageSize', String(PAGE_SIZE));
    // Other orders can repeat an older version of the same record across pages.
    body.append('sort', jsonPart({ field: 'REFERENCE', order: 'ASC' }));
  }
  try {
    return await withRetry(
      async (attempt) => {
        const response = await fetchWithTimeout(
          url.href,
          Math.min(10_000, attempt.remainingMs),
          context,
          {
            method: 'POST',
            body,
            signal: attempt.signal,
            errorBodyLimit: 0,
          },
        );
        const text = await readAnswer(response);
        if (text.trimStart().startsWith('<'))
          throw serviceUnavailable('The portal sent HTML instead of search results.');
        try {
          return JSON.parse(text) as unknown;
        } catch (cause) {
          throw serviceUnavailable(
            'The portal sent invalid search data.',
            { retryable: false },
            { cause },
          );
        }
      },
      {
        context,
        operation: 'portal search',
        deadlineMs,
        signal,
        maxRetries: LIVE_REQUEST_RETRIES,
        baseDelayMs: 500,
      },
    );
  } catch (cause) {
    signal.throwIfAborted();
    throw serviceUnavailable(
      'The EU Funding & Tenders Portal search could not be read.',
      { reason: 'portal_search_unavailable', incomplete: page !== null && page > 1 },
      { cause },
    );
  }
}

/** Returns the complete result or throws. Neither a partial sum nor an incomplete copy is usable. */
export async function searchPortal(query: PortalQuery, request: LiveRequest): Promise<PortalHit[]> {
  const filters = termsFor(query);
  const hits = new Map<string, PortalHit>();
  let total: number | undefined;
  for (let page = 1; ; page++) {
    const parsed = Page.safeParse(await readPortal(query.kind, filters, page, request));
    if (!parsed.success) throw incomplete();
    const { totalResults, pageNumber, pageSize, results } = parsed.data;
    total ??= totalResults;
    if (
      pageNumber !== page ||
      pageSize !== PAGE_SIZE ||
      total !== totalResults ||
      results.length !== Math.min(PAGE_SIZE, total - hits.size)
    )
      throw incomplete();
    for (const hit of results) {
      if (hits.has(hit.reference)) throw incomplete();
      hits.set(hit.reference, hit);
    }
    if (hits.size === total) return [...hits.values()];
  }
}

/** Maps each facet's source identifiers to English labels for the selected portal index. */
export async function portalFacets(
  kind: 'project_calls' | 'partners',
  request: LiveRequest,
): Promise<Map<string, Map<string, string>>> {
  const type = kind === 'partners' ? 'ANNOUNCEMENT' : '8';
  const parsed = Facets.safeParse(await readPortal(kind, { type }, null, request));
  if (!parsed.success) throw incomplete();
  return new Map(
    parsed.data.facets.map(({ rawName, values }) => [
      rawName,
      new Map(values.map(({ rawValue, value }) => [rawValue, value])),
    ]),
  );
}
