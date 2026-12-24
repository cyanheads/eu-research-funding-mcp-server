/**
 * @fileoverview Property tests for paging through product searches: whatever the dates and limits,
 * every product comes once and in order.
 * @module tests/fuzz/openaire-paging.fuzz.test
 */

import fc from 'fast-check';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createOpenAireClient } from '@/services/openaire/openaire-client.js';
import { productQuery } from '../fixtures/openaire.js';
import { searchOver } from '../helpers/fake-openaire.js';
import { callScope, settle } from '../helpers/live-request.js';
import { installRoutes } from '../helpers/upstream.js';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-06-15T12:00:00Z') });
});

afterEach(() => {
  vi.useRealTimers();
});

/** Place of a date in a search for the newest: possible dates, then none, then impossible ones. */
const groupOf = (date: string | null) => (date === null ? 1 : date > '2027-12-31' ? 2 : 0);

it('serves every product once, newest first, for any dates and any limits', async () => {
  const dates = fc.array(
    fc.constantFrom('2027-12-31', '2026-01-01', '2020-05-05', '9999-01-01', '2028-01-01', null),
    { maxLength: 24 },
  );
  const limits = fc.array(fc.integer({ min: 1, max: 9 }), { minLength: 1, maxLength: 4 });
  let respond: (request: Request) => Response = () => {
    throw new Error('No products are set.');
  };
  installRoutes({ match: /^/, respond: (request) => respond(request) });
  await fc.assert(
    fc.asyncProperty(dates, limits, async (published, sizes) => {
      const products = published.map((date, index) => ({ date, id: `p${index}` }));
      respond = searchOver(products);
      const client = createOpenAireClient({ auth: null });
      const ids: string[] = [];
      let cursor: string | null = null;
      for (let page = 0; page === 0 || cursor !== null; page += 1) {
        const limit = sizes[page % sizes.length] ?? 1;
        const query = productQuery({ cursor, limit, sort: 'newest' });
        const answer = await settle(client.searchProducts(query, callScope()));
        expect(answer.total).toBe(products.length);
        expect(answer.products).toHaveLength(Math.min(limit, products.length - ids.length));
        ids.push(...answer.products.map(({ openaire_id }) => openaire_id));
        cursor = answer.next_cursor;
      }
      const expected = products
        .toSorted(
          (a, b) => groupOf(a.date) - groupOf(b.date) || (b.date ?? '').localeCompare(a.date ?? ''),
        )
        .map(({ id }) => id);
      expect(ids).toEqual(expected);
    }),
    { numRuns: 60 },
  );
});
