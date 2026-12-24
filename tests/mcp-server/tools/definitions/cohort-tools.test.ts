/**
 * @fileoverview Tests for what the list of projects, the ranking of organizations, and the total of
 * funding promise together: the same arguments mean the same projects and the same money, and each
 * says in the same way what it covers, what it leaves out, and what to do when it fails.
 * @module tests/mcp-server/tools/definitions/cohort-tools.test
 */

import type { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import { analyzeFunding } from '@/mcp-server/tools/definitions/analyze-funding.tool.js';
import { listReference } from '@/mcp-server/tools/definitions/list-reference.tool.js';
import { searchOrganizations } from '@/mcp-server/tools/definitions/search-organizations.tool.js';
import { searchProjects } from '@/mcp-server/tools/definitions/search-projects.tool.js';
import type { CohortFiltersSchema } from '@/services/cohort/types.js';
import type { DatasetId } from '@/services/mirror/types.js';
import { organizationRecord } from '../../../fixtures/openaire.js';
import { until } from '../../../helpers/fake-builds.js';
import { organizationsOver } from '../../../helpers/fake-openaire.js';
import { stateOf } from '../../../helpers/mirror.js';
import { type ToolServer, useToolServers } from '../../../helpers/tool-server.js';
import { unsaidFigures } from '../../../helpers/unsaid-figures.js';

const servers = useToolServers();
const analyze = analyzeFunding({ staging: false });

type Filters = z.input<typeof CohortFiltersSchema>;

const TOOLS = [
  [searchProjects.name, searchProjects, 'cordis.searchProjects'],
  [searchOrganizations.name, searchOrganizations, 'cordis.rankOrganizations'],
  [analyze.name, analyze, 'cordis.analyzeFunding'],
] as const;

const EVERY = ['FP1', 'FP2', 'FP3', 'FP4', 'FP5', 'FP6', 'FP7', 'H2020', 'HORIZON'];
const LATE = ['FP7', 'H2020', 'HORIZON'];
const NO_ORGANIZATIONS = organizationsOver([]);
const BUILDING_HINT =
  'Repeat this call in 30 seconds. Progress is in euresearch_list_reference with topic coverage.';

/** The same arguments through each tool. */
async function askAll(server: ToolServer, input: Filters) {
  const list = await server.answer(searchProjects, input);
  const ranking = await server.answer(searchOrganizations, input);
  const funding = await server.answer(analyze, { ...input, group_by: ['programme'] });
  return { list, ranking, funding, all: [list, ranking, funding] };
}

/** Euros added up in whole cents. Null when there is no amount. */
function add(amounts: readonly (number | null | undefined)[]): number | null {
  const cents = amounts.flatMap((amount) => (amount == null ? [] : Math.round(amount * 100)));
  return cents.length === 0 ? null : cents.reduce((sum, amount) => sum + amount) / 100;
}

describe('the same arguments', () => {
  // Projects, then the shares by basis, and whole grants where no filter is on participants.
  it.each<[string, Filters, string[], gross: number | null, net: number | null, number | null]>([
    [
      'a country',
      { programmes: LATE, country: 'DE' },
      ['700001', '700002', '800001'],
      1_500_000,
      1_000_000,
      null,
    ],
    [
      'words and a role',
      { programmes: EVERY, query: 'battery', match: 'any', role: 'coordinator' },
      ['101000001', '101000002', '800001'],
      null,
      7_000_000.25,
      null,
    ],
    [
      'an organization in every programme',
      { programmes: EVERY, organizations: ['900000001'] },
      [
        '1001',
        '101000001',
        '2001',
        '2002',
        '6001',
        '6002',
        '700001',
        '800001',
        'R3001',
        'ZZ4*0001',
        'ZZK5-CT-2001-00001',
      ],
      2_600_000,
      5_500_000.25,
      null,
    ],
    [
      'an organization that has to be a partner',
      { programmes: EVERY, with_organizations: ['900000004'] },
      ['101000001', '800001'],
      null,
      9_000_000.5,
      9_000_000.5,
    ],
    [
      'named projects',
      { projects: ['6001', '700001'] },
      ['6001', '700001'],
      4_000_000,
      null,
      4_000_000,
    ],
  ])('select the same projects and money: %s', async (_, input, ids, gross, net, grants) => {
    const server = await servers.start();
    const { all, funding, list, ranking } = await askAll(server, input);
    const { projects } = list.data;
    const { groups, total } = funding.data;
    expect(projects.map(({ id }) => id).sort()).toEqual(ids);
    expect(total.projects).toBe(ids.length);
    expect(ranking.data.organizations.length).toBe(total.organizations);

    // Of an organization, a sum on one basis has no parts.
    const partsOf = (sums: (typeof total.funding)[], part: 'gross' | 'net') =>
      add(
        sums.map((sum) =>
          sum.money_basis === part ? sum.eu_contribution_eur : sum[`${part}_part_eur`],
        ),
      );
    const ranked = ranking.data.organizations.map((organization) => organization.funding);
    expect([partsOf(ranked, 'gross'), partsOf(ranked, 'net')]).toEqual([gross, net]);

    if (grants === null) {
      const sums = [total.funding];
      expect([partsOf(sums, 'gross'), partsOf(sums, 'net')]).toEqual([gross, net]);
      const matched = (basis: string) =>
        add(
          projects
            .filter(({ money_basis }) => money_basis === basis)
            .flatMap((project) => project.matched_participants ?? [])
            .map(({ eu_contribution_eur }) => eu_contribution_eur),
        );
      expect([matched('gross'), matched('net')]).toEqual([gross, net]);
    } else {
      expect(total.funding).toMatchObject({ money_basis: 'grant', eu_contribution_eur: grants });
      expect(add(projects.map((project) => project.max_eu_contribution_eur))).toBe(grants);
    }
    expect(add(groups.map((group) => group.funding.eu_contribution_eur))).toBe(
      total.funding.eu_contribution_eur,
    );

    const [context, ...others] = all.map(({ data }) => {
      const { sort: _sort, group_by: _by, ...filters } = data.applied_filters;
      const { mirror_as_of, programmes_covered, source } = data;
      return { filters, mirror_as_of, programmes_covered, source };
    });
    expect(others).toEqual([context, context]);
    for (const { data, text } of all) expect(unsaidFigures(data, text)).toEqual([]);
  });

  it('are those left out when every optional one is blank', async () => {
    const server = await servers.start();
    const text = [
      'query',
      'match',
      'programme_part',
      'call',
      'funding_scheme',
      'field_of_science',
      'policy_priority',
      'status',
      'active_on',
      'start_from',
      'start_to',
      'signed_from',
      'signed_to',
      'country',
      'place',
      'activity_type',
      'role',
    ].map((input) => [input, ' ']);
    const lists = ['programmes', 'organizations', 'with_countries', 'with_organizations'].map(
      (input) => [input, ['', ' ']],
    );
    const blank = Object.fromEntries([...text, ...lists]) as Filters;
    const own = { sort: '', name: ' ', partner_of: '' };
    for (const [name, tool] of TOOLS) {
      const more = Object.entries(own).filter(([input]) => input in tool.input.shape);
      const input = { ...blank, ...Object.fromEntries(more) };
      expect(await server.answer(tool, input as Filters), name).toEqual(
        await server.answer(tool, {}),
      );
    }
  });
});

describe('what an answer leaves out', () => {
  it.each<[Filters, string]>([
    [
      { status: 'terminated' },
      'status is published from FP7 on, so nearly all of FP1, FP2, FP3, FP4, FP5, and FP6 is left out.',
    ],
    [
      { signed_to: '2019' },
      'signed_to is published from H2020 on, so nearly all of FP1, FP2, FP3, FP4, FP5, FP6, and FP7 is left out.',
    ],
    [
      { policy_priority: 'climate' },
      'policy_priority is published from HORIZON on, so nearly all of FP1, FP2, FP3, FP4, FP5, FP6, FP7, and H2020 is left out.',
    ],
    [
      { activity_type: 'HES' },
      'activity_type is published from FP7 on, so nearly all of FP1, FP2, FP3, FP4, FP5, and FP6 is left out.',
    ],
    [
      { activity_type: 'HES' },
      'Institutes linked to a university are often registered as REC, which activity_type HES leaves out.',
    ],
    [
      { place: 'FRB' },
      'place is published from FP7 on, so nearly all of FP1, FP2, FP3, FP4, FP5, and FP6 is left out.',
    ],
    [
      { organizations: ['900000003'] },
      'The PIC that organizations resolved to is published from FP7 on, so nearly all of FP1, FP2, FP3, FP4, FP5, and FP6 is left out.',
    ],
    [
      { min_eu_contribution_eur: 1 },
      'min_eu_contribution_eur leaves out projects without a published grant, which are most projects of FP1, FP2, FP3, and FP4.',
    ],
    [
      { projects: ['101000001', '999999', '888888'] },
      '999999 and 888888 are not in the local copy and not counted. Read them with euresearch_get_projects.',
    ],
    [
      { projects: ['101000001', '999999', 'NOSUCH'] },
      '999999 is not in the local copy and not counted. Read it with euresearch_get_projects. NOSUCH is not a grant number, which projects takes, and is not counted. When it is an acronym, euresearch_get_projects gives the number.',
    ],
    [
      { organizations: ['900000001'] },
      '8 projects are matched by name and country, since CORDIS lists the organization there without a PIC.',
    ],
  ])('by %o is said by each tool', async (input, notice) => {
    const server = await servers.start();
    const { all, list } = await askAll(server, { programmes: EVERY, ...input });
    expect(list.data.total).toBeGreaterThan(0);
    for (const { data, text } of all) {
      expect(data.notice).toContain(notice);
      expect(text).toContain(notice);
    }
  });

  it('is not a whole programme when a few of its records have the value', async () => {
    const participants = [{ name: 'A', country: 'BE', activityType: 'HES', ecContribution: '100' }];
    const server = await servers.start({
      records: {
        projects: {
          HORIZON: [{ id: '101', participants }],
          FP6: [{ id: '601', ecMaxContribution: '100', participants }],
        },
      },
    });
    const { all, list } = await askAll(server, {
      activity_type: 'HES',
      programmes: ['FP6', 'HORIZON'],
    });
    expect(list.data.projects.map(({ programme }) => programme).toSorted()).toEqual([
      'FP6',
      'HORIZON',
    ]);
    for (const { data } of all) {
      expect(data.notice).toContain(
        'activity_type is published from FP7 on, so nearly all of FP6 is left out.',
      );
    }
  });

  it('is everything when projects has blank entries alone, which each tool says', async () => {
    const server = await servers.start();
    const { all, list } = await askAll(server, { projects: [' '] });
    expect(list.data.total).toBe(0);
    for (const { data } of all) {
      expect(data.notice).toContain(
        'projects has only blank entries. Send grant numbers, or leave it out.',
      );
    }
  });

  it.each<[Filters]>([[{ status: 'closed' }], [{ policy_priority: 'climate' }]])(
    'is nothing when every programme covered publishes the value: %o',
    async (input) => {
      const server = await servers.start();
      const { all } = await askAll(server, { programmes: ['HORIZON'], ...input });
      for (const { data } of all) expect(data.notice ?? '').not.toContain('is published from');
    },
  );

  it('of money is said by programme when less than nine tenths of the amounts are there', async () => {
    const server = await servers.start();
    const { funding, ranking } = await askAll(server, {
      programmes: ['FP1', 'FP2', 'FP6'],
      country: 'BE',
    });
    const notice =
      'FP1 and FP2 publish no participant amount on their 3 rows, so this total leaves all their money out. FP6 publishes a participant amount on 1 of 2 rows, so this total leaves some FP6 money out.';
    for (const { data, text } of [funding, ranking]) {
      expect(data.notice).toContain(notice);
      expect(text).toContain(notice);
    }
    expect(funding.data.total.funding).toMatchObject({
      eu_contribution_eur: 600_000,
      amounts_published: 1,
      amounts_in_scope: 5,
    });
  });
});

describe('while data loads', () => {
  it('an answer names the programmes that no figure in it includes', async () => {
    const server = await servers.start({ loaded: ['projects:HORIZON'] });
    const { all, funding, list, ranking } = await askAll(server, {});
    expect(list.data.total).toBe(2);
    expect(funding.data.total).toMatchObject({
      projects: 2,
      funding: { eu_contribution_eur: 6_500_000.5, amounts_published: 2, amounts_in_scope: 2 },
    });
    const pending = (programmes: string) =>
      `${programmes} are not loaded yet, and results and totals do not include them. The state of each is in euresearch_list_reference with topic coverage.`;
    const everyOther = pending('FP1, FP2, FP3, FP4, FP5, FP6, FP7, and H2020');
    expect(list.data.notice).toBe(everyOther);
    expect(funding.data.notice?.startsWith(everyOther)).toBe(true);
    expect(ranking.data.notice).toBe(
      `${pending('FP7 and H2020')} Covers HORIZON. FP1 to FP6 count only when programmes names them.`,
    );
    for (const { data, text } of all) {
      expect(data).toMatchObject({
        applied_filters: { programmes: ['HORIZON'] },
        mirror_as_of: { 'projects:HORIZON': '2026-06-04' },
        programmes_covered: ['HORIZON'],
      });
      expect(Object.keys(data.mirror_as_of)).toHaveLength(1);
      expect(text).toContain('are not loaded yet, and results and totals do not include them.');
      expect(text).toContain('**Programmes covered:** HORIZON');
    }
    await until(async () => (await stateOf(server.paths, 'projects:FP1'))?.state === 'queued');
  });

  it.each(TOOLS)(
    '%s fails when a named programme is missing, with a hint that works',
    async (_, tool) => {
      const server = await servers.start({ loaded: ['projects:HORIZON', 'projects:H2020'] });
      const failure = await server.failure(tool, { programmes: ['FP7', 'HORIZON'] });
      expect(failure).toMatchObject({
        code: JsonRpcErrorCode.ServiceUnavailable,
        reason: 'mirror_building',
        data: { loaded: ['projects:HORIZON'], loading: ['projects:FP7'], retryable: true },
        message: 'Still loading: projects:FP7. Loaded: projects:HORIZON.',
        hint: 'Repeat this call in 30 seconds, or set programmes to HORIZON, H2020 to get an answer now.',
      });
      expect(failure.text).toContain(failure.hint);
      const [, named = ''] = /set programmes to (.+) to get/.exec(failure.hint ?? '') ?? [];
      const { data } = await server.answer(tool, { programmes: named.split(', ') });
      expect(data.programmes_covered).toEqual(['H2020', 'HORIZON']);
      expect(data.notice ?? '').not.toContain('not loaded');
    },
  );

  it.each(TOOLS)('%s does not say that a grant number is unknown', async (_, tool) => {
    const server = await servers.start({ loaded: ['projects:HORIZON'] });
    const failure = await server.failure(tool, { projects: ['101000001', '700001'] });
    expect(failure).toMatchObject({ reason: 'mirror_building', data: { retryable: true } });
    expect((failure.data as { loading: string[] }).loading).toContain('projects:FP7');
    // The programme that is loaded does not have it, so naming that one would give no answer.
    expect(failure.hint).toBe(BUILDING_HINT);
  });

  it.each(TOOLS)('%s does not lead to a programme without the organization', async (_, tool) => {
    const server = await servers.start({
      loaded: ['projects:HORIZON'],
      openaire: organizationsOver([]),
    });
    const failure = await server.failure(tool, { organizations: ['SAMPLE INSTITUTE [DE]'] });
    expect(failure).toMatchObject({ reason: 'mirror_building', hint: BUILDING_HINT });
  });

  it('a ranking offers an early programme that is loaded before those it covers', async () => {
    const server = await servers.start({ loaded: ['projects:FP6'] });
    const { hint } = await server.failure(searchOrganizations, {});
    expect(hint).toBe(
      'Repeat this call in 30 seconds, or set programmes to FP6 to get an answer now.',
    );
    const { data } = await server.answer(searchOrganizations, { programmes: ['FP6'] });
    expect(data.total).toBeGreaterThan(0);
  });

  it.each(TOOLS)('%s fails when nothing is loaded', async (_, tool) => {
    const server = await servers.start({ loaded: [] });
    expect(await server.failure(tool, {})).toMatchObject({
      reason: 'mirror_building',
      data: { loaded: [] },
      hint: BUILDING_HINT,
    });
  });

  it.each(TOOLS)(
    '%s gives the cause when a needed programme could not be loaded',
    async (_, tool) => {
      const loaded: DatasetId[] = ['projects:H2020'];
      const server = await servers.start({ loaded, failed: ['projects:HORIZON'] });
      const failure = await server.failure(tool, { programmes: ['HORIZON'] });
      expect(failure).toMatchObject({
        code: JsonRpcErrorCode.ServiceUnavailable,
        reason: 'mirror_failed',
        data: { dataset: 'projects:HORIZON', cause: 'source_unreachable', retryable: true },
        hint: 'See euresearch_list_reference with topic coverage for the cause and the next attempt.',
      });
      expect(failure.text).toContain(
        'it answered with status 503. The next attempt is at 2026-06-15T08:01:00.000Z.',
      );
      // Not named, it is left out, and the answer says so.
      const { data } = await server.answer(tool, {});
      expect(data.programmes_covered).toEqual(['H2020']);
      expect(data.notice).toMatch(/^[^.]*\bHORIZON are not loaded yet/);
    },
  );

  it.each(TOOLS)('%s names the tools that work without a local copy', async (_, tool) => {
    const server = await servers.start({ loaded: [], unusable: true });
    const failure = await server.failure(tool, {});
    expect(failure).toMatchObject({
      code: JsonRpcErrorCode.ConfigurationError,
      reason: 'mirror_unavailable',
      data: { retryable: false },
      hint: 'This server has no local copy, and only its operator can fix that. Use euresearch_get_projects with a grant number, euresearch_get_calls with a topic code, or euresearch_search_outputs.',
    });
    expect(failure.text).not.toContain(server.paths.root);
  });
});

describe('a copy that is replaced during a call', () => {
  // The second question counts nothing, so two tools look for the reason in a read of its own.
  const EXU: Filters = { organizations: ['900000001'], programmes: EVERY };
  const NOTHING: Filters = { query: 'zeppelin' };
  const CASES = TOOLS.flatMap(([name, tool, op]) => [
    [name, tool, op, EXU] as const,
    [`${name} without a result`, tool, 'cordis.searchProjects', NOTHING] as const,
  ]);

  /** A server whose data is replaced just before each of the first reads of one kind. */
  async function replacing(op: string, times: number) {
    const reads: string[] = [];
    let left = times;
    const server: ToolServer = await servers.start({
      beforeRead: async (read) => {
        reads.push(read);
        if (read !== op || left === 0) return;
        left -= 1;
        await server.replaceCopy('cordis');
      },
    });
    return { reads, server };
  }

  it.each(CASES)('once is read again from the start: %s', async (_, tool, op, input) => {
    const expected = await (await replacing(op, 0)).server.answer(tool, input);
    const { reads, server } = await replacing(op, 1);
    expect(await server.answer(tool, input)).toEqual(expected);
    // Keys found before belong to the old copy, so they are looked up again too.
    expect(reads.filter((read) => read === 'cordis.loaded')).toHaveLength(2);
    expect(reads.filter((read) => read === op)).toHaveLength(2);
  });

  it.each(CASES)('twice fails, and works later: %s', async (_, tool, op, input) => {
    const { server } = await replacing(op, 2);
    const failure = await server.failure(tool, input);
    expect(failure).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      reason: 'mirror_building',
      message: 'The local copy was replaced while this call read it.',
      data: { retryable: true },
      hint: BUILDING_HINT,
    });
    expect(failure.text).toContain(BUILDING_HINT);
    await server.answer(tool, input);
  });

  it.each(TOOLS.slice(1))('leaves %s no answer from memory', async (_, tool, op) => {
    const { reads, server } = await replacing('', 0);
    const count = () => reads.filter((read) => read === op).length;
    const first = await server.answer(tool, { country: 'BE' });
    expect(await server.answer(tool, { country: 'Belgium' })).toEqual(first);
    expect(count()).toBe(1);
    await server.replaceCopy('cordis');
    await server.answer(tool, { country: 'BE' });
    expect(count()).toBe(2);
  });
});

describe('an input that cannot be used', () => {
  const DATES = 'Send dates as YYYY-MM-DD, with the start on or before the end.';
  const TOO_LONG =
    'Shorten the text that this message names to its most distinctive words, 32 at most.';
  const AMOUNTS =
    'Send the smaller amount in the input that starts with min and the larger one in that with max.';
  const EMPTY =
    'Send at least one word, or leave the input named in this message out and use the other filters alone.';
  describe.each(TOOLS)('of %s', (_, tool) => {
    it.each<[Filters, string, string, string]>([
      [{ start_from: '2020-02-30' }, 'invalid_date', 'start_from', DATES],
      [{ active_on: '2020' }, 'invalid_date', 'active_on', DATES],
      [{ signed_from: '2021', signed_to: '2020' }, 'invalid_date', 'signed_to', DATES],
      [
        { min_eu_contribution_eur: 2, max_eu_contribution_eur: 1.99 },
        'invalid_range',
        'min_eu_contribution_eur (2) is above max_eu_contribution_eur (1.99).',
        AMOUNTS,
      ],
      [{ query: '\u201c?\u201d' }, 'empty_query', 'query', EMPTY],
      [{ query: 'NOT battery' }, 'empty_query', 'query', EMPTY],
      [{ call: '\u2013' }, 'empty_query', 'call', EMPTY],
      [{ place: '?' }, 'empty_query', 'place', EMPTY],
    ])('is refused before anything is waited for: %o', async (input, reason, named, hint) => {
      const server = await servers.start({ loaded: [] });
      const failure = await server.failure(tool, input);
      expect(failure).toMatchObject({ code: JsonRpcErrorCode.ValidationError, hint, reason });
      expect(failure.message).toContain(named);
      expect(failure.text).toContain(failure.message);
      expect(failure.text).toContain(hint);
    });

    it('is refused as a query of 33 words', async () => {
      const server = await servers.start({ loaded: [] });
      const query = Array.from({ length: 33 }, (__, n) => `word${n}`).join(' ');
      const failure = await server.failure(tool, { query });
      expect(failure).toMatchObject({
        reason: 'query_too_long',
        message: 'The query has 33 terms. The limit is 32.',
      });
      expect(failure.hint).toBe(TOO_LONG);
    });

    it('is refused as a call of 33 words, which the message names', async () => {
      const server = await servers.start();
      const call = Array.from({ length: 33 }, (__, n) => `word${n}`).join(' ');
      expect(await server.failure(tool, { call })).toMatchObject({
        reason: 'query_too_long',
        message: 'call has 33 terms. The limit is 32.',
      });
    });

    it.each<[Filters, topic: string]>([
      [{ programmes: ['HORIZON', 'Horizn'] }, 'programmes'],
      [{ country: 'Begium' }, 'countries'],
      [{ with_countries: ['BE', 'Portugl'] }, 'countries'],
      [{ programme_part: 'Climate, Energy' }, 'programme_parts'],
      [{ funding_scheme: 'HORIZON-RAI' }, 'funding_schemes'],
      [{ field_of_science: 'electrochemisty' }, 'fields_of_science'],
    ])('comes back with values and a topic that work: %o', async (input, topic) => {
      const server = await servers.start();
      const failure = await server.failure(tool, input);
      expect(failure).toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        reason: 'unknown_code',
        hint: 'Look up accepted values with euresearch_list_reference and the topic named in this message.',
      });
      const [parameter = '', value] = Object.entries(input)[0] ?? [];
      expect(failure.message).toContain(parameter);
      expect(failure.message).toMatch(new RegExp(`\\bTopic ${topic} lists`));
      expect(
        (await server.answer(listReference, { topic: topic as 'countries' })).data.total,
      ).toBeGreaterThan(0);

      const { suggestions } = failure.data as { suggestions: string[] };
      expect(suggestions.length).toBeGreaterThan(0);
      for (const suggestion of suggestions) {
        expect(failure.text).toContain(`\`${suggestion}\``);
        await server.answer(tool, {
          [parameter]: Array.isArray(value) ? [suggestion] : suggestion,
        });
      }
    });

    it.each([
      { limit: 0 },
      { offset: -1 },
      { projects: [] },
      { organizations: [] },
      { status: 'running' },
      { min_eu_contribution_eur: -1 },
      { programme: 'HORIZON' },
    ])('is refused by the schema: %o', async (input) => {
      const server = await servers.start({ loaded: [] });
      const { code, message } = await server.failure(tool, input);
      expect(code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(message).toContain(Object.keys(input)[0]);
    });
  });
});

describe('an organization', () => {
  describe.each(TOOLS)('in %s', (_, tool) => {
    it.each(['organizations', 'with_organizations'])(
      'that is unclear in %s comes back with candidates that work',
      async (parameter) => {
        const server = await servers.start({ openaire: NO_ORGANIZATIONS });
        const failure = await server.failure(tool, { [parameter]: ['900000001', 'institute'] });
        const several =
          parameter === 'organizations' ? ' Several can be passed in organizations.' : '';
        expect(failure).toMatchObject({
          code: JsonRpcErrorCode.ValidationError,
          reason: 'ambiguous_organization',
          data: { candidates: [{ select: '900000002', name: 'SAMPLE INSTITUTE', country: 'DE' }] },
          message: `Value 2 of ${parameter} does not name one organization for certain. Candidates: 900000002 (SAMPLE INSTITUTE, DE, 5 projects).`,
          hint: `Repeat the call with the select value of the organization you mean.${several}`,
        });
        expect(failure.text).toContain(
          'Candidates: `900000002` (SAMPLE INSTITUTE, DE, 5 projects).',
        );
        const { data } = await server.answer(tool, { [parameter]: ['900000002'] });
        expect(data.applied_filters[parameter]?.[0]).toMatch(/^900000002 \(SAMPLE INSTITUTE, DE\)/);
      },
    );

    it('that is unknown leads to a search that works, and a VAT number is nowhere', async () => {
      const server = await servers.start();
      const failure = await server.failure(tool, { organizations: ['BE 0888.777.666'] });
      expect(failure).toMatchObject({
        code: JsonRpcErrorCode.NotFound,
        reason: 'unknown_organization',
        message: 'Value 1 of organizations matches no organization in the local copy.',
        hint: 'Search with euresearch_search_organizations and name set to one distinctive word.',
      });
      expect(JSON.stringify(failure)).not.toMatch(/888.?777/);
      expect(server.logged()).not.toMatch(/888.?777/);
      expect(server.requests()).toEqual([]);
      const found = await server.answer(searchOrganizations, { name: 'motors' });
      expect(found.data.total).toBe(1);
    });

    it.each([
      'BE 0999.999.999',
      'be0999999999',
      'PIC 900000001',
      'Example  University [Belgium]',
      'exu',
    ])('can be typed as %s, which the log never has', async (organization) => {
      const server = await servers.start();
      const { data, text } = await server.answer(tool, {
        organizations: [organization],
        programmes: ['HORIZON'],
      });
      expect(data.applied_filters.organizations).toEqual(['900000001 (EXAMPLE UNIVERSITY, BE)']);
      expect(data.source).toEqual(['cordis_mirror']);
      expect(text).not.toMatch(/999.?999/);
      expect(server.logged()).toContain('programmes');
      expect(server.logged()).not.toMatch(/999.?999|900000001|example\s+university|\bexu\b/i);
    });

    it('by ROR ID comes from OpenAIRE, which the answer names as a source', async () => {
      const ror = 'https://ror.org/05a28rw58';
      const pids = [
        { scheme: 'ROR', value: ror },
        { scheme: 'PIC', value: '900000001' },
      ];
      const input = { organizations: [ror], programmes: ['HORIZON'] };
      const up = await servers.start({
        openaire: organizationsOver([organizationRecord({ pids })]),
      });
      const { data, text } = await up.answer(tool, input);
      expect(data.source).toEqual(['cordis_mirror', 'openaire']);
      expect(data.applied_filters.organizations).toEqual(['900000001 (EXAMPLE UNIVERSITY, BE)']);
      expect(text).toContain('**Source:** cordis_mirror, openaire');
    });

    it('by ROR ID needs OpenAIRE, and can be named otherwise', async () => {
      const server = await servers.start({ openaire: 'down' });
      const input = { organizations: ['05a28rw58'], programmes: ['HORIZON'] };
      expect(await server.failure(tool, input)).toMatchObject({
        code: JsonRpcErrorCode.ServiceUnavailable,
        reason: 'openaire_unavailable',
        data: { retryable: true },
        hint: 'Name the organization by its legal name or PIC instead of the ROR ID.',
      });
      await server.answer(tool, { ...input, organizations: ['Example University'] });
    });
  });
});

describe('a count above the cap', () => {
  /** Each project has a topic and a participant of its own. */
  const PROJECTS = Array.from({ length: 501 }, (_, n) => ({
    id: String(101_000_000 + n),
    ecMaxContribution: '10',
    topics: [[`T-${n}`, `Topic ${n}`]] as const,
    participants: [{ organisationID: String(910_000_000 + n), name: `PARTNER ${n}` }],
  }));

  it.each([
    ['projects', searchProjects, 200, {}],
    ['organizations', searchOrganizations, 200, {}],
    ['groups', analyze, 500, { group_by: ['topic'] }],
  ] as const)('is served at the cap: %s', async (rows, tool, cap, more) => {
    const server = await servers.start({ records: { projects: { HORIZON: PROJECTS } } });
    const input = { programmes: ['HORIZON'], ...more };
    const { data, text } = await server.answer(tool, { ...input, limit: 5000 } as Filters);
    const page = data as unknown as Record<string, unknown[]>;
    expect(page[rows]).toHaveLength(cap);
    expect(data.next_offset).toBe(cap);
    const notice = `Requested 5000, returned at most ${cap} per call.`;
    expect(data.notice).toContain(notice);
    expect(text).toContain(notice);
    const { data: exact } = await server.answer(tool, { ...input, limit: cap } as Filters);
    expect(exact.notice ?? '').not.toContain('Requested');
  });

  it.each([
    ['projects', searchProjects, 200],
    ['organizations', searchOrganizations, 200],
    ['groups', analyze, 500],
  ] as const)('is refused with clamping off: %s', async (_, tool, cap) => {
    const server = await servers.start({ clampLimits: false });
    await server.answer(tool, { limit: cap });
    expect(await server.failure(tool, { limit: cap + 1 })).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      reason: 'limit_above_cap',
      hint: 'Lower the value to the cap named in this message.',
      text: expect.stringContaining(`limit is ${cap + 1}, above the cap of ${cap}.`),
    });
  });
});

it.each(TOOLS.slice(0, 2))('%s says the total past the last page', async (_, tool) => {
  const server = await servers.start();
  for (const offset of [15, 1e300]) {
    const { data, text } = await server.answer(tool, { offset, programmes: EVERY });
    const total = tool === searchProjects ? 15 : 7;
    const notice = `The offset is past the last result. There are ${total} results in total.`;
    expect(data).toMatchObject({ total });
    expect(data).not.toHaveProperty('next_offset');
    expect(data.notice).toContain(notice);
    expect(text).toContain(notice);
  }
});

it.each(TOOLS)('%s stops when the caller cancels', async (_, tool, op) => {
  const stop = new AbortController();
  const server = await servers.start({
    beforeRead: (read) => {
      if (read === op) stop.abort(new Error('No longer needed.'));
    },
  });
  const failure = await server.failure(tool, {}, { signal: stop.signal });
  expect(failure.code).toBe(JsonRpcErrorCode.RequestCancelled);
  expect(failure.message).toContain('No longer needed.');
});
