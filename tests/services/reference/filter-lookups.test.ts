/**
 * @fileoverview Tests for what a typed programme part, funding scheme, field of science, call, place,
 * and grant number stand for in the local copy.
 * @module tests/services/reference/filter-lookups.test
 */

import { describe, expect, it } from 'vitest';
import type { FilterLookups, FilterLookupValue } from '@/services/cohort/types.js';
import { mirrorPaths } from '@/services/mirror/paths.js';
import { PROGRAMME_CODES, type ProgrammeCode } from '@/services/mirror/types.js';
import { loadProgramme } from '../../helpers/cohort-answers.js';
import type { SourceProject } from '../../helpers/cordis-bundle.js';
import { type CordisFile, createCordisFile } from '../../helpers/cordis-file.js';
import { readsOver } from '../../helpers/reads.js';

const part = (code: string, title: string, fundingScheme?: string): Omit<SourceProject, 'id'> => ({
  parts: [[code, title]],
  ...(fundingScheme && { fundingScheme }),
});

const PROJECTS: Partial<Record<ProgrammeCode, Omit<SourceProject, 'id'>[]>> = {
  FP5: [part('FP5-ENERGY', 'Énergy')],
  FP6: [
    part('FP6-MOBILITY', 'Human resources', 'IA-I3'),
    part('FP6-SUSTDEV', 'Transport', 'STREP'),
  ],
  FP7: [
    part('FP7-ENERGY', 'Energy', 'CP-FP'),
    part('FP7-IDEAS-ERC', 'Ideas', 'ERC-SG'),
    part('FP7-PEOPLE', 'People', 'MC-IEF'),
  ],
  H2020: [
    part('H2020-EU.3.3.', 'Secure, clean energy', 'RIA'),
    part('H2020-EU.3.3.1.', 'Reducing consumption', 'IA'),
    part('H2020-EU.1.1.', 'Excellent science', 'ERC-STG'),
    part('H2020-EU.1.3.', 'Skills', 'MSCA-IF-EF-ST'),
    part('H2020-EU.3.4.', 'Transport (rail)', 'Shift2Rail-RIA-LS'),
    part('H2020-Euratom', 'Euratom', 'CSA'),
    part('H2020-Euratom-1.1.', 'Safe operation', 'CSA-LSP'),
  ],
  HORIZON: [
    part('HORIZON.2.5', 'Climate, Energy and Mobility', 'HORIZON-RIA'),
    part('HORIZON.2.5.1', 'Climate science', 'HORIZON-IA'),
    part('HORIZON.2.51', 'Another cluster', 'HORIZON-CSA'),
    part('HORIZON.1.1', 'European Research Council (ERC)', 'HORIZON-ERC-SYG'),
    part('HORIZON.1.2', 'Skills', 'HORIZON-TMA-MSCA-PF-EF'),
    part('EURATOM2027', 'Euratom', 'EURATOM-RIA'),
    part('EURATOM.1.1', 'Safety'),
  ],
};

const NOTHING: FilterLookups = {
  call: null,
  field_of_science: null,
  funding_scheme: null,
  place: null,
  programme_part: null,
  programmes: [...PROGRAMME_CODES],
  projects: null,
};

type LookUp = (values: Partial<FilterLookups>) => Promise<FilterLookupValue>;

/** Lookups over a file with these projects, and with those above when none are given. */
async function lookupsOver(
  projects: Partial<Record<ProgrammeCode, readonly SourceProject[]>> = Object.fromEntries(
    Object.entries(PROJECTS).map(([programme, records]) => [
      programme,
      records.map((record, index) => ({ id: `${programme}-${index}`, ...record })),
    ]),
  ),
): Promise<{ file: CordisFile; lookUp: LookUp }> {
  const file = await createCordisFile();
  for (const [programme, records] of Object.entries(projects)) {
    loadProgramme(file, programme as ProgrammeCode, records);
  }
  const read = readsOver({ ...mirrorPaths(file.directory), cordis: file.path });
  return { file, lookUp: (values) => read('cordis.lookupFilters', { ...NOTHING, ...values }) };
}

it('nothing is looked up for what was not given', async () => {
  const { lookUp } = await lookupsOver();
  expect(await lookUp({})).toEqual({
    call: null,
    field_of_science: null,
    funding_scheme: null,
    place: null,
    programme_part: null,
    projects: null,
    revision: 5,
  });
});

describe('a programme part', () => {
  const CLIMATE = {
    label: 'HORIZON.2.5 (Climate, Energy and Mobility)',
    values: ['HORIZON.2.5', 'HORIZON.2.5.1'],
  };
  const ENERGY = {
    label: 'H2020-EU.3.3. (Secure, clean energy)',
    values: ['H2020-EU.3.3.', 'H2020-EU.3.3.1.'],
  };

  it.each([
    ['its code', 'HORIZON.2.5', CLIMATE],
    ['its code with a final dot that it does not have', 'horizon.2.5.', CLIMATE],
    ['its code without the final dot that it has', 'H2020-EU.3.3', ENERGY],
    ['its code with an en dash, in quotes', '“H2020–EU.3.3.”', ENERGY],
    ['its code and title', 'HORIZON.2.5 (Climate, Energy and Mobility)', CLIMATE],
    ['its title', 'secure clean energy', ENERGY],
    [
      'a title that ends in parentheses',
      'Transport (rail)',
      { label: 'H2020-EU.3.4. (Transport (rail))', values: ['H2020-EU.3.4.'] },
    ],
    [
      'its code and such a title',
      'H2020-EU.3.4. (Transport (rail))',
      { label: 'H2020-EU.3.4. (Transport (rail))', values: ['H2020-EU.3.4.'] },
    ],
    [
      'a level that no project is filed under',
      'HORIZON.2',
      {
        label: 'HORIZON.2 (3 parts below it)',
        values: ['HORIZON.2.5', 'HORIZON.2.5.1', 'HORIZON.2.51'],
      },
    ],
    [
      'such a level with a final dot',
      'H2020-EU.3.',
      {
        label: 'H2020-EU.3 (3 parts below it)',
        values: ['H2020-EU.3.3.', 'H2020-EU.3.3.1.', 'H2020-EU.3.4.'],
      },
    ],
    [
      'a title of two parts',
      'Energy',
      { label: 'FP5-ENERGY, FP7-ENERGY', values: ['FP5-ENERGY', 'FP7-ENERGY'] },
    ],
    [
      'the name of a council',
      'European Research Council',
      {
        label: 'FP7-IDEAS-ERC, H2020-EU.1.1., HORIZON.1.1',
        values: ['FP7-IDEAS-ERC', 'H2020-EU.1.1.', 'HORIZON.1.1'],
      },
    ],
    [
      'a common name without its accents',
      'marie sklodowska-curie actions',
      {
        label: 'FP6-MOBILITY, FP7-PEOPLE, H2020-EU.1.3., HORIZON.1.2',
        values: ['FP6-MOBILITY', 'FP7-PEOPLE', 'H2020-EU.1.3.', 'HORIZON.1.2'],
      },
    ],
    [
      'a common name that is also a title, with the parts below each',
      'Euratom',
      {
        label: 'EURATOM2027, H2020-Euratom',
        values: ['EURATOM2027', 'EURATOM.1.1', 'H2020-Euratom', 'H2020-Euratom-1.1.'],
      },
    ],
  ])('is found by %s', async (_, programme_part, match) => {
    const { lookUp } = await lookupsOver();
    expect((await lookUp({ programme_part })).programme_part).toEqual({ found: true, ...match });
  });

  it('is only looked for in the programmes covered, when one of them has it', async () => {
    const { lookUp } = await lookupsOver();
    const find = async (programme_part: string, ...programmes: ProgrammeCode[]) =>
      (await lookUp({ programme_part, programmes })).programme_part;
    expect(await find('ERC', 'FP6', 'H2020')).toMatchObject({ values: ['H2020-EU.1.1.'] });
    expect(await find('Energy', 'FP7')).toMatchObject({ values: ['FP7-ENERGY'] });
  });

  it('is known in other programmes too, which selects nothing in those covered', async () => {
    const { lookUp } = await lookupsOver();
    const find = async (programme_part: string) =>
      (await lookUp({ programme_part, programmes: ['FP6'] })).programme_part;
    expect(await find('HORIZON.2.5')).toEqual({ found: true, ...CLIMATE });
    expect(await find('Energy')).toMatchObject({
      found: true,
      values: ['FP5-ENERGY', 'FP7-ENERGY'],
    });
  });

  it('is known by a common name when no programme that has it is loaded', async () => {
    const { lookUp } = await lookupsOver({ FP5: [{ id: '1', ...part('FP5-ENERGY', 'Energy') }] });
    expect((await lookUp({ programme_part: 'EIC' })).programme_part).toEqual({
      found: true,
      label: 'HORIZON.3.1',
      values: ['HORIZON.3.1'],
    });
  });

  it('that is unknown is answered with close ones of the programmes covered, as they are accepted', async () => {
    const { lookUp } = await lookupsOver();
    const find = async (programme_part: string, ...programmes: ProgrammeCode[]) =>
      (await lookUp({ programme_part, programmes })).programme_part;
    const close = await find('clean energies and climate', 'H2020', 'HORIZON');
    const suggestions = close?.found === false ? close.suggestions : [];
    expect(suggestions.toSorted()).toEqual([
      'H2020-EU.3.3. (Secure, clean energy)',
      'HORIZON.2.5 (Climate, Energy and Mobility)',
      'HORIZON.2.5.1 (Climate science)',
    ]);
    for (const suggestion of suggestions) {
      expect(await find(suggestion, 'H2020', 'HORIZON')).toMatchObject({ label: suggestion });
    }
    expect(await find('zzzz', 'HORIZON')).toEqual({
      found: false,
      suggestions: ['ERC', 'MSCA', 'EIC', 'Euratom'],
    });
  });

  it.each(['HORIZON', 'H2020', 'Horizon Europe', 'FP7'])(
    'is not %s, which is a whole programme',
    async (programme_part) => {
      const { lookUp } = await lookupsOver();
      expect((await lookUp({ programme_part })).programme_part?.found).toBe(false);
    },
  );

  it.each([
    'HORIZON.1.1 (European Research Council (ERC))',
    ' HORIZON.1.1 (any title) ',
    `HORIZON.1.1${' ('.repeat(50_000)})`,
  ])('is found by a code with a title behind it', async (text) => {
    const { lookUp } = await lookupsOver();
    expect((await lookUp({ programme_part: text })).programme_part).toMatchObject({
      found: true,
      values: ['HORIZON.1.1'],
    });
  });

  it.each([
    '.',
    '-',
    'HORIZON.2.5.1.9',
    'HORIZON.2.'.repeat(2),
    `HORIZON.1.1${' ('.repeat(50_000)}x`,
  ])('is not %.40j', async (text) => {
    const { lookUp } = await lookupsOver();
    expect((await lookUp({ programme_part: text })).programme_part?.found).toBe(false);
  });
});

describe('a funding scheme', () => {
  it.each([
    ['a full code', 'HORIZON-RIA', ['HORIZON-RIA']],
    ['a full code in another case, with a dash', 'shift2rail–ria–ls', ['Shift2Rail-RIA-LS']],
    [
      'a full code that is the end of others',
      'RIA',
      ['EURATOM-RIA', 'HORIZON-RIA', 'RIA', 'Shift2Rail-RIA-LS'],
    ],
    ['a short name, which is not in the middle of others', 'IA', ['HORIZON-IA', 'IA']],
    ['its full name in the plural', 'Innovation Actions', ['HORIZON-IA', 'IA']],
    [
      'its full name with an ampersand',
      'Coordination & Support Action',
      ['CSA', 'CSA-LSP', 'HORIZON-CSA'],
    ],
    ['a short name of another programme', 'STREP', ['CP-FP', 'STREP']],
    ['a word of its codes', 'ERC', ['ERC-SG', 'ERC-STG', 'HORIZON-ERC-SYG']],
    ['a common name', 'Marie Curie', ['HORIZON-TMA-MSCA-PF-EF', 'MC-IEF', 'MSCA-IF-EF-ST']],
    ['words that a code has in a row', 'msca pf', ['HORIZON-TMA-MSCA-PF-EF']],
    ['words that no code ends in', 'MSCA-IF', ['MSCA-IF-EF-ST']],
    ['the last word of a code', 'I3', ['IA-I3']],
  ])('is found by %s', async (_, funding_scheme, values) => {
    const { lookUp } = await lookupsOver();
    expect((await lookUp({ funding_scheme })).funding_scheme).toEqual({
      found: true,
      label: values.join(', '),
      values,
    });
  });

  it('is only looked for in the programmes covered, when one of them has it', async () => {
    const { lookUp } = await lookupsOver();
    const find = async (funding_scheme: string, ...programmes: ProgrammeCode[]) =>
      (await lookUp({ funding_scheme, programmes })).funding_scheme;
    expect(await find('RIA', 'FP7', 'H2020')).toMatchObject({
      values: ['RIA', 'Shift2Rail-RIA-LS'],
    });
    expect(await find('STREP', 'HORIZON')).toMatchObject({
      found: true,
      values: ['CP-FP', 'STREP'],
    });
    expect(await find('SME Instrument', 'H2020')).toEqual({
      found: true,
      label: 'SME-1, SME-2, SME-2b',
      values: ['SME-1', 'SME-2', 'SME-2b'],
    });
  });

  it('that is unknown is answered with close ones, or the usual ones', async () => {
    const { lookUp } = await lookupsOver();
    const find = async (funding_scheme: string) =>
      (await lookUp({ funding_scheme, programmes: ['HORIZON'] })).funding_scheme;
    expect(await find('HORIZON-RIAX')).toMatchObject({
      found: false,
      suggestions: expect.arrayContaining(['HORIZON-RIA']),
    });
    const usual = { found: false, suggestions: ['RIA', 'IA', 'CSA', 'ERC', 'MSCA', 'EIC'] };
    expect(await find('zzzz')).toEqual(usual);
    expect(await find('-')).toEqual(usual);
    expect(await find('HORIZON')).toMatchObject({ found: false });
  });
});

describe('a field of science', () => {
  const FIELDS = {
    HORIZON: [
      {
        id: '1',
        fields: [
          ['/23/53/373', 'natural sciences/chemical sciences/electrochemistry'],
          ['/23/5', 'natural sciences/physical sciences'],
          ['/25/67/429', 'engineering and technology/materials engineering/textiles'],
          ['/29/113/51', 'agricultural sciences/fibre crops/textiles'],
          ['/21/9', 'humanities/histoire des idées'],
        ],
      },
    ],
  } as const;
  const ELECTRO = 'natural sciences/chemical sciences/electrochemistry';
  const TEXTILES = [
    'engineering and technology/materials engineering/textiles',
    'agricultural sciences/fibre crops/textiles',
  ];

  it.each([
    ['its name', 'Electrochemistry', [ELECTRO], [ELECTRO]],
    ['its code', '/23/53/373', [ELECTRO], [ELECTRO]],
    ['its code without the first slash and with a last one', '23/53/373/', [ELECTRO], [ELECTRO]],
    ['its path', 'Natural sciences / chemical sciences / electrochemistry', [ELECTRO], [ELECTRO]],
    [
      'its name without accents',
      'Histoire des idees',
      ['humanities/histoire des idées'],
      ['humanities/histoire des idées'],
    ],
    ['a name that stands at two places', 'textiles', TEXTILES, TEXTILES],
    [
      'the name of a broader one, with all below it',
      'natural sciences',
      ['natural sciences'],
      [
        'natural sciences',
        'natural sciences/physical sciences',
        'natural sciences/chemical sciences',
        ELECTRO,
      ],
    ],
    [
      'a code that others only start with',
      '/23/5',
      ['natural sciences/physical sciences'],
      ['natural sciences/physical sciences'],
    ],
  ])('is found by %s', async (_, field_of_science, named, covered) => {
    const { file, lookUp } = await lookupsOver(FIELDS);
    const { field_of_science: match } = await lookUp({ field_of_science });
    if (!match?.found) throw new Error('The field was not found.');
    expect(match.label.split('; ').toSorted()).toEqual(named.toSorted());
    const paths = match.values.map((id) =>
      file.value('SELECT path FROM field WHERE field_id = ?', id),
    );
    expect(paths.toSorted()).toEqual(covered.toSorted());
  });

  it('that is unknown is answered with those that share a word or look alike, or the broadest', async () => {
    const { lookUp } = await lookupsOver(FIELDS);
    const find = async (field_of_science: string) =>
      (await lookUp({ field_of_science })).field_of_science;
    expect(await find('chemical engineering')).toEqual({
      found: false,
      suggestions: ['materials engineering', 'chemical sciences', 'engineering and technology'],
    });
    expect(await find('electrochemestry')).toEqual({
      found: false,
      suggestions: ['electrochemistry'],
    });
    const broadest = {
      found: false,
      suggestions: [
        'humanities',
        'natural sciences',
        'engineering and technology',
        'agricultural sciences',
      ],
    };
    expect(await find('zzzz')).toEqual(broadest);
    expect(await find('/')).toEqual(broadest);
    expect(await find('/99')).toEqual(broadest);
  });
});

describe('a call', () => {
  const CALLS = {
    FP5: [{ id: '3', masterCall: '1999/C 361/05' }],
    H2020: [{ id: '1', topics: [['LC-BAT-3-2019', 'Strongly improved cells']] }],
    HORIZON: [
      {
        id: '2',
        masterCall: 'HORIZON-CL5-2024-D2-01',
        topics: [['HORIZON-CL5-2024-D2-01-03', 'Battery cells']],
      },
    ],
  } as const;

  it.each([
    ['a topic code', 'HORIZON-CL5-2024-D2-01-03', 'HORIZON-CL5-2024-D2-01-03'],
    ['the start of one, in small letters', 'horizon-cl5-2024', 'HORIZON-CL5-2024'],
    ['the start of one, with an asterisk', 'HORIZON-CL5-2024*', 'HORIZON-CL5-2024'],
    ['a call code with dashes, in quotes', ' “HORIZON–CL5—2024–D2–01” ', 'HORIZON-CL5-2024-D2-01'],
    ['a call code with a slash after it', 'HORIZON-CL5-2024-D2-01/', 'HORIZON-CL5-2024-D2-01'],
    ['one with spaces for its hyphens', 'horizon cl5 2024', 'HORIZON-CL5-2024'],
    ['one that has spaces itself', '1999/c 361', '1999/C 361'],
    [
      'the link to its page',
      'https://ec.europa.eu/info/funding-tenders/opportunities/portal/screen/opportunities/topic-details/horizon-cl5-2024-d2-01-03',
      'HORIZON-CL5-2024-D2-01-03',
    ],
  ])('is a code for %s', async (_, call, prefix) => {
    const { lookUp } = await lookupsOver(CALLS);
    expect((await lookUp({ call })).call).toEqual({ kind: 'code', prefix });
  });

  it.each([
    ['words of a title', 'battery cells', '"battery" AND "cells"'],
    ['the middle of a code', 'CL5-2024', '"CL5-2024"'],
    ['more than any code has', 'HORIZON-CL5-2024-D2-01-031', '"HORIZON-CL5-2024-D2-01-031"'],
  ])('is words for %s', async (_, call, match) => {
    const { lookUp } = await lookupsOver(CALLS);
    expect((await lookUp({ call })).call).toEqual({ kind: 'words', match });
  });

  it('is a code only when a programme covered has one like it', async () => {
    const { lookUp } = await lookupsOver(CALLS);
    const find = async (...programmes: ProgrammeCode[]) =>
      (await lookUp({ call: 'LC-BAT', programmes })).call;
    expect(await find('H2020', 'HORIZON')).toEqual({ kind: 'code', prefix: 'LC-BAT' });
    expect(await find('HORIZON')).toEqual({ kind: 'words', match: '"LC-BAT"' });
  });
});

describe('a place', () => {
  const at = (id: string, country: string, city: string, nutsCode?: string): SourceProject => ({
    id,
    participants: [{ name: `EXAMPLE ${id}`, country, city, ...(nutsCode && { nutsCode }) }],
  });
  const PLACES = {
    H2020: [
      at('1', 'PT', 'Porto', 'PT112'),
      at('2', 'DE', 'Köln', 'DEA23'),
      at('3', 'DE', 'Dea', 'DE212'),
      at('4', 'UK', 'Ely', 'UKH12'),
      at('5', 'EL', 'Athina', 'EL303'),
    ],
  };

  it.each([
    ['a whole region code', 'PT112', 'PT112'],
    ['the start of one, in small letters', 'pt11', 'PT11'],
    ['a shorter start', 'PT1', 'PT1'],
    ['a country', 'PT', 'PT'],
    ['a code of letters only, though a city has that name', 'dea', 'DEA'],
  ])('is a region for %s', async (_, place, prefix) => {
    const { lookUp } = await lookupsOver(PLACES);
    // A region counts when any programme has it, so it does not turn into a city in others.
    expect((await lookUp({ place, programmes: ['HORIZON'] })).place).toEqual({
      kind: 'nuts',
      prefix,
    });
  });

  it.each([
    ['a name', 'PORTO', ['porto']],
    ['a name in the form of a code that no region has', 'Ely', ['ely']],
    ['a region that no participant is in', 'PT20', []],
    ['a code that is too long', 'PT1121', []],
  ])('is a city for %s', async (_, place, city_keys) => {
    const { lookUp } = await lookupsOver(PLACES);
    expect((await lookUp({ place })).place).toEqual({ kind: 'city', city_keys, closest: [] });
  });
});

describe('a city', () => {
  const CITIES = [
    ...Array.from({ length: 3 }, () => 'MÜNCHEN'),
    ...['MUENCHEN', 'Muenchen', 'Munich', 'Garching bei München', 'München 2'],
    ...['KÖLN', 'Koeln', 'COLOGNE'],
    ...['Tübingen', 'TUEBINGEN'],
    ...['BRUXELLES / BRUSSEL', 'Brussels'],
    ...['Saint-Étienne', 'Łódź', 'YORK', 'NEW YORK', 'Caen', 'Can Tho'],
    ...['Leuven', 'LOUVAIN', 'Louvain-la-Neuve', 'Vila Nova de Gaia', 'Aarhus C'],
  ];
  const file = () =>
    lookupsOver({
      H2020: CITIES.map((city, index) => ({
        id: String(index + 1),
        participants: [{ name: `EXAMPLE ${index}`, country: 'DE', city }],
      })),
    });
  const MUNICH = ['munchen', 'muenchen', 'garching bei munchen', 'munchen 2', 'munich'];

  it.each([
    ['its English name', 'Munich', MUNICH],
    ['its own name', 'München', MUNICH],
    ['its own name with the accent as a mark of its own', 'Mu\u0308nchen', MUNICH],
    ['its own name with two letters for one', 'MUENCHEN', MUNICH],
    ['its own name without the accent', 'munchen', MUNICH],
    ['a short name', 'Cologne', ['cologne', 'koeln', 'koln']],
    ['a short name of its own', 'Köln', ['cologne', 'koeln', 'koln']],
    ['a name that has no other', 'Tubingen', ['tubingen', 'tuebingen']],
    ['one of two official names', 'Brussel', ['brussels', 'bruxelles brussel']],
    ['a name with a hyphen', 'Saint–Étienne', ['saint etienne']],
    ['letters without a plain form', 'Łódź', ['lodz']],
    ['plain letters for them', 'Lodz', ['lodz']],
    ['two words of it', 'Vila  Nova', ['vila nova de gaia']],
    ['a letter spelled as two', 'Århus', ['aarhus c']],
    ['a name in its French form', 'Louvain', ['leuven', 'louvain']],
  ])('is found under each of its published names by %s', async (_, place, city_keys) => {
    const { lookUp } = await file();
    expect((await lookUp({ place })).place).toEqual({ kind: 'city', city_keys, closest: [] });
  });

  it.each([
    ['York', ['york']],
    ['New York', ['new york']],
    ['Caen', ['caen']],
    ['Louvain-la-Neuve', ['louvain la neuve']],
  ])('is not another place that holds its name: %s', async (place, city_keys) => {
    const { lookUp } = await file();
    expect((await lookUp({ place })).place).toMatchObject({ city_keys });
  });

  it('that is misspelled comes with the closest names', async () => {
    const { lookUp } = await file();
    expect((await lookUp({ place: 'Tuebinggen' })).place).toEqual({
      kind: 'city',
      city_keys: [],
      closest: ['tuebingen', 'tubingen'],
    });
  });
});

describe('grant numbers', () => {
  const NUMBERS = {
    FP4: [{ id: 'ST2*0480' }, { id: 'INV-CELLS' }],
    FP6: [{ id: '19991' }],
    HORIZON: [{ id: '101000001' }],
  };

  it('are found in every form that they are cited in, each project once', async () => {
    const { file, lookUp } = await lookupsOver(NUMBERS);
    const keyOf = (id: string) => file.value('SELECT pk FROM project WHERE id = ?', id);
    const typed = {
      '101000001': [
        '101000001',
        '10.3030/101000001',
        'https://doi.org/10.3030/101000001',
        'https://cordis.europa.eu/project/id/101000001',
        '“101000001”',
      ],
      '19991': ['19991', '019991', '0019991'],
      'ST2*0480': ['ST2*0480', 'st2*0480'],
      // Four published ones have no digit.
      'INV-CELLS': ['INV-CELLS', 'inv\u2013cells', '10.3030/INV-CELLS'],
    };
    for (const [id, projects] of Object.entries(typed)) {
      expect((await lookUp({ projects })).projects).toEqual({ pks: [keyOf(id)], missing: [] });
    }
  });

  it('that are in no project are given back once, as typed', async () => {
    const { lookUp } = await lookupsOver(NUMBERS);
    const projects = ['999', 'HYBUS', '101000001', '10.3030/999', '999', '101000001x'];
    expect((await lookUp({ projects })).projects).toEqual({
      pks: [expect.any(Number)],
      missing: ['999', 'HYBUS', '10.3030/999', '101000001x'],
    });
  });

  it('are looked for in every programme, and none are found in an empty list', async () => {
    const { lookUp } = await lookupsOver(NUMBERS);
    expect((await lookUp({ projects: ['19991'], programmes: ['HORIZON'] })).projects).toMatchObject(
      {
        pks: [expect.any(Number)],
      },
    );
    expect((await lookUp({ projects: [] })).projects).toEqual({ pks: [], missing: [] });
  });
});
