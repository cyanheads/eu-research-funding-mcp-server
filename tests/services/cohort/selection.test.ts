/**
 * @fileoverview Tests that one set of filters means the same projects and participations everywhere:
 * in the list, the ranking, the totals, their groups, and the rows for SQL.
 * @module tests/services/cohort/selection.test
 */

import { describe, expect, it } from 'vitest';
import type { FundingSums, ShareSums } from '@/services/mirror/types.js';
import { type TypedFilters, useSampleAnswers } from '../../helpers/cohort-answers.js';

const sample = useSampleAnswers();

/** The whole grants of the sample copy in cents, as the tables of its helper have them in euros. */
const GRANTS: Readonly<Record<string, number | null>> = {
  '1001': null,
  '2001': null,
  '2002': null,
  R3001: null,
  'ZZ4*0001': null,
  'ZZK5-CT-2001-00001': 50_000_000,
  '6001': 100_000_000,
  '6002': 200_000_000,
  '6003': 30_000_000,
  '700001': 300_000_000,
  '700002': 50_000_000,
  '800001': 400_000_000,
  '800002': 10_000_000,
  '101000001': 500_000_050,
  '101000002': 150_000_000,
};
const EVERY_PROJECT = Object.keys(GRANTS);
const EXU_PROJECTS = EVERY_PROJECT.filter(
  (id) => !['6003', '700002', '800002', '101000002'].includes(id),
);

/** What the counted participations of a selection add up to, in cents. */
interface Counted {
  gross: number | null;
  net: number | null;
  organizations: number;
  participations: number;
  /** Participations with a share that is published. */
  published: number;
}

const counted = (
  participations: number,
  organizations: number,
  gross: number | null,
  net: number | null,
  published: number,
): Counted => ({ gross, net, organizations, participations, published });

const NOTHING = counted(0, 0, null, null, 0);
/** Everyone in `800001` and `101000001`. */
const TWO_BATTERY_PROJECTS = counted(6, 4, null, 900_000_050, 6);

const SELECTIONS: [name: string, filters: TypedFilters, ids: string[], counts: Counted][] = [
  ['nothing', {}, EVERY_PROJECT, counted(26, 7, 450_000_000, 1_060_000_050, 13)],
  ['a country', { country: 'Belgium' }, EXU_PROJECTS, counted(11, 1, 260_000_000, 550_000_025, 4)],
  ['a role', { role: 'coordinator' }, EVERY_PROJECT, counted(15, 4, 310_000_000, 710_000_025, 7)],
  [
    'a country and a role of one participant',
    { country: 'DE', role: 'coordinator' },
    ['6003', '700002'],
    counted(2, 1, 50_000_000, null, 1),
  ],
  [
    'a country, a type, and a size of one participant',
    { country: 'UK', activity_type: 'PRC', sme: true },
    ['700001', '800001', '800002', '101000002'],
    counted(4, 1, null, 210_000_000, 3),
  ],
  [
    'a participant whose share is 0',
    { activity_type: 'HES', role: 'partner' },
    ['800001'],
    counted(1, 1, null, 0, 1),
  ],
  [
    'countries that both take part',
    { with_countries: ['BE', 'DE'] },
    ['6001', '700001', '800001'],
    counted(9, 4, 400_000_000, 400_000_000, 8),
  ],
  [
    'organizations that both take part',
    { with_organizations: ['900000001', '900000004'] },
    ['800001', '101000001'],
    TWO_BATTERY_PROJECTS,
  ],
  [
    'an organization, beside another country',
    { organizations: ['900000001'], with_countries: ['FR'] },
    ['800001', '101000001'],
    counted(2, 1, null, 550_000_025, 2),
  ],
  [
    'an organization without a PIC, in a city, beside another country',
    { organizations: ['FIELD STATION NORTH [NO]'], place: 'Tromsø', with_countries: ['BE'] },
    ['2001', 'ZZK5-CT-2001-00001'],
    counted(2, 1, null, null, 0),
  ],
  [
    'either of two organizations, in a role',
    { organizations: ['900000002', '900000003'], role: 'participant' },
    ['6001', '700001', '800001'],
    counted(4, 2, 140_000_000, 100_000_000, 3),
  ],
  [
    'a programme part, with its sub-parts',
    { programme_part: 'HORIZON.2.5' },
    ['101000001', '101000002'],
    counted(3, 3, null, 650_000_050, 3),
  ],
  [
    'a recorded part below the main part',
    { programme_part: 'H2020-EU.3.3.1' },
    ['800001'],
    counted(4, 4, null, 400_000_000, 4),
  ],
  ['a part that is only a cross-listing', { programme_part: 'H2020-EU.2.1' }, [], NOTHING],
  [
    'the second topic of a project',
    { call: 'energy.1' },
    ['700001'],
    counted(3, 3, 300_000_000, null, 2),
  ],
  [
    'words of a topic title',
    { call: 'invented sensors' },
    ['101000002'],
    counted(1, 1, null, 150_000_000, 1),
  ],
  [
    'a funding scheme of two programmes',
    { funding_scheme: 'RIA' },
    ['800001', '101000001'],
    TWO_BATTERY_PROJECTS,
  ],
  [
    'a field above those that projects name',
    { field_of_science: 'Chemical sciences' },
    ['700001', '800001', '101000001'],
    counted(9, 4, 300_000_000, 900_000_050, 8),
  ],
  [
    'a policy priority',
    { policy_priority: 'digital_agenda' },
    ['101000001'],
    counted(2, 2, null, 500_000_050, 2),
  ],
  ['a policy priority that a project has with 0%', { policy_priority: 'ai' }, [], NOTHING],
  ['a status', { status: 'terminated' }, ['800002'], counted(1, 1, null, 10_000_000, 1)],
  [
    'a day on which projects ran',
    { active_on: '2022-09-01' },
    ['800001', '101000001'],
    TWO_BATTERY_PROJECTS,
  ],
  [
    'years of the start',
    { start_from: '2020', start_to: '2022' },
    ['800001', '800002', '101000001'],
    counted(7, 4, null, 910_000_050, 7),
  ],
  [
    'days of the signature, both of them included',
    { signed_from: '2019-12-10', signed_to: '2022-05-12' },
    ['800001', '101000001'],
    TWO_BATTERY_PROJECTS,
  ],
  [
    'the size of the grant, both ends included',
    { min_eu_contribution_eur: 1_000_000, max_eu_contribution_eur: 3_000_000 },
    ['6001', '6002', '700001', '101000002'],
    counted(7, 3, 400_000_000, 150_000_000, 5),
  ],
  ['a query', { query: 'batteries' }, ['800001', '101000001'], TWO_BATTERY_PROJECTS],
  [
    'a query that also reads the objective',
    { query: 'batteries', match: 'any' },
    ['800001', '101000001', '101000002'],
    counted(7, 4, null, 1_050_000_050, 7),
  ],
  [
    'grant numbers',
    { projects: ['6001', '101000001'] },
    ['6001', '101000001'],
    counted(4, 3, 100_000_000, 500_000_050, 4),
  ],
  [
    'a city',
    { place: 'Munchen' },
    ['6001', '6003', '700001', '700002', '800001'],
    counted(5, 1, 190_000_000, 100_000_000, 4),
  ],
  [
    'the start of a region code',
    { place: 'UKE4' },
    ['700001', '800001', '800002', '101000002'],
    counted(4, 1, null, 210_000_000, 3),
  ],
  [
    'participants that are no SME',
    { programmes: ['FP7', 'H2020'], sme: false },
    ['700001', '700002', '800001'],
    counted(6, 3, 350_000_000, 350_000_000, 6),
  ],
  [
    'both the project and the participant',
    {
      country: 'BE',
      role: 'coordinator',
      field_of_science: 'electrochemistry',
      start_from: '2015',
    },
    ['800001', '101000001'],
    counted(2, 1, null, 550_000_025, 2),
  ],
];

/** The money of shares as the counts have it, whichever way it was added up. */
const sharesOf = ({ gross, net, participations, published }: Counted) => ({
  kind: 'share',
  gross_part_cents: gross,
  net_part_cents: net,
  in_scope: participations,
  published,
});

/** Adds up what several rows say of their shares. */
function together(sums: readonly FundingSums[]) {
  const shares = sums.filter((sum): sum is ShareSums => sum.kind === 'share');
  expect(shares).toHaveLength(sums.length);
  const add = (read: (sum: ShareSums) => number | null) => {
    const amounts = shares.map(read).filter((amount) => amount !== null);
    return amounts.length === 0 ? null : amounts.reduce((sum, amount) => sum + amount, 0);
  };
  return {
    kind: 'share',
    gross_part_cents: add((sum) => sum.gross_part_cents),
    net_part_cents: add((sum) => sum.net_part_cents),
    in_scope: add((sum) => sum.in_scope) ?? 0,
    published: add((sum) => sum.published) ?? 0,
  };
}

const cents = (euros: number | null) => (euros === null ? null : Math.round(euros * 100));
const sumOf = (amounts: readonly (number | null)[]) =>
  amounts.reduce<number | null>(
    (sum, amount) => (amount === null ? sum : (sum ?? 0) + amount),
    null,
  );

describe.each(SELECTIONS)('a filter on %s', (_name, filters, ids, counts) => {
  const { organizations, participations } = counts;

  it('lists its projects', async () => {
    const { projects, total } = await sample.answers.list(filters);
    expect(projects.map(({ id }) => id).toSorted()).toEqual(ids.toSorted());
    expect(total).toBe(ids.length);
  });

  it('counts the same projects and participations in a total', async () => {
    const { groups, total } = await sample.answers.analyze(filters, { group_by: ['country'] });
    expect(total).toMatchObject({ projects: ids.length, organizations, participations });
    expect(total.funding).toMatchObject(sharesOf(counts));
    expect(together(groups.map(({ funding }) => funding))).toEqual(sharesOf(counts));
  });

  it('sums whole grants or shares, by whether it is about participants', async () => {
    const { total } = await sample.answers.analyze(filters);
    const isAboutParticipants = [
      'activity_type',
      'country',
      'organizations',
      'place',
      'role',
      'sme',
    ].some((input) => input in filters);
    const grants = ids.map((id) => GRANTS[id] ?? null);
    expect(total).toMatchObject({ projects: ids.length, organizations, participations });
    expect(total.funding).toMatchObject(
      isAboutParticipants
        ? sharesOf(counts)
        : {
            kind: 'grant',
            grant_cents: sumOf(grants),
            in_scope: ids.length,
            published: grants.filter((grant) => grant !== null).length,
          },
    );
  });

  it('ranks organizations whose figures add up to that total, however they are paged', async () => {
    const limit = 2;
    const pages = [];
    for (let offset = 0; offset < organizations + limit; offset += limit) {
      pages.push(await sample.answers.rank(filters, { limit, offset }));
    }
    const ranked = pages.flatMap((page) => page.organizations);
    expect(pages.map(({ total }) => total)).toEqual(pages.map(() => organizations));
    expect(ranked).toHaveLength(organizations);
    // Participants without a name are organizations of their own, with nothing to name them by.
    const named = ranked.map(({ select }) => select).filter((select) => select !== null);
    expect(ranked.filter(({ select }) => select === null).map(({ name }) => name)).toEqual(
      ranked.filter(({ name }) => name === 'Not available').map(({ name }) => name),
    );
    expect(new Set(named).size).toBe(named.length);
    expect(together(ranked.map(({ funding }) => funding))).toEqual(sharesOf(counts));
    expect(
      new Set(ranked.flatMap(({ project_ids }) => project_ids)).difference(new Set(ids)).size,
    ).toBe(0);
    // No organization of the sample is in a project twice.
    expect(sumOf(ranked.map(({ project_count }) => project_count)) ?? 0).toBe(participations);
  });

  it('hands on the same rows for SQL', async () => {
    const cohort = await sample.answers.resolve(filters);
    const projects = await sample.answers.stagedProjects(cohort);
    const rows = await sample.answers.stagedParticipations(cohort);
    const shares = (basis: string) =>
      sumOf(
        rows
          .filter(({ money_basis }) => money_basis === basis)
          .map(({ eu_contribution_eur }) => cents(eu_contribution_eur)),
      );
    expect(projects.map(({ project_id }) => project_id).toSorted()).toEqual(ids.toSorted());
    expect(projects.map((project) => cents(project.max_eu_contribution_eur))).toEqual(
      projects.map(({ project_id }) => GRANTS[project_id]),
    );
    expect(rows).toHaveLength(participations);
    expect({ gross: shares('gross'), net: shares('net') }).toEqual({
      gross: counts.gross,
      net: counts.net,
    });
    expect(rows.filter(({ money_basis }) => money_basis !== 'not_published')).toHaveLength(
      counts.published,
    );
  });
});
