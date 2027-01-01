/**
 * @fileoverview Calls for third parties on both tool surfaces, including shared portal links.
 * @module tests/mcp-server/tools/definitions/project-calls.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createFetchMock } from '@cyanheads/mcp-ts-core/testing';
import { expect, it } from 'vitest';
import { getCalls } from '@/mcp-server/tools/definitions/get-calls.tool.js';
import { searchCalls } from '@/mcp-server/tools/definitions/search-calls.tool.js';
import { loadProjectCalls, readProjectCalls } from '@/services/calls/project-calls.js';
import {
  projectFacetResponse,
  projectHit,
  projectPageResponse,
} from '../../../fixtures/project-calls.js';
import { callScope } from '../../../helpers/live-request.js';
import { withFile } from '../../../helpers/mirror.js';
import { type ToolServer, useToolServers } from '../../../helpers/tool-server.js';
import { unsaid } from '../../../helpers/unsaid.js';

const servers = useToolServers();
const shared =
  'https://ec.europa.eu/info/funding-tenders/opportunities/portal/screen/opportunities/competitive-calls-cs/47374969';
const projects = ['projects' as const];

/** Each suite owns its sample copy. */
async function populate(server: ToolServer) {
  const old = projectHit('41', {
    ccm2Id: ['999'],
    deadlineDate: ['2026-06-14T17:00:00Z'],
    description: ['Expired'],
  });
  old.metadata.identifier = [];
  const rows = [
    old,
    projectHit('13062'),
    projectHit('16941', {
      status: ['4'],
      deadlineDate: ['2026-01-01T00:00:00Z', '2027-01-01T00:00:00Z'],
      description: ['Blue ocean'],
    }),
  ];
  const mock = createFetchMock([
    { match: /facet/, respond: projectFacetResponse() },
    { match: /search/, respond: projectPageResponse(rows) },
  ]);
  mock.install();
  try {
    const records = await readProjectCalls(callScope());
    await withFile(server.paths.calls, (db) =>
      db.transaction(() => loadProjectCalls(db, records), 'immediate'),
    );
  } finally {
    mock.restore();
  }
}

it('reports the count before paging, with the same filters, and merges only when asked', async () => {
  const server = await servers.start();
  const before = await server.answer(searchCalls, { query: 'invented' });
  await populate(server);
  expect(await server.answer(searchCalls, { query: 'invented' })).toEqual(before);
  const { data, text } = await server.answer(searchCalls, {
    query: 'ocean',
    programmes: ['HE'],
    limit: 1,
  });
  expect(data.total).toBe(0);
  expect(data.notice).toContain('No EU topic matches');
  expect(data.notice).toContain('send fewer words, or put OR between alternatives');
  expect(data.notice).toContain('2 open or upcoming calls from 1 EU-funded project');
  expect(unsaid(data, text)).toEqual([]);
  const first = await server.answer(searchCalls, { run_by: ['eu', 'projects'], limit: 1 });
  expect(first.data).toMatchObject({
    total: 6,
    next_offset: 1,
    calls: [
      {
        run_by: 'projects',
        topic: '13062',
        next_deadline: '2026-06-15',
        budget_eur: 700000,
        expected_grants: null,
        grant_size_eur: { min: null, max: null },
        funded_projects: null,
        project: { id: '101001', acronym: 'SEA', topic: 'HORIZON-INV-2021-01-01' },
        portal_url: shared,
      },
    ],
  });
  expect(unsaid(first.data, first.text)).toEqual([]);
  const second = await server.answer(searchCalls, {
    run_by: ['eu', 'projects'],
    limit: 1,
    offset: 1,
  });
  expect(second.data.calls[0]?.run_by).toBe('eu');
  const filtered = await server.answer(searchCalls, {
    run_by: projects,
    call: shared,
    query: 'criteria',
    deadline_from: '2027',
    programmes: ['HE'],
  });
  expect(filtered.data).toMatchObject({
    total: 1,
    calls: [{ topic: '16941', status: 'upcoming', matched_in: ['description'] }],
  });
  expect(unsaid(filtered.data, filtered.text)).toEqual([]);
  const historical = await server.answer(searchCalls, {
    run_by: projects,
    call: 'https://ec.europa.eu/info/funding-tenders/opportunities/data/topicDetails/13062COMPETITIVE_CALLen',
  });
  expect(historical.data.calls).toMatchObject([{ topic: '13062' }]);
  expect(unsaid(historical.data, historical.text)).toEqual([]);
  expect(
    (await server.answer(searchCalls, { run_by: projects, query: '13062' })).data.calls,
  ).toMatchObject([{ topic: '13062', matched_in: ['title', 'call'] }]);
  expect((await server.answer(searchCalls, { run_by: projects, offset: 2 })).data).toMatchObject({
    total: 2,
    calls: [],
  });
  expect(
    (await server.answer(searchCalls, { run_by: projects, min_grant_eur: 1 })).data.total,
  ).toBe(0);
  expect(
    (await server.answer(searchCalls, { run_by: projects, action_type: 'RIA' })).data.total,
  ).toBe(0);
  expect(
    (await server.answer(searchCalls, { run_by: projects, status: ['closed'] })).data.calls,
  ).toMatchObject([{ topic: '41', project: { topic: null }, status: 'open', next_deadline: null }]);
  expect(server.requests()).toEqual([]);
});

it('distinguishes shared pages, single pages, historical links, individual numbers and unknown IDs', async () => {
  const server = await servers.start({ loaded: ['project_calls'] });
  await populate(server);
  const search = await server.answer(searchCalls, {
    run_by: ['projects', 'projects'],
    limit: 300,
    programmes: ['HE'],
  });
  expect(search.data).toMatchObject({
    total: 2,
    applied_filters: { run_by: ['projects'] },
    details_loaded: { loaded: 3, of: 3 },
    mirror_as_of: { project_calls: '2026-06-15' },
  });
  expect(search.text).toContain('returned at most 200');
  expect(unsaid(search.data, search.text)).toEqual([]);
  const { data, text } = await server.answer(getCalls, {
    topics: [
      shared,
      '13062',
      '16941',
      shared.replace('47374969', '999'),
      '5000',
      'https://ec.europa.eu/info/funding-tenders/opportunities/data/topicDetails/13062COMPETITIVE_CALLen',
    ],
    include: ['questions', 'partner_search'],
  });
  expect(data.calls).toMatchObject([
    { nearest: ['13062', '16941'], guidance: expect.stringContaining('Open ocean 13062') },
    {
      topic: '13062',
      description: null,
      beneficiary_administration: 'Selection **criteria**',
      further_information: 'Application CO₂',
      duration: '12 months',
      served_from: 'daily_copy',
      funded: null,
    },
    { topic: '16941', description: 'Blue ocean', budget_eur: 700000 },
    { topic: '41', project: { topic: null } },
    { requested: '5000', outcome: 'not_found' },
  ]);
  expect(data.calls[0]?.guidance).toContain('Open ocean 16941');
  expect(data.deferred).toEqual([]);
  expect(data.calls[1]).not.toHaveProperty('questions');
  expect(data.calls[1]).not.toHaveProperty('partner_search');
  expect(data.notice).toContain('omitted for project calls');
  expect(unsaid(data, text)).toEqual([]);
  expect(server.requests()).toEqual([]);
});

it('retains closed EU matches when open project calls also match', async () => {
  const server = await servers.start();
  const query = 'cells OR ocean';
  await populate(server);
  const { data, text } = await server.answer(searchCalls, { query });
  expect(data.total).toBe(0);
  expect(data.notice).toContain('2 open or upcoming calls from 1 EU-funded project');
  expect(data.notice).toContain('1 closed call does');
  expect(data.notice).toContain('Repeat with status closed');
  expect(unsaid(data, text)).toEqual([]);
  const past = await server.answer(searchCalls, { query, offset: 10, status: ['open'] });
  expect(past.data.notice).toContain('Set run_by to ["projects"] and offset to 0');
  expect(past.data.notice?.match(/offset/g)).toHaveLength(1);
  expect(past.data.notice).toContain('No EU topic matches with status open.');
  expect(past.data.notice).toContain('Calls with status upcoming were not searched.');
  expect(unsaid(past.data, past.text)).toEqual([]);
  const current = await server.answer(searchCalls, {
    query,
    run_by: projects,
    offset: 0,
    status: ['open'],
  });
  expect(current.data.calls).toMatchObject([{ topic: '13062' }]);
  const narrower = await server.answer(searchCalls, {
    query: 'ocean OR hydrogen',
    deadline_to: '2026-06-30',
  });
  expect(narrower.data.notice).toContain('1 open or upcoming call from 1 EU-funded project');
  expect(narrower.data.notice).toContain('Drop deadline_to to get results.');
  expect(unsaid(narrower.data, narrower.text)).toEqual([]);
  const closed = await server.answer(searchCalls, { query, status: ['closed'] });
  expect(closed.data.calls).toMatchObject([{ topic: 'HORIZON-INV-2021-01-01' }]);
});

it('accepts both programme names when the grant list and project facet label one code differently', async () => {
  const server = await servers.start();
  await populate(server);
  const name = 'Horizon Europe (HORIZON - 2021-2027)';
  await withFile(server.paths.calls, (db) =>
    db.prepare("UPDATE call_topic SET programme_name=? WHERE run_by='projects'").run(name),
  );
  const { data, text } = await server.answer(searchCalls, {
    run_by: projects,
    programmes: ['Horizon Europe (HORIZON)'],
  });
  expect(data.counts_by_programme).toEqual([{ programme: 'HORIZON', name, count: 2 }]);
  expect(unsaid(data, text)).toEqual([]);
  const repeated = await server.answer(searchCalls, { run_by: projects, programmes: [name] });
  expect(repeated).toEqual({ data, text });
});

it.each([{ run_by: [] }, { run_by: ['national'] }])(
  'rejects an invalid run_by array %j',
  async (input) => {
    const server = await servers.start();
    expect((await server.failure(searchCalls, input)).code).toBe(JsonRpcErrorCode.InvalidParams);
  },
);

it.each([false, true])(
  'distinguishes unavailable calls from no matches, failed=%s',
  async (failed) => {
    const server = await servers.start({
      loaded: ['calls'],
      failed: failed ? ['project_calls'] : [],
    });
    const { data, text } = await server.answer(searchCalls, {});
    expect(data.total).toBe(4);
    expect(text).toContain('daily copy of project calls is unavailable');
    expect((await server.failure(searchCalls, { run_by: projects })).reason).toBe(
      failed ? 'mirror_failed' : 'mirror_building',
    );
    expect((await server.answer(getCalls, { topics: ['13062'] })).data.calls).toMatchObject([
      { outcome: 'unavailable', guidance: expect.stringContaining('project_calls') },
    ]);
    expect(server.requests()).toEqual([]);
  },
);
