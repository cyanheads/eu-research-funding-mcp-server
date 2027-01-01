/**
 * @fileoverview Tests for the ranking of organizations: its orders, pages, partners of an
 * organization, search by name, and what a row says.
 * @module tests/services/cohort/organization-ranking.test
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { describe, expect, it } from 'vitest';
import { rankOrganizations } from '@/services/cohort/cohort-reads.js';
import type { OrganizationHit, OrganizationSort } from '@/services/cohort/types.js';
import { toNameFtsQuery } from '@/services/text/fts-query.js';
import { answersOf, useSampleAnswers } from '../../helpers/cohort-answers.js';
import type { SourceParticipant, SourceProject } from '../../helpers/cordis-bundle.js';

const sample = useSampleAnswers();

const namesOf = (organizations: readonly OrganizationHit[]) =>
  organizations.map(({ name }) => name);

const [EXU, SAM, INV, ESS, FSN] = [
  'EXAMPLE UNIVERSITY',
  'SAMPLE INSTITUTE',
  'INVENTED MOTORS LTD',
  "Université d'Essai",
  'FIELD STATION NORTH',
];
/** Each participant without a name is an organization of its own. */
const NAMELESS = 'Not available';

describe('the order', () => {
  it.each<[OrganizationSort, (string | undefined)[]]>([
    ['projects', [EXU, SAM, INV, FSN, ESS, NAMELESS, NAMELESS]],
    ['shared_projects', [EXU, SAM, INV, FSN, ESS, NAMELESS, NAMELESS]],
    ['coordinated', [EXU, FSN, INV, SAM, NAMELESS, NAMELESS, ESS]],
    ['eu_contribution', [EXU, SAM, INV, ESS, FSN, NAMELESS, NAMELESS]],
  ])('by %s is descending, with ties by name', async (sort, names) => {
    const { organizations, total } = await sample.answers.rank({}, { sort });
    expect(namesOf(organizations)).toEqual(names);
    expect(total).toBe(7);
  });

  it('goes on from page to page, and ends', async () => {
    const page = async (offset: number) => {
      const { organizations, total } = await sample.answers.rank({}, { limit: 3, offset });
      return { names: namesOf(organizations), total };
    };
    expect(await page(0)).toEqual({ names: [EXU, SAM, INV], total: 7 });
    expect(await page(3)).toEqual({ names: [FSN, ESS, NAMELESS], total: 7 });
    expect(await page(6)).toEqual({ names: [NAMELESS], total: 7 });
    expect(await page(7)).toEqual({ names: [], total: 7 });
  });
});

describe('a row', () => {
  it('has the figures of every record of the organization', async () => {
    const { organizations } = await sample.answers.rank({}, { limit: 1 });
    expect(organizations).toEqual([
      {
        select: '900000001',
        pic: '900000001',
        name: 'EXAMPLE UNIVERSITY',
        short_name: 'EXU',
        country: 'BE',
        activity_type: 'HES',
        project_count: 11,
        coordinated_count: 9,
        coordinated_grants_cents: 1_500_000_050,
        funding: {
          kind: 'share',
          gross_part_cents: 260_000_000,
          net_part_cents: 550_000_025,
          ec_contribution_cents: 860_000_025,
          net_ec_contribution_cents: 550_000_025,
          in_scope: 11,
          published: 4,
        },
        terminated: {
          projects: 0,
          never_started: 0,
          funding: {
            kind: 'share',
            gross_part_cents: null,
            net_part_cents: null,
            ec_contribution_cents: null,
            net_ec_contribution_cents: null,
            in_scope: 0,
            published: 0,
          },
        },
        shared_projects: null,
        project_ids: ['101000001', '800001', '700001', '6001', 'ZZK5-CT-2001-00001'],
      },
    ]);
  });

  it('has no sum of coordinated grants when none is published or none is coordinated', async () => {
    const { organizations } = await sample.answers.rank({ programmes: ['FP2', 'H2020'] });
    const grants = organizations.map((row) => [
      row.name,
      row.coordinated_count,
      row.coordinated_grants_cents,
    ]);
    expect(grants).toEqual([
      [EXU, 2, 400_000_000],
      [INV, 1, 10_000_000],
      [FSN, 1, null],
      [SAM, 0, null],
      [ESS, 0, null],
    ]);
  });

  it('counts only what the filters select', async () => {
    const { organizations } = await sample.answers.rank({
      programmes: ['HORIZON'],
      policy_priority: 'climate',
    });
    expect(organizations.map(({ name, project_ids }) => [name, project_ids])).toEqual([
      [EXU, ['101000001']],
      [INV, ['101000002']],
      [ESS, ['101000001']],
    ]);
  });

  it('is selected by name and country without a PIC, and leads back to the same figures', async () => {
    const { organizations } = await sample.answers.rank({ country: 'NO' });
    const [row] = organizations;
    expect(row).toMatchObject({ select: 'FIELD STATION NORTH [NO]', pic: null, project_count: 2 });
    const again = await sample.answers.rank({ organizations: [row?.select ?? ''] });
    expect(again.organizations).toEqual(organizations);
  });

  it('lists the five newest projects, and those without a start date last', async () => {
    const project = (id: string, startDate = ''): SourceProject => ({ id, startDate });
    const { answers } = await answersOf({
      FP7: [project('1'), project('2', '2009-01-01'), project('3', '2011-01-01')],
      HORIZON: [project('4', '2021-06-01'), project('5'), project('6', '2023-01-01')],
    });
    const { organizations } = await answers.rank({});
    expect(
      organizations.map(({ project_count, project_ids }) => [project_count, project_ids]),
    ).toEqual([[6, ['6', '4', '3', '2', '1']]]);
  });
});

it('ranks an organization that a project lists twice by one project', async () => {
  const participant = (letter: string, role: string): SourceParticipant => ({
    organisationID: letter === 'A' ? '910000001' : '910000002',
    name: `PARTNER ${letter}`,
    country: 'BE',
    role,
  });
  const { answers } = await answersOf({
    H2020: [
      {
        id: '801',
        participants: [participant('B', 'coordinator'), participant('B', 'coordinator')],
      },
      { id: '802', participants: [participant('A', 'coordinator')] },
    ],
  });
  for (const sort of ['projects', 'coordinated'] as const) {
    const { organizations } = await answers.rank({}, { sort });
    const counts = organizations.map((row) => [row.name, row.project_count, row.coordinated_count]);
    expect(counts).toEqual([
      ['PARTNER A', 1, 1],
      ['PARTNER B', 1, 1],
    ]);
  }
});

describe('partners of an organization', () => {
  const partnersOf = (partnerOf: string, filters = {}) =>
    sample.answers.rank(filters, { sort: 'shared_projects' }, { partnerOf });

  it('share its projects under any of its records, and it is not among them', async () => {
    const { organizations, total } = await partnersOf('900000001');
    expect(organizations.map(({ name, shared_projects }) => [name, shared_projects])).toEqual([
      [SAM, 3],
      [FSN, 2],
      [INV, 2],
      [ESS, 2],
      [NAMELESS, 1],
      [NAMELESS, 1],
    ]);
    expect(total).toBe(6);
  });

  it('can be named by the record without a PIC as well', async () => {
    const byRecord = await partnersOf('Example University [BE]');
    expect(byRecord.organizations).toEqual((await partnersOf('900000001')).organizations);
  });

  it('are those that meet a filter on participants, with their own figures', async () => {
    const { coverage, organizations } = await partnersOf('900000001', { country: 'DE' });
    expect(organizations).toHaveLength(1);
    expect(organizations[0]).toMatchObject({
      name: SAM,
      project_count: 3,
      shared_projects: 3,
      project_ids: ['800001', '700001', '6001'],
      funding: { gross_part_cents: 140_000_000, net_part_cents: 100_000_000, in_scope: 3 },
    });
    expect(coverage).toEqual([
      { programme: 'FP6', in_scope: 1, published: 1 },
      { programme: 'FP7', in_scope: 1, published: 1 },
      { programme: 'H2020', in_scope: 1, published: 1 },
    ]);
  });

  it('are none when a filter is about the organization itself', async () => {
    expect(await partnersOf('900000001', { country: 'BE' })).toMatchObject({
      organizations: [],
      total: 0,
      coverage: [],
    });
  });

  it('are named with the others that must be in the project', async () => {
    const { organizations } = await partnersOf('900000003', {
      with_organizations: ['900000004'],
      role: 'participant',
    });
    expect(organizations.map(({ name, shared_projects }) => [name, shared_projects])).toEqual([
      [SAM, 1],
    ]);
  });
});

/** The same handle, which also notes the SQL of every statement that it runs. */
function noting(db: SqliteHandle, ran: string[]): SqliteHandle {
  return {
    close: () => db.close(),
    exec: (sql) => db.exec(sql),
    prepare: <Row>(sql: string) => {
      const statement = db.prepare<Row>(sql);
      const note =
        <Args extends unknown[], T>(run: (...args: Args) => T) =>
        (...args: Args) => {
          ran.push(sql);
          return run(...args);
        };
      return {
        all: note((...params) => statement.all(...params)),
        get: note((...params) => statement.get(...params)),
        run: note((...params) => statement.run(...params)),
      };
    },
    transaction: (work, mode) => db.transaction(work, mode),
  };
}

describe('a search by name', () => {
  it('looks the words up once, however many organizations it lists', async () => {
    const cohort = await sample.answers.resolve({});
    const ran: string[] = [];
    // Two organizations have it, and each is read by itself.
    const { organizations } = rankOrganizations(noting(sample.copy.cordis, ran), {
      cohort,
      limit: 20,
      name: {
        keys: ['north'],
        match: `${toNameFtsQuery('north')} OR ${toNameFtsQuery('example')}`,
      },
      offset: 0,
      sort: 'projects',
    });
    expect(namesOf(organizations)).toEqual([EXU, FSN]);
    expect(ran.filter((sql) => sql.includes('org_fts'))).toHaveLength(1);
  });

  it('leaves no name behind for the next one', async () => {
    const cohort = await sample.answers.resolve({});
    const rank = (word: string | null) =>
      rankOrganizations(sample.copy.cordis, {
        cohort,
        limit: 20,
        name: word === null ? null : { keys: [word], match: toNameFtsQuery(word) },
        offset: 0,
        sort: 'projects',
      });
    expect(namesOf(rank('example').organizations)).toEqual([EXU]);
    expect(namesOf(rank('motors').organizations)).toEqual([INV]);
    expect(rank(null).total).toBe(7);
  });

  it.each([
    ['a word of it', 'example'],
    ['its words in another order', 'University EXAMPLE'],
    ['the short name, which only one record has', 'exu'],
  ])('finds every project of an organization by %s', async (_, name) => {
    const { organizations, total } = await sample.answers.rank({}, { name });
    expect(total).toBe(1);
    expect(organizations[0]).toMatchObject({ name: EXU, project_count: 11, coordinated_count: 9 });
  });

  it.each(['universite d’essai', 'Université d\u0027Essai', 'essai UNIVERSITE'])(
    'finds a name with accents and an apostrophe typed as %j',
    async (name) => {
      expect(namesOf((await sample.answers.rank({}, { name })).organizations)).toEqual([ESS]);
    },
  );

  it('needs every word', async () => {
    expect(await sample.answers.rank({}, { name: 'example motors' })).toMatchObject({
      organizations: [],
      total: 0,
      coverage: [],
    });
  });

  it('takes the other filters as they are', async () => {
    const { organizations } = await sample.answers.rank(
      { programmes: ['H2020', 'HORIZON'], role: 'coordinator' },
      { name: 'example' },
    );
    expect(organizations[0]).toMatchObject({
      name: EXU,
      project_count: 2,
      project_ids: ['101000001', '800001'],
      funding: { net_part_cents: 550_000_025, in_scope: 2 },
    });
  });

  describe('of which one organization has it as its whole name', () => {
    const at = (pic: string, name: string, shortName = ''): SourceParticipant => ({
      organisationID: pic,
      name,
      shortName,
      country: 'SE',
    });
    const [large, whole, short] = [
      at('910000001', 'NORTHERN COLLEGE OF ARTS'),
      at('910000002', 'Northern College'),
      at('910000003', 'NORTHERN COLLEGE HOLDING', 'NORTHERN COLLEGE'),
    ];
    const answers = async () =>
      (
        await answersOf({
          HORIZON: [
            { id: '101', participants: [large, short] },
            { id: '102', participants: [large, whole] },
            { id: '103', participants: [large] },
          ],
        })
      ).answers;

    it.each<OrganizationSort>(['projects', 'coordinated', 'eu_contribution'])(
      'lists that one first, whatever the sort by %s says',
      async (sort) => {
        const { organizations, total } = await (await answers()).rank(
          {},
          { name: 'northern college', sort },
        );
        expect(namesOf(organizations)).toEqual([
          'NORTHERN COLLEGE HOLDING',
          'Northern College',
          'NORTHERN COLLEGE OF ARTS',
        ]);
        expect(total).toBe(3);
      },
    );

    it('keeps that order over pages', async () => {
      const { organizations } = await (await answers()).rank(
        {},
        { name: 'northern college', limit: 1, offset: 2 },
      );
      expect(namesOf(organizations)).toEqual(['NORTHERN COLLEGE OF ARTS']);
    });
  });
});

it('says how many projects are found only through records joined by name', async () => {
  const joined = async (organizations: string[], filters = {}) =>
    (await sample.answers.rank({ organizations, ...filters })).joined_projects;
  expect(await joined(['900000001'])).toBe(8);
  expect(await joined(['900000001', '900000002'])).toBe(9);
  expect(await joined(['900000001'], { programmes: ['FP6', 'FP7'] })).toBe(2);
  expect(await joined(['900000003'])).toBe(0);
  expect(await joined(['FIELD STATION NORTH [NO]'])).toBe(0);
});

it('counts undated projects matching participant, partner_of, and name filters without re-querying org_fts', async () => {
  expect((await sample.answers.rank({})).undated_projects).toBe(0);
  expect((await sample.answers.rank({ start_from: '1900' })).undated_projects).toBe(5);
  expect((await sample.answers.rank({ end_to: '2030' }, { name: 'motors' })).undated_projects).toBe(
    0,
  );
  expect(
    (await sample.answers.rank({ end_to: '2030' }, { name: 'example' })).undated_projects,
  ).toBe(7);
  expect((await sample.answers.rank({ country: 'DE', start_from: '1900' })).undated_projects).toBe(
    1,
  );
  // Under partner_of EXU, only ZZ4*0001 (FP4) lacks start_date and has partners besides EXU.
  expect(
    (await sample.answers.rank({ start_from: '1900' }, {}, { partnerOf: '900000001' }))
      .undated_projects,
  ).toBe(1);
  // With name = 'motors' (INV), INV has no undated projects; with 'example' (EXU), 4 projects lack start_date.
  expect(
    (await sample.answers.rank({ start_from: '1900' }, { name: 'motors' })).undated_projects,
  ).toBe(0);
  const cohort = await sample.answers.resolve({ start_from: '1900' });
  const ran: string[] = [];
  const named = rankOrganizations(noting(sample.copy.cordis, ran), {
    cohort,
    limit: 20,
    name: { keys: ['example'], match: toNameFtsQuery('example') },
    offset: 0,
    sort: 'projects',
  });
  expect(named.undated_projects).toBe(4);
  expect(ran.filter((sql) => sql.includes('org_fts'))).toHaveLength(1);
});
