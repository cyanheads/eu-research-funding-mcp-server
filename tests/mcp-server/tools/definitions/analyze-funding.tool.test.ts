/**
 * @fileoverview Tests for totals of funding and their groups, from the arguments to both surfaces of
 * the answer. What the tool shares with those that take the same filters is tested in
 * `cohort-tools.test.ts`.
 * @module tests/mcp-server/tools/definitions/analyze-funding.tool.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import { analyzeFunding } from '@/mcp-server/tools/definitions/analyze-funding.tool.js';
import { useToolServers } from '../../../helpers/tool-server.js';
import { unsaidFigures } from '../../../helpers/unsaid-figures.js';

const servers = useToolServers();
const tool = analyzeFunding({ staging: false });

const MIXED =
  "The gross part counts what each grant booked to the participant, including money for linked third parties. The net part counts each organization's own share. The two are not the same measure.";
const NO_FUNDING = {
  eu_contribution_eur: null,
  money_basis: 'not_published',
  gross_part_eur: null,
  net_part_eur: null,
  amounts_published: 0,
  amounts_in_scope: 0,
};
const NONE_TERMINATED = { projects: 0, never_started: 0 };
const LATE = ['FP7', 'H2020', 'HORIZON'];

/** A sum of whole grants, or of shares on one basis. */
const sum = (euros: number, basis: string, published: number, inScope = published) => ({
  eu_contribution_eur: euros,
  money_basis: basis,
  gross_part_eur: null,
  net_part_eur: null,
  amounts_published: published,
  amounts_in_scope: inScope,
});

describe('a total', () => {
  it('adds up whole grants without a filter on participants', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(tool, { programmes: ['H2020', 'Horizon Europe'] });
    const notice =
      'Total cost is published for 3 of 4 projects, so it leaves out the others and cannot be set against the EU contribution.';
    expect(data).toEqual({
      total: {
        projects: 4,
        participations: 8,
        organizations: 4,
        // 4,000,000 + 100,000 + 5,000,000.50 + 1,500,000
        funding: { ...sum(10_600_000.5, 'grant', 4), published_columns: null },
        total_cost: { total_cost_eur: 12_100_000, projects_with_cost: 3, projects: 4 },
        terminated: {
          projects: 1,
          never_started: 1,
          funding: { ...sum(100_000, 'grant', 1), published_columns: null },
        },
      },
      groups_total: 0,
      offset: 0,
      groups_overlap: false,
      groups: [],
      notice,
      source: ['cordis_mirror'],
      applied_filters: { programmes: ['H2020', 'HORIZON'] },
      mirror_as_of: { 'projects:H2020': '2026-06-04', 'projects:HORIZON': '2026-06-04' },
      programmes_covered: ['H2020', 'HORIZON'],
    });
    expect(text.replace(/\n{3,}/g, '\n\n')).toBe(`\
### Total
- EU contribution: €10,600,000.50 (money_basis: grant); 4 of 4 amounts published
- 4 projects, 8 participations, 4 organizations
- Total cost: €12,100,000, from 3 of 4 projects
- Terminated, included above: 1 project (1 never started), €100,000 (money_basis: grant); 1 of 1 amounts published

> ${notice}

**Source:** cordis_mirror
**Filters applied:**
- programmes: H2020, HORIZON

**Data as of:** projects:HORIZON 2026-06-04, projects:H2020 2026-06-04
**Programmes covered:** H2020, HORIZON`);
  });

  it.each<[string, string[], number, string, number | null, number | null]>([
    ['gross in FP7', ['FP7'], 1_500_000, 'gross', 1_500_000, 500_000],
    ['net from H2020 on', ['H2020', 'HORIZON'], 1_000_000, 'net', 1_000_000, 1_000_000],
    ['mixed over both', LATE, 2_500_000, 'mixed', 2_500_000, 1_500_000],
  ])('of shares is %s', async (_, programmes, euros, basis, ec, netEc) => {
    const server = await servers.start();
    const { data, text } = await server.answer(tool, { programmes, country: 'DE' });
    const isMixed = basis === 'mixed';
    expect(data.total.funding).toMatchObject({
      eu_contribution_eur: euros,
      money_basis: basis,
      gross_part_eur: isMixed ? 1_500_000 : null,
      net_part_eur: isMixed ? 1_000_000 : null,
      published_columns: { ec_contribution_eur: ec, net_ec_contribution_eur: netEc },
    });
    expect(data.total.total_cost).toBeNull();
    expect(data.notice).toBe(isMixed ? MIXED : undefined);
    expect(text.includes(MIXED)).toBe(isMixed);
    expect(text).toContain(
      isMixed
        ? '€2,500,000 (money_basis: mixed); gross part €1,500,000; net part €1,000,000; CORDIS ecContribution €2,500,000; netEcContribution €1,500,000; 3 of 3 amounts published'
        : `€${euros.toLocaleString('en')} (money_basis: ${basis}); CORDIS`,
    );
  });

  it('is null, not 0, when no amount is published', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(tool, { programmes: ['FP2'], country: 'BE' });
    expect(data.total).toMatchObject({
      projects: 2,
      funding: { ...NO_FUNDING, amounts_in_scope: 2 },
    });
    expect(data.notice).toBe(
      'FP2 publishes no participant amount on its 2 rows, so this total leaves all FP2 money out.',
    );
    expect(text).toContain(
      '- EU contribution: not published (money_basis: not_published); CORDIS ecContribution not published; netEcContribution not published; 0 of 2 amounts published\n',
    );
  });
});

describe('group_by', () => {
  it('splits the money between participants, with every figure in both surfaces', async () => {
    const server = await servers.start();
    const input = { programmes: LATE, group_by: ['country'] } as const;
    const { data, text } = await server.answer(tool, { ...input, group_by: [...input.group_by] });
    const rows = data.groups.map(({ funding, key, projects, share_of_total }) => [
      ...key.map(({ code, label }) => `${label} (${code})`),
      projects,
      share_of_total,
      funding.eu_contribution_eur,
      funding.money_basis,
      `${funding.amounts_published} of ${funding.amounts_in_scope}`,
    ]);
    // Of 14,100,000.50 in all.
    expect(rows).toEqual([
      ['Belgium (BE)', 3, 0.5319, 7_500_000.25, 'mixed', '3 of 3'],
      ['Germany (DE)', 3, 0.1773, 2_500_000, 'mixed', '3 of 3'],
      ['United Kingdom (UK)', 4, 0.1489, 2_100_000, 'net', '3 of 4'],
      ['France (FR)', 2, 0.1418, 2_000_000.25, 'net', '2 of 2'],
    ]);
    expect(data).toMatchObject({ groups_total: 4, groups_overlap: false });
    // 11 of 12 amounts are published in all, so only the group with 3 of 4 is short.
    expect(data.notice).toBe(
      `1 group shown has under 90% of the amounts published, so money is missing there. amounts_published has the count of each. ${MIXED} With country, a project counts in every group it has a participant in, so the project counts do not add up to the total. Money and participations do.`,
    );
    expect(text).toContain('**4 groups.** Shown: 1 to 4, from offset 0. Groups overlap: no.');
    expect(text).toContain(`\
| country | Projects | Share of total | EU contribution | money_basis | Amounts published | Gross part | Net part | CORDIS ecContribution | netEcContribution | Participations | Organizations |
| :-- | --: | --: | --: | :-- | --: | --: | --: | --: | --: | --: | --: |
| Belgium (BE) | 3 | 53.19% | €7,500,000.25 | mixed | 3 of 3 | €2,000,000 | €5,500,000.25 | €8,000,000.25 | €5,500,000.25 | 3 | 1 |
`);
    expect(text).toContain(`\
Terminated projects, included above. Groups that are not listed have none.

| country | Terminated | Never started | EU contribution | money_basis | Amounts published | CORDIS ecContribution | netEcContribution |
| :-- | --: | --: | --: | :-- | --: | --: | --: |
| United Kingdom (UK) | 1 | 1 | €100,000 | net | 1 of 1 | €100,000 | €100,000 |
`);
    expect(unsaidFigures(data, text)).toEqual([]);
  });

  it('says that groups of a value with several per project overlap', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(tool, {
      programmes: ['H2020'],
      group_by: ['field_of_science', 'field_of_science'],
    });
    expect(data.applied_filters.group_by).toEqual(['field_of_science']);
    expect(data).toMatchObject({ groups_total: 3, groups_overlap: true });
    expect(
      data.groups.map(({ funding, key }) => [key[0]?.label, funding.eu_contribution_eur]),
    ).toEqual([
      ['electrochemistry', 4_000_000],
      ['recycling', 4_000_000],
      ['Not published', 100_000],
    ]);
    const notice =
      'A project with several values of field_of_science counts in full under each, so the groups do not add up to the total.';
    expect(data.notice).toContain(notice);
    expect(text).toContain(notice);
    expect(text).toContain('Groups overlap: yes.');
    expect(unsaidFigures(data, text)).toEqual([]);
  });

  it('counts a part without its sub-parts, and says how to count it with them', async () => {
    const server = await servers.start();
    const { data } = await server.answer(tool, {
      programmes: ['HORIZON'],
      group_by: ['programme_part'],
    });
    expect(data.groups.map(({ key, projects }) => [key[0]?.code, projects])).toEqual([
      ['HORIZON.2.5', 1],
      ['HORIZON.2.5.1', 1],
    ]);
    expect(data.notice).toBe(
      'HORIZON.2.5 counts only projects filed directly under that code, since the sub-parts are groups of their own. For a part with its sub-parts, set programme_part to its code.',
    );
    const whole = await server.answer(tool, { programme_part: 'HORIZON.2.5' });
    expect(whole.data.total).toMatchObject({
      projects: 2,
      funding: { eu_contribution_eur: 6_500_000.5 },
    });
  });

  it('by a value that older programmes do not publish names those programmes', async () => {
    const server = await servers.start();
    const { data } = await server.answer(tool, {
      programmes: ['FP7', 'H2020'],
      group_by: ['signature_year'],
    });
    expect(data.groups.map(({ key, projects }) => [key[0]?.code, projects])).toEqual([
      ['2019', 2],
      [null, 2],
    ]);
    expect(data.notice).toContain(
      'signature_year is published from H2020 on, so nearly all of FP7 is in the group Not published.',
    );
  });

  it('has the same total on each page, and a word on the total past the last', async () => {
    const server = await servers.start();
    const input = { programmes: LATE, group_by: ['programme' as const] };
    const all = await server.answer(tool, input);
    const second = await server.answer(tool, { ...input, limit: 1, offset: 1 });
    expect(second.data).toMatchObject({ groups_total: 3, offset: 1, next_offset: 2 });
    expect(second.data.groups).toEqual([all.data.groups[1]]);
    expect(second.data.total).toEqual(all.data.total);
    expect(second.text).toContain(
      '**3 groups.** Shown: 2 to 2, from offset 1. Next page: offset 2. Groups overlap: no.',
    );

    const past = await server.answer(tool, { ...input, offset: 3 });
    expect(past.data).toMatchObject({ groups_total: 3, groups: [], total: all.data.total });
    expect(past.data).not.toHaveProperty('next_offset');
    expect(past.data.notice).toContain(
      'The offset is past the last result. There are 3 results in total.',
    );
    expect(past.text).toContain('**3 groups.** None shown at offset 3.');
  });

  it('by year says which years of Horizon Europe are not complete', async () => {
    const started = (id: string, startDate: string) => ({ id, startDate, ecMaxContribution: '10' });
    const server = await servers.start({
      records: {
        projects: { HORIZON: [started('101', '2025-03-01'), started('102', '2026-09-01')] },
      },
    });
    const { data } = await server.answer(tool, {
      programmes: ['HORIZON'],
      group_by: ['start_year'],
    });
    expect(data.groups.map(({ key }) => key[0]?.code)).toEqual(['2025', '2026']);
    expect(data.notice).toContain('the data is as of 2026-06-15, so 2026 is not complete');
  });

  it('shows titles as text that cannot end a cell, whatever they hold', async () => {
    const title = '*A* | <b>B</b>';
    const server = await servers.start({
      records: {
        projects: { HORIZON: [{ id: '101', ecMaxContribution: '10', topics: [['T-1', title]] }] },
      },
    });
    const input = { programmes: ['HORIZON'], group_by: ['topic' as const] };
    const { data, text } = await server.answer(tool, input);
    expect(data.groups[0]?.key).toEqual([{ field: 'topic', code: 'T-1', label: title }]);
    expect(text).toContain('| \\*A\\* \\| \\<b>B\\</b> (T-1) | 1 | 100% | €10 | grant |');
  });
});

it('adds up nothing when no project meets the filters, and says why', async () => {
  const server = await servers.start();
  const { data, text } = await server.answer(tool, {
    query: 'hydrogen',
    country: 'FR',
    group_by: ['topic'],
  });
  expect(data).toMatchObject({
    total: {
      projects: 0,
      participations: 0,
      organizations: 0,
      funding: NO_FUNDING,
      terminated: NONE_TERMINATED,
    },
    groups_total: 0,
    groups: [],
    notice:
      'No project meets these filters. Leave country out, and the other filters give results.',
  });
  expect(text).toMatch(
    /^### Total\n\nNothing to add up: 0 projects, 0 participations, 0 organizations\.\n/,
  );
});

it('reports excluded undated projects on both surfaces alongside money notices', async () => {
  const server = await servers.start();
  const { data, text } = await server.answer(tool, {
    start_from: '1900',
    group_by: ['programme'],
  });
  expect(data.total.projects).toBe(10);
  const undated = '5 projects lack a published date required by start_from and are left out.';
  expect(data.notice).toContain(undated);
  expect(text).toContain(undated);
  expect(unsaidFigures(data, text)).toEqual([]);
});

describe('with staging off', () => {
  it.each([{ stage: true }, { canvas_id: 'abc' }])('refuses %o', async (input) => {
    const server = await servers.start({ loaded: [] });
    const { code, message } = await server.failure(tool, input);
    expect(code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(message).toContain(`"${Object.keys(input)[0]}"`);
  });

  it('says nothing of SQL in an answer', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(tool, { group_by: ['country', 'programme'] });
    expect(data).not.toHaveProperty('staged');
    expect(text).not.toMatch(/\b(?:sql|staged?|staging|dataframes?|canvas(?:_id)?)\b/i);
  });
});
