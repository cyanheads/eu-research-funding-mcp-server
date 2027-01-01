/**
 * @fileoverview Live portal sections of get_calls, from the search responses to both MCP surfaces.
 * @module tests/mcp-server/tools/definitions/get-calls-extras.test
 */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { expect, it } from 'vitest';
import { getCalls } from '@/mcp-server/tools/definitions/get-calls.tool.js';
import { coded, topicFile } from '../../../fixtures/portal.js';
import { useToolServers } from '../../../helpers/tool-server.js';
import { unsaid } from '../../../helpers/unsaid.js';
import { noAnswer } from '../../../helpers/upstream.js';

const servers = useToolServers();
const topic = 'LIFE-2026-Test';
const screen = 'https://ec.europa.eu/info/funding-tenders/opportunities/portal/screen';
const portal = {
  [topic]: { file: topicFile({ identifier: topic, frameworkProgramme: coded('LIFE2027') }) },
};
const both = {
  topics: [topic.toLowerCase()],
  include: ['questions', 'partner_search'] satisfies ('questions' | 'partner_search')[],
};

function page(results: unknown[], pageNumber = 1, totalResults = results.length) {
  return Response.json({ results, totalResults, pageNumber, pageSize: 100 });
}

const project = (id: string, amount: string[]) => ({
  reference: id,
  url: `${screen}/opportunities/projects-details/42/${id}/LIFE`,
  metadata: {
    topicAbbreviation: [topic],
    projectId: [id],
    title: ['Solar'],
    euContributionAmount: amount,
    participants: [
      JSON.stringify([
        { role: 'participant' },
        {
          role: 'coordinator',
          legalName: 'Test lab',
          postalAddress: { street: 'Private', countryCode: { abbreviation: 'AT' } },
        },
      ]),
    ],
  },
});
const faq = (id: string, time: string, status: string) => ({
  reference: id,
  url: `${screen}/support/faq/${id}`,
  metadata: {
    keyword: ['general', topic],
    question: ['How much?'],
    answer: ['<p><b>All</b> of it</p>'],
    status: [status],
    publicationDate: [time],
  },
});
const ad = (id: string, kind = 'offer', date = '2026-06-01') => ({
  reference: id,
  url: 'NA',
  metadata: {
    topics: [topic],
    type: ['ANNOUNCEMENT'],
    announcementType: ['ORGANISATION'],
    pic: ['123456789'],
    name: ['Research lab'],
    country: ['20000872'],
    expertise: [`Expertise_${kind}`],
    requestedDate: [`${date}T00:00:00.000+0000`],
    announcementSummary: [`Post ${id}\n# contact lab@example.org`],
    email: ['Private'],
  },
});
const person = {
  reference: 'p',
  url: 'NA',
  metadata: {
    topics: [topic],
    type: ['ANNOUNCEMENT'],
    announcementType: ['PERSON'],
    announcementSummary: ['Private'],
  },
};
const facet = () =>
  Response.json({
    facets: [{ rawName: 'country', values: [{ rawValue: '20000872', value: 'Czech Republic' }] }],
  });

it('does not query the portal for grants of an unknown programme or a cold CORDIS programme', async () => {
  const missing = 'OTHER-2026-A';
  const horizon = 'HORIZON-2026-A';
  const server = await servers.start({
    loaded: [],
    portal: {
      [missing]: { file: topicFile({ identifier: missing, frameworkProgramme: null }) },
      [horizon]: { file: topicFile({ identifier: horizon }) },
    },
  });
  const { data } = await server.answer(getCalls, { topics: [missing, horizon] });
  expect(data.calls.map((c) => c.funded)).toEqual([null, null]);
  expect(server.requests()).toHaveLength(2);
});

it('totals every project before selecting the ten largest', async () => {
  const server = await servers.start({
    portal,
    portalSearch: ({ url }) =>
      url.includes('pageNumber=1')
        ? page(
            Array.from({ length: 100 }, (_, i) => project(String(i + 1), ['0.11'])),
            1,
            101,
          )
        : page([project('101', ['2.22'])], 2, 101),
  });
  const { data, text } = await server.answer(getCalls, { topics: [topic] });
  const funded = data.calls[0]?.funded;
  expect(funded).toMatchObject({
    source: 'portal',
    projects: 101,
    funding: {
      money_basis: 'grant',
      eu_contribution_eur: 13.22,
      amounts_in_scope: 101,
      amounts_published: 101,
      published_columns: null,
    },
  });
  expect(funded?.largest).toHaveLength(10);
  expect(funded?.largest[0]).toMatchObject({
    id: '101',
    coordinator: 'Test lab',
    country: 'AT',
    max_eu_contribution_eur: 2.22,
    portal_url: `${screen}/opportunities/projects-details/42/101/LIFE`,
  });
  expect(unsaid(data, text)).toEqual([]);
  expect(text).not.toContain('Private');
});

it('combines portal grants, questions and organization-only paging in the published case', async () => {
  const queries: string[] = [];
  const server = await servers.start({
    portal,
    portalSearch: async (request) => {
      const url = new URL(request.url);
      if (url.pathname.endsWith('/facet')) return facet();
      const form = await request.formData();
      const query = form.get('query');
      if (query instanceof Blob) queries.push(await query.text());
      if (url.searchParams.get('apiKey') === 'SEDIA_NONH2020_PROD') return page([project('1', [])]);
      if (url.searchParams.get('apiKey') === 'SEDIA_FAQ')
        return page([faq('2', '1787653407372', '1'), faq('3', '1787653407373', '0')]);
      return url.searchParams.get('pageNumber') === '1'
        ? page([person, ...Array.from({ length: 99 }, (_, i) => ad(String(i)))], 1, 101)
        : page([ad('100', 'request', '2025-01-01')], 2, 101);
    },
  });
  const { data, text } = await server.answer(getCalls, both);
  expect(queries).toHaveLength(4);
  for (const query of queries) expect(query).toContain(topic);
  const call = data.calls[0];
  expect(call?.funded?.funding).toMatchObject({
    money_basis: 'not_published',
    eu_contribution_eur: null,
    amounts_in_scope: 1,
    amounts_published: 0,
    published_columns: null,
  });
  expect(call?.questions).toMatchObject({
    status: 'ok',
    total: 2,
    items: [
      { url: `${screen}/support/faq/3`, answer: '**All** of it', archived: false },
      { url: `${screen}/support/faq/2`, archived: true },
    ],
  });
  expect(call?.partner_search).toMatchObject({ status: 'ok', total: 100, next_offset: 20 });
  expect(data.has_more).toBe(true);
  expect(text).toContain('has_more: true');
  expect(call?.partner_search?.announcements).toHaveLength(20);
  expect(call?.partner_search?.announcements[0]).toMatchObject({
    kind: 'request',
    country: 'Czech Republic',
    url: `${screen}/how-to-participate/org-details/123456789`,
    published: '2025-01-01',
  });
  expect(data.notice).toContain('1 individual');
  expect(data.notice).toContain(`${screen}/opportunities/topic-details/${topic}`);
  expect(text).toContain('archived');
  expect(text).toContain('unverified');
  expect(text).toContain('> Post 100');
  expect(text).not.toContain('\n# contact');
  expect(JSON.stringify([data, text])).not.toContain('Private');
  expect(unsaid(data, text)).toEqual([]);
  const next = await server.answer(getCalls, { ...both, partner_offset: 99, partner_limit: 101 });
  expect(next.data.calls[0]?.partner_search?.announcements).toHaveLength(1);
  expect(next.data.calls[0]?.partner_search?.next_offset).toBeUndefined();
  expect(next.data.has_more).toBeUndefined();
  expect(next.data.notice).toContain('100');
  const past = await server.answer(getCalls, { ...both, partner_offset: 100 });
  expect(past.data.calls[0]?.partner_search).toEqual({
    status: 'ok',
    total: 100,
    announcements: [],
  });
  expect(past.data.notice).toContain('past');
});

it('applies the partner cap per topic and returns every answer across pages', async () => {
  const server = await servers.start({
    portal,
    portalSearch: ({ url }) => {
      if (url.includes('/facet')) return facet();
      if (url.includes('SEDIA_NONH2020_PROD')) return page([]);
      const number = Number(new URL(url).searchParams.get('pageNumber'));
      const rows = Array.from({ length: number === 1 ? 100 : 1 }, (_, index) => {
        const id = String((number - 1) * 100 + index + 1);
        return url.includes('SEDIA_FAQ')
          ? faq(id, number === 1 ? '1787653407372' : '1787653407373', '0')
          : ad(id);
      });
      return page(rows, number, 101);
    },
  });
  const { data, text } = await server.answer(getCalls, { ...both, partner_limit: 101 });
  const call = data.calls[0];
  expect(call?.questions?.items).toHaveLength(101);
  expect(call?.questions?.items[0]?.url).toBe(`${screen}/support/faq/101`);
  expect(call?.partner_search?.announcements).toHaveLength(100);
  expect(call?.partner_search?.next_offset).toBe(100);
  expect(data.notice).toContain('at most 100 announcements per topic');
  expect(unsaid(data, text)).toEqual([]);
});

it('counts an empty search separately from individual announcements and an unknown topic', async () => {
  const server = await servers.start({
    portal: { ...portal, 'OTHER-123': { file: null } },
    portalSearch: ({ url }) =>
      url.includes('/facet') ? facet() : page(url.includes('SEDIA_PERSON') ? [person] : []),
  });
  const { data, text } = await server.answer(getCalls, { ...both, topics: [topic, 'OTHER-123'] });
  expect(data.calls[0]).toMatchObject({
    funded: null,
    questions: { status: 'none_published', total: 0, items: [] },
    partner_search: { status: 'none_published', total: 0, announcements: [] },
  });
  expect(data.calls[1]).not.toHaveProperty('questions');
  expect(data.notice).toContain('1 individual');
  expect(data.notice).toContain('no matching projects');
  expect(unsaid(data, text)).toEqual([]);
});

it('keeps independent answers through missing facets and incomplete result sets', async () => {
  const server = await servers.start({
    portal,
    portalSearch: ({ url }) => {
      if (url.includes('/facet')) return new Response(null, { status: 400 });
      if (url.includes('SEDIA_PERSON')) return page([ad('1')]);
      return page([], 1, 1);
    },
  });
  const { data, text } = await server.answer(getCalls, both);
  expect(data.calls[0]).toMatchObject({
    outcome: 'found',
    funded: null,
    questions: { status: 'unavailable', total: null, items: [] },
    partner_search: { status: 'ok', total: 1, announcements: [{ country: null }] },
  });
  expect(data.notice).toContain('incomplete');
  expect(data.notice).toContain('countries');
  expect(unsaid(data, text)).toEqual([]);
});

it('bounds retries across five topics and reads the country facet once on success', async () => {
  const entries = Array.from({ length: 5 }, (_, i) => `LIFE-2026-${i}`);
  const server = await servers.start({
    portal: Object.fromEntries(
      entries.map((identifier) => [
        identifier,
        { file: topicFile({ identifier, frameworkProgramme: coded('LIFE') }) },
      ]),
    ),
    portalSearch: (r) => (r.url.includes('/facet') ? facet() : noAnswer(r)),
  });
  const start = Date.now();
  const { data, text } = await server.answer(getCalls, { ...both, topics: entries });
  expect(Date.now() - start).toBeLessThan(60_000);
  expect(server.requests().filter((url) => url.includes('/facet'))).toHaveLength(1);
  expect(data.calls).toHaveLength(5);
  for (const call of data.calls)
    expect(call).toMatchObject({
      outcome: 'found',
      funded: null,
      questions: { status: 'unavailable', total: null },
      partner_search: { status: 'unavailable', total: null, announcements: [] },
    });
  expect(data.notice).toContain('unavailable');
  expect(unsaid(data, text)).toEqual([]);
});

it('propagates cancellation during search', async () => {
  const stop = new AbortController();
  const server = await servers.start({
    portal,
    portalSearch: () => {
      stop.abort(new Error('Stop reading.'));
      return page([]);
    },
  });
  const failure = await server.failure(getCalls, both, { signal: stop.signal });
  expect(failure.code).toBe(JsonRpcErrorCode.RequestCancelled);
  expect(failure.text).toContain('Stop reading.');
});

it('refuses invalid partner paging before any requests', async () => {
  const server = await servers.start({ clampLimits: false });
  const error = await server.failure(getCalls, { ...both, partner_limit: 101 });
  expect(error.reason).toBe('limit_above_cap');
  expect(error.text).toContain('partner_limit');
  expect(error.text).toContain(error.hint);
  for (const input of [{ partner_offset: -1 }, { partner_limit: 0 }])
    expect((await server.failure(getCalls, { ...both, ...input })).code).toBe(
      JsonRpcErrorCode.InvalidParams,
    );
  expect(server.requests()).toEqual([]);
});
