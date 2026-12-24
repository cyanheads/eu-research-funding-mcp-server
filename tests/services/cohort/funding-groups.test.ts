/**
 * @fileoverview Tests for the groups of a funding analysis: what is in each, their order and labels,
 * pages, and pairs of keys. The figures are those of the tables in the helper of the sample copy.
 * @module tests/services/cohort/funding-groups.test
 */

import { describe, expect, it } from 'vitest';
import { groupLabel } from '@/services/cohort/group-keys.js';
import type { FundingGroup, GroupKey } from '@/services/cohort/types.js';
import type { FundingSums } from '@/services/mirror/types.js';
import { answersOf, type TypedFilters, useSampleAnswers } from '../../helpers/cohort-answers.js';
import type { SourceProject } from '../../helpers/cordis-bundle.js';

const sample = useSampleAnswers();

/** The money of a group in cents, whichever kind it is. */
function centsOf(funding: FundingSums): number | null {
  if (funding.kind === 'grant') return funding.grant_cents;
  const { gross_part_cents: gross, net_part_cents: net } = funding;
  return gross === null && net === null ? null : (gross ?? 0) + (net ?? 0);
}

const codesOf = ({ key }: FundingGroup) => key.map(({ code }) => code).join(' | ');

/** Code, projects, and money of each group, in the order given. */
function figuresOf(groups: readonly FundingGroup[]) {
  return groups.map((group) => [codesOf(group), group.projects, centsOf(group.funding)]);
}

const analyze = (group_by: GroupKey[], filters: TypedFilters = {}) =>
  sample.answers.analyze(filters, { group_by });

describe('one key about projects', () => {
  it.each<[GroupKey, [code: string, projects: number, cents: number | null][]]>([
    [
      'programme',
      [
        ['HORIZON', 2, 650_000_050],
        ['H2020', 2, 410_000_000],
        ['FP7', 2, 350_000_000],
        ['FP6', 3, 330_000_000],
        ['FP5', 1, 50_000_000],
        ['FP2', 2, null],
        ['FP1', 1, null],
        ['FP3', 1, null],
        ['FP4', 1, null],
      ],
    ],
    [
      'programme_part',
      [
        ['HORIZON.2.5', 1, 500_000_050],
        ['H2020-EU.3.3.', 1, 400_000_000],
        ['FP7-ENERGY', 1, 300_000_000],
        ['FP6-MOBILITY', 2, 230_000_000],
        ['HORIZON.2.5.1', 1, 150_000_000],
        ['FP6-SUSTDEV', 1, 100_000_000],
        ['FP5-EESD', 1, 50_000_000],
        ['FP7-JTI', 1, 50_000_000],
        ['H2020-EU.3.4.', 1, 10_000_000],
        ['FP2-LAND', 2, null],
        ['FP1-ENERGY 3C', 1, null],
        ['FP3-RACE 2', 1, null],
        ['FP4-TMR', 1, null],
      ],
    ],
    [
      'call',
      [
        ['HORIZON-INV-2021-01', 1, 500_000_050],
        ['', 11, 440_000_000],
        ['H2020-INV-2019', 1, 400_000_000],
        ['FP7-ENERGY-2009-1', 1, 300_000_000],
        ['HORIZON-INV-2022-01', 1, 150_000_000],
      ],
    ],
    [
      'topic',
      [
        ['HORIZON-INV-2021-01-01', 1, 500_000_050],
        ['H2020-INV-2019-1', 1, 400_000_000],
        ['', 8, 340_000_000],
        ['ENERGY.1', 1, 300_000_000],
        ['ENERGY.2', 1, 300_000_000],
        ['HORIZON-INV-2022-01-02', 1, 150_000_000],
        ['SUSTDEV-1', 1, 100_000_000],
        ['1.1', 1, null],
        ['1.1', 1, null],
      ],
    ],
    [
      'funding_scheme',
      [
        ['HORIZON-RIA', 1, 500_000_050],
        ['RIA', 1, 400_000_000],
        ['', 9, 380_000_000],
        ['CP', 1, 300_000_000],
        ['HORIZON-EIC', 1, 150_000_000],
        ['JTI-CS', 1, 50_000_000],
        ['SME-1', 1, 10_000_000],
      ],
    ],
    [
      'field_of_science',
      [
        ['/23/53/373', 3, 1_200_000_050],
        ['', 12, 590_000_000],
        ['/25/67/429', 1, 400_000_000],
      ],
    ],
    [
      'policy_priority',
      [
        ['', 13, 1_140_000_000],
        ['climate', 2, 650_000_050],
        ['digital_agenda', 1, 500_000_050],
      ],
    ],
    [
      'status',
      [
        ['CLOSED', 3, 750_000_000],
        ['SIGNED', 2, 650_000_050],
        ['', 9, 380_000_000],
        ['TERMINATED', 1, 10_000_000],
      ],
    ],
    [
      'start_year',
      [
        ['1988', 1, null],
        ['1989', 1, null],
        ['2001', 1, 50_000_000],
        ['2004', 1, 100_000_000],
        ['2010', 1, 300_000_000],
        ['2011', 1, 50_000_000],
        ['2020', 2, 410_000_000],
        ['2022', 1, 500_000_050],
        ['2023', 1, 150_000_000],
        ['', 5, 230_000_000],
      ],
    ],
    [
      'signature_year',
      [
        ['2019', 2, 410_000_000],
        ['2022', 2, 650_000_050],
        ['', 11, 730_000_000],
      ],
    ],
  ])('groups whole grants by %s', async (key, expected) => {
    const { groups, groups_overlap, groups_total, total } = await analyze([key]);
    expect(figuresOf(groups)).toEqual(expected);
    expect(groups_total).toBe(expected.length);
    expect(groups.every(({ funding }) => funding.kind === 'grant')).toBe(true);
    expect(total).toMatchObject({
      projects: 15,
      participations: 26,
      organizations: 7,
      funding: { kind: 'grant', grant_cents: 1_790_000_050, in_scope: 15, published: 10 },
      total_cost: { cost_cents: 1_740_000_000, projects: 15, projects_with_cost: 5 },
    });
    expect(groups_overlap).toBe(['topic', 'field_of_science', 'policy_priority'].includes(key));
  });

  it('counts participants of a group as those of its projects', async () => {
    const { groups } = await analyze(['field_of_science']);
    const [electrochemistry, , recycling] = groups;
    expect(electrochemistry).toMatchObject({
      key: [{ field: 'field_of_science', code: '/23/53/373', label: 'electrochemistry' }],
      participations: 9,
      organizations: 4,
      total_cost: { cost_cents: 1_510_000_000, projects: 3, projects_with_cost: 3 },
    });
    expect(recycling).toMatchObject({ participations: 4, organizations: 4 });
  });

  it('sums shares when a filter is about participants', async () => {
    const { groups, total } = await analyze(['programme'], { organizations: ['900000001'] });
    expect(figuresOf(groups)).toEqual([
      ['HORIZON', 1, 300_000_025],
      ['H2020', 1, 250_000_000],
      ['FP7', 1, 200_000_000],
      ['FP6', 2, 60_000_000],
      ['FP2', 2, null],
      ['FP1', 1, null],
      ['FP3', 1, null],
      ['FP4', 1, null],
      ['FP5', 1, null],
    ]);
    expect(total.total_cost).toBeNull();
    expect(groups[1]?.funding).toEqual({
      kind: 'share',
      gross_part_cents: null,
      net_part_cents: 250_000_000,
      ec_contribution_cents: 300_000_000,
      net_ec_contribution_cents: 250_000_000,
      in_scope: 1,
      published: 1,
    });
  });

  it('names the parts that have sub-parts among the groups, also on another page', async () => {
    const { groups_with_sub_parts } = await analyze(['programme_part']);
    expect(groups_with_sub_parts).toEqual(['HORIZON.2.5']);
    const firstPage = await sample.answers.analyze(
      {},
      { group_by: ['programme_part'], limit: 1, offset: 0 },
    );
    expect(firstPage.groups_with_sub_parts).toEqual(['HORIZON.2.5']);
    const alone = await analyze(['programme_part'], { projects: ['101000001'] });
    expect(alone.groups_with_sub_parts).toEqual([]);
  });
});

describe('one key about participants', () => {
  it.each<
    [GroupKey, [string, number, number | null, participations: number, organizations: number][]]
  >([
    [
      'country',
      [
        ['BE', 11, 810_000_025, 11, 1],
        ['DE', 5, 290_000_000, 5, 1],
        ['UK', 4, 210_000_000, 4, 1],
        ['FR', 2, 200_000_025, 2, 1],
        ['NO', 2, null, 2, 1],
        ['IT', 1, null, 2, 2],
      ],
    ],
    [
      'activity_type',
      [
        ['HES', 3, 950_000_050, 5, 2],
        ['REC', 3, 250_000_000, 3, 1],
        ['PRC', 4, 210_000_000, 4, 1],
        ['', 9, 100_000_000, 14, 5],
      ],
    ],
    [
      'role',
      [
        ['coordinator', 15, 1_020_000_025, 15, 4],
        ['participant', 7, 440_000_025, 9, 6],
        ['thirdParty', 1, 50_000_000, 1, 1],
        ['partner', 1, 0, 1, 1],
      ],
    ],
    [
      'sme',
      [
        ['false', 4, 1_200_000_050, 8, 3],
        ['true', 4, 210_000_000, 4, 1],
        ['', 9, 100_000_000, 14, 5],
      ],
    ],
  ])('groups shares by %s', async (key, expected) => {
    const { groups, groups_overlap, total } = await analyze([key]);
    const figures = groups.map((group) => [
      codesOf(group),
      group.projects,
      centsOf(group.funding),
      group.participations,
      group.organizations,
    ]);
    expect(figures).toEqual(expected);
    expect(groups_overlap).toBe(false);
    expect(total).toMatchObject({
      projects: 15,
      total_cost: null,
      funding: {
        kind: 'share',
        gross_part_cents: 450_000_000,
        net_part_cents: 1_060_000_050,
        ec_contribution_cents: 1_510_000_050,
        net_ec_contribution_cents: 1_110_000_050,
      },
    });
  });
});

describe('labels', () => {
  it.each<[GroupKey, code: string | null, label: string]>([
    ['programme', 'HORIZON', 'Horizon Europe'],
    ['programme_part', 'HORIZON.2.5', 'Climate, Energy and Mobility'],
    ['topic', 'ENERGY.2', 'Fuel cells'],
    ['funding_scheme', 'JTI-CS', 'JTI-CS'],
    ['country', 'UK', 'United Kingdom'],
    ['activity_type', 'HES', 'Higher or secondary education'],
    ['role', 'thirdParty', 'Third party'],
    ['sme', 'true', 'Small or medium-sized enterprise'],
    ['sme', null, 'Not published'],
    ['start_year', null, 'Not published'],
  ])('of %s %j', async (key, code, label) => {
    const { groups } = await analyze([key]);
    const group = groups.find((one) => one.key[0]?.code === code);
    expect(group?.key).toEqual([{ field: key, code, label }]);
  });

  it('of an activity type that only FP6 has say so', () => {
    expect(groupLabel('activity_type', { code: 'IND', title: null })).toBe(
      'FP6 code, as published',
    );
    expect(groupLabel('activity_type', { code: 'PUB', title: null })).toBe('Public body');
    expect(groupLabel('activity_type', { code: null, title: null })).toBe('Not published');
  });

  it('tell apart two topics with one code', async () => {
    const { groups } = await analyze(['topic'], { programmes: ['FP2'] });
    expect(groups.map(({ key, projects }) => [key[0]?.code, key[0]?.label, projects])).toEqual([
      ['1.1', 'Marine stocks', 1],
      ['1.1', 'Soil science', 1],
    ]);
  });
});

describe('two keys', () => {
  it('pairs a field of science with a country', async () => {
    const { groups, groups_overlap } = await analyze(['field_of_science', 'country']);
    expect(figuresOf(groups)).toEqual([
      ['/23/53/373 | BE', 3, 750_000_025],
      ['/25/67/429 | BE', 1, 250_000_000],
      ['/23/53/373 | FR', 2, 200_000_025],
      ['/23/53/373 | DE', 2, 200_000_000],
      [' | UK', 2, 160_000_000],
      ['/25/67/429 | DE', 1, 100_000_000],
      [' | DE', 3, 90_000_000],
      [' | BE', 8, 60_000_000],
      ['/23/53/373 | UK', 2, 50_000_000],
      ['/25/67/429 | UK', 1, 50_000_000],
      ['/25/67/429 | FR', 1, 0],
      [' | NO', 2, null],
      [' | IT', 1, null],
    ]);
    expect(groups_overlap).toBe(true);
  });

  it('gives the same groups with the keys the other way round', async () => {
    const [one, other] = [
      await analyze(['country', 'programme']),
      await analyze(['programme', 'country']),
    ];
    const facts = ({ key: _key, ...figures }: FundingGroup) => JSON.stringify(figures);
    const byCodes = (groups: FundingGroup[], [a, b]: [number, number]) =>
      Object.fromEntries(
        groups.map((group) => [`${group.key[a]?.code} ${group.key[b]?.code}`, facts(group)]),
      );
    expect(one.total).toEqual(other.total);
    expect(byCodes(one.groups, [0, 1])).toEqual(byCodes(other.groups, [1, 0]));
    expect(one.groups[0]?.key).toEqual([
      { field: 'country', code: 'BE', label: 'Belgium' },
      { field: 'programme', code: 'HORIZON', label: 'Horizon Europe' },
    ]);
  });

  it('puts a project in each combination of its topics and fields once', async () => {
    const { groups, total } = await analyze(['topic', 'field_of_science'], {
      projects: ['700001', '800001'],
    });
    expect(figuresOf(groups)).toEqual([
      ['H2020-INV-2019-1 | /23/53/373', 1, 400_000_000],
      ['H2020-INV-2019-1 | /25/67/429', 1, 400_000_000],
      ['ENERGY.1 | /23/53/373', 1, 300_000_000],
      ['ENERGY.2 | /23/53/373', 1, 300_000_000],
    ]);
    expect(groups.map(({ participations }) => participations)).toEqual([4, 4, 3, 3]);
    expect(total).toMatchObject({
      projects: 2,
      participations: 7,
      funding: { grant_cents: 700_000_000 },
    });
  });

  it('orders a year first, whichever place it has, then by amount', async () => {
    const filters = { programmes: ['FP7', 'H2020'] };
    const byYear = await analyze(['start_year', 'country'], filters);
    expect(figuresOf(byYear.groups)).toEqual([
      ['2010 | BE', 1, 200_000_000],
      ['2010 | DE', 1, 100_000_000],
      ['2010 | UK', 1, null],
      ['2011 | DE', 1, 50_000_000],
      ['2020 | BE', 1, 250_000_000],
      ['2020 | DE', 1, 100_000_000],
      ['2020 | UK', 2, 60_000_000],
      ['2020 | FR', 1, 0],
    ]);
    const byCountry = await analyze(['country', 'start_year'], filters);
    expect(figuresOf(byCountry.groups).map(([codes]) => codes)).toEqual([
      'BE | 2010',
      'DE | 2010',
      'UK | 2010',
      'DE | 2011',
      'BE | 2020',
      'DE | 2020',
      'UK | 2020',
      'FR | 2020',
    ]);
  });

  it('pairs two keys about participants by one participation', async () => {
    const { groups } = await analyze(['role', 'country'], { projects: ['800001'] });
    expect(figuresOf(groups)).toEqual([
      ['coordinator | BE', 1, 250_000_000],
      ['participant | DE', 1, 100_000_000],
      ['thirdParty | UK', 1, 50_000_000],
      ['partner | FR', 1, 0],
    ]);
  });
});

describe('pages', () => {
  it('gives every group once, and the same total on each', async () => {
    const whole = await analyze(['country', 'programme']);
    const pages = [];
    for (let offset = 0; offset < whole.groups_total; offset += 5) {
      pages.push(
        await sample.answers.analyze({}, { group_by: ['country', 'programme'], limit: 5, offset }),
      );
    }
    expect(pages.flatMap(({ groups }) => groups)).toEqual(whole.groups);
    expect(whole.groups).toHaveLength(whole.groups_total);
    for (const { groups_total, total } of pages) {
      expect({ groups_total, total }).toEqual({
        groups_total: whole.groups_total,
        total: whole.total,
      });
    }
  });

  it('is empty past the last group', async () => {
    const page = { group_by: ['programme' as const], limit: 5, offset: 9 };
    const { groups, groups_total, total } = await sample.answers.analyze({}, page);
    expect(groups).toEqual([]);
    expect(groups_total).toBe(9);
    expect(total.projects).toBe(15);
  });

  it('has no group without a key, and none for an empty selection', async () => {
    expect(await analyze([])).toMatchObject({ groups: [], groups_total: 0 });
    const nothing = await analyze(['country', 'topic'], { query: 'zeppelin' });
    expect(nothing).toMatchObject({
      groups: [],
      groups_total: 0,
      coverage: [],
      total: { projects: 0, participations: 0, organizations: 0 },
    });
  });
});

describe('a project', () => {
  const project = (id: string, more: Partial<SourceProject> = {}): SourceProject => ({
    id,
    ecMaxContribution: '100',
    startDate: '2022-01-01',
    parts: [['HORIZON.1', 'Science', true]],
    ...more,
  });

  it('without participants counts in the total and in no group of countries', async () => {
    const { answers } = await answersOf({
      HORIZON: [
        project('101'),
        project('102', { participants: [] }),
        project('103', { participants: [{ name: 'A', country: 'PT', netEcContribution: '70' }] }),
      ],
    });
    const { groups, total } = await answers.analyze({}, { group_by: ['country'] });
    expect(total).toMatchObject({ projects: 3, participations: 2, organizations: 2 });
    expect(figuresOf(groups)).toEqual([
      ['PT', 1, 7000],
      ['BE', 1, null],
    ]);
    const byPart = await answers.analyze({}, { group_by: ['programme_part'] });
    expect(figuresOf(byPart.groups)).toEqual([['HORIZON.1', 3, 30_000]]);
    expect(byPart.groups[0]).toMatchObject({ participations: 2, organizations: 2 });
  });

  it('whose participant has no country is in the group without one', async () => {
    const { answers } = await answersOf({
      HORIZON: [
        project('101', {
          participants: [
            { name: 'A', country: 'PT', netEcContribution: '60' },
            { name: 'B', country: '', netEcContribution: '40' },
          ],
        }),
      ],
    });
    const { groups } = await answers.analyze({}, { group_by: ['country'] });
    expect(figuresOf(groups)).toEqual([
      ['PT', 1, 6000],
      ['', 1, 4000],
    ]);
  });

  it('with two topics of one title is one project under each code', async () => {
    const { answers } = await answersOf({
      FP7: [
        project('201', {
          topics: [
            ['T.1', 'Cells'],
            ['T.2', 'Cells'],
          ],
        }),
        project('202', { topics: [['T.1', 'Cells']] }),
      ],
    });
    const { groups, total } = await answers.analyze({}, { group_by: ['topic'] });
    expect(figuresOf(groups)).toEqual([
      ['T.1', 2, 20_000],
      ['T.2', 1, 10_000],
    ]);
    expect(total).toMatchObject({ projects: 2, funding: { grant_cents: 20_000 } });
  });
});

it('puts one topic code of two programmes in one group when the title is the same', async () => {
  const topic = (id: string, title: string): SourceProject => ({
    id,
    ecMaxContribution: '10',
    topics: [['1.2', title]],
  });
  const { answers } = await answersOf({
    FP6: [topic('301', 'Wind'), topic('302', 'Sun')],
    FP7: [topic('401', 'Wind'), topic('402', 'Tides')],
  });
  const { groups } = await answers.analyze({}, { group_by: ['topic'] });
  expect(groups.map(({ key, projects }) => [key[0]?.code, key[0]?.label, projects])).toEqual([
    ['1.2', 'Wind', 2],
    ['1.2', 'Sun', 1],
    ['1.2', 'Tides', 1],
  ]);
});

it('reports undated_projects on funding analyses with active date filters, including empty results', async () => {
  expect((await analyze([])).undated_projects).toBe(0);
  expect((await analyze([], { start_from: '1900' })).undated_projects).toBe(5);
  expect((await analyze(['programme'], { active_on: '2020-06-01' })).undated_projects).toBe(8);
  const empty = await analyze([], { start_from: '2099' });
  expect(empty.total.projects).toBe(0);
  expect(empty.undated_projects).toBe(5);
  expect(
    (await analyze([], { programmes: ['HORIZON'], start_from: '2020' })).undated_projects,
  ).toBe(0);
});
