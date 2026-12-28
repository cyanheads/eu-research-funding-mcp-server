/**
 * @fileoverview Tests for the ranking of organizations, from the arguments to both surfaces of the
 * answer. What it shares with the tools that take the same filters is tested in
 * `cohort-tools.test.ts`.
 * @module tests/mcp-server/tools/definitions/search-organizations.tool.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import { searchOrganizations } from '@/mcp-server/tools/definitions/search-organizations.tool.js';
import { shownText } from '../../../helpers/shown-text.js';
import { type ToolServer, useToolServers } from '../../../helpers/tool-server.js';
import { unsaidFigures } from '../../../helpers/unsaid-figures.js';

const servers = useToolServers();

type Input = Partial<Parameters<typeof searchOrganizations.handler>[0]>;

const [EXU, SAM, INV, ESS] = ['900000001', '900000002', '900000003', '900000004'];
const FSN = 'FIELD STATION NORTH [NO]';
const SCOPE = 'Covers FP7, H2020, and HORIZON. FP1 to FP6 count only when programmes names them.';
const MIXED =
  "The gross part counts what each grant booked to the participant, including money for linked third parties. The net part counts each organization's own share. The two are not the same measure.";

/** The select values in the order of the answer. */
async function ranked(server: ToolServer, input: Input): Promise<(string | null)[]> {
  const { data } = await server.answer(searchOrganizations, input);
  expect(data.total).toBe(data.organizations.length);
  return data.organizations.map(({ select }) => select);
}

describe('an organization', () => {
  it('has its projects, roles, and own money in both surfaces', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchOrganizations, {
      programmes: ['h2020'],
      country: 'United Kingdom',
    });
    const terminated = {
      eu_contribution_eur: 100_000,
      money_basis: 'net',
      gross_part_eur: null,
      net_part_eur: null,
      published_columns: { ec_contribution_eur: 100_000, net_ec_contribution_eur: 100_000 },
      amounts_published: 1,
      amounts_in_scope: 1,
    };
    expect(data).toEqual({
      total: 1,
      offset: 0,
      organizations: [
        {
          select: INV,
          pic: INV,
          name: 'INVENTED MOTORS LTD',
          short_name: null,
          country: 'UK',
          activity_type: 'PRC',
          project_count: 2,
          coordinated_count: 1,
          project_ids: ['800002', '800001'],
          funding: {
            // 500,000 as a linked third party, whose row has gross 0, and 100,000 of its own.
            eu_contribution_eur: 600_000,
            money_basis: 'net',
            gross_part_eur: null,
            net_part_eur: null,
            published_columns: { ec_contribution_eur: 100_000, net_ec_contribution_eur: 600_000 },
            amounts_published: 2,
            amounts_in_scope: 2,
          },
          coordinated_grants_total_eur: 100_000,
          terminated: { projects: 1, never_started: 1, funding: terminated },
        },
      ],
      source: ['cordis_mirror'],
      applied_filters: { programmes: ['H2020'], country: 'UK', sort: 'projects' },
      mirror_as_of: { 'projects:H2020': '2026-06-04' },
      programmes_covered: ['H2020'],
    });
    expect(text.replace(/\n{3,}/g, '\n\n')).toBe(`\
**1 organization.** Shown: 1 to 1, from offset 0.

### 1. INVENTED MOTORS LTD
- UK; PRC; select: \`900000003\` (its PIC)
- Projects: 2 (800002, 800001); coordinator of 1
- EU contribution: €600,000 (money_basis: net); CORDIS ecContribution €100,000; netEcContribution €600,000; 2 of 2 amounts published
- Whole grants of the projects it coordinates: €100,000
- Terminated, included above: 1 project (1 never started), €100,000 (money_basis: net); CORDIS ecContribution €100,000; netEcContribution €100,000; 1 of 1 amounts published

**Source:** cordis_mirror
**Filters applied:**
- programmes: H2020
- country: UK
- sort: projects

**Data as of:** projects:H2020 2026-06-04
**Programmes covered:** H2020`);
  });

  it('with money on two bases has both parts, and a word on what they are', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchOrganizations, { organizations: ['EXU'] });
    expect(data.organizations).toMatchObject([
      {
        select: EXU,
        coordinated_count: 3,
        coordinated_grants_total_eur: 12_000_000.5,
        funding: {
          eu_contribution_eur: 7_500_000.25,
          money_basis: 'mixed',
          gross_part_eur: 2_000_000,
          net_part_eur: 5_500_000.25,
        },
      },
    ]);
    expect(data.notice).toBe(
      `${SCOPE} ${MIXED} To rank the partners of this organization, send it in partner_of instead of organizations.`,
    );
    expect(text).toContain(
      '€7,500,000.25 (money_basis: mixed); gross part €2,000,000; net part €5,500,000.25;',
    );
    expect(text).toContain('- Terminated, included above: none\n');
    expect(unsaidFigures(data, text)).toEqual([]);
  });

  it('has a select value that leads back to it, with a PIC and without', async () => {
    const server = await servers.start();
    const programmes = ['FP2', 'FP5', 'HORIZON'];
    const { data, text } = await server.answer(searchOrganizations, { programmes });
    const selects = data.organizations.map(({ select }) => select);
    expect(selects).toEqual([EXU, FSN, INV, ESS]);
    expect(text).toContain(`select: \`${FSN}\` (no PIC)`);
    for (const organization of data.organizations) {
      const again = await server.answer(searchOrganizations, {
        programmes,
        organizations: [organization.select ?? ''],
      });
      expect(again.data.organizations).toEqual([organization]);
    }
  });

  it('that CORDIS does not name is counted, without a select value that leads nowhere', async () => {
    const server = await servers.start({
      records: {
        projects: {
          HORIZON: [
            {
              id: '101',
              participants: [{ name: 'Not available', country: 'IT', netEcContribution: '5' }],
            },
          ],
        },
      },
    });
    const { data, text } = await server.answer(searchOrganizations, {});
    expect(data.organizations).toMatchObject([
      { name: 'Not available', select: null, pic: null, funding: { eu_contribution_eur: 5 } },
    ]);
    expect(text).toContain('select: none, since CORDIS does not name this participant');
  });

  it('has five of its projects, and the text says how many more there are', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchOrganizations, {
      organizations: [EXU],
      programmes: ['FP1', 'FP2', 'FP3', 'FP4', 'FP5', 'FP6', 'FP7'],
    });
    expect(data.organizations).toMatchObject([
      { project_count: 9, project_ids: ['700001', '6001', 'ZZK5-CT-2001-00001', '2002', '2001'] },
    ]);
    expect(text).toContain('ZZK5-CT-2001-00001, 2002, 2001, and 4 more); coordinator of 7\n');
  });
});

describe('the programmes covered', () => {
  it.each<[string, Input, string[], boolean]>([
    ['FP7 on by default', {}, ['FP7', 'H2020', 'HORIZON'], true],
    ['FP7 on when the list is blank', { programmes: [' '] }, ['FP7', 'H2020', 'HORIZON'], true],
    ['those that are named', { programmes: ['FP2'] }, ['FP2'], false],
  ])('are %s', async (_, input, programmes, isSaid) => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchOrganizations, input);
    expect(data.programmes_covered).toEqual(programmes);
    expect(data.applied_filters.programmes).toEqual(programmes);
    expect(Object.keys(data.mirror_as_of).sort()).toEqual(
      programmes.map((programme) => `projects:${programme}`).sort(),
    );
    expect((data.notice ?? '').includes(SCOPE)).toBe(isSaid);
    expect(text.includes(SCOPE)).toBe(isSaid);
  });

  it('are all of them with named projects, whose common organizations come first', async () => {
    const server = await servers.start();
    const { data } = await server.answer(searchOrganizations, {
      projects: ['6001', '700001', '101000001'],
    });
    expect(data.organizations.map((one) => [one.select, one.project_count])).toEqual([
      [EXU, 3],
      [SAM, 2],
      [INV, 1],
      [ESS, 1],
    ]);
    expect(data.organizations[0]?.project_ids).toEqual(['101000001', '700001', '6001']);
    expect(data.notice).not.toContain('Covers');
  });
});

describe('partner_of', () => {
  it('ranks those that share projects with an organization, without it', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchOrganizations, { partner_of: ' exu ' });
    expect(data.organizations.map((one) => [one.select, one.shared_projects])).toEqual([
      [INV, 2],
      [SAM, 2],
      [ESS, 2],
    ]);
    expect(data.applied_filters).toMatchObject({
      partner_of: `${EXU} (EXAMPLE UNIVERSITY, BE)`,
      sort: 'shared_projects',
    });
    expect(text).toContain('; shared with partner_of: 2\n');
    expect(unsaidFigures(data, text)).toEqual([]);
  });

  it('leaves the other filters to describe the partner', async () => {
    const server = await servers.start();
    expect(await ranked(server, { partner_of: EXU, activity_type: 'HES' })).toEqual([ESS]);
    expect(await ranked(server, { partner_of: EXU, country: 'BE' })).toEqual([]);
  });

  it('that takes part alone is said to have no partner', async () => {
    const server = await servers.start();
    const alone =
      '1 project meets the filters, but the organization of partner_of has no partner in it.';
    const { data } = await server.answer(searchOrganizations, {
      partner_of: INV,
      programmes: ['HORIZON'],
    });
    expect([data.total, data.notice]).toEqual([
      0,
      `${alone} Projects of other programmes meet the other filters. Change programmes to include them.`,
    ]);
    // With a filter on the partner, that filter can be the reason.
    const { data: filtered } = await server.answer(searchOrganizations, {
      partner_of: EXU,
      programmes: ['HORIZON'],
      country: 'NO',
    });
    expect(filtered.total).toBe(0);
    expect(filtered.notice).not.toContain('has no partner');
  });

  it('rejects punctuation in partner_of before a read', async () => {
    const server = await servers.start({ unusable: true });
    const failure = await server.failure(searchOrganizations, { partner_of: '???' });
    expect(failure.reason).toBe('empty_query');
    expect(failure.hint).toContain('partner_of');
    expect(failure.text).toContain(failure.hint);
  });

  it('shares nothing when it is blank, so the order is by projects', async () => {
    const server = await servers.start();
    const input = { partner_of: ' ', sort: 'shared_projects' } as const;
    const { data } = await server.answer(searchOrganizations, input);
    expect(data.applied_filters).toEqual({
      programmes: ['FP7', 'H2020', 'HORIZON'],
      sort: 'projects',
    });
    expect(data.organizations.map(({ select }) => select)).toEqual([INV, EXU, SAM, ESS]);
    expect(data.organizations[0]).not.toHaveProperty('shared_projects');
  });
});

describe('name', () => {
  it.each<[string, string, string[]]>([
    ['a word in lower case', 'motors', [INV]],
    ['words in another order', 'university example', [EXU]],
    ['a short name', 'sam', [SAM]],
    ['a curly apostrophe', 'Universit\u00e9 d\u2019Essai', [ESS]],
    ['an accent as a mark of its own', 'Universite\u0301 d\u0027Essai', [ESS]],
    ['no accents', 'universite essai', [ESS]],
    ['an en dash', 'invented\u2013motors', [INV]],
    ['a part of a word', 'univers', []],
  ])('takes %s', async (_, name, expected) => {
    const server = await servers.start();
    expect(await ranked(server, { name })).toEqual(expected);
  });

  it('puts the exact name first whatever the sort, and says so', async () => {
    const participants = [
      { organisationID: '910000001', name: 'DELTA INSTITUTE NORTH', netEcContribution: '900' },
      { organisationID: '910000002', name: 'DELTA INSTITUTE', netEcContribution: '100' },
    ];
    const server = await servers.start({
      records: { projects: { HORIZON: [{ id: '101', ecMaxContribution: '1000', participants }] } },
    });
    const { data } = await server.answer(searchOrganizations, {
      name: 'Delta Institute',
      programmes: ['HORIZON'],
      sort: 'eu_contribution',
    });
    expect(data.organizations.map(({ select }) => select)).toEqual(['910000002', '910000001']);
    expect(data.notice).toBe(
      'Exact matches of name come first, whatever the sort. Faculties and institutes can hold their own PIC.',
    );
  });

  it('that nobody has says how many projects were looked at', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchOrganizations, {
      name: 'zeppelin',
      country: 'FR',
    });
    expect(data).toMatchObject({ total: 0, organizations: [] });
    expect(data.notice).toBe(
      `${SCOPE} 2 projects meet the other filters, but no participant counted in them has every word of name in its legal or short name. Only whole words match, and names are as registered, often in the organization's own language, so send one distinctive word. euresearch_get_organization also knows many names in other languages.`,
    );
    expect(text).toContain('so send one distinctive word.');
  });

  it.each(['BE 0999.999.999', 'VAT number BE0999999999', '900000001', 'https://ror.org/05a28rw58'])(
    'that is an identifier is repeated nowhere, and belongs in organizations: %s',
    async (name) => {
      const server = await servers.start();
      const { data, text } = await server.answer(searchOrganizations, { name });
      expect(data).toMatchObject({ total: 0, applied_filters: { name: 'an identifier' } });
      expect(data.notice).toBe(
        `${SCOPE} name takes words of a name. Send a PIC, VAT number, or ROR ID in organizations.`,
      );
      const digits = /999[.\s]?999|900000001|05a28rw58/;
      expect(text).not.toMatch(digits);
      expect(server.logged()).toContain('Ranked organizations.');
      expect(server.logged()).not.toMatch(digits);
      expect(server.requests()).toEqual([]);
    },
  );

  it('is given back without the spaces around it', async () => {
    const server = await servers.start();
    const { data } = await server.answer(searchOrganizations, { name: ' essai ' });
    expect([data.total, data.applied_filters.name]).toEqual([1, 'essai']);
  });

  it('needs a letter or a digit, and is not too long', async () => {
    const server = await servers.start({ loaded: [] });
    expect(await server.failure(searchOrganizations, { name: '\u2013 ?' })).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      reason: 'empty_query',
      message: 'name has no letters or digits.',
      hint: 'Send at least one word, or leave the input named in this message out and use the other filters alone.',
    });
    const name = Array.from({ length: 33 }, (_, n) => `word${n}`).join(' ');
    expect(await server.failure(searchOrganizations, { name })).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      reason: 'query_too_long',
      message: 'The name has 33 terms. The limit is 32.',
      hint: 'Shorten the text that this message names to its most distinctive words, 32 at most.',
    });
  });
});

it('says that projects without participants have none to rank', async () => {
  const server = await servers.start({
    records: {
      projects: {
        HORIZON: [
          { id: '101', participants: [] },
          { id: '102', participants: [{ name: 'A' }] },
        ],
      },
    },
  });
  const input = { projects: ['101'], programmes: ['HORIZON'] };
  const { data } = await server.answer(searchOrganizations, input);
  expect(data).toMatchObject({
    total: 0,
    notice: '1 project meets the filters, but no participant is published in it.',
  });
});

it('shows names as text, whatever they hold', async () => {
  const [name, shortName] = ['*A* | <b>B</b>', '[C](https://example.org)'];
  const server = await servers.start({
    records: { projects: { HORIZON: [{ id: '101', participants: [{ name, shortName }] }] } },
  });
  const { data, text } = await server.answer(searchOrganizations, { programmes: ['HORIZON'] });
  expect(data.organizations).toMatchObject([
    { name, short_name: shortName, country: null, select: `${name} [no country]` },
  ]);
  const [, heading = ''] = /^### 1\. (.+)$/m.exec(text) ?? [];
  expect(shownText(heading)).toBe(`${name} (${shortName})`);
  expect(text).toContain(
    `- No country published; activity type not published; select: \`${name} [no country]\``,
  );
});

it('shows countries and types as text, whatever they hold', async () => {
  const participant = { name: 'EXAMPLE LAB', country: '[B](x)', activityType: '*PRC*' };
  const server = await servers.start({
    records: { projects: { HORIZON: [{ id: '101', participants: [participant] }] } },
  });
  const { text } = await server.answer(searchOrganizations, { programmes: ['HORIZON'] });
  const [, traits = ''] = /^- (.+); select: /m.exec(text) ?? [];
  expect(shownText(traits)).toBe('[B](x); *PRC*');
});

it('numbers the rows of a later page from its offset', async () => {
  const server = await servers.start();
  const { data, text } = await server.answer(searchOrganizations, { limit: 1, offset: 2 });
  expect(data).toMatchObject({
    total: 4,
    offset: 2,
    next_offset: 3,
    organizations: [{ select: SAM }],
  });
  expect(text).toContain('**4 organizations.** Shown: 3 to 3, from offset 2. Next page: offset 3.');
  expect(text).toContain('### 3. SAMPLE INSTITUTE (SAM)\n');
});
