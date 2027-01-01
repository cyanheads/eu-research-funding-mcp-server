/**
 * @fileoverview Tests for the list of projects: its orders, dates at the edges of a filter, why a
 * project is in it, and what an empty or a narrow result advises.
 * @module tests/services/cohort/project-list.test
 */

import { describe, expect, it } from 'vitest';
import type { CohortFilters, ProjectSort, ResolvedCohort } from '@/services/cohort/types.js';
import { wholeProgrammes } from '../../helpers/cohort.js';
import { answersOf, type TypedFilters, useSampleAnswers } from '../../helpers/cohort-answers.js';
import type { SourceProject } from '../../helpers/cordis-bundle.js';

const sample = useSampleAnswers();

const idsOf = ({ projects }: { projects: readonly { id: string }[] }) =>
  projects.map(({ id }) => id);

describe('the order', () => {
  it('by start is newest first, with projects without a start last', async () => {
    expect(idsOf(await sample.answers.list({}, { sort: 'start_date' }))).toEqual([
      '101000002',
      '101000001',
      '800002',
      '800001',
      '700002',
      '700001',
      '6001',
      'ZZK5-CT-2001-00001',
      '2002',
      '2001',
      '1001',
      'R3001',
      'ZZ4*0001',
      '6002',
      '6003',
    ]);
  });

  it('by grant is largest first, with projects without an amount last', async () => {
    expect(idsOf(await sample.answers.list({}, { sort: 'eu_contribution' }))).toEqual([
      '101000001',
      '800001',
      '700001',
      '6002',
      '101000002',
      '6001',
      // Equal grants are in the order of the start.
      '700002',
      'ZZK5-CT-2001-00001',
      '6003',
      '800002',
      '2002',
      '2001',
      '1001',
      'R3001',
      'ZZ4*0001',
    ]);
  });

  it('by relevance without a query is by start', async () => {
    const [byStart, byRelevance] = [
      await sample.answers.list({}, { sort: 'start_date' }),
      await sample.answers.list({}, { sort: 'relevance' }),
    ];
    expect(byRelevance).toEqual(byStart);
  });

  it.each<ProjectSort>(['start_date', 'eu_contribution', 'relevance'])(
    'by %s goes on from page to page, and ends',
    async (sort) => {
      const filters = { query: 'early OR battery OR hydrogen' };
      const whole = await sample.answers.list(filters, { sort });
      const pages = [];
      for (let offset = 0; offset < whole.total; offset += 4) {
        pages.push(await sample.answers.list(filters, { sort, limit: 4, offset }));
      }
      expect(whole.total).toBe(10);
      expect(pages.map((page) => page.projects.length)).toEqual([4, 4, 2]);
      expect(pages.flatMap(idsOf)).toEqual(idsOf(whole));
      expect(pages.map(({ total }) => total)).toEqual([10, 10, 10]);
      const past = await sample.answers.list(filters, { sort, limit: 4, offset: 10 });
      expect(past).toMatchObject({ projects: [], total: 10, relax: null });
    },
  );
});

describe('relevance', () => {
  const titled = (id: string, title: string, more: Partial<SourceProject> = {}): SourceProject => ({
    id,
    title,
    ...more,
  });

  it.each([
    ['NOT', 'Cells that do NOT leak', ['101', '102']],
    ['OR', 'Wind OR water', ['103', '104', '105']],
    ['OR and NOT', 'Sun OR rain, NOT snow', ['106', '107']],
    ['NOT at its start', 'NOT only batteries', ['108', '109']],
    ['parentheses', 'Ships (small) and boats', ['110']],
  ])('lists a project first whose title has %s and is the query', async (_, query, ids) => {
    const { answers } = await answersOf({
      HORIZON: [
        titled('102', 'Cells that do work'),
        titled('101', 'Cells that do NOT leak'),
        titled('104', 'Water water water'),
        titled('105', 'Wind, wind, wind'),
        titled('103', 'Wind OR water'),
        titled('107', 'Sun sun sun'),
        titled('106', 'Sun OR rain, NOT snow'),
        titled('109', 'Batteries, batteries, batteries'),
        titled('108', 'NOT only batteries'),
        titled('110', 'Ships (small) and boats'),
      ],
    });
    const { projects, total } = await answers.list({ query }, { sort: 'relevance' });
    expect(projects[0]).toMatchObject({ id: ids[0], title: query });
    expect(projects[0]?.matched_in).toContain('title');
    expect(projects.map(({ id }) => id).toSorted()).toEqual(ids);
    expect(total).toBe(ids.length);
  });

  it('lists the project first that has the query as its acronym', async () => {
    const { answers } = await answersOf({
      HORIZON: [
        titled('101', 'Salt, salt, salt', { keywords: 'salt' }),
        titled('102', 'A store for heat', { acronym: 'S.A.L.T.' }),
        titled('103', 'A store for cold', { acronym: 'SALT' }),
      ],
    });
    const { projects } = await answers.list({ query: 'salt' }, { sort: 'relevance' });
    expect(projects.map(({ id }) => id)).toEqual(['103', '101']);
  });

  it('finds a title with curly quotes, accents, and a dash as people paste it', async () => {
    const title = 'Lithium–ion “cells” for the Łódź area';
    const { answers } = await answersOf({
      HORIZON: [titled('101', title), titled('102', 'Lithium-ion cells')],
    });
    for (const query of [title, 'lithium-ion "cells" for the Lodz area', title.normalize('NFD')]) {
      expect(idsOf(await answers.list({ query }))).toEqual(['101']);
    }
  });

  it('weighs a word in the title above one in the objective', async () => {
    const { answers } = await answersOf({
      HORIZON: [
        titled('101', 'Heat', { objective: 'Tides and more tides.' }),
        titled('102', 'Tides'),
      ],
    });
    const { projects } = await answers.list(
      { query: 'tides', match: 'any' },
      { sort: 'relevance' },
    );
    expect(projects.map(({ id, matched_in }) => [id, matched_in])).toEqual([
      ['102', ['title']],
      ['101', ['objective']],
    ]);
  });
});

describe('why a project is in the list', () => {
  it('names the fields that hold the whole query, else those that hold a word of it', async () => {
    const matched = async (query: string, id: string) => {
      const { projects } = await sample.answers.list({ query, match: 'any' });
      return projects.find((project) => project.id === id)?.matched_in;
    };
    expect(await matched('battery recycling', '800001')).toEqual(['title']);
    expect(await matched('recycling', '800001')).toEqual(['title', 'topic', 'field']);
    expect(await matched('recell lithium', '800001')).toEqual(['acronym', 'keywords']);
    expect(await matched('invented blades sensors', '101000002')).toEqual([
      'title',
      'topic',
      'objective',
    ]);
  });

  it('names nothing without a query or a filter on participants', async () => {
    const { projects } = await sample.answers.list({ with_countries: ['FR'] });
    expect(
      projects.map(({ matched_in, matched_participants }) => [matched_in, matched_participants]),
    ).toEqual([
      [[], []],
      [[], []],
    ]);
  });

  it('gives the participations that meet the filter, under the name of the organization', async () => {
    const { projects } = await sample.answers.list({
      organizations: ['900000001', '900000003'],
      programmes: ['FP6', 'FP7', 'H2020'],
      min_eu_contribution_eur: 1_000_000,
      max_eu_contribution_eur: 4_000_000,
    });
    const exu = {
      name: 'EXAMPLE UNIVERSITY',
      pic: '900000001',
      country: 'BE',
      role: 'coordinator',
    };
    const inv = { name: 'INVENTED MOTORS LTD', pic: '900000003', country: 'UK' };
    expect(projects.map(({ id, matched_participants }) => [id, matched_participants])).toEqual([
      [
        '800001',
        [
          { ...exu, share_cents: 250_000_000 },
          { ...inv, role: 'thirdParty', share_cents: 50_000_000 },
        ],
      ],
      [
        '700001',
        [
          { ...exu, share_cents: 200_000_000 },
          { ...inv, role: 'participant', share_cents: null },
        ],
      ],
      ['6001', [{ ...exu, share_cents: 60_000_000 }]],
      ['6002', [{ ...exu, share_cents: null }]],
    ]);
  });

  it('lists a project whose grant number has no digit, and one without participants', async () => {
    const { answers } = await answersOf({
      FP4: [
        { id: 'PROLIB-INVENTED', title: 'Library cards', startDate: '1995-01-01' },
        { id: 'LIB 5', title: 'Library shelves', startDate: '1994-01-01', participants: [] },
      ],
    });
    const { projects, total } = await answers.list({ query: 'library' }, { sort: 'relevance' });
    expect(total).toBe(2);
    expect(
      projects.map(({ coordinator, countries, id, participant_count }) => [
        id,
        participant_count,
        countries,
        coordinator?.name ?? null,
      ]),
    ).toEqual([
      ['PROLIB-INVENTED', 1, ['BE'], 'EXAMPLE UNIVERSITY'],
      ['LIB 5', 0, [], null],
    ]);
    const link = 'https://cordis.europa.eu/project/id/PROLIB-INVENTED';
    expect(idsOf(await answers.list({ projects: [link] }))).toEqual(['PROLIB-INVENTED']);
    expect(idsOf(await answers.list({ country: 'BE' }))).toEqual(['PROLIB-INVENTED']);
  });
});

describe('dates', () => {
  const dated = (id: string, startDate: string, endDate = '', terminationDate = '') => ({
    id,
    startDate,
    endDate,
    terminationDate,
    ecSignatureDate: startDate,
  });
  /** Named after what each is about. */
  const PROJECTS = [
    dated('leap', '2024-02-29', '2025-02-28'),
    dated('left-early', '2023-01-01', '2024-12-31', '2024-06-30'),
    dated('left-late', '2023-01-01', '2024-06-30', '2024-12-31'),
    dated('new-year', '2024-12-31', '2026-12-30'),
    dated('no-dates', ''),
    dated('no-end', '2023-01-01'),
    dated('only-left', '2023-01-01', '', '2024-06-30'),
  ];
  const found = async (filters: TypedFilters) => {
    const { answers } = await answersOf({ HORIZON: PROJECTS });
    return idsOf(await answers.list(filters)).toSorted();
  };
  const SINCE_2023 = ['left-early', 'left-late', 'only-left'];

  it.each<[string, string, string[]]>([
    ['the day before the first', '2022-12-31', []],
    ['the first day', '2023-01-01', SINCE_2023],
    ['the day before 29 February', '2024-02-28', SINCE_2023],
    ['29 February', '2024-02-29', ['leap', ...SINCE_2023]],
    ['the last day, of the end or the termination', '2024-06-30', ['leap', ...SINCE_2023]],
    ['the day after the earlier of the two', '2024-07-01', ['leap']],
    ['the last day of a year', '2024-12-31', ['leap', 'new-year']],
    ['the last day of the last one', '2026-12-30', ['new-year']],
    ['the day after it', '2026-12-31', []],
  ])('active_on %s', async (_, active_on, ids) => {
    expect(await found({ active_on })).toEqual(ids);
  });

  it.each<[TypedFilters, string[]]>([
    [{ start_from: '2024', start_to: '2024' }, ['leap', 'new-year']],
    [{ start_to: '2023' }, ['left-early', 'left-late', 'no-end', 'only-left']],
    [{ start_from: '2024-02-29', start_to: '2024-02-29' }, ['leap']],
    [{ start_from: '2024-03-01' }, ['new-year']],
    [{ start_from: '2025' }, []],
    [{ end_from: '2024-06-30', end_to: '2024-06' }, SINCE_2023],
    [{ end_from: '2024-07' }, ['leap', 'new-year']],
    [{ end_to: '2024-06-29' }, []],
    [{ end_to: '2024', active_on: '2024-06-30' }, SINCE_2023],
    [{ end_to: '2025-02', start_from: '2024', signed_to: '2024-02-29' }, ['leap']],
    [{ signed_from: '2024-02-29', signed_to: '2024-12-30' }, ['leap']],
    [{ signed_to: '2024' }, ['leap', 'left-early', 'left-late', 'new-year', 'no-end', 'only-left']],
  ])('of %j', async (filters, ids) => {
    expect(await found(filters)).toEqual(ids);
  });

  describe('undated_projects count', () => {
    it('uses whichever end is available and checks every known bound before counting', async () => {
      const { answers } = await answersOf({
        HORIZON: [
          dated('only-termination', '', '', '2024-03-01'),
          dated('early', '', '2024-03-01', '2023-12-31'),
          dated('late', '', '2024-04-01'),
          dated('no-end', '2024-01-01'),
          dated('no-dates', ''),
        ],
      });
      const range = { end_from: '2024', end_to: '2024-03' };
      const page = await answers.list(range);
      expect(idsOf(page)).toEqual(['only-termination']);
      expect(page.undated_projects).toBe(2);
      expect((await answers.list({ ...range, active_on: '2024-03-01' })).undated_projects).toBe(3);
      expect((await answers.list({ ...range, active_on: '2024-04-01' })).undated_projects).toBe(0);
      expect((await answers.list({ ...range, signed_from: '2024-02' })).undated_projects).toBe(2);
    });

    it('is 0 when no date filter is active, and counts missing required dates accurately on sample copy', async () => {
      expect((await sample.answers.list({})).undated_projects).toBe(0);
      expect((await sample.answers.list({ start_from: '1900' })).undated_projects).toBe(5);
      expect((await sample.answers.list({ start_to: '2030' })).undated_projects).toBe(5);
      expect((await sample.answers.list({ start_from: '2099' })).undated_projects).toBe(5);
      expect(
        (await sample.answers.list({ programmes: ['HORIZON'], start_from: '2020' }))
          .undated_projects,
      ).toBe(0);
      expect((await sample.answers.list({ active_on: '2020-06-01' })).undated_projects).toBe(8);
      // 2002 (1989) and ZZK5 (2001) fail start_date <= 1988-06-01 so they are not counted.
      expect((await sample.answers.list({ active_on: '1988-06-01' })).undated_projects).toBe(6);
      // FP1-FP7 signature dates are covered by the signature_date notice; all H2020/HORIZON are signed.
      expect((await sample.answers.list({ signed_from: '2015' })).undated_projects).toBe(0);
      expect(
        (await sample.answers.list({ start_from: '1900', signed_from: '2015' })).undated_projects,
      ).toBe(0);
      expect(
        (await sample.answers.list({ country: 'DE', start_from: '1900' })).undated_projects,
      ).toBe(1);
    });

    it('handles active_on boundaries: missing start, missing end/termination, termination without end, and known-bound failures', async () => {
      const { answers } = await answersOf({
        HORIZON: [
          // Matches active_on 2024-06-01 via termination_date without end_date (not undated).
          { id: 'term-ok', startDate: '2023-01-01', terminationDate: '2024-12-31' },
          // Fails active_on 2024-06-01 via termination_date without end_date (not undated).
          { id: 'term-past', startDate: '2023-01-01', terminationDate: '2024-01-01' },
          // Missing end & termination, start <= 2024-06-01 -> counted (1).
          { id: 'no-end-ok', startDate: '2023-01-01' },
          // Missing end & termination, start > 2024-06-01 -> fails known start bound -> NOT counted.
          { id: 'no-end-late', startDate: '2025-01-01' },
          // Missing start, end >= 2024-06-01 -> counted (2).
          { id: 'no-start-ok', endDate: '2025-01-01' },
          // Missing start, end < 2024-06-01 -> fails known end bound -> NOT counted.
          { id: 'no-start-past', endDate: '2023-12-31' },
          // Missing start, end >= active_on but earlier termination < active_on -> fails effective end -> NOT counted.
          { id: 'no-start-term-past', endDate: '2025-12-31', terminationDate: '2024-01-01' },
          // Missing both start and end/termination -> counted ONCE (3).
          { id: 'no-dates' },
        ],
      });
      const active = await answers.list({ active_on: '2024-06-01' });
      expect(idsOf(active)).toEqual(['term-ok']);
      expect(active.undated_projects).toBe(3);

      // Unsatisfiable start_from > active_on cannot match even if undated fields were filled.
      const impossible = await answers.list({
        start_from: '2025-01-01',
        active_on: '2024-06-01',
      });
      expect(impossible.total).toBe(0);
      expect(impossible.undated_projects).toBe(0);
    });

    it('handles combined start_from + signed_from and skips FP1-FP7 under signed filters', async () => {
      const { answers } = await answersOf({
        FP2: [{ id: 'fp2-undated' }, { id: 'fp2-started', startDate: '1988-01-01' }],
        HORIZON: [
          // Satisfies both -> matched, not undated.
          { id: 'both-ok', startDate: '2022-01-01', ecSignatureDate: '2021-06-01' },
          // Missing signed_date, start >= 2020 -> counted (1).
          { id: 'no-signed-ok', startDate: '2022-01-01' },
          // Missing signed_date, start < 2020 -> fails start_from -> NOT counted.
          { id: 'no-signed-early', startDate: '2018-01-01' },
          // Missing start_date, signed >= 2020 -> counted (2).
          { id: 'no-start-ok', ecSignatureDate: '2021-06-01' },
          // Missing start_date, signed < 2020 -> fails signed_from -> NOT counted.
          { id: 'no-start-early', ecSignatureDate: '2019-06-01' },
          // Missing both -> counted ONCE (3).
          { id: 'neither' },
        ],
      });
      const combined = await answers.list({ start_from: '2020', signed_from: '2020' });
      expect(idsOf(combined)).toEqual(['both-ok']);
      expect(combined.undated_projects).toBe(3);

      // FP2 alone under signed_from -> 0 (already covered by signature_date notice).
      const fp2Only = await answers.list({ programmes: ['FP2'], signed_from: '2020' });
      expect(fp2Only.total).toBe(0);
      expect(fp2Only.undated_projects).toBe(0);
    });
  });
});

describe('advice on an empty list', () => {
  const FERRIES = { query: 'ferries' };
  it.each<[TypedFilters, string | null]>([
    [{ ...FERRIES, with_countries: ['FR'] }, 'with_countries'],
    [{ ...FERRIES, with_organizations: ['900000004'] }, 'with_organizations'],
    [{ ...FERRIES, place: 'Orléans' }, 'place'],
    [{ ...FERRIES, country: 'BE', role: 'participant' }, 'role'],
    [{ ...FERRIES, country: 'BE', activity_type: 'REC' }, 'activity_type'],
    [{ ...FERRIES, country: 'FR' }, 'country'],
    [{ ...FERRIES, call: 'HORIZON-INV-2021' }, 'call'],
    [{ ...FERRIES, programmes: ['HORIZON'] }, 'programmes'],
    // Two are to blame, so dropping either gives nothing.
    [{ ...FERRIES, country: 'FR', call: 'HORIZON-INV-2021' }, null],
    // Dropping the country is enough, and dropping the type is not.
    [{ ...FERRIES, country: 'FR', activity_type: 'HES' }, 'country'],
    [{ query: 'zeppelin', country: 'BE' }, null],
    [{ query: 'zeppelin' }, null],
    [{ ...FERRIES, sme: true, start_from: '2020' }, null],
  ])('for %j is to drop %j', async (filters, relax) => {
    const { projects, relax: advised, total } = await sample.answers.list(filters);
    expect({ advised, projects, total }).toEqual({ advised: relax, projects: [], total: 0 });
  });

  it('is not given for a list with projects', async () => {
    const { relax, total } = await sample.answers.list({ query: 'ferries', country: 'BE' });
    expect({ relax, total }).toEqual({ relax: null, total: 1 });
  });

  it.each<TypedFilters>([
    { programmes: ['FP7'], field_of_science: 'recycling' },
    { programmes: ['FP7'], funding_scheme: 'EIC' },
    { programmes: ['FP7'], projects: ['800001'] },
    { programmes: ['FP7'], status: 'signed' },
    { programmes: ['FP7'], organizations: ['900000004'] },
  ])('is to drop the programmes when only they are to blame, as in %j', async (filters) => {
    const { relax, total } = await sample.answers.list(filters);
    expect({ relax, total }).toEqual({ relax: 'programmes', total: 0 });
  });
});

describe('projects that a query also finds in the objective', () => {
  const beyond = async (filters: TypedFilters) => {
    const { objective_only, total } = await sample.answers.list(filters);
    return { objective_only, total };
  };

  it.each<[TypedFilters, { objective_only: number; total: number }]>([
    [{ query: 'batteries' }, { total: 2, objective_only: 1 }],
    [
      { query: 'batteries', programmes: ['H2020'] },
      { total: 1, objective_only: 0 },
    ],
    [
      { query: 'batteries', country: 'UK' },
      { total: 1, objective_only: 1 },
    ],
    [{ query: 'turbines batteries' }, { total: 0, objective_only: 1 }],
    [
      { query: 'batteries', match: 'any' },
      { total: 3, objective_only: 0 },
    ],
    [{ country: 'UK' }, { total: 4, objective_only: 0 }],
    // The objective of one of the two has the excluded word, which takes nothing away from the list.
    [{ query: 'hydrogen NOT cities' }, { total: 2, objective_only: 0 }],
    // Two objectives have the word, and one of those projects is excluded by its title.
    [{ query: 'batteries NOT ships' }, { total: 1, objective_only: 1 }],
  ])('for %j', async (filters, expected) => {
    expect(await beyond(filters)).toEqual(expected);
  });
});

it('says how many projects are found only through records joined by name', async () => {
  const joined = async (filters: TypedFilters) =>
    (await sample.answers.list(filters)).joined_projects;
  expect(await joined({ organizations: ['900000001'] })).toBe(8);
  expect(await joined({ organizations: ['900000001'], role: 'participant' })).toBe(2);
  expect(await joined({ organizations: ['900000001', 'FIELD STATION NORTH [NO]'] })).toBe(6);
  expect(await joined({ with_organizations: ['900000001'] })).toBe(0);
  expect(await joined({})).toBe(0);
});

describe('a cohort', () => {
  const list = async (change: Partial<ResolvedCohort>) => {
    const { revision } = await sample.answers.resolve({});
    const cohort = { ...wholeProgrammes(revision, 'FP7', 'H2020', 'HORIZON'), ...change };
    const page = { limit: 50, offset: 0, sort: 'start_date' as const };
    const { signal } = new AbortController();
    return sample.answers.reader.read('cordis.searchProjects', { cohort, ...page }, signal);
  };

  it('of named projects that are all missing is empty, not everything', async () => {
    expect(await list({ project_pks: [] })).toMatchObject({ projects: [], total: 0, relax: null });
  });

  it('of no programme is empty', async () => {
    expect(await list({ programmes: [] })).toMatchObject({ projects: [], total: 0 });
  });

  it.each<keyof ResolvedCohort>(['part_codes', 'field_ids', 'schemes'])(
    'of an alias without a value in %s is empty',
    async (field) => {
      expect((await list({ [field]: [] })).total).toBe(0);
    },
  );
});

it.each([
  ['York', ['101', '104']],
  ['new york', ['102']],
  ['York New', []],
  ['Yorkton', ['103']],
])('finds the city %j by whole words of its name, in their order', async (place, ids) => {
  const inCity = (id: string, city: string): SourceProject => ({
    id,
    participants: [{ name: 'EXAMPLE UNIVERSITY', country: 'UK', city }],
  });
  const { answers } = await answersOf({
    HORIZON: [
      inCity('101', 'YORK'),
      inCity('102', 'New York (NY)'),
      inCity('103', 'Yorkton'),
      inCity('104', 'Heslington, York'),
    ],
  });
  expect(idsOf(await answers.list({ place })).toSorted()).toEqual(ids);
});

it('has a query scope that reaches the objective only when asked', async () => {
  const totals = await Promise.all(
    (['focus', 'any'] satisfies CohortFilters['match'][]).map(async (match) => {
      const { total } = await sample.answers.list({ query: 'insurance OR blades', match });
      return total;
    }),
  );
  // `insurance` is in a report, which no scope reads.
  expect(totals).toEqual([0, 1]);
});
