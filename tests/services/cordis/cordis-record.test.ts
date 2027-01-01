/**
 * @fileoverview Tests for the mapping of live CORDIS records: what is kept, what is left out, and
 * the rules on money that differ by programme.
 * @module tests/services/cordis/cordis-record.test
 */

import { describe, expect, it } from 'vitest';
import { mapCordisRecord, mapCordisReport } from '@/services/cordis/cordis-record.js';
import type { LiveProject } from '@/services/cordis/types.js';
import {
  article,
  call,
  categories,
  category,
  PRIVATE,
  participant,
  programmePart,
  projectRecord,
  reportRecord,
  result,
  topic,
} from '../../fixtures/cordis.js';

/** The mapped record of a project that a framework programme funds. */
function mapped(record: unknown): LiveProject {
  const live = mapCordisRecord(record);
  if (!live) throw new Error('The record names no framework programme.');
  return live;
}

const HORIZON_PART = programmePart('HORIZON', 'HORIZON.2.5', 'Climate, Energy and Mobility', true);

/** A project of one programme with these participants. */
function projectOf(programme: string, participants: object[], overrides: object = {}) {
  const associations = [...participants, programmePart(programme, `${programme}-PART`, null)];
  return mapped(projectRecord({ ...overrides, relations: { associations } })).project;
}

describe('mapCordisRecord', () => {
  it('preserves replacement characters already in published author names', () => {
    const associations = [
      HORIZON_PART,
      result('publication', { details: '<authors>S. Turt\uFFFD</authors>' }),
    ];
    expect(mapped(projectRecord({ relations: { associations } })).results).toMatchObject([
      { authors: 'S. Turt\uFFFD' },
    ]);
  });
  it('keeps top-level publication and filing fields as strings without nested parties', () => {
    const associations = [
      HORIZON_PART,
      result('publication', {
        id: 'p1',
        title: 'Test',
        identifiers: { doi: '10.5555/pub' },
        details:
          '<authors>Lin &amp; Rao</authors><journalTitle>Energy &#x26; Water</journalTitle><publishedYear>2025</publishedYear>',
        relations: {
          categories: [
            category('collection', 'publication', 'Publication'),
            category('projectPublication', 'JOURNAL', 'Journal'),
          ],
          associations: [result('ipr'), participant()],
        },
      }),
      result('ipr', {
        id: 'i1',
        title: 'A pump',
        details:
          '<iprPrefix>01</iprPrefix><iprNumber>0001</iprNumber><iprDate>2026-04-05</iprDate><iprAwarded />',
        relations: {
          categories: [
            category('collection', 'ipr', 'IPR'),
            category('iprType', 'PATENT', 'Patent'),
          ],
        },
      }),
      result('ipr', { id: 'i2', title: 'A pump', details: '<iprAwarded>FI</iprAwarded>' }),
      result('publication', { id: '', title: null, details: '<authors> </authors>' }),
    ];
    expect(mapped(projectRecord({ relations: { associations } })).results).toEqual([
      {
        collection: 'publication',
        id: 'p1',
        title: 'Test',
        doi: '10.5555/pub',
        type: 'JOURNAL',
        authors: 'Lin & Rao',
        venue: 'Energy & Water',
        year: '2025',
      },
      {
        collection: 'ipr',
        id: 'i1',
        title: 'A pump',
        type: 'PATENT',
        ipr_prefix: '01',
        ipr_number: '0001',
        ipr_date: '2026-04-05',
        ipr_awarded: null,
      },
      {
        collection: 'ipr',
        id: 'i2',
        title: 'A pump',
        type: null,
        ipr_prefix: null,
        ipr_number: null,
        ipr_date: null,
        ipr_awarded: 'FI',
      },
      {
        collection: 'publication',
        id: null,
        title: null,
        type: null,
        doi: null,
        authors: null,
        venue: null,
        year: null,
      },
    ]);
  });

  it.each(['<authors>', '<!DOCTYPE root>', '<!ENTITY custom "text">', 123])(
    'distinguishes unreadable details from an empty collection: %s',
    (details) => {
      const associations = [HORIZON_PART, result('publication', { details }), article('brief')];
      const live = mapped(projectRecord({ relations: { associations } }));
      expect(live.results).toBeNull();
      expect(live.articles).toHaveLength(1);
    },
  );
  it('finds each fact in its place', () => {
    expect(mapped(projectRecord())).toEqual({
      articles: [],
      results: [],
      deliverables: [],
      reportId: null,
      project: {
        acronym: 'INVENT1',
        available: { deliverables: false, report: false },
        call: 'HORIZON-CL5-2021-D2-01',
        coordinator: {
          country: 'BE',
          name: 'EXAMPLE UNIVERSITY',
          pic: '900000001',
          share_cents: 29_925_000,
        },
        cost_cents: 250_000_000,
        countries: ['BE'],
        end_date: '2025-08-31',
        fields_of_science: ['electric energy'],
        funding_scheme: 'HORIZON-RIA',
        grant_cents: 207_378_125,
        grant_doi: '10.3030/101000001',
        id: '101000001',
        keywords: 'invented cells, field tests',
        never_started: false,
        objective: 'We will test invented cells.',
        participant_count: 1,
        participants: [
          {
            activity_type: 'HES',
            city: 'Antwerpen',
            cost_cents: 29_925_000,
            country: 'BE',
            ended: false,
            gross_cents: 29_925_000,
            name: 'EXAMPLE UNIVERSITY',
            net_cents: 29_925_000,
            nuts: 'BE211',
            pic: '900000001',
            role: 'coordinator',
            short_name: 'EXU',
            sme: false,
            website: 'https://www.example.org',
          },
        ],
        policy_priorities: [{ priority: 'climate', weight: 100 }],
        programme: 'HORIZON',
        programme_part: { code: 'HORIZON.2.5', title: 'Climate, Energy and Mobility' },
        programme_parts: [
          { code: 'HORIZON.2.5', title: 'Climate, Energy and Mobility', is_main: true },
        ],
        signed_date: '2022-05-12',
        start_date: '2022-09-01',
        status: 'SIGNED',
        termination_date: null,
        title: 'Invented cells in the field',
        topic: { code: 'HORIZON-CL5-2021-D2-01-11', title: 'Invented cells' },
        topics: [{ code: 'HORIZON-CL5-2021-D2-01-11', title: 'Invented cells' }],
      },
    });
  });

  it('gives null for all that an early project does not publish', () => {
    const { deliverables, project } = mapped({
      contenttype: 'project',
      id: 'ZZ*0001',
      relations: { associations: [programmePart('FP1', 'FP1-INVENTED 1C', null)] },
      title: 'An early invented project',
    });
    expect(deliverables).toEqual([]);
    expect(project).toEqual({
      acronym: null,
      available: { deliverables: false, report: false },
      call: null,
      coordinator: null,
      cost_cents: null,
      countries: [],
      end_date: null,
      fields_of_science: [],
      funding_scheme: null,
      grant_cents: null,
      grant_doi: null,
      id: 'ZZ*0001',
      keywords: null,
      never_started: false,
      objective: null,
      participant_count: 0,
      participants: [],
      policy_priorities: [],
      programme: 'FP1',
      programme_part: { code: 'FP1-INVENTED 1C', title: null },
      programme_parts: [{ code: 'FP1-INVENTED 1C', title: null, is_main: true }],
      signed_date: null,
      start_date: null,
      status: null,
      termination_date: null,
      title: 'An early invented project',
      topic: null,
      topics: [],
    });
  });

  it('gives null for a project of no framework programme', () => {
    const associations = [participant(), programmePart('ECSC', 'ECSC-1', 'Coal and steel')];
    expect(mapCordisRecord(projectRecord({ relations: { associations } }))).toBeNull();
    expect(mapCordisRecord(projectRecord({ relations: { associations: null } }))).toBeNull();
  });

  it.each([
    ['no grant number', { id: null }],
    ['an empty title', { title: '' }],
    ['a list in place of a text', { objective: ['a'] }],
    ['an amount that is no number', { ecMaxContribution: '1.499.241,00' }],
  ])('throws for a record with %s', (_, change) => {
    expect(() => mapCordisRecord(projectRecord(change))).toThrow();
  });

  it.each([null, [], 'text', {}])('throws for %j', (record) => {
    expect(() => mapCordisRecord(record)).toThrow();
  });
});

it('has every value but the objective on one line, and no address with white space inside', () => {
  const broken = 'One\r\r# two\n three';
  const line = 'One # two three';
  const file = {
    associations: [{ contenttype: 'webLink', physUrl: 'https://example.org/a\n# b' }],
  };
  const { deliverables, project } = mapped(
    projectRecord({
      acronym: broken,
      keywords: broken,
      objective: broken,
      title: broken,
      relations: {
        associations: [
          HORIZON_PART,
          participant({
            address: { city: broken, country: 'BE', url: 'https://example.org\n# b' },
            legalName: broken,
            shortName: broken,
          }),
          topic('HORIZON', 'HORIZON-INV\n-1', broken),
          result('deliverable', {
            title: broken,
            relations: { ...file, categories: [category('collection', 'deliverable', 'Result')] },
          }),
        ],
      },
    }),
  );
  expect(project).toMatchObject({
    acronym: line,
    keywords: line,
    objective: broken,
    participants: [{ city: line, name: line, short_name: line, website: null }],
    title: line,
    topic: { code: 'HORIZON-INV -1', title: line },
  });
  expect(deliverables).toMatchObject([
    { title: line, url: 'https://cordis.europa.eu/project/id/101000001/results' },
  ]);
});

describe('personal data in a live record', () => {
  it('does not leave with the participants, whatever their role', () => {
    const roles = ['coordinator', 'participant', 'thirdParty', 'associatedPartner'];
    const associations = [
      ...roles.map((type, index) =>
        participant({ id: `90000000${index}`, attributes: { type, order: `${index}` } }),
      ),
      HORIZON_PART,
      result('deliverable', { relations: { associations: [participant()], categories: [] } }),
    ];
    const record = projectRecord({ relations: { associations } });
    const input = JSON.stringify(record);
    const output = JSON.stringify(mapped(record));
    expect(mapped(record).project.participants).toHaveLength(4);
    for (const secret of Object.values(PRIVATE)) {
      expect(input).toContain(secret);
      expect(output).not.toContain(secret);
    }
    expect(output).not.toMatch(/street|postal|geolocation|vat|contact|department/i);
  });

  it('does not leave in a short name either', () => {
    const associations = [
      participant({ shortName: `Example (${PRIVATE.vatNumber})` }),
      participant({ id: '900000002', shortName: 'EXU 1' }),
      HORIZON_PART,
    ];
    const { participants } = mapped(projectRecord({ relations: { associations } })).project;
    expect(participants.map(({ short_name }) => short_name)).toEqual([null, 'EXU 1']);
  });

  it.each([
    'jo.sample@example.org',
    'mailto:jo.sample@example.org',
    'http://jo.sample@example.org',
    'http://http://jo.sample@example.org/',
  ])('does not leave as a website that is the e-mail address %s', (url) => {
    const output = JSON.stringify(projectOf('HORIZON', [participant({ address: { url } })]));
    expect(output).not.toContain('jo.sample');
  });
});

describe('the participants of a live record', () => {
  it.each([
    ['https://www.example.org/en/', 'https://www.example.org/en/'],
    ['www.example.org', 'www.example.org'],
    ['http://http://example.org', 'http://http://example.org'],
    ['http://', null],
    ['www', null],
    ['http://localhost/', null],
    ['N/A', null],
    ['', null],
    [null, null],
  ])('have the website %j as %j', (url, website) => {
    const [row] = projectOf('HORIZON', [participant({ address: { url } })]).participants;
    expect(row?.website).toBe(website);
  });

  it('can have no address, no relations, and no amounts', () => {
    const bare = {
      attributes: { source: 'undefined', type: 'participant', order: '2' },
      contenttype: 'organization',
      legalName: 'WITH THE COLLABORATION OF:',
      rcn: '1000002',
    };
    const [row] = projectOf('FP1', [bare]).participants;
    expect(row).toEqual({
      activity_type: null,
      city: null,
      cost_cents: null,
      country: null,
      ended: null,
      gross_cents: null,
      name: 'WITH THE COLLABORATION OF:',
      net_cents: null,
      nuts: null,
      pic: null,
      role: 'participant',
      short_name: null,
      sme: null,
      website: null,
    });
  });

  it('take their country from the region when they have no address', () => {
    const project = projectOf('FP7', [participant({ address: null })]);
    expect(project.participants[0]).toMatchObject({ city: null, country: 'BE', nuts: 'BE211' });
    expect(project.countries).toEqual(['BE']);
  });

  it('come in the order that CORDIS numbers them, 10 after 9', () => {
    const rows = ['10', '2', '9', '1'].map((order) =>
      participant({ legalName: `ORG ${order}`, attributes: { order } }),
    );
    expect(projectOf('HORIZON', rows).participants.map(({ name }) => name)).toEqual([
      'ORG 1',
      'ORG 2',
      'ORG 9',
      'ORG 10',
    ]);
  });

  it('are counted as organizations: by PIC, else by name and country, each unnamed one alone', () => {
    const row = (legalName: string | null, id: string | null, country = 'BE') =>
      participant({ legalName, id, address: { country } });
    const rows = [
      row('EXAMPLE UNIVERSITY', '900000001'),
      row('EXAMPLE UNIV. HOSPITAL', '900000001'),
      row('Institut für Beispiele', null),
      row('INSTITUT FUR  BEISPIELE.', null),
      row('Institut für Beispiele', null, 'DE'),
      row(null, null),
      row('Not Available', null),
    ];
    const project = projectOf('FP5', rows);
    expect(project.participants).toHaveLength(7);
    expect(project.participant_count).toBe(5);
    expect(project.participants.slice(5).map(({ name }) => name)).toEqual([
      'Not available',
      'Not available',
    ]);
  });

  it('have a PIC of nine digits only', () => {
    const rows = ['900000001', '12345', 'eTIP_900000001'].map((id) => participant({ id }));
    expect(projectOf('FP6', rows).participants.map(({ pic }) => pic)).toEqual([
      '900000001',
      null,
      null,
    ]);
  });

  it('give the countries of the project once each, sorted', () => {
    const rows = ['UK', 'BE', 'EL', 'BE'].map((country) => participant({ address: { country } }));
    expect(projectOf('HORIZON', rows).countries).toEqual(['BE', 'EL', 'UK']);
  });
});

describe('money in a live record', () => {
  const coordinator = (gross: string | null, net: string | null) =>
    participant({
      attributes: { type: 'coordinator', ecContribution: gross, netEcContribution: net },
    });
  const partner = (gross: string | null, net: string | null) =>
    participant({ attributes: { ecContribution: gross, netEcContribution: net } });

  it.each([
    ['FP5', null],
    ['FP6', 50_000],
    ['FP7', 50_000],
    ['H2020', 40_050],
    ['HORIZON', 40_050],
  ])('gives the coordinator of a project in %s the share %j', (programme, share) => {
    const project = projectOf(programme, [coordinator('500', '400.50')]);
    expect(project.coordinator?.share_cents).toBe(share);
    expect(project.participants[0]).toMatchObject({ gross_cents: 50_000, net_cents: 40_050 });
  });

  it('keeps the gross share for an FP7 grant that also has net values, as in scheme JTI-CS', () => {
    const rows = [coordinator('4435831.58', '4435831.58'), partner('202973.39', '202973.39')];
    const project = projectOf('FP7', rows);
    expect(project.coordinator?.share_cents).toBe(443_583_158);
    const withoutGross = projectOf('FP7', [coordinator(null, '4435831.58')]);
    expect(withoutGross.coordinator?.share_cents).toBeNull();
    expect(withoutGross.participants[0]).toMatchObject({
      gross_cents: null,
      net_cents: 443_583_158,
    });
  });

  it('gives no share where every amount of a grant is 0', () => {
    const project = projectOf('FP6', [coordinator('0', null), partner('0', null)], {
      ecMaxContribution: '2648000.00',
    });
    expect(project.coordinator?.share_cents).toBeNull();
    expect(project.grant_cents).toBe(264_800_000);
    expect(project.participants.map(({ gross_cents }) => gross_cents)).toEqual([0, 0]);
  });

  it('keeps a share of 0 beside others above 0', () => {
    const project = projectOf('FP6', [coordinator('0', null), partner('348000', null)]);
    expect(project.coordinator?.share_cents).toBe(0);
  });

  it('tells an amount of 0 from none published', () => {
    const { participants } = projectOf('HORIZON', [coordinator(null, '0'), partner('', null)]);
    expect(participants[0]).toMatchObject({ gross_cents: null, net_cents: 0 });
    expect(participants[1]).toMatchObject({ gross_cents: null, net_cents: null });
  });

  it('gives no grant and no cost where CORDIS writes 0', () => {
    const zero = projectOf('HORIZON', [participant({ attributes: { totalCost: '0' } })], {
      ecMaxContribution: '0',
      totalCost: '0.00',
    });
    expect(zero).toMatchObject({ cost_cents: null, grant_cents: null });
    expect(zero.participants[0]?.cost_cents).toBeNull();
  });

  it('keeps cents exact', () => {
    const project = projectOf('HORIZON', [coordinator('172750.08', '172750.08')], {
      ecMaxContribution: '69132040.9',
      totalCost: '100.005',
    });
    expect(project.grant_cents).toBe(6_913_204_090);
    expect(project.coordinator?.share_cents).toBe(17_275_008);
    expect(project.cost_cents).toBe(10_001);
  });
});

describe('texts in a live record', () => {
  it('are undone from the quoting of the bulk files', () => {
    const { project } = mapped(
      projectRecord({
        title: '"INSTITUTE ""NAME"""',
        relations: {
          associations: [participant({ legalName: '"FOUNDATION ""EXAMPLE"" LTD"' }), HORIZON_PART],
        },
      }),
    );
    expect(project.title).toBe('INSTITUTE "NAME"');
    expect(project.participants[0]?.name).toBe('FOUNDATION "EXAMPLE" LTD');
  });

  it('keep quotation marks of their own', () => {
    const title = '"Smart" cities and "green" roofs';
    expect(mapped(projectRecord({ title })).project.title).toBe(title);
    expect(mapped(projectRecord({ title: '"Smart" and "green"' })).project.title).toBe(
      '"Smart" and "green"',
    );
  });

  it('keep their line breaks, with those of the markup', () => {
    const objective = 'First line.\nSecond line.<br/>Third line.<p>A &lt; B &amp; C &amp;amp; D';
    expect(mapped(projectRecord({ objective })).project.objective).toBe(
      'First line.\nSecond line.\nThird line.\nA < B & C & D',
    );
  });

  it('are null when they say that nothing is published', () => {
    const { project } = mapped(
      projectRecord({ acronym: ' N/A ', keywords: '-', objective: 'Not available', status: '' }),
    );
    expect(project).toMatchObject({
      acronym: null,
      keywords: null,
      objective: null,
      status: null,
    });
  });
});

describe('the classification of a live record', () => {
  it('marks the main part among several and lists each once', () => {
    const associations = [
      programmePart('H2020', 'H2020-EU.3.', 'Societal challenges'),
      programmePart('H2020', 'H2020-EU.3.3.', 'Energy', true),
      programmePart('H2020', 'H2020-EU.3.', 'Societal challenges'),
      topic('H2020', 'LCE-01-2016', 'First topic'),
      topic('H2020', 'LCE-02-2016', 'Second topic'),
      call('relatedMasterCall', 'H2020-LCE-2016'),
      call('relatedSubCall', 'H2020-LCE-2016-SGS'),
    ];
    const { project } = mapped(projectRecord({ relations: { associations } }));
    expect(project.programme_part).toEqual({ code: 'H2020-EU.3.3.', title: 'Energy' });
    expect(project.programme_parts).toEqual([
      { code: 'H2020-EU.3.', title: 'Societal challenges', is_main: false },
      { code: 'H2020-EU.3.3.', title: 'Energy', is_main: true },
    ]);
    expect(project.topic).toEqual({ code: 'LCE-01-2016', title: 'First topic' });
    expect(project.topics.map(({ code }) => code)).toEqual(['LCE-01-2016', 'LCE-02-2016']);
    expect(project.call).toBe('H2020-LCE-2016-SGS');
  });

  it('gives fields sorted and once, and priorities with every weight, 0 included', () => {
    const { project } = mapped(
      projectRecord({
        relations: {
          categories: categories(['meteorology', 'chemistry', 'meteorology'], {
            digitalAgenda: '0',
            cleanAir: '40',
            ai: '100',
            somethingNew: '40',
          }),
        },
      }),
    );
    expect(project.fields_of_science).toEqual(['chemistry', 'meteorology']);
    expect(project.policy_priorities).toEqual([
      { priority: 'ai', weight: 100 },
      { priority: 'clean_air', weight: 40 },
      { priority: 'digital_agenda', weight: 0 },
    ]);
  });

  it.each([
    ['2022-08-31', true],
    ['2022-09-01', true],
    ['2022-09-02', false],
    [null, false],
  ])('says for a termination on %j whether the project never started: %j', (date, never) => {
    const { project } = mapped(projectRecord({ terminationDate: date }));
    expect(project).toMatchObject({ never_started: never, termination_date: date });
  });

  it('reads the day of a date with a time, and no date that does not exist', () => {
    const { project } = mapped(
      projectRecord({
        startDate: '2022-09-01 00:00:00',
        endDate: '2025-02-30',
        ecSignatureDate: '',
      }),
    );
    expect(project).toMatchObject({ start_date: '2022-09-01', end_date: null, signed_date: null });
  });
});

describe('the documents of a live record', () => {
  const withResults = (...results: object[]) =>
    mapped(projectRecord({ relations: { associations: [HORIZON_PART, ...results] } }));

  it.each([
    ['A plan', 'Tests in year two.', 'A plan', 'Tests in year two.'],
    ['D1.1 - A plan', 'A plan', 'D1.1 - A plan', 'A plan'],
    ['A plan', null, 'A plan', 'No description published'],
    [null, 'Tests in year two.', null, 'Tests in year two.'],
    ['-', '', null, 'No description published'],
  ])('has the deliverable %j with the text %j as %j and %j', (title, text, shown, description) => {
    const { deliverables } = withResults(result('deliverable', { title, description: text }));
    expect(deliverables).toMatchObject([{ title: shown, description }]);
  });

  it('gives the type and file of a deliverable, or the page that lists them', () => {
    const { deliverables, project } = withResults(
      result('deliverable', {
        rcn: '10',
        relations: {
          categories: [{ attributes: { classification: 'collection' }, code: 'deliverable' }],
        },
      }),
      result('publication', { rcn: '1' }),
      result('deliverable', { rcn: '9' }),
    );
    expect(deliverables).toEqual([
      {
        title: 'A plan for the invented field tests.',
        description: 'A plan for the invented field tests.',
        type: 'Documents, reports',
        url: 'https://ec.europa.eu/research/participants/documents/downloadPublic?documentIds=1',
      },
      {
        title: 'A plan for the invented field tests.',
        description: 'A plan for the invented field tests.',
        type: null,
        url: 'https://cordis.europa.eu/project/id/101000001/results',
      },
    ]);
    expect(project.available).toEqual({ deliverables: true, report: false });
  });

  it('says whether there is a report and keeps its ID', () => {
    const live = withResults(result('pubsum', { id: '101136257_PSHORIZON' }));
    expect(live.project.available).toEqual({
      deliverables: false,
      report: true,
    });
    expect(live.reportId).toBe('101136257_PSHORIZON');
  });

  it('picks the latest pubsum report ID by update timestamp then numeric RCN', () => {
    const byDate = withResults(
      result('pubsum', {
        id: '815012_PS_OLD',
        rcn: '999999',
        contentUpdateDate: '2023-05-01 00:00:00',
      }),
      result('pubsum', {
        id: '815012_PS_NEW',
        rcn: '100',
        contentUpdateDate: '2024-09-11 16:35:01',
      }),
      result('pubsum', { id: null, rcn: '9999999', contentUpdateDate: '2026-01-01 00:00:00' }),
    );
    expect(byDate.reportId).toBe('815012_PS_NEW');

    const bySourceDate = withResults(
      result('pubsum', {
        id: '226248_PS_1',
        rcn: '200',
        contentUpdateDate: null,
        sourceUpdateDate: '2017-07-24 11:30:06',
      }),
      result('pubsum', {
        id: '226248_PS_2',
        rcn: '100',
        contentUpdateDate: null,
        sourceUpdateDate: '2018-01-02 00:00:00',
      }),
    );
    expect(bySourceDate.reportId).toBe('226248_PS_2');

    const byNumericRcn = withResults(
      result('pubsum', { id: '502889_PS_A', rcn: '999' }),
      result('pubsum', { id: '502889_PS_B', rcn: '1000' }),
    );
    expect(byNumericRcn.reportId).toBe('502889_PS_B');
  });

  it('keeps available.report true with null reportId when a pubsum entry carries no ID', () => {
    const live = withResults(result('pubsum', { id: null }));
    expect(live.project.available.report).toBe(true);
    expect(live.reportId).toBeNull();
  });

  it.each([
    ['HORIZON', true, '101136257_PSHORIZON'],
    ['H2020', true, '815012_PS'],
    ['FP7', true, '226248_PS'],
    ['FP6', true, '502889_PS'],
    ['FP5', false, null],
    ['FP1', false, null],
  ])('handles pubsum report coverage for %s', (programme, available, expectedId) => {
    const associations = [
      programmePart(programme, 'PART', null),
      result('pubsum', { id: expectedId ?? '999_PS' }),
    ];
    const live = mapped(projectRecord({ relations: { associations } }));
    expect(live.project.available.report).toBe(available);
    expect(live.reportId).toBe(expectedId);
  });

  it('treats blank or null RCN as missing when tie-breaking pubsum reports', () => {
    const associations = [
      programmePart('HORIZON', 'PART', null),
      result('pubsum', { id: 'blank_rcn', rcn: '', contentUpdateDate: '2026-01-01' }),
      result('pubsum', { id: 'zero_rcn', rcn: '0', contentUpdateDate: '2026-01-01' }),
      result('pubsum', { id: 'null_rcn', rcn: null, contentUpdateDate: '2026-01-01' }),
    ];
    expect(mapped(projectRecord({ relations: { associations } })).reportId).toBe('zero_rcn');
  });

  it.each([
    ['HORIZON', 1],
    ['H2020', 1],
    ['FP7', 0],
    ['FP4', 0],
  ])('gives the deliverables of %s: %i', (programme, count) => {
    const associations = [programmePart(programme, 'PART', null), result('deliverable')];
    const { deliverables, project } = mapped(projectRecord({ relations: { associations } }));
    expect(deliverables).toHaveLength(count);
    expect(project.available.deliverables).toBe(count > 0);
  });
});

describe('articles in a live record', () => {
  const withArticles = (programme: string, ...entries: object[]) =>
    mapped(
      projectRecord({
        relations: { associations: [programmePart(programme, 'PART', null), ...entries] },
      }),
    ).articles;

  it('maps brief, resultsPack, news, and projectDescription with canonical URLs', () => {
    const articles = withArticles(
      'H2020',
      article('projectDescription', {
        id: '423549-launching-next-gen-autonomous-ships',
        rcn: '423549',
        title: 'Launching next-gen autonomous ships',
      }),
      article('brief', {
        id: '450496-establishing-european-leadership',
        rcn: '450496',
        title: 'Establishing European leadership',
        teaser: 'Advances in autonomous navigation.',
      }),
      article('resultsPack', {
        id: '422014-ocean-energy-promising-technologies',
        rcn: '422014',
        title: 'Ocean Energy: Promising technologies',
        teaser: 'Ten EU-funded projects in ocean energy.',
      }),
      article('news', {
        id: '463143-demonstrating-clean-energy',
        rcn: '463143',
        title: 'Demonstrating clean energy',
        teaser: 'First demonstration completed.',
      }),
    );
    expect(articles).toEqual([
      {
        title: 'Launching next-gen autonomous ships',
        teaser: null,
        url: null,
        kind: 'projectDescription',
      },
      {
        title: 'Establishing European leadership',
        teaser: 'Advances in autonomous navigation.',
        url: 'https://cordis.europa.eu/article/id/450496-establishing-european-leadership',
        kind: 'brief',
      },
      {
        title: 'Ocean Energy: Promising technologies',
        teaser: 'Ten EU-funded projects in ocean energy.',
        url: 'https://cordis.europa.eu/article/id/422014-ocean-energy-promising-technologies',
        kind: 'resultsPack',
      },
      {
        title: 'Demonstrating clean energy',
        teaser: 'First demonstration completed.',
        url: 'https://cordis.europa.eu/article/id/463143-demonstrating-clean-energy',
        kind: 'news',
      },
    ]);
  });

  it('does not recurse into nested article associations inside a resultsPack or brief', () => {
    const nestedChild = article('brief', {
      id: undefined,
      rcn: '421947',
      title: 'Lower energy cost for future wave energy',
      relations: {
        associations: [
          article('news', {
            id: '463999-deeply-nested',
            rcn: '463999',
            title: 'Deeply nested unrelated article',
          }),
        ],
        categories: [category('collection', 'brief', 'Brief')],
      },
    });
    const articles = withArticles(
      'H2020',
      article('resultsPack', {
        id: '422014-ocean-energy',
        rcn: '422014',
        title: 'Ocean Energy Pack',
        relations: {
          associations: [nestedChild],
          categories: [category('collection', 'resultsPack', 'Results Pack')],
        },
      }),
      article('brief', {
        id: '421948-tackling-turbine-failures',
        rcn: '421948',
        title: 'Tackling turbine failures',
        relations: {
          associations: [
            article('news', { id: '463143-related', rcn: '463143', title: 'Related news' }),
          ],
          categories: [category('collection', 'brief', 'Brief')],
        },
      }),
    );
    expect(articles.map(({ title }) => title)).toEqual([
      'Ocean Energy Pack',
      'Tackling turbine failures',
    ]);
  });

  it('handles rcn fallback, missing ids, sparse kind/teaser, skipping blank titles, and dedup', () => {
    const articles = withArticles(
      'FP5',
      article('brief', { id: '450496-slug', rcn: '450496', title: '   ' }),
      article('brief', { id: '450496-slug', rcn: '450496', title: 'First valid' }),
      article('brief', { id: '450496-slug', rcn: '450496', title: 'Duplicate ignored' }),
      article('brief', { id: null, rcn: '450497', title: 'RCN fallback', teaser: 'N/A' }),
      article('brief', { id: null, rcn: '450497', title: 'Duplicate by RCN ignored' }),
      article(null, { id: null, rcn: null, title: 'No identifier at all', teaser: null }),
      article('brief', { id: '450498', rcn: '450498', title: '-' }),
    );
    expect(articles).toEqual([
      {
        title: 'First valid',
        teaser: 'Invented cells advance clean energy storage across Europe.',
        url: 'https://cordis.europa.eu/article/id/450496-slug',
        kind: 'brief',
      },
      {
        title: 'RCN fallback',
        teaser: null,
        url: 'https://cordis.europa.eu/article/id/450497',
        kind: 'brief',
      },
      {
        title: 'No identifier at all',
        teaser: null,
        url: null,
        kind: null,
      },
    ]);
  });
});

describe('mapCordisReport', () => {
  it('decodes the report title and each prose section', () => {
    expect(
      mapCordisReport(
        {
          title: 'Meeting&nbsp;notes',
          summary: '10 &nbsp;to 11 July',
          workPerformed: 'Counted &alpha;\n&beta;',
          finalResults: '&ldquo;Water&rdquo;',
        },
        '1',
      ),
    ).toMatchObject({
      title: 'Meeting notes',
      summary: '10  to 11 July',
      work_performed: 'Counted α\nβ',
      final_results: '“Water”',
    });
  });

  it('maps a full H2020/HORIZON report with periods and all prose sections', () => {
    expect(mapCordisReport(reportRecord(), '101136257')).toEqual({
      title: 'Periodic Reporting for period 1 - INVENT1 (Invented cells in the field)',
      period_from: '2022-09-01',
      period_to: '2024-08-31',
      summary: 'Invented cells were tested across two pilot sites.',
      work_performed: 'We built and ran two field test rigs.',
      final_results: 'The invented cells reached 95% efficiency.',
      url: 'https://cordis.europa.eu/project/id/101136257/reporting',
    });
  });

  it('maps a sparse FP6/FP7 report without relations, periods, or extra sections', () => {
    expect(
      mapCordisReport(
        {
          title: 'Final Report Summary - ATP (Arctic Tipping Points)',
          summary: 'Executive Summary:\nRoughly 50 % of the Arctic sea ice has melted.',
        },
        '226248',
      ),
    ).toEqual({
      title: 'Final Report Summary - ATP (Arctic Tipping Points)',
      period_from: null,
      period_to: null,
      summary: 'Executive Summary:\nRoughly 50 % of the Arctic sea ice has melted.',
      work_performed: null,
      final_results: null,
      url: 'https://cordis.europa.eu/project/id/226248/reporting',
    });
  });

  it('handles timestamped dates, invalid dates, CSV quoting, and XML markup', () => {
    expect(
      mapCordisReport(
        {
          title: '"Final ""Report""\nPeriod 3"',
          periodFrom: '2021-12-01 00:00:00',
          periodTo: '2025-02-30',
          summary: '"Line 1<br/>R&amp;amp;D &lt; 2"',
          workPerformed: 'N/A',
          finalResults: null,
        },
        '815012',
      ),
    ).toEqual({
      title: 'Final "Report" Period 3',
      period_from: '2021-12-01',
      period_to: null,
      summary: 'Line 1\nR&D < 2',
      work_performed: null,
      final_results: null,
      url: 'https://cordis.europa.eu/project/id/815012/reporting',
    });
  });

  it.each([null, [], 'text', {}, { title: '' }, { title: '   ' }, { title: 'Ok', summary: ['x'] }])(
    'throws for malformed report payload %j',
    (payload) => {
      expect(() => mapCordisReport(payload, '815012')).toThrow();
    },
  );
});
