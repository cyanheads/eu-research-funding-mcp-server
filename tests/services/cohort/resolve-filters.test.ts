/**
 * @fileoverview Tests for the shared filters from what a caller types to codes and records: which
 * programmes are covered and waited for, what each value becomes, what the answer says of it, and
 * how a value that means nothing fails.
 * @module tests/services/cohort/resolve-filters.test
 */

import { JsonRpcErrorCode, type McpError } from '@cyanheads/mcp-ts-core/errors';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZodError } from 'zod';
import { CohortFiltersSchema } from '@/services/cohort/types.js';
import type { ProgrammeCode } from '@/services/mirror/types.js';
import { errorAnswer, organizationRecord } from '../../fixtures/openaire.js';
import { loadProgramme, type TypedFilters } from '../../helpers/cohort-answers.js';
import type { SourceParticipant, SourceProject } from '../../helpers/cordis-bundle.js';
import { organizationsOver } from '../../helpers/fake-openaire.js';
import { callScope } from '../../helpers/live-request.js';
import {
  projectsWith,
  type TypedFiltersOptions,
  type TypedFiltersResolver,
  typedFiltersOver,
} from '../../helpers/typed-filters.js';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-06-15T12:00:00Z') });
});

afterEach(() => {
  vi.useRealTimers();
});

// --- The file ---

const VAT = 'BE0999999999';
const UNI: SourceParticipant = {
  organisationID: '900000001',
  name: 'EXAMPLE UNIVERSITY',
  shortName: 'EXU',
  country: 'BE',
  city: 'Leuven',
  nutsCode: 'BE242',
  vatNumber: 'BE 0999.999.999',
};
const NEW: SourceParticipant = {
  organisationID: '900000002',
  name: 'NEWCOMER LTD',
  country: 'UK',
  city: 'New York',
  nutsCode: 'UKE21',
};
const EARLY_UNI = { name: 'Example University', country: 'BE' };
const STATION = { name: 'FIELD STATION', country: 'NO', city: 'York' };

const FP5: SourceProject[] = [{ id: 'ZZK5-1', participants: [EARLY_UNI, STATION] }];
const FP6: SourceProject[] = [{ id: '6001', participants: [EARLY_UNI], fundingScheme: 'STREP' }];
const FP7: SourceProject[] = [
  {
    id: '700001',
    participants: [UNI],
    fundingScheme: 'CP',
    parts: [['FP7-ENERGY', 'Energy']],
    fields: [['/23/53', 'natural sciences/chemical sciences']],
  },
];
const H2020: SourceProject[] = [
  {
    id: '800001',
    participants: [NEW, UNI],
    fundingScheme: 'RIA',
    parts: [['H2020-EU.3.3.', 'Clean energy']],
    topics: [['LC-BAT-3-2019', 'Better cells']],
  },
];
const HORIZON: SourceProject[] = [
  {
    id: '101000001',
    participants: [NEW],
    fundingScheme: 'HORIZON-RIA',
    parts: [['HORIZON.2.5', 'Climate, Energy and Mobility']],
  },
];

/** The five programmes that the file has. A call that covers all nine names them. */
const EVERYTHING = { HORIZON, H2020, FP7, FP6, FP5 };
const LOADED: ProgrammeCode[] = ['FP5', 'FP6', 'FP7', 'H2020', 'HORIZON'];

const everything = (options?: TypedFiltersOptions) => typedFiltersOver(EVERYTHING, options);

/** What a call fails with. */
async function failureOf(call: Promise<unknown>): Promise<McpError> {
  return call.then(
    (value) => {
      throw new Error(`Expected a rejection, and got ${JSON.stringify(value)}.`);
    },
    (error: McpError) => error,
  );
}

const orgId = ({ file }: TypedFiltersResolver, key: string) =>
  file.value('SELECT org_id FROM org WHERE org_key = ?', key);

// --- Tests ---

describe('filters that are left out', () => {
  it('select everything that is loaded, and only the programmes are said to apply', async () => {
    const resolver = await everything();
    expect(await resolver.resolve({})).toEqual({
      active_on: null,
      applied_filters: { programmes: LOADED },
      call: null,
      end_from: null,
      end_to: null,
      field_ids: null,
      joined_org_ids: [],
      loaded: LOADED.toReversed().map((programme) =>
        expect.objectContaining({ dataset: `projects:${programme}` }),
      ),
      max_grant_cents: null,
      min_grant_cents: null,
      missing_projects: [],
      part_codes: null,
      participant: null,
      partner_of_org_ids: null,
      pending_programmes: [],
      policy_priority: null,
      programmes: LOADED,
      project_pks: null,
      query: null,
      records_without_pic: [],
      revision: 5,
      schemes: null,
      signed_from: null,
      signed_to: null,
      start_from: null,
      start_to: null,
      status: null,
      topic: null,
      unpublished: [],
      used_openaire: false,
      with_countries: [],
      with_org_ids: [],
    });
  });

  it('are those that are blank too, as some clients send them', async () => {
    const resolver = await everything();
    const texts = Object.entries(CohortFiltersSchema.shape)
      .filter(([, schema]) => schema.safeParse('  ').success)
      .map(([input]) => [input, '  ']);
    const lists = ['programmes', 'organizations', 'with_countries', 'with_organizations'];
    expect(texts).toHaveLength(20);
    const blank = Object.fromEntries([...texts, ...lists.map((input) => [input, ['', ' ']])]);
    expect(await resolver.resolve(blank, { partnerOf: ' ' })).toEqual(await resolver.resolve({}));
  });
});

describe('the programmes covered', () => {
  it('are those named, by any name, oldest first', async () => {
    const resolver = await everything();
    const cohort = await resolver.resolve({ programmes: ['Horizon Europe', 'fp7', 'FP9'] });
    expect(cohort.programmes).toEqual(['FP7', 'HORIZON']);
    expect(cohort.applied_filters).toEqual({ programmes: ['FP7', 'HORIZON'] });
    expect(cohort.loaded.map(({ dataset }) => dataset)).toEqual([
      'projects:HORIZON',
      'projects:FP7',
    ]);
  });

  it('are the default ones of a tool, unless programmes or projects are named', async () => {
    const resolver = await everything();
    const options = { defaultProgrammes: ['HORIZON', 'FP7', 'H2020'] as const };
    const covered = async (filters: TypedFilters) =>
      (await resolver.resolve(filters, options)).programmes;
    expect(await covered({})).toEqual(['FP7', 'H2020', 'HORIZON']);
    expect(await covered({ country: 'BE' })).toEqual(['FP7', 'H2020', 'HORIZON']);
    expect(await covered({ programmes: ['FP6'] })).toEqual(['FP6']);
    expect(await covered({ projects: ['6001'] })).toEqual(LOADED);
  });

  it('are the loaded ones of all while others are still to come, which are named', async () => {
    const resolver = await typedFiltersOver({ HORIZON }, { coming: { FP6, FP7, H2020 } });
    const cohort = await resolver.resolve({ country: 'BE' });
    expect(cohort.programmes).toEqual(['HORIZON']);
    expect(cohort.pending_programmes).toEqual(['FP6', 'FP7', 'H2020']);
  });

  it('are waited for when they are named', async () => {
    const resolver = await typedFiltersOver({ HORIZON }, { coming: { FP6, FP7 } });
    const cohort = await resolver.resolve({ programmes: ['HORIZON', 'FP7'] });
    expect(cohort.programmes).toEqual(['FP7', 'HORIZON']);
    expect(cohort.pending_programmes).toEqual([]);
  });
});

describe('a value that no loaded programme has', () => {
  const STILL_TO_COME: [string, TypedFilters][] = [
    ['a programme part', { programme_part: 'H2020-EU.3.3' }],
    ['a funding scheme', { funding_scheme: 'CP' }],
    ['a field of science', { field_of_science: 'Chemical sciences' }],
    ['a grant number', { projects: ['101000001', '700001'] }],
    ['an organization', { organizations: ['900000001'] }],
    ['a partner', { with_organizations: ['Example University [BE]'] }],
  ];

  const openaire = organizationsOver([]);

  it.each(STILL_TO_COME)('is waited for, as for %s', async (_, filters) => {
    const resolver = await typedFiltersOver({ HORIZON }, { coming: { FP7, H2020 }, openaire });
    const cohort = await resolver.resolve(filters);
    expect(cohort.programmes).toEqual(['FP7', 'H2020', 'HORIZON']);
    expect(cohort).toMatchObject({ pending_programmes: [], missing_projects: [] });
  });

  it.each(STILL_TO_COME)(
    'is not said to be unknown while a programme is loading, as for %s',
    async (_, filters) => {
      const resolver = await typedFiltersOver(
        { HORIZON },
        { coming: { FP7: 'unfinished', H2020: 'unfinished' }, openaire },
      );
      expect(await failureOf(resolver.resolve(filters))).toMatchObject({
        code: JsonRpcErrorCode.ServiceUnavailable,
        data: { reason: 'mirror_building' },
      });
    },
  );

  it.each<[string, TypedFilters]>([
    ['a call, which is searched as words', { call: 'LC-BAT' }],
    ['a place, which can be a city', { place: 'BE24' }],
    ['a text that cannot be a grant number', { projects: ['101000001', 'HYBUS'] }],
    ['a name that a programme in reach has', { funding_scheme: 'RIA' }],
    ['a common name of a part, which is known', { programme_part: 'EIC' }],
  ])('is not waited for when it is %s', async (_, filters) => {
    const resolver = await typedFiltersOver({ HORIZON }, { coming: { H2020: 'unfinished' } });
    expect((await resolver.resolve(filters)).pending_programmes).toEqual(['H2020']);
  });

  it('is unknown once every programme covered is loaded', async () => {
    const resolver = await typedFiltersOver({ HORIZON }, { coming: { H2020 } });
    expect(await failureOf(resolver.resolve({ funding_scheme: 'CP-XYZ' }))).toMatchObject({
      data: { reason: 'unknown_code' },
    });
    const other = await typedFiltersOver({ HORIZON }, { coming: { H2020: 'unfinished' } });
    const named = { programmes: ['HORIZON'], funding_scheme: 'CP-XYZ' };
    expect(await failureOf(other.resolve(named))).toMatchObject({
      data: { reason: 'unknown_code' },
    });
  });
});

it('a name that is unclear while programmes are loading fails with them named', async () => {
  const hospital = { organisationID: '900000001', name: 'EXAMPLE UNIVERSITY HOSPITAL' };
  const HORIZON = projectsWith('HORIZON', [hospital, 1]);
  const openaire = organizationsOver([]);
  const filters = { organizations: ['Example University'] };
  const early = await typedFiltersOver({ HORIZON }, { openaire, coming: { H2020: 'unfinished' } });
  const error = await failureOf(early.resolve(filters));
  expect(error).toMatchObject({ data: { reason: 'ambiguous_organization' } });
  expect(error.message).toContain(
    'Still loading: H2020. When none of these is right, repeat the call in a minute.',
  );
  const named = await failureOf(early.resolve({ ...filters, programmes: ['HORIZON'] }));
  expect(named).toMatchObject({ data: { reason: 'ambiguous_organization' } });
  expect(named.message).not.toContain('Still loading');
});

describe('codes and names of a vocabulary', () => {
  it('become the codes to select, and the answer shows which', async () => {
    const resolver = await everything();
    const cohort = await resolver.resolve({
      programme_part: 'h2020-eu.3.3',
      funding_scheme: 'RIA',
      field_of_science: 'CHEMICAL SCIENCES',
      call: 'lc-bat',
    });
    expect(cohort).toMatchObject({
      part_codes: ['H2020-EU.3.3.'],
      schemes: ['HORIZON-RIA', 'RIA'],
      field_ids: [resolver.file.value("SELECT field_id FROM field WHERE code = '/23/53'")],
      call: { kind: 'code', prefix: 'LC-BAT' },
    });
    expect(cohort.applied_filters).toEqual({
      programmes: LOADED,
      programme_part: 'H2020-EU.3.3. (Clean energy)',
      funding_scheme: ['HORIZON-RIA', 'RIA'],
      field_of_science: 'natural sciences/chemical sciences',
      call: 'codes that start with LC-BAT',
    });
  });

  it('of a call that starts no code are words, which the answer repeats', async () => {
    const resolver = await everything();
    const { applied_filters, call } = await resolver.resolve({ call: ' Better cells ' });
    expect(call).toMatchObject({ kind: 'words' });
    expect(applied_filters.call).toBe('topic titles with the words: Better cells');
  });

  it.each([
    [
      'programme_part',
      'Energi',
      'The value of programme_part is unknown in the programmes covered (FP7, HORIZON). Topic programme_parts lists the accepted values. Accepted values include: FP7-ENERGY (Energy).',
      ['FP7-ENERGY (Energy)'],
    ],
    [
      'programme_part',
      'Horizon Europe',
      'The value of programme_part is a whole programme. Pass it in programmes. Topic programme_parts lists the accepted values.',
      [],
    ],
    [
      'funding_scheme',
      'HORIZON-RIAS',
      'The value of funding_scheme is unknown in the programmes covered (FP7, HORIZON). Topic funding_schemes lists the accepted values. Accepted values include: HORIZON-RIA.',
      ['HORIZON-RIA'],
    ],
    [
      'field_of_science',
      'chemistry sciences',
      'The value of field_of_science is unknown in the programmes covered (FP7, HORIZON). Topic fields_of_science lists the accepted values. Accepted values include: chemical sciences; natural sciences.',
      ['chemical sciences', 'natural sciences'],
    ],
  ])('fail as an unknown %s, with close ones', async (parameter, value, message, suggestions) => {
    const resolver = await everything();
    const programmes = ['FP7', 'HORIZON'];
    expect(await failureOf(resolver.resolve({ programmes, [parameter]: value }))).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      message,
      data: { reason: 'unknown_code', parameter, suggestions },
    });
  });

  it('are checked before OpenAIRE is asked about an organization', async () => {
    const resolver = await everything();
    const filters = { funding_scheme: 'XYZ', organizations: ['Unheard Institute'] };
    expect(await failureOf(resolver.resolve(filters))).toMatchObject({
      data: { reason: 'unknown_code', parameter: 'funding_scheme' },
    });
    expect(resolver.asked).toEqual([]);
  });
});

describe('fixed values', () => {
  it.each<[string, TypedFilters, object, object]>([
    ['SIGNED', { status: 'SIGNED' }, { status: 'SIGNED' }, { status: 'signed' }],
    ['Closed', { status: ' Closed ' }, { status: 'CLOSED' }, { status: 'closed' }],
    ['terminated', { status: 'terminated' }, { status: 'TERMINATED' }, { status: 'terminated' }],
    [
      'CLEAN_AIR',
      { policy_priority: 'CLEAN_AIR' },
      { policy_priority: 'clean_air' },
      { policy_priority: 'clean_air' },
    ],
    [
      'thirdparty',
      { role: 'thirdparty' },
      { participant: { role: 'thirdParty' } },
      { role: 'thirdParty' },
    ],
    [
      'Coordinator',
      { role: 'Coordinator' },
      { participant: { role: 'coordinator' } },
      { role: 'coordinator' },
    ],
    [
      'hes',
      { activity_type: 'hes' },
      { participant: { activity_type: 'HES' } },
      { activity_type: 'HES' },
    ],
  ])('are taken in any letter case, as %s', async (_, filters, selected, applied) => {
    const cohort = await (await everything()).resolve(filters);
    expect(cohort).toMatchObject(selected);
    expect(cohort.applied_filters).toMatchObject(applied);
  });

  it.each([
    ['status', 'open'],
    ['role', 'partners'],
    ['activity_type', 'university'],
    ['policy_priority', 'clean air'],
    ['match', 'all'],
  ])('are refused as %s when they are %j', (input, value) => {
    const { error } = CohortFiltersSchema.safeParse({ [input]: value });
    expect((error as ZodError).issues).toMatchObject([{ code: 'invalid_value', path: [input] }]);
  });

  it('are advertised with every value they take', () => {
    const { properties } = CohortFiltersSchema.toJSONSchema({ io: 'input' });
    const valuesOf = (input: string) => {
      const schema = properties?.[input];
      return typeof schema === 'object' ? schema.enum : undefined;
    };
    expect(valuesOf('status')).toEqual(['signed', 'closed', 'terminated']);
    expect(valuesOf('activity_type')).toEqual(['HES', 'REC', 'PRC', 'PUB', 'OTH']);
    expect(valuesOf('role')).toContain('thirdParty');
    expect(valuesOf('policy_priority')).toContain('climate');
  });
});

describe('dates', () => {
  it('are days, or the first and the last day of a year', async () => {
    const resolver = await everything();
    const cohort = await resolver.resolve({
      start_from: '2024',
      start_to: ' 2024 ',
      signed_from: '2024-02-29',
      signed_to: '2024-02-29',
      active_on: '2024-02-29',
    });
    const dates = {
      start_from: '2024-01-01',
      start_to: '2024-12-31',
      signed_from: '2024-02-29',
      signed_to: '2024-02-29',
      active_on: '2024-02-29',
    };
    expect(cohort).toMatchObject(dates);
    expect(cohort.applied_filters).toMatchObject(dates);
  });

  it.each([
    ['a day that does not exist', { start_to: '2023-02-29' }, 'start_to'],
    ['another order of day and month', { signed_from: '31/12/2023' }, 'signed_from'],
    ['a month that does not exist', { start_from: '2024-13' }, 'start_from'],
    ['a month where a day is needed', { active_on: '2024-05' }, 'active_on'],
    ['a year where a day is needed', { active_on: '2024' }, 'active_on'],
    ['a day that does not exist, where one is needed', { active_on: '2025-02-29' }, 'active_on'],
    [
      'a range from its later end',
      { start_from: '2024-05-02', start_to: '2024-05-01' },
      'start_from',
    ],
    [
      'a range of years from the later one',
      { signed_from: '2024', signed_to: '2023' },
      'signed_from',
    ],
  ])('fail for %s, naming the input', async (_, filters, field) => {
    // Before anything is waited for: no programme here is ever loaded.
    const resolver = await typedFiltersOver({}, { coming: { HORIZON: 'unfinished' } });
    expect(await failureOf(resolver.resolve(filters))).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      message: expect.stringContaining(field),
      data: { reason: 'invalid_date', field },
    });
  });
});

describe('sizes of a grant', () => {
  it('are whole cents, and 0 is a size', async () => {
    const cohort = await (await everything()).resolve({
      min_eu_contribution_eur: 0,
      max_eu_contribution_eur: 1_234_567.89,
    });
    expect(cohort).toMatchObject({ min_grant_cents: 0, max_grant_cents: 123_456_789 });
    expect(cohort.applied_filters).toMatchObject({
      min_eu_contribution_eur: '0',
      max_eu_contribution_eur: '1234567.89',
    });
  });
});

describe('a query', () => {
  it('is kept as typed, with where to look for it', async () => {
    const resolver = await everything();
    const query = '“solid state” battery';
    expect((await resolver.resolve({ query })).query).toEqual({ scope: 'focus', text: query });
    const { applied_filters, query: any } = await resolver.resolve({ query, match: 'any' });
    expect(any).toEqual({ scope: 'any', text: query });
    expect(applied_filters).toMatchObject({ query, match: 'any' });
  });

  it.each([
    ['no word', { query: '?!' }, 'empty_query'],
    ['only what to leave out', { query: 'NOT battery' }, 'empty_query'],
    ['more than 500 characters', { query: 'x'.repeat(501) }, 'query_too_long'],
  ])('fails for %s, before anything is waited for', async (_, filters, reason) => {
    const resolver = await typedFiltersOver({}, { coming: { HORIZON: 'unfinished' } });
    expect(await failureOf(resolver.resolve(filters))).toMatchObject({ data: { reason } });
  });

  it.each(['call', 'place'])(
    'that %s stands for needs a letter or a digit too',
    async (parameter) => {
      const resolver = await everything();
      expect(await failureOf(resolver.resolve({ [parameter]: ' – ' }))).toMatchObject({
        message: `${parameter} has no letters or digits.`,
        data: { reason: 'empty_query', parameter },
      });
    },
  );
});

describe('countries', () => {
  it('are codes of the EU however they are written, and each partner once', async () => {
    const cohort = await (await everything()).resolve({
      country: 'Hellas',
      with_countries: ['GB', 'Türkiye', ' ', 'United Kingdom', 'grc'],
    });
    expect(cohort.participant).toMatchObject({ country: 'EL' });
    expect(cohort.with_countries).toEqual(['UK', 'TR', 'EL']);
    expect(cohort.applied_filters).toMatchObject({
      country: 'EL',
      with_countries: ['UK', 'TR', 'EL'],
    });
  });

  it.each([
    [
      { country: 'Germny' },
      'The value of country does not name one country. Topic countries lists them. Accepted values include: Germany.',
      { parameter: 'country', suggestions: ['Germany'] },
    ],
    [
      { with_countries: ['BE', 'St. Martin'] },
      'Value 2 of with_countries does not name one country. Topic countries lists them. Accepted values include: MF; SX.',
      { parameter: 'with_countries', suggestions: ['MF', 'SX'] },
    ],
  ])(
    'fail when they are not one country, before anything is waited for',
    async (filters, message, data) => {
      const resolver = await typedFiltersOver({}, { coming: { HORIZON: 'unfinished' } });
      expect(await failureOf(resolver.resolve(filters))).toMatchObject({
        message,
        data: { reason: 'unknown_code', ...data },
      });
    },
  );
});

describe('a place', () => {
  it.each([
    ['be24', { kind: 'nuts', prefix: 'BE24' }, 'NUTS region BE24'],
    [
      'Louvain',
      { kind: 'city', city_keys: ['leuven'], closest: [] },
      'city Louvain, published as: leuven',
    ],
    [
      'Leuvenn',
      { kind: 'city', city_keys: [], closest: ['leuven'] },
      'city Leuvenn, which no participant is in. Closest names: leuven',
    ],
    ['ITC4', { kind: 'city', city_keys: [], closest: [] }, 'city ITC4, which no participant is in'],
  ])('%s is shown as what it was taken for', async (place, filter, applied) => {
    const cohort = await (await everything()).resolve({ place });
    expect(cohort.participant).toMatchObject({ place: filter });
    expect(cohort.applied_filters.place).toBe(applied);
  });
});

describe('a city', () => {
  const at = (id: string, city: string): SourceProject => ({
    id,
    participants: [{ name: `EXAMPLE ${id}`, country: 'UK', city }],
  });

  it.each([
    // Whole words of a city, so that a part of a longer name finds it.
    ['Newcastle upon', ['5']],
    // `New York` is another place, and has its own name.
    ['York', ['1']],
    ['new york', ['2']],
    ['Yor', []],
    ['York New', []],
    ['Saint–Étienne', ['3', '4']],
    ['etienne', ['3', '4']],
    ['Newcastle-upon-Tyne', ['5']],
    ['Newcastle', ['5']],
  ])('typed as %s selects participants by whole words, in their order', async (place, ids) => {
    const cities = [
      'York',
      'NEW YORK',
      'Saint-Étienne',
      'ST ETIENNE, SAINT ETIENNE',
      'Newcastle upon Tyne',
    ];
    const resolver = await typedFiltersOver({
      FP7: cities.map((city, index) => at(String(index + 1), city)),
    });
    const { projects } = await resolver.reader.read(
      'cordis.searchProjects',
      { cohort: await resolver.resolve({ place }), sort: 'start_date', limit: 10, offset: 0 },
      new AbortController().signal,
    );
    expect(projects.map(({ id }) => id).toSorted()).toEqual(ids);
  });
});

describe('a list of projects', () => {
  it('selects those that the copy has, and says which it has not', async () => {
    const resolver = await everything();
    const cohort = await resolver.resolve({
      projects: ['006001', ' 101000001 ', '101000001', '', '999', '6001', 'HYBUS'],
    });
    expect(cohort.project_pks).toEqual(
      ['6001', '101000001'].map((id) =>
        resolver.file.value('SELECT pk FROM project WHERE id = ?', id),
      ),
    );
    expect(cohort.missing_projects).toEqual(['999', 'HYBUS']);
    expect(cohort.applied_filters.projects).toEqual(['006001', '101000001', '6001']);
  });

  it('selects nothing, never everything, when nothing in it is a number', async () => {
    const resolver = await everything();
    expect(await resolver.resolve({ projects: [' ', ''] })).toMatchObject({
      project_pks: [],
      missing_projects: [],
      applied_filters: { projects: [] },
    });
    expect(await resolver.resolve({ projects: ['999'] })).toMatchObject({
      project_pks: [],
      missing_projects: ['999'],
      applied_filters: { projects: [] },
    });
  });

  it('holds 1 to 500', () => {
    const list = (length: number) => ({
      projects: Array.from({ length }, (_, index) => String(index + 1)),
    });
    expect(CohortFiltersSchema.safeParse(list(500)).success).toBe(true);
    expect(CohortFiltersSchema.safeParse(list(501)).error?.issues).toMatchObject([
      { code: 'too_big', path: ['projects'] },
    ]);
    expect(CohortFiltersSchema.safeParse(list(0)).error?.issues).toMatchObject([
      { code: 'too_small', path: ['projects'] },
    ]);
  });
});

describe('a filter on a value that some programmes do not publish', () => {
  const EARLY_TO_FP6 = ['FP5', 'FP6'];
  it.each<[string, TypedFilters, string, string, string[]]>([
    ['the status', { status: 'signed' }, 'status', 'status', EARLY_TO_FP6],
    [
      'the end of the signature',
      { signed_to: '2024' },
      'signed_to',
      'signature_date',
      ['FP5', 'FP6', 'FP7'],
    ],
    [
      'both ends of the signature',
      { signed_from: '2020', signed_to: '2024' },
      'signed_from',
      'signature_date',
      ['FP5', 'FP6', 'FP7'],
    ],
    [
      'a policy priority',
      { policy_priority: 'ai' },
      'policy_priority',
      'policy_priority',
      ['FP5', 'FP6', 'FP7', 'H2020'],
    ],
    ['a type', { activity_type: 'HES' }, 'activity_type', 'activity_type', EARLY_TO_FP6],
    ['the size, also when it is none', { sme: false }, 'sme', 'sme', ['FP5', 'FP6', 'FP7']],
    ['a region', { place: 'BE2' }, 'place', 'nuts', EARLY_TO_FP6],
    [
      'an organization without early records',
      { organizations: ['900000002'] },
      'organizations',
      'pic',
      EARLY_TO_FP6,
    ],
    [
      'a partner without early records',
      { with_organizations: ['Newcomer Ltd'] },
      'with_organizations',
      'pic',
      EARLY_TO_FP6,
    ],
  ])('names exactly those, for %s', async (_, filters, input, value, programmes) => {
    const resolver = await everything();
    expect((await resolver.resolve(filters)).unpublished).toEqual([{ input, value, programmes }]);
    // Those that are not covered are not named.
    const later = await resolver.resolve({ ...filters, programmes: ['HORIZON'] });
    expect(later.unpublished).toEqual([]);
  });

  it.each<[string, TypedFilters]>([
    ['a city', { place: 'York' }],
    ['a country and a role', { country: 'BE', role: 'coordinator' }],
    ['an organization with early records', { organizations: ['900000001'] }],
    ['one with early records beside one without', { organizations: ['900000002', 'EXU'] }],
    ['a record without a PIC', { organizations: ['FIELD STATION [NO]'] }],
    ['the start', { start_from: '2020' }],
  ])('names none for %s', async (_, filters) => {
    expect((await (await everything()).resolve(filters)).unpublished).toEqual([]);
  });

  it('names those of the organization whose partners are wanted', async () => {
    const resolver = await everything();
    const unpublished = async (partnerOf: string) =>
      (await resolver.resolve({}, { partnerOf })).unpublished;
    expect(await unpublished('900000002')).toEqual([
      { input: 'partner_of', value: 'pic', programmes: EARLY_TO_FP6 },
    ]);
    expect(await unpublished('900000001')).toEqual([]);
  });
});

describe('organizations', () => {
  it('become every record they have, and conditions of one participant', async () => {
    const resolver = await everything();
    const cohort = await resolver.resolve(
      {
        organizations: ['EXU', '900000002', 'Example University [BE]'],
        with_organizations: ['900000001', '900000002'],
        role: 'participant',
        sme: false,
      },
      { partnerOf: 'Example University' },
    );
    const early = orgId(resolver, 'n:example university|BE');
    const [uni, newcomer] = ['900000001', '900000002'].map((pic) => orgId(resolver, pic));
    const byNumber = (ids: readonly unknown[]) => ids.map(Number).toSorted((a, b) => a - b);
    expect(cohort.participant).toEqual({
      activity_type: null,
      country: null,
      org_ids: expect.any(Array),
      place: null,
      role: 'participant',
      sme: false,
    });
    expect(byNumber(cohort.participant?.org_ids ?? [])).toEqual(byNumber([early, uni, newcomer]));
    expect(cohort.with_org_ids.map(byNumber)).toEqual([byNumber([early, uni]), [newcomer]]);
    expect(byNumber(cohort.partner_of_org_ids ?? [])).toEqual(byNumber([early, uni]));
    expect(cohort.joined_org_ids).toEqual([early]);
  });

  it('of a partner alone set no condition on the participants that count', async () => {
    const cohort = await (await everything()).resolve({ with_organizations: ['900000001'] });
    expect(cohort.participant).toBeNull();
    expect(cohort.joined_org_ids).toEqual([]);
  });

  it('are shown with the programmes in which they are matched by name alone', async () => {
    const resolver = await everything();
    const shown = async (...programmes: string[]) =>
      (await resolver.resolve({ programmes, organizations: ['EXU', '900000002'] })).applied_filters
        .organizations;
    const newcomer = '900000002 (NEWCOMER LTD, UK)';
    expect(await shown()).toEqual([
      '900000001 (EXAMPLE UNIVERSITY, BE); in FP5, FP6 matched by this name and country alone',
      newcomer,
    ]);
    expect(await shown('FP6', 'FP7')).toEqual([
      '900000001 (EXAMPLE UNIVERSITY, BE); in FP6 matched by this name and country alone',
      newcomer,
    ]);
    expect(await shown('FP7', 'H2020')).toEqual(['900000001 (EXAMPLE UNIVERSITY, BE)', newcomer]);
  });

  it('are shown under each input that names them', async () => {
    const { applied_filters } = await (await everything()).resolve(
      { programmes: ['H2020'], with_organizations: ['Newcomer Ltd'] },
      { partnerOf: 'exu' },
    );
    expect(applied_filters).toEqual({
      programmes: ['H2020'],
      with_organizations: ['900000002 (NEWCOMER LTD, UK)'],
      partner_of: '900000001 (EXAMPLE UNIVERSITY, BE)',
    });
  });

  it('that are a record without a PIC are said to be, when a bare name led there', async () => {
    const resolver = await everything({ openaire: organizationsOver([]) });
    const loose = await resolver.resolve({ organizations: ['Field Station'] });
    expect(loose).toMatchObject({
      records_without_pic: ['FIELD STATION [NO]'],
      used_openaire: true,
      applied_filters: {
        organizations: [
          'FIELD STATION [NO] (record without a PIC, which holds little after FP6; the main record can have another name, which a search with fewer words finds)',
        ],
      },
    });
    const exact = await resolver.resolve({ organizations: ['Field Station [NO]', 'EXU'] });
    expect(exact).toMatchObject({ records_without_pic: [], used_openaire: false });
    const partner = await resolver.resolve({}, { partnerOf: 'Field Station' });
    expect(partner.records_without_pic).toEqual(['FIELD STATION [NO]']);
  });

  it('are shown with five of those that were left out, and how many more there are', async () => {
    const named = (last: number, projects: number) =>
      [
        { organisationID: `90000001${last}`, name: 'EXAMPLE CENTRE', country: 'FR' },
        projects,
      ] as const;
    const centres = projectsWith(
      'H2020',
      named(0, 80),
      ...[7, 6, 5, 4, 3, 2, 1].map((projects) => named(projects, projects)),
    );
    const resolver = await typedFiltersOver({ H2020: centres });
    const { applied_filters } = await resolver.resolve({ organizations: ['Example Centre'] });
    const leftOut = [7, 6, 5, 4, 3].map(
      (projects) => `90000001${projects} (EXAMPLE CENTRE, FR, ${projects} projects)`,
    );
    expect(applied_filters.organizations).toEqual([
      `900000010 (EXAMPLE CENTRE, FR); not included: ${leftOut.join('; ')}; and 2 more`,
    ]);
  });

  it('are shown without the names that OpenAIRE may have, when it could not be read', async () => {
    const resolver = await everything({
      openaire: () => errorAnswer(500, 'Down', '/graph/v3/organizations'),
    });
    const { applied_filters, used_openaire } = await resolver.resolve({
      programmes: ['FP5'],
      organizations: ['Field Station'],
    });
    expect(used_openaire).toBe(false);
    expect(applied_filters.organizations?.[0]).toMatch(
      /; OpenAIRE could not be read, so records under other names may be missing$/,
    );
  });
});

describe('an organization that is not clear', () => {
  const CENTRES = {
    H2020: projectsWith(
      'H2020',
      [{ organisationID: '900000003', name: 'EXAMPLE CENTRE', country: 'FR' }, 3],
      [{ organisationID: '900000004', name: 'EXAMPLE CENTRE', country: 'IT' }, 1],
      [UNI, 1],
    ),
    FP5: projectsWith('FP5', [{ name: 'EXAMPLE CENTRE' }, 2]),
  };
  const CANDIDATES = [
    {
      select: '900000003',
      pic: '900000003',
      name: 'EXAMPLE CENTRE',
      country: 'FR',
      project_count: 3,
    },
    {
      select: 'EXAMPLE CENTRE [no country]',
      pic: null,
      name: 'EXAMPLE CENTRE',
      country: null,
      project_count: 2,
    },
    {
      select: '900000004',
      pic: '900000004',
      name: 'EXAMPLE CENTRE',
      country: 'IT',
      project_count: 1,
    },
  ];
  const LISTED =
    'Candidates: 900000003 (EXAMPLE CENTRE, FR, 3 projects); EXAMPLE CENTRE [no country] (2 projects); 900000004 (EXAMPLE CENTRE, IT, 1 project).';

  it('fails with those to choose from, by its place in the list', async () => {
    const resolver = await typedFiltersOver(CENTRES, { openaire: organizationsOver([]) });
    const error = await failureOf(
      resolver.resolve({ organizations: ['900000001', ' ', 'Example Centre'] }),
    );
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      message: `Value 2 of organizations does not name one organization for certain. ${LISTED}`,
      data: {
        reason: 'ambiguous_organization',
        parameter: 'organizations',
        candidates: CANDIDATES,
      },
    });
    // Several of them can be passed together there, which the tool's own hint says.
    expect(error.data?.recovery).toBeUndefined();
  });

  it.each<[string, string, TypedFilters, string | undefined]>([
    [
      'with_organizations',
      'Value 1 of with_organizations',
      { with_organizations: ['Example Centre'] },
      undefined,
    ],
    ['partner_of', 'The value of partner_of', {}, 'Example Centre'],
  ])('fails under %s with a hint to choose one', async (parameter, start, filters, partnerOf) => {
    const resolver = await typedFiltersOver(CENTRES, { openaire: organizationsOver([]) });
    const error = await failureOf(resolver.resolve(filters, partnerOf ? { partnerOf } : {}));
    expect(error).toMatchObject({
      message: `${start} does not name one organization for certain. ${LISTED}`,
      data: {
        parameter,
        candidates: CANDIDATES,
        recovery: {
          hint: 'Repeat the call with the select value of the organization you mean.',
        },
      },
    });
  });

  it('is clear with the select value of any of them, or with all of them', async () => {
    const resolver = await typedFiltersOver(CENTRES);
    const selects = CANDIDATES.map(({ select }) => select);
    const { applied_filters, participant } = await resolver.resolve({ organizations: selects });
    expect(participant?.org_ids).toHaveLength(3);
    expect(applied_filters.organizations).toHaveLength(3);
  });
});

describe('an organization that is unknown', () => {
  it.each<[string, TypedFilters, string | undefined]>([
    ['Value 2 of organizations', { organizations: ['900000001', 'Unheard'] }, undefined],
    ['Value 1 of with_organizations', { with_organizations: ['Unheard'] }, undefined],
    ['The value of partner_of', { organizations: ['900000001'] }, 'Unheard'],
  ])('fails as %s', async (start, filters, partnerOf) => {
    const resolver = await everything({ openaire: organizationsOver([]) });
    expect(
      await failureOf(resolver.resolve(filters, partnerOf ? { partnerOf } : {})),
    ).toMatchObject({
      code: JsonRpcErrorCode.NotFound,
      message: `${start} matches no organization in the local copy.`,
      data: { reason: 'unknown_organization', parameter: start.split(' ').at(-1) },
    });
  });

  it('may be known under another name when OpenAIRE could not be read', async () => {
    const resolver = await everything({
      openaire: () => errorAnswer(500, 'Down', '/graph/v3/organizations'),
    });
    expect((await failureOf(resolver.resolve({ organizations: ['Unheard'] }))).message).toBe(
      'Value 1 of organizations matches no organization in the local copy. OpenAIRE could not be read, so names that only it knows were not tried.',
    );
  });
});

describe('a VAT number', () => {
  it.each([VAT, 'be 0999.999.999', 'VAT number BE-0999-999-999'])(
    'finds its organization as %s, and is nowhere in what is resolved',
    async (typed) => {
      const resolver = await everything();
      const cohort = await resolver.resolve(
        { organizations: [typed], with_organizations: [typed] },
        { partnerOf: typed },
      );
      expect(cohort.participant?.org_ids).toContain(orgId(resolver, '900000001'));
      expect(cohort.applied_filters.partner_of).toMatch(/^900000001 \(EXAMPLE UNIVERSITY, BE\)/);
      expect(JSON.stringify(cohort)).not.toMatch(/999[ .-]?999[ .-]?999/);
    },
  );

  it('that is unknown is not asked for elsewhere, and is nowhere in the error', async () => {
    const resolver = await everything();
    for (const filters of [
      { organizations: ['BE 0888.888.888'] },
      { with_organizations: ['0888888888'] },
    ]) {
      const error = await failureOf(resolver.resolve(filters));
      expect(error).toMatchObject({ data: { reason: 'unknown_organization' } });
      expect(`${error.message} ${error.stack} ${JSON.stringify(error)}`).not.toMatch(/888/);
    }
    expect(resolver.asked).toEqual([]);
  });
});

describe('the names of OpenAIRE', () => {
  const known = organizationsOver([
    organizationRecord({ legalName: 'Universiteit Voorbeeld', alternativeNames: [] }),
  ]);

  it('help to tell which organization is meant, which the cohort says', async () => {
    const resolver = await everything({ openaire: known });
    for (const filters of [
      { organizations: ['Universiteit Voorbeeld'] },
      { with_organizations: ['Universiteit Voorbeeld', 'Newcomer Ltd'] },
    ]) {
      expect((await resolver.resolve(filters)).used_openaire).toBe(true);
    }
    // Both calls and both inputs need the answer once.
    expect(resolver.asked).toEqual(['Universiteit Voorbeeld']);
  });

  it('are what a ROR ID needs, which fails without them', async () => {
    const resolver = await everything({
      openaire: () => errorAnswer(500, 'Down', '/graph/v3/organizations'),
    });
    expect(await failureOf(resolver.resolve({ organizations: ['0abcdef12'] }))).toMatchObject({
      data: { reason: 'openaire_unavailable' },
    });
  });
});

describe('a copy that is replaced while filters are resolved', () => {
  /** Loads a programme anew after so many of the times that a call was told what is loaded. */
  const replaced = (times: number) => {
    let left = times;
    return everything({
      whenEnsured: (file) => {
        if (left === 0) return;
        left -= 1;
        loadProgramme(file, 'H2020', H2020);
      },
    });
  };
  const filters = { funding_scheme: 'RIA', organizations: ['900000002'] };

  it('is read again, so that all keys belong to one copy', async () => {
    const resolver = await replaced(1);
    const cohort = await resolver.resolve(filters);
    expect(cohort.revision).toBe(6);
    expect(cohort.participant?.org_ids).toEqual([orgId(resolver, '900000002')]);
  });

  it('fails when that happens again', async () => {
    const resolver = await replaced(2);
    expect(await failureOf(resolver.resolve(filters))).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: { reason: 'mirror_building' },
    });
  });

  it('does not matter to filters that need no lookup', async () => {
    const resolver = await replaced(9);
    expect((await resolver.resolve({ country: 'BE' })).revision).toBe(5);
  });
});

it('a call that is cancelled ends with the reason', async () => {
  const resolver = await everything();
  const signal = AbortSignal.abort(new Error('The caller left.'));
  await expect(
    resolver.resolve({ funding_scheme: 'RIA' }, {}, callScope({ signal })),
  ).rejects.toThrow('The caller left.');
});
