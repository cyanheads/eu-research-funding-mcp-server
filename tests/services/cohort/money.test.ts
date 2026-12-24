/**
 * @fileoverview Tests for what a sum over a selection is made of: whole grants or shares, gross or
 * net, amounts of 0 and amounts that are not published, terminated projects, and organizations that
 * a project lists twice.
 * @module tests/services/cohort/money.test
 */

import { describe, expect, it } from 'vitest';
import type { GroupKey } from '@/services/cohort/types.js';
import { answersOf, type TypedFilters, useSampleAnswers } from '../../helpers/cohort-answers.js';
import type { SourceParticipant, SourceProject } from '../../helpers/cordis-bundle.js';

const sample = useSampleAnswers();

/** A participant from FP7 on, with a PIC made from its name. */
const partner = (letter: string, more: SourceParticipant = {}): SourceParticipant => ({
  organisationID: String(900_000_000 + letter.charCodeAt(0)),
  name: `PARTNER ${letter}`,
  country: 'BE',
  role: 'participant',
  ...more,
});

const project = (id: string, more: Partial<SourceProject> = {}): SourceProject => ({ id, ...more });

describe('whole grants or shares', () => {
  it.each<[string, TypedFilters, GroupKey[], 'grant' | 'share']>([
    ['no filter and no key', {}, [], 'grant'],
    ['a key about projects', {}, ['programme'], 'grant'],
    ['two keys about projects', {}, ['start_year', 'field_of_science'], 'grant'],
    ['filters on the project', { status: 'closed', query: 'hydrogen' }, [], 'grant'],
    ['countries in the project', { with_countries: ['BE'] }, ['programme'], 'grant'],
    ['organizations in the project', { with_organizations: ['900000001'] }, [], 'grant'],
    ['a key about participants', {}, ['country'], 'share'],
    ['a key of each kind', {}, ['programme', 'role'], 'share'],
    ['the country of the participant', { country: 'BE' }, [], 'share'],
    ['the participant beside others', { sme: false, with_countries: ['BE'] }, [], 'share'],
    ['a key about projects under such a filter', { role: 'coordinator' }, ['programme'], 'share'],
  ])('%s', async (_, filters, group_by, kind) => {
    const { groups, total } = await sample.answers.analyze(filters, { group_by });
    expect(total.funding.kind).toBe(kind);
    expect(total.terminated.funding.kind).toBe(kind);
    expect(new Set(groups.map(({ funding }) => funding.kind))).toEqual(
      new Set(group_by.length > 0 ? [kind] : []),
    );
    expect(total.total_cost === null).toBe(kind === 'share');
  });
});

describe('the measure of a share', () => {
  const EXU = { organizations: ['900000001'] };

  it.each<[string, string[], gross: number | null, net: number | null]>([
    ['gross in FP6 and FP7', ['FP6', 'FP7'], 260_000_000, null],
    ['net from H2020 on', ['H2020', 'HORIZON'], null, 550_000_025],
    ['both when both are in scope', ['FP7', 'H2020'], 200_000_000, 250_000_000],
    ['neither before FP6', ['FP1', 'FP2', 'FP3', 'FP4', 'FP5'], null, null],
  ])('is %s', async (_, programmes, gross, net) => {
    const { total } = await sample.answers.analyze({ ...EXU, programmes });
    expect(total.funding).toMatchObject({ gross_part_cents: gross, net_part_cents: net });
  });

  it('is gross for an FP7 project that also publishes net amounts', async () => {
    const { total } = await sample.answers.analyze({ projects: ['700002'], country: 'DE' });
    expect(total.funding).toEqual({
      kind: 'share',
      gross_part_cents: 50_000_000,
      net_part_cents: null,
      ec_contribution_cents: 50_000_000,
      net_ec_contribution_cents: 50_000_000,
      in_scope: 1,
      published: 1,
    });
  });
});

describe('an amount', () => {
  const PROJECTS = [
    project('101', {
      ecMaxContribution: '1000',
      participants: [
        partner('A', { role: 'coordinator', netEcContribution: '1000', ecContribution: '1000' }),
        partner('B', { country: 'DE', netEcContribution: '0', ecContribution: '0' }),
        partner('C', { country: 'FR' }),
      ],
    }),
  ];

  it('of 0 is published, and a blank one is not', async () => {
    const { answers } = await answersOf({ HORIZON: PROJECTS });
    const { groups } = await answers.analyze({}, { group_by: ['country'] });
    const money = groups.map(({ funding, key }) => [key[0]?.code, funding]);
    const shares = (cents: number | null) => ({
      kind: 'share',
      gross_part_cents: null,
      net_part_cents: cents,
      ec_contribution_cents: cents,
      net_ec_contribution_cents: cents,
      in_scope: 1,
      published: cents === null ? 0 : 1,
    });
    expect(money).toEqual([
      ['BE', shares(100_000)],
      ['DE', shares(0)],
      ['FR', shares(null)],
    ]);
  });

  it('ranks 0 before none', async () => {
    const { answers } = await answersOf({
      HORIZON: [
        project('101', {
          ecMaxContribution: '10',
          participants: [
            partner('A', { role: 'coordinator' }),
            partner('B', { netEcContribution: '0' }),
            partner('C', { netEcContribution: '10' }),
          ],
        }),
      ],
    });
    const { organizations } = await answers.rank({}, { sort: 'eu_contribution' });
    expect(organizations.map(({ name }) => name)).toEqual(['PARTNER C', 'PARTNER B', 'PARTNER A']);
  });

  it('of a grant matches a filter with the same amount, to the cent', async () => {
    const { answers } = await answersOf({
      HORIZON: [
        project('101', { ecMaxContribution: '4.35' }),
        project('102', { ecMaxContribution: '4.34' }),
        project('103', { ecMaxContribution: '4.36' }),
        project('104', { ecMaxContribution: '0' }),
        project('105'),
      ],
    });
    const found = async (filters: TypedFilters) =>
      (await answers.list(filters)).projects.map(({ id }) => id);
    expect(await found({ min_eu_contribution_eur: 4.35, max_eu_contribution_eur: 4.35 })).toEqual([
      '101',
    ]);
    // A grant published as 0 is a grant without an amount.
    expect(await found({ min_eu_contribution_eur: 0 })).toEqual(['101', '102', '103']);
    expect(await found({ max_eu_contribution_eur: 4.35 })).toEqual(['101', '102']);
  });

  it('adds up to whole cents over many rows', async () => {
    const small = Array.from({ length: 3000 }, (_, index) =>
      partner('A', {
        organisationID: String(910_000_000 + index),
        name: `PARTNER ${index}`,
        role: index === 0 ? 'coordinator' : 'participant',
        // In floating-point euros these add up to 600.0000000000172.
        ecContribution: index % 2 === 0 ? '0.1' : '0.3',
        netEcContribution: index % 2 === 0 ? '0.1' : '0.3',
      }),
    );
    const { answers } = await answersOf({
      H2020: [project('801', { ecMaxContribution: '600', participants: small })],
    });
    const { groups, total } = await answers.analyze({}, { group_by: ['country'] });
    expect(total.funding).toMatchObject({
      net_part_cents: 60_000,
      in_scope: 3000,
      published: 3000,
    });
    expect(groups[0]?.funding).toEqual(total.funding);
    expect(total.organizations).toBe(3000);
  });
});

describe('an organization that a project lists twice', () => {
  /** A is coordinator and linked third party of `801`, and the second row of `701` has no PIC. */
  const answers = async () =>
    (
      await answersOf({
        FP7: [
          project('701', {
            ecMaxContribution: '900',
            startDate: '2010-01-01',
            participants: [
              partner('A', { role: 'coordinator', ecContribution: '500' }),
              { name: 'Partner A', country: 'BE', role: 'participant', ecContribution: '300' },
              partner('B', { ecContribution: '100' }),
            ],
          }),
        ],
        H2020: [
          project('801', {
            ecMaxContribution: '1000',
            startDate: '2020-01-01',
            status: 'TERMINATED',
            participants: [
              partner('A', {
                role: 'coordinator',
                ecContribution: '700',
                netEcContribution: '400',
              }),
              partner('A', { role: 'thirdParty', ecContribution: '0', netEcContribution: '300' }),
              partner('A', { country: 'FR', ecContribution: '0', netEcContribution: '50' }),
              partner('B', { ecContribution: '300', netEcContribution: '250' }),
            ],
          }),
        ],
      })
    ).answers;

  it('counts once as an organization and with all of its shares', async () => {
    const { total } = await (await answers()).analyze({ organizations: ['900000065'] });
    expect(total).toMatchObject({ projects: 2, participations: 5, organizations: 1 });
    expect(total.funding).toEqual({
      kind: 'share',
      gross_part_cents: 80_000,
      net_part_cents: 75_000,
      ec_contribution_cents: 150_000,
      net_ec_contribution_cents: 75_000,
      in_scope: 5,
      published: 5,
    });
  });

  it('has each project once in the ranking', async () => {
    const { organizations, total } = await (await answers()).rank({});
    expect(total).toBe(2);
    expect(organizations.map(({ name, project_count }) => [name, project_count])).toEqual([
      ['PARTNER A', 2],
      ['PARTNER B', 2],
    ]);
    expect(organizations[0]).toMatchObject({
      select: '900000065',
      coordinated_count: 2,
      coordinated_grants_cents: 190_000,
      project_ids: ['801', '701'],
      funding: { gross_part_cents: 80_000, net_part_cents: 75_000, in_scope: 5 },
      terminated: { projects: 1, funding: { gross_part_cents: null, net_part_cents: 75_000 } },
    });
  });

  it('is in each group that one of its rows is in', async () => {
    const { groups, total } = await (await answers()).analyze({}, { group_by: ['country'] });
    expect(total).toMatchObject({ projects: 2, participations: 7, organizations: 2 });
    expect(
      groups.map(({ key, organizations, participations, projects }) => [
        key[0]?.code,
        projects,
        participations,
        organizations,
      ]),
    ).toEqual([
      ['BE', 2, 6, 2],
      ['FR', 1, 1, 1],
    ]);
  });

  it('counts only by the rows that meet the filter', async () => {
    const { organizations } = await (await answers()).rank({ role: 'thirdParty' });
    expect(organizations).toHaveLength(1);
    expect(organizations[0]).toMatchObject({
      name: 'PARTNER A',
      project_count: 1,
      coordinated_count: 0,
      coordinated_grants_cents: null,
      funding: { net_part_cents: 30_000, in_scope: 1 },
    });
  });
});

describe('terminated projects', () => {
  it('stay in the total and are counted beside it', async () => {
    const { groups, total } = await sample.answers.analyze({}, { group_by: ['programme'] });
    const quietEngines = {
      projects: 1,
      never_started: 1,
      funding: { kind: 'grant', grant_cents: 10_000_000, in_scope: 1, published: 1 },
    };
    expect(total.terminated).toEqual(quietEngines);
    expect(total.funding).toMatchObject({ grant_cents: 1_790_000_050 });
    const byProgramme = new Map(groups.map(({ key, terminated }) => [key[0]?.code, terminated]));
    expect(byProgramme.get('H2020')).toEqual(quietEngines);
    expect(byProgramme.get('HORIZON')).toEqual({
      projects: 0,
      never_started: 0,
      funding: { kind: 'grant', grant_cents: null, in_scope: 0, published: 0 },
    });
  });

  it('count by their status, with or without a date', async () => {
    const terminated = { status: 'TERMINATED', startDate: '2012-01-01', ecMaxContribution: '10' };
    const { answers } = await answersOf({
      FP7: [
        project('701', terminated),
        project('702', { ...terminated, terminationDate: '2013-01-01' }),
        project('703', { ...terminated, terminationDate: '2012-01-01' }),
        // Left early, which its status does not say.
        project('704', { ...terminated, status: 'CLOSED', terminationDate: '2012-01-01' }),
      ],
    });
    const { total } = await answers.analyze({});
    expect(total).toMatchObject({
      projects: 4,
      funding: { grant_cents: 4000 },
      terminated: { projects: 3, never_started: 1, funding: { grant_cents: 3000 } },
    });
  });

  it('count with the shares of the participants that a filter is about', async () => {
    const { total } = await sample.answers.analyze({ country: 'UK' });
    expect(total).toMatchObject({
      funding: { net_part_cents: 210_000_000, in_scope: 4, published: 3 },
      terminated: { projects: 1, never_started: 1, funding: { net_part_cents: 10_000_000 } },
    });
  });
});

describe('coverage', () => {
  const inWords = (rows: readonly { in_scope: number; programme: string; published: number }[]) =>
    rows.map(({ in_scope, programme, published }) => `${programme} ${published}/${in_scope}`);

  it('counts published grants by programme, oldest first', async () => {
    const { coverage } = await sample.answers.analyze({}, { group_by: ['programme'] });
    expect(inWords(coverage)).toEqual([
      'FP1 0/1',
      'FP2 0/2',
      'FP3 0/1',
      'FP4 0/1',
      'FP5 1/1',
      'FP6 3/3',
      'FP7 2/2',
      'H2020 2/2',
      'HORIZON 2/2',
    ]);
  });

  it('counts published shares by programme when money is split between participants', async () => {
    const shares = [
      'FP1 0/1',
      'FP2 0/3',
      'FP3 0/1',
      'FP4 0/3',
      'FP5 0/2',
      'FP6 2/4',
      'FP7 3/4',
      'H2020 5/5',
      'HORIZON 3/3',
    ];
    const { coverage } = await sample.answers.analyze({}, { group_by: ['country'] });
    expect(inWords(coverage)).toEqual(shares);
    expect(inWords((await sample.answers.rank({}, { limit: 1 })).coverage)).toEqual(shares);
  });

  it('leaves out programmes without anything to count', async () => {
    const { coverage } = await sample.answers.analyze({ country: 'DE', role: 'coordinator' });
    expect(inWords(coverage)).toEqual(['FP6 0/1', 'FP7 1/1']);
  });

  it('is that of the organizations with the name', async () => {
    const { coverage } = await sample.answers.rank({}, { name: 'sample' });
    expect(inWords(coverage)).toEqual(['FP6 1/2', 'FP7 2/2', 'H2020 1/1']);
  });
});
