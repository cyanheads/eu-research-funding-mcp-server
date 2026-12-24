/**
 * @fileoverview Tests for finding projects by grant number or acronym, however it is typed, and for
 * what a full record holds in each programme.
 * @module tests/services/cordis/project-records.test
 */

import { describe, expect, it } from 'vitest';
import {
  isRunning,
  type ProjectDates,
  type ProjectLookup,
  type ProjectRecord,
} from '@/services/cordis/types.js';
import type { SourceParticipant, SourceProject } from '../../helpers/cordis-bundle.js';
import { cordisOf, type Read, useSampleReads } from '../../helpers/reads.js';

const { read } = useSampleReads();

const lookUp = async (projects: string[], reads: Read = read): Promise<ProjectLookup[]> =>
  (await reads('cordis.getProjects', { projects })).lookups;

/** What a lookup leads to: a grant number, those of the candidates, or nothing. */
const target = (lookup: ProjectLookup): string | string[] | null => {
  if (lookup.outcome === 'found') return lookup.project.id;
  return lookup.outcome === 'ambiguous' ? lookup.candidates.map(({ id }) => id) : null;
};
const found = async (value: string, reads?: Read) => {
  const [lookup] = await lookUp([value], reads);
  expect(lookup?.requested).toBe(value);
  return lookup && target(lookup);
};

async function record(id: string, reads?: Read): Promise<ProjectRecord> {
  const [lookup] = await lookUp([id], reads);
  if (lookup?.outcome !== 'found') throw new Error(`Project ${id} was not found.`);
  return lookup.project;
}

/** A record of a project of its own bundle with these participants. */
const withParticipants = async (participants: SourceParticipant[]) =>
  record(
    '101000001',
    await cordisOf({ projects: { HORIZON: [{ id: '101000001', participants }] } }),
  );

describe('a grant number', () => {
  it.each([
    ['as published', '101000001', '101000001'],
    ['with white space around it', ' 101000001\n', '101000001'],
    ['with zeros in front', '006001', '6001'],
    ['with letters, in lower case', 'zzk5-ct-2001-00001', 'ZZK5-CT-2001-00001'],
    ['with a star in it', 'zz4*0001', 'ZZ4*0001'],
    ['as a grant DOI', '10.3030/101000001', '101000001'],
    ['as the address of a grant DOI', 'https://doi.org/10.3030/101000001', '101000001'],
    ['as the address of its page', 'https://cordis.europa.eu/project/id/800001', '800001'],
    ['as a page below that', 'https://cordis.europa.eu/project/id/6001/reporting', '6001'],
    ['as an address with escapes', 'https://cordis.europa.eu/project/id/ZZ4%2A0001', 'ZZ4*0001'],
  ])('%s finds its project', async (_, value, id) => {
    expect(await found(value)).toBe(id);
  });

  it.each(['101000003', '1010000011', '10100000', '0', '10.3030/101000003'])(
    'that does not exist finds nothing: %s',
    async (value) => {
      expect(await lookUp([value])).toEqual([{ outcome: 'not_found', requested: value }]);
    },
  );

  it.each([
    ['both spellings', ['19991', '019991'], '019991', '019991'],
    ['both spellings', ['19991', '019991'], '19991', '19991'],
    ['both spellings, with one zero more', ['19991', '019991'], '0019991', '19991'],
    ['the short one', ['19991'], '019991', '19991'],
    ['the padded one', ['019991'], '19991', '019991'],
    ['the padded one, with one zero more', ['019991'], '0019991', '019991'],
    ['letters in both cases', ['a1', 'A1'], 'a1', 'a1'],
    ['letters in both cases', ['a1', 'A1'], 'A1', 'A1'],
    ['letters in upper case', ['A1'], 'a1', 'A1'],
  ])(
    'is read as typed first, then without zeros, then padded: with %s stored',
    async (_, ids, value, id) => {
      const reads = await cordisOf({ projects: { FP6: ids.map((stored) => ({ id: stored })) } });
      expect(await found(value, reads)).toBe(id);
      const { projects } = await reads('cordis.identifyProjects', { projects: [value] });
      expect(projects).toEqual([
        { requested: value, project: { id, acronym: null, programme: 'FP6' } },
      ]);
    },
  );

  it.each([
    ['en dashes', 'ZZK5–CT–2001–00001', 'ZZK5-CT-2001-00001'],
    ['hyphens that do not break', 'ZZK5\u2011CT\u20112001\u201100001', 'ZZK5-CT-2001-00001'],
    ['curly quotes', '“101000001”', '101000001'],
  ])('pasted with %s finds its project', async (_, value, id) => {
    expect(await found(value)).toBe(id);
  });

  it('wins over an acronym with the same text', async () => {
    const reads = await cordisOf({
      projects: { H2020: [{ id: '800001', acronym: '800002' }, { id: '800002' }] },
    });
    expect(await found('800002', reads)).toBe('800002');
  });

  it('without a digit finds its project where no acronym is the same', async () => {
    const reads = await cordisOf({
      projects: {
        FP4: [
          { id: 'INVENT-ED', acronym: 'IDEA' },
          { id: 'TWIN', acronym: 'TWIN' },
          { id: '24001', acronym: 'TWIN' },
        ],
      },
    });
    for (const value of ['INVENT-ED', ' invent–ed ', '10.3030/INVENT-ED']) {
      expect(await found(value, reads), value).toBe('INVENT-ED');
      const { projects } = await reads('cordis.identifyProjects', { projects: [value] });
      expect(projects[0]?.project?.id, value).toBe('INVENT-ED');
    }
    expect(await found('TWIN', reads)).toEqual(expect.arrayContaining(['TWIN', '24001']));
    expect(await found('https://cordis.europa.eu/project/id/TWIN', reads)).toBe('TWIN');
  });

  it('identifies a project without its record, and an acronym does not', async () => {
    const { projects, revision } = await read('cordis.identifyProjects', {
      projects: ['006001', 'RECELL', '101000003', '10.3030/800001', '1001'],
    });
    expect(projects).toEqual([
      { requested: '006001', project: { id: '6001', acronym: 'HYBUS', programme: 'FP6' } },
      { requested: 'RECELL', project: null },
      { requested: '101000003', project: null },
      {
        requested: '10.3030/800001',
        project: { id: '800001', acronym: 'RECELL', programme: 'H2020' },
      },
      { requested: '1001', project: { id: '1001', acronym: null, programme: 'FP1' } },
    ]);
    expect(revision).toBe(15);
  });
});

describe('an acronym', () => {
  const named = (...acronyms: string[]) =>
    cordisOf({
      projects: {
        HORIZON: acronyms.map((acronym, index) => ({ id: String(101000001 + index), acronym })),
      },
    });

  it.each(['RECELL', 'recell', ' ReCell '])('finds its project as %j', async (value) => {
    expect(await found(value)).toBe('800001');
  });

  it.each([
    ['AIM²', ['AIM2', 'aim²', 'AIM²']],
    ['AIM2', ['AIM²']],
    ['CO₂-FREE', ['CO2-FREE', 'co2 free', 'CO₂–FREE']],
    ['C2C-NewCap', ['C2C–NewCap', 'C2C\u2011NewCap', 'c2c — newcap', '“C2C-NewCap”']],
    ["L'ÉTÉ", ['L’ÉTÉ', "l'été", 'L’ete', "L'ÉTÉ".normalize('NFD'), 'l ete']],
    ["L'ÉTÉ".normalize('NFD'), ["L'ÉTÉ", 'l’été']],
    ['SMØRE', ['smore', 'Smøre']],
    ['R&D.4U', ['R&D 4U', 'r & d 4u', 'RD4U', 'R and D 4U']],
    ['SCR&TOX', ['SCR-TOX', 'SCRTOX', 'scr and tox']],
    ['Boom and Bust', ['Boom & Bust', 'BoomAndBust']],
    ['NOT "OR" (AND)', ['NOT “OR” (AND)', 'not or and']],
    ['EURO-TIDES', ['EuroTides', 'euro tides', 'Euro–Tides', 'EURO_TIDES']],
    ['SeaStar', ['Sea Star', 'SEA-STAR', 'sea.star']],
  ])('spelled %s finds its project however it is typed', async (acronym, typed) => {
    const reads = await named('OTHER', acronym);
    for (const value of [acronym, ...typed]) {
      expect(await found(value, reads), JSON.stringify(value)).toBe('101000002');
    }
  });

  it.each([
    ['the start of one', 'RECE'],
    ['one with another word after it', 'RECELL 2'],
    ['a word that it lacks', 'SEA CELLS'],
    ['a wildcard', 'RECEL%'],
    ['a prefix search', 'RECEL*'],
    ['punctuation', '"-"'],
    ['no text', ''],
  ])('is not found by %s', async (_, value) => {
    expect(await found(value)).toBeNull();
  });

  it('spelled as typed wins over one that differs in more than letter case', async () => {
    const reads = await named('CO-OP', 'CO OP', 'co-op');
    expect(await found('CO OP', reads)).toBe('101000002');
    expect(await found('Co-Op', reads)).toEqual(['101000003', '101000001']);
    // Nothing is spelled with this dash, so all three are meant.
    expect(await found('CO–OP', reads)).toEqual(['101000003', '101000002', '101000001']);
  });

  it('of the same words wins over one that splits them in another way', async () => {
    const reads = await named('COOP', 'CO-OP');
    expect(await found('co op', reads)).toBe('101000002');
    expect(await found('coop', reads)).toBe('101000001');
    expect(await found('C-OOP', reads)).toEqual(['101000002', '101000001']);
  });

  it('of several projects gives them to choose from, latest first', async () => {
    const started = (id: string, startDate: string): SourceProject => ({
      id,
      startDate,
      acronym: 'TWIN',
      title: `Twins ${id}`,
    });
    const reads = await cordisOf({
      projects: {
        HORIZON: [started('101000001', '2022-01-01'), started('101000002', '2024-01-01')],
        FP7: [started('700001', '2012-05-01'), started('700002', '')],
        FP6: [started('6001', '2012-05-01')],
      },
    });
    const candidate = (id: string, programme: string, start_year: number | null) => ({
      id,
      programme,
      start_year,
      acronym: 'TWIN',
      title: `Twins ${id}`,
    });
    expect(await lookUp(['twin'], reads)).toEqual([
      {
        requested: 'twin',
        outcome: 'ambiguous',
        candidates: [
          candidate('101000002', 'HORIZON', 2024),
          candidate('101000001', 'HORIZON', 2022),
          candidate('700001', 'FP7', 2012),
          candidate('6001', 'FP6', 2012),
          candidate('700002', 'FP7', null),
        ],
      },
    ]);
  });

  it.each(['MANY', 'M–A–N–Y'])('gives 20 candidates at most, for %s', async (value) => {
    const reads = await cordisOf({
      projects: {
        HORIZON: Array.from({ length: 23 }, (_, index) => ({
          id: String(101000001 + index),
          acronym: value === 'MANY' ? value : 'M-A-N-Y',
          startDate: `2022-01-${String(index + 1).padStart(2, '0')}`,
        })),
      },
    });
    const ids = Array.from({ length: 20 }, (_, index) => String(101000023 - index));
    expect(await found(value, reads)).toEqual(ids);
  });
});

it('answers every value in the order asked, each on its own', async () => {
  const values = ['NOBODY', '800001', 'recell', 'NOBODY', 'HYBUS'];
  const lookups = await lookUp(values);
  expect(lookups.map(({ requested }) => requested)).toEqual(values);
  expect(lookups.map(target)).toEqual([null, '800001', '800001', null, '6001']);
  expect(await lookUp([])).toEqual([]);
});

describe('a record', () => {
  it('has everything that is published', async () => {
    expect(await record('800001')).toEqual({
      id: '800001',
      acronym: 'RECELL',
      title: 'Battery recycling',
      programme: 'H2020',
      programme_part: { code: 'H2020-EU.3.3.', title: 'Secure, clean and efficient energy' },
      programme_parts: [
        { code: 'H2020-EU.3.3.', title: 'Secure, clean and efficient energy', is_main: true },
        { code: 'H2020-EU.2.1.', title: 'Leadership in industrial technologies', is_main: false },
        { code: 'H2020-EU.3.3.1.', title: 'Reducing energy consumption', is_main: false },
      ],
      topic: { code: 'H2020-INV-2019-1', title: 'Invented recycling' },
      topics: [{ code: 'H2020-INV-2019-1', title: 'Invented recycling' }],
      call: 'H2020-INV-2019',
      funding_scheme: 'RIA',
      status: 'CLOSED',
      start_date: '2020-01-01',
      end_date: '2023-12-31',
      termination_date: null,
      signed_date: '2019-12-10',
      never_started: false,
      grant_cents: 400_000_000,
      cost_cents: 460_000_000,
      grant_doi: '10.3030/800001',
      coordinator: {
        name: 'EXAMPLE UNIVERSITY',
        pic: '900000001',
        country: 'BE',
        share_cents: 250_000_000,
      },
      participant_count: 4,
      participants: [
        {
          pic: '900000001',
          name: 'EXAMPLE UNIVERSITY',
          short_name: 'EXU',
          country: 'BE',
          city: 'Antwerpen',
          nuts: 'BE211',
          role: 'coordinator',
          activity_type: 'HES',
          sme: false,
          website: 'https://www.example.org',
          net_cents: 250_000_000,
          gross_cents: 300_000_000,
          cost_cents: 250_000_000,
          ended: false,
        },
        {
          pic: '900000002',
          name: 'SAMPLE INSTITUTE',
          short_name: 'SAM',
          country: 'DE',
          city: 'München',
          nuts: 'DE212',
          role: 'participant',
          activity_type: 'REC',
          sme: false,
          website: null,
          net_cents: 100_000_000,
          gross_cents: 100_000_000,
          cost_cents: 100_000_000,
          ended: false,
        },
        {
          pic: '900000003',
          name: 'INVENTED MOTORS LTD',
          short_name: null,
          country: 'UK',
          city: 'Leeds',
          nuts: 'UKE42',
          role: 'thirdParty',
          activity_type: 'PRC',
          sme: true,
          website: null,
          net_cents: 50_000_000,
          gross_cents: 0,
          cost_cents: null,
          ended: false,
        },
        {
          pic: '900000004',
          name: "Université d'Essai",
          short_name: null,
          country: 'FR',
          city: 'Orléans',
          nuts: 'FRB04',
          role: 'partner',
          activity_type: 'HES',
          sme: false,
          website: null,
          net_cents: 0,
          gross_cents: 0,
          cost_cents: null,
          ended: false,
        },
      ],
      countries: ['BE', 'DE', 'FR', 'UK'],
      fields_of_science: ['electrochemistry', 'recycling'],
      policy_priorities: [],
      keywords: 'lithium, circular economy',
      objective: 'We take used cells apart and sell the "black mass".',
      available: { deliverables: true, report: true },
    });
  });

  it('has nulls and empty lists for what an early project does not publish', async () => {
    const { participants, ...project } = await record('1001');
    expect(project).toEqual({
      id: '1001',
      acronym: null,
      title: 'Early project 1001',
      programme: 'FP1',
      programme_part: { code: 'FP1-ENERGY 3C', title: 'Early research' },
      programme_parts: [{ code: 'FP1-ENERGY 3C', title: 'Early research', is_main: true }],
      topic: null,
      topics: [],
      call: null,
      funding_scheme: null,
      status: null,
      start_date: null,
      end_date: null,
      termination_date: null,
      signed_date: null,
      never_started: false,
      grant_cents: null,
      cost_cents: null,
      grant_doi: null,
      coordinator: { name: 'Example University', pic: null, country: 'BE', share_cents: null },
      participant_count: 1,
      countries: ['BE'],
      fields_of_science: [],
      policy_priorities: [],
      keywords: null,
      objective: null,
      available: { deliverables: false, report: false },
    });
    expect(participants).toEqual([
      {
        pic: null,
        name: 'Example University',
        short_name: null,
        country: 'BE',
        city: 'ANTWERPEN',
        nuts: null,
        role: 'coordinator',
        activity_type: null,
        sme: null,
        website: null,
        net_cents: null,
        gross_cents: null,
        cost_cents: null,
        ended: null,
      },
    ]);
  });

  it.each([
    ['FP5 publishes none', 'ZZK5-CT-2001-00001', [null, null, null], null],
    ['FP6 publishes the gross one', '6001', [null, 60_000_000, null], 60_000_000],
    ['FP6 can leave it blank', '6002', [null, null, null], null],
    ['FP6 can publish a 0 that says nothing', '6003', [null, 0, null], null],
    ['FP7 counts the gross one', '700001', [null, 200_000_000, 300_000_000], 200_000_000],
    ['FP7 can have both', '700002', [50_000_000, 50_000_000, null], 50_000_000],
    ['H2020 counts the net one', '800001', [250_000_000, 300_000_000, 250_000_000], 250_000_000],
    ['HORIZON counts the net one', '101000001', [300_000_025, 300_000_025, null], 300_000_025],
  ])('has the amounts of its coordinator as published: %s', async (_, id, amounts, share) => {
    const { coordinator, participants } = await record(id);
    const [first] = participants;
    expect([first?.net_cents, first?.gross_cents, first?.cost_cents]).toEqual(amounts);
    expect(coordinator?.share_cents).toBe(share);
  });

  it('lists its topics with the first one published in front, and its priorities in one order', async () => {
    const ferry = await record('700001');
    expect(ferry.topics).toEqual([
      { code: 'ENERGY.2', title: 'Fuel cells' },
      { code: 'ENERGY.1', title: 'Hydrogen storage' },
    ]);
    expect(ferry.topic).toEqual({ code: 'ENERGY.2', title: 'Fuel cells' });
    expect((await record('101000001')).policy_priorities).toEqual([
      { priority: 'ai', weight: 0 },
      { priority: 'climate', weight: 100 },
      { priority: 'digital_agenda', weight: 40 },
    ]);
  });

  it('has its own title of a topic whose code stands for several', async () => {
    const topics = await Promise.all(['2001', '2002'].map(async (id) => (await record(id)).topic));
    expect(topics).toEqual([
      { code: '1.1', title: 'Soil science' },
      { code: '1.1', title: 'Marine stocks' },
    ]);
  });

  it('says that a project ended before it began, and gives the master call without a sub-call', async () => {
    expect(await record('800002')).toMatchObject({
      status: 'TERMINATED',
      start_date: '2020-02-01',
      termination_date: '2020-01-15',
      never_started: true,
    });
    expect((await record('101000002')).call).toBe('HORIZON-INV-2022-01');
  });

  it('counts each country once and participants without a name apart', async () => {
    const early = await record('ZZ4*0001');
    expect(early.countries).toEqual(['BE', 'IT']);
    expect(early.participant_count).toBe(3);
    expect(early.participants.map(({ name, pic }) => [name, pic])).toEqual([
      ['Example University', null],
      ['Not available', null],
      ['Not available', null],
    ]);
  });
});

describe('the participants of a record', () => {
  const names = ({ participants }: ProjectRecord) => participants.map(({ name }) => name);

  it('come in the published order, with those that left last', async () => {
    const ferry = await record('700001');
    expect(names(ferry)).toEqual(['EXAMPLE UNIVERSITY', 'SAMPLE INSTITUTE', 'INVENTED MOTORS LTD']);
    expect(ferry.participants.map(({ ended }) => ended)).toEqual([false, false, true]);
  });

  it('come last without a number or with one below 1, however the file lists them', async () => {
    const project = await withParticipants([
      { name: 'NEGATIVE', order: '-1' },
      { name: 'BLANK', order: '' },
      { name: 'TENTH', order: '10' },
      { name: 'ZERO', order: '0' },
      { name: 'SECOND', order: '2' },
      { name: 'FIRST', order: '1' },
    ]);
    expect(names(project).slice(0, 3)).toEqual(['FIRST', 'SECOND', 'TENTH']);
    expect(names(project).slice(3).sort()).toEqual(['BLANK', 'NEGATIVE', 'ZERO']);
  });

  it('can have two coordinators, and the first by order leads', async () => {
    const project = await withParticipants([
      { name: 'LEFT', role: 'coordinator', order: '0', netEcContribution: '1' },
      { name: 'SECOND', role: 'coordinator', order: '2', netEcContribution: '20' },
      { name: 'FIRST', role: 'coordinator', order: '1', netEcContribution: '30', country: 'EL' },
    ]);
    expect(project.coordinator).toEqual({
      name: 'FIRST',
      pic: null,
      country: 'EL',
      share_cents: 3000,
    });
  });

  it('can be without a coordinator', async () => {
    const project = await withParticipants([
      { name: 'ONE', role: 'participant' },
      { name: 'OTHER', role: 'associatedPartner' },
    ]);
    expect(project.coordinator).toBeNull();
    expect(project.participants.map(({ role }) => role)).toEqual([
      'participant',
      'associatedPartner',
    ]);
  });

  it('are counted as organizations, so one with two rows counts once', async () => {
    const project = await withParticipants([
      { organisationID: '900000001', name: 'EXAMPLE UNIVERSITY', country: 'BE' },
      {
        organisationID: '900000001',
        name: 'EXAMPLE UNIVERSITY',
        country: 'BE',
        role: 'thirdParty',
      },
      { organisationID: '900000002', name: 'SAMPLE INSTITUTE', country: '' },
    ]);
    expect(project.participant_count).toBe(2);
    expect(project.participants).toHaveLength(3);
    expect(project.countries).toEqual(['BE']);
  });
});

describe('whether a project runs', () => {
  const dates = (
    start_date: string | null,
    end_date: string | null,
    termination_date: string | null = null,
  ): ProjectDates => ({ start_date, end_date, termination_date });
  const PLANNED = dates('2022-09-01', '2025-08-31');
  const STOPPED = dates('2022-09-01', '2025-08-31', '2024-02-29');

  it.each([
    ['the day before the first', PLANNED, '2022-08-31', false],
    ['the first day', PLANNED, '2022-09-01', true],
    ['the last day', PLANNED, '2025-08-31', true],
    ['the day after the last', PLANNED, '2025-09-01', false],
    ['the day of a termination', STOPPED, '2024-02-29', true],
    ['the day after a termination', STOPPED, '2024-03-01', false],
    [
      'a day past the end but not the termination',
      dates('2022-09-01', '2023-08-31', '2024-02-29'),
      '2023-09-01',
      false,
    ],
    [
      'the day it was terminated before it began',
      dates('2020-02-01', '2022-01-31', '2020-01-15'),
      '2020-02-01',
      false,
    ],
    [
      'a day of one with a termination and no end',
      dates('2022-09-01', null, '2024-02-29'),
      '2024-02-29',
      true,
    ],
    ['a day after that', dates('2022-09-01', null, '2024-02-29'), '2024-03-01', false],
    ['any day without a start', dates(null, '2025-08-31'), '2024-01-01', null],
    ['any day without an end', dates('2022-09-01', null), '2024-01-01', null],
    ['any day without dates', dates(null, null), '2024-01-01', null],
  ])('on %s', (_, project, today, answer) => {
    expect(isRunning(project, today)).toBe(answer);
  });
});

describe('the documents a record points to', () => {
  const available = async (id: string, reads?: Read) => (await record(id, reads)).available;

  it('are known for each kind that the programme publishes', async () => {
    expect(await available('101000001')).toEqual({ deliverables: true, report: true });
    expect(await available('101000002')).toEqual({ deliverables: false, report: false });
    // FP7 publishes no deliverables, and FP5 no documents at all.
    expect(await available('700001')).toEqual({ deliverables: false, report: true });
    expect(await available('700002')).toEqual({ deliverables: false, report: false });
    expect(await available('ZZK5-CT-2001-00001')).toEqual({ deliverables: false, report: false });
  });

  it('are unknown while their dataset is not loaded', async () => {
    const reads = await cordisOf({
      projects: { HORIZON: [{ id: '101000001' }], FP7: [{ id: '700001' }] },
      deliverables: { HORIZON: [{ projectID: '101000001', description: 'A plan' }] },
    });
    expect(await available('101000001', reads)).toEqual({ deliverables: true, report: null });
    expect(await available('700001', reads)).toEqual({ deliverables: false, report: null });
  });
});
