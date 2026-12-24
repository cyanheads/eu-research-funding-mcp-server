/**
 * @fileoverview Tests for loading `organization.csv`: the amounts of each participant and which one
 * is its share, the order of participants, and the organizations behind them.
 * @module tests/services/cordis/load-participations.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ProgrammeCode } from '@/services/mirror/types.js';
import { allText } from '../../helpers/captured-text.js';
import type { SourceParticipant } from '../../helpers/cordis-bundle.js';
import { type CordisFile, createCordisFile } from '../../helpers/cordis-file.js';

let file: CordisFile;

beforeEach(async () => {
  file = await createCordisFile();
});

/** Loads one project with these participants. */
function load(
  programme: ProgrammeCode,
  participants: readonly SourceParticipant[],
  ecMaxContribution = '1000',
): void {
  file.loadProjects(programme, [{ id: '1', ecMaxContribution, participants }]);
}

/** The amounts of each participation in cents, in the order of the table. */
function amounts() {
  return file
    .rows<Record<'cost_cents' | 'gross_cents' | 'net_cents' | 'share_cents', number | null>>(
      'SELECT gross_cents, net_cents, cost_cents, share_cents FROM participation ORDER BY pk',
    )
    .map((row) => [row.gross_cents, row.net_cents, row.cost_cents, row.share_cents]);
}

const EXAMPLE = { name: 'EXAMPLE UNIVERSITY', country: 'BE', organisationID: '900000001' };
const SAMPLE = { name: 'SAMPLE INSTITUTE', country: 'DE', organisationID: '900000002' };

describe('the share of a participant', () => {
  it.each<[ProgrammeCode, number | null]>([
    ['FP1', null],
    ['FP2', null],
    ['FP3', null],
    ['FP4', null],
    ['FP5', null],
    ['FP6', 70_000],
    ['FP7', 70_000],
    ['H2020', 60_000],
    ['HORIZON', 60_000],
  ])('in %s comes from the column of the programme when both are filled', (programme, share) => {
    load(programme, [{ ecContribution: '700', netEcContribution: '600', totalCost: '900' }]);
    expect(amounts()).toEqual([[70_000, 60_000, 90_000, share]]);
  });

  it.each<[ProgrammeCode, SourceParticipant]>([
    ['FP6', { netEcContribution: '600' }],
    ['FP7', { netEcContribution: '600' }],
    ['H2020', { ecContribution: '700' }],
    ['HORIZON', { ecContribution: '700' }],
  ])('in %s is unknown when only the other column is filled', (programme, participant) => {
    load(programme, [participant]);
    expect(amounts()[0]?.[3]).toBeNull();
  });

  it('in FP7 stays gross on the rows that also have a net value', () => {
    load('FP7', [
      { ecContribution: '250,5', netEcContribution: '250,5' },
      { ecContribution: '749.5' },
    ]);
    expect(amounts()).toEqual([
      [25_050, 25_050, null, 25_050],
      [74_950, null, null, 74_950],
    ]);
  });

  it('of a linked third party is its net, above its gross of zero', () => {
    load('H2020', [
      { ...EXAMPLE, ecContribution: '1000', netEcContribution: '700' },
      { ...SAMPLE, ecContribution: '0', netEcContribution: '300', role: 'thirdParty' },
    ]);
    expect(amounts()).toEqual([
      [100_000, 70_000, null, 70_000],
      [0, 30_000, null, 30_000],
    ]);
  });

  it('of zero is an amount, and a blank one is not', () => {
    load('HORIZON', [
      { ecContribution: '1000', netEcContribution: '1000', totalCost: '0' },
      { ecContribution: '0', netEcContribution: '0', role: 'associatedPartner' },
      { ecContribution: '', netEcContribution: '', role: 'associatedPartner' },
    ]);
    expect(amounts()).toEqual([
      [100_000, 100_000, null, 100_000],
      [0, 0, null, 0],
      [null, null, null, null],
    ]);
  });

  it.each<[string, string, SourceParticipant[], (number | null)[]]>([
    ['unknown when all are zero', '1000', [{ ecContribution: '0' }, {}], [null, null]],
    ['zero when the grant is zero too', '0', [{ ecContribution: '0' }], [0]],
    ['zero when the grant is unknown', '', [{ ecContribution: '0' }], [0]],
    [
      'zero beside one above zero',
      '1000',
      [{ ecContribution: '0' }, { ecContribution: '0,01' }],
      [0, 1],
    ],
  ])('in a project is %s', (_, grant, participants, shares) => {
    load('FP6', participants, grant);
    expect(amounts().map((row) => row[3])).toEqual(shares);
    // What was published stays readable.
    expect(amounts()[0]?.[0]).toBe(0);
  });

  it.each([
    ['1234,5', 123_450],
    ['1234.56', 123_456],
    ['1234,564', 123_456],
    ['1234.565', 123_457],
    ['0,995', 100],
    ['0.004', 0],
    ['2073781.249999999', 207_378_125],
    ['12345678901.99', 1_234_567_890_199],
  ])('of %s euros is %i cents', (published, cents) => {
    load('H2020', [{ netEcContribution: published }, { netEcContribution: '1' }]);
    expect(amounts()[0]?.[3]).toBe(cents);
  });

  it('fails to load from a long text without repeating all of it', () => {
    const published = '9'.repeat(5000);
    for (const cell of [
      { endOfParticipation: published },
      { netEcContribution: `${published}x` },
    ]) {
      let failure: unknown;
      try {
        load('H2020', [cell]);
      } catch (error) {
        failure = error;
      }
      expect(failure).toMatchObject({
        data: { reason: 'unexpected_format' },
        message: expect.stringMatching(/^Line 2 of organization\.csv: \w+ is .{20,}…$/),
      });
      expect(allText(failure).length).toBeLessThan(5000);
    }
  });

  it.each(['-5', '1 000', '1.000,50', 'EUR 5', '1e3'])('fails to load from %j', (published) => {
    expect(() => load('H2020', [{ netEcContribution: published }])).toThrow(
      expect.objectContaining({
        code: JsonRpcErrorCode.SerializationError,
        data: { reason: 'unexpected_format' },
        message: expect.stringContaining('Line 2 of organization.csv: netEcContribution'),
      }),
    );
  });
});

describe('the participants of a project', () => {
  /** Names in the order that a project lists them. */
  const listed = () =>
    file
      .rows<{ name: string }>(
        `SELECT o.name FROM participation x JOIN org o USING (org_id)
         ORDER BY x.ord < 1, x.ord, x.pk`,
      )
      .map(({ name }) => name);

  const coordinator = () =>
    file.value(
      `SELECT o.name FROM project p JOIN participation x ON x.pk = p.coord_pk JOIN org o USING (org_id)`,
    );

  it('come after the others when their order is below 1', () => {
    load('FP7', [
      { name: 'LEFT FIRST', order: '-2', role: 'participant', endOfParticipation: 'true' },
      { name: 'THIRD', order: '3', role: 'participant' },
      { name: 'FIRST', order: '1', role: 'coordinator' },
      { name: 'LEFT LAST', order: '0', role: 'participant' },
    ]);
    expect(listed()).toEqual(['FIRST', 'THIRD', 'LEFT FIRST', 'LEFT LAST']);
    expect(file.rows('SELECT ord, ended FROM participation ORDER BY pk')).toEqual([
      { ord: -2, ended: 1 },
      { ord: 3, ended: null },
      { ord: 1, ended: null },
      { ord: 0, ended: null },
    ]);
  });

  it('have no coordinator when none is marked', () => {
    load('HORIZON', [{ ...EXAMPLE, role: 'participant' }]);
    expect(file.value('SELECT coord_pk FROM project')).toBeNull();
  });

  it('have the first coordinator by order when several are marked', () => {
    load('FP7', [
      { name: 'UNNUMBERED', order: '', role: 'coordinator' },
      { name: 'LEFT', order: '-1', role: 'coordinator' },
      { name: 'SECOND', order: '2', role: 'coordinator' },
      { name: 'FIRST', order: '1', role: 'coordinator' },
    ]);
    expect(coordinator()).toBe('FIRST');
  });

  it('can have a coordinator whose order is below 1', () => {
    load('FP7', [
      { name: 'OTHER', role: 'participant' },
      { ...EXAMPLE, order: '-1', role: 'coordinator' },
    ]);
    expect(coordinator()).toBe('EXAMPLE UNIVERSITY');
  });

  it('are counted by row, and their organizations once each', () => {
    load('H2020', [EXAMPLE, SAMPLE, { ...EXAMPLE, role: 'thirdParty' }]);
    expect(file.rows('SELECT n_part, n_org FROM project')).toEqual([{ n_part: 3, n_org: 2 }]);
  });

  it('keep what was published about them for that project', () => {
    file.loadProjects('H2020', [
      {
        id: '1',
        participants: [
          {
            ...EXAMPLE,
            activityType: 'PRC;REC',
            city: 'Łódź-Śródmieście',
            country: 'DE;HU',
            nutsCode: 'UKI41;UK',
            SME: 'true',
            contentUpdateDate: '2020-01-01 00:00:00',
          },
        ],
      },
      {
        id: '2',
        participants: [
          {
            ...EXAMPLE,
            activityType: 'HES',
            city: '-',
            SME: 'false',
            contentUpdateDate: '2021-01-01 00:00:00',
          },
        ],
      },
    ]);
    const columns = 'activity_type, sme, country, city, nuts';
    const [first, second] = [
      { activity_type: 'PRC', sme: 1, country: 'DE', city: 'Łódź-Śródmieście', nuts: 'UKI41' },
      { activity_type: 'HES', sme: 0, country: 'BE', city: null, nuts: null },
    ];
    expect(file.rows(`SELECT ${columns}, city_key FROM participation ORDER BY pk`)).toEqual([
      { ...first, city_key: 'lodz srodmiescie' },
      { ...second, city_key: null },
    ]);
    expect(file.rows(`SELECT ${columns} FROM org`)).toEqual([second]);
  });

  it.each([
    [{ role: '' }, 'role'],
    [{ order: 'first' }, 'order'],
    [{ SME: 'yes' }, 'SME'],
    [{ endOfParticipation: 'TRUE' }, 'endOfParticipation'],
    [{ contentUpdateDate: '27/03/2026' }, 'contentUpdateDate'],
  ])('fail to load with %j', (participant, column) => {
    expect(() => load('H2020', [EXAMPLE, participant])).toThrow(
      expect.objectContaining({
        data: { reason: 'unexpected_format' },
        message: expect.stringContaining(`Line 3 of organization.csv: ${column}`),
      }),
    );
  });
});

describe('an organization', () => {
  const keys = () =>
    file.rows<{ org_key: string }>('SELECT org_key FROM org ORDER BY org_id').map((o) => o.org_key);

  const found = (expression: string) =>
    file
      .rows<{ name: string }>(
        `SELECT name FROM org WHERE org_id IN (
           SELECT rowid FROM org_fts WHERE org_fts MATCH ?
         ) ORDER BY org_id`,
        expression,
      )
      .map(({ name }) => name);

  it('with a PIC is one, whatever its name and country', () => {
    load('H2020', [EXAMPLE, { organisationID: '900000001', name: 'Another name', country: 'FR' }]);
    expect(keys()).toEqual(['900000001']);
  });

  it('without a PIC is everyone of that name in that country', () => {
    load('FP5', [
      { name: 'Université d’Essai', country: 'FR' },
      { name: "UNIVERSITE D'ESSAI", country: 'FR' },
      { name: 'Université d’Essai', country: 'BE' },
      { name: 'Université d’Essai', country: '' },
      { name: 'Université de l’Essai', country: 'FR' },
    ]);
    expect(keys()).toEqual([
      'n:universite d essai|FR',
      'n:universite d essai|BE',
      'n:universite d essai|',
      'n:universite de l essai|FR',
    ]);
  });

  it('without a PIC is one for every way to write initials and the legal form', () => {
    load('FP5', [
      { name: 'EXAMPLE E.V.', country: 'DE' },
      { name: 'Example eV', country: 'DE' },
      { name: 'SAMPLE LTD.', country: 'UK' },
      { name: 'SAMPLE LIMITED', country: 'UK' },
    ]);
    expect(keys()).toEqual(['n:example ev|DE', 'n:sample ltd|UK']);
    for (const words of ['example ev', 'sample ltd']) {
      expect(found(words), words).toHaveLength(1);
    }
  });

  it('has no PIC when the column holds something else', () => {
    load('FP6', [
      { organisationID: '22601', name: 'EXAMPLE UNIVERSITY', country: 'BE' },
      { organisationID: '9000000011', name: 'EXAMPLE UNIVERSITY', country: 'BE' },
    ]);
    expect(file.rows('SELECT pic, org_key FROM org')).toEqual([
      { pic: null, org_key: 'n:example university|BE' },
    ]);
  });

  it('without a name or a PIC is one for each participant', () => {
    load('FP4', [
      { name: 'Not available', country: 'FR' },
      { name: 'N/A', country: 'FR' },
      { name: '', country: 'FR' },
      { name: 'TO BE DEFINED', country: 'FR', shortName: 'TBD' },
      { name: 'Unknown', country: 'FR' },
    ]);
    expect(file.rows('SELECT n_part, n_org FROM project')).toEqual([{ n_part: 5, n_org: 5 }]);
    expect(
      file.rows(
        'SELECT org_key, name, name_key, short_key, identity_id - org_id AS moved FROM org ORDER BY org_id',
      ),
    ).toEqual([
      { org_key: 'u:40000000', name: 'Not available', name_key: '', short_key: null, moved: 0 },
      { org_key: 'u:40000001', name: 'Not available', name_key: '', short_key: null, moved: 0 },
      { org_key: 'u:40000002', name: 'Not available', name_key: '', short_key: null, moved: 0 },
      { org_key: 'u:40000003', name: 'TO BE DEFINED', name_key: '', short_key: null, moved: 0 },
      { org_key: 'u:40000004', name: 'Unknown', name_key: '', short_key: null, moved: 0 },
    ]);
    expect(file.value('SELECT COUNT(*) FROM org_fts')).toBe(0);
  });

  it('without a name but with a PIC is one, and no name leads to it', () => {
    load('H2020', [{ organisationID: '900000009', name: '-' }]);
    expect(file.rows('SELECT org_key, name, name_key FROM org')).toEqual([
      { org_key: '900000009', name: 'Not available', name_key: '' },
    ]);
    expect(found('available')).toEqual([]);
  });

  it('takes everything about it from its newest record', () => {
    load('H2020', [
      { ...EXAMPLE, name: 'OLD NAME', shortName: 'OLD', contentUpdateDate: '2020-05-01 09:00:00' },
      {
        ...EXAMPLE,
        name: 'Newest Näme',
        shortName: 'NEW-U',
        country: 'NL',
        city: 'Delft',
        nutsCode: 'NL333',
        activityType: 'HES',
        SME: 'false',
        organizationURL: 'https://www.example.org',
        vatNumber: 'nl 0099.99-B01',
        contentUpdateDate: '2020-05-01 10:00:00',
      },
      { ...EXAMPLE, name: 'SAME TIME', contentUpdateDate: '2020-05-01 10:00:00' },
      { ...EXAMPLE, name: 'NO DATE' },
    ]);
    expect(file.rows('SELECT * FROM org')).toEqual([
      {
        org_id: 1,
        pic: '900000001',
        org_key: '900000001',
        name: 'Newest Näme',
        name_key: 'newest name',
        identity_key: 'newest name',
        short_name: 'NEW-U',
        short_key: 'new u',
        short_names: 'new u',
        country: 'NL',
        city: 'Delft',
        nuts: 'NL333',
        activity_type: 'HES',
        sme: 0,
        website: 'https://www.example.org',
        vat_key: 'NL009999B01',
        updated: '2020-05-01 10:00:00',
        project_count: 1,
        identity_id: 1,
      },
    ]);
    expect(found('newest name')).toEqual(['Newest Näme']);
    expect(found('short_name : new')).toEqual(['Newest Näme']);
    expect(found('old')).toEqual([]);
  });

  /** Its newest short name is always one of them. */
  it.each([
    ['one that shares a word with the legal name', 'Example Uni', true],
    ['one that shares only a short word', 'U of X', false],
    ['one word, which is often another partner', 'EXAMPLE', false],
    ['one with no word of the legal name', 'Lab 12', false],
  ])('is found by an older short name or not: %s', (_, shortName, isFound) => {
    load('H2020', [
      {
        ...EXAMPLE,
        name: 'EXAMPLE UNIVERSITY OF ARTS',
        shortName,
        contentUpdateDate: '2010-05-01 09:00:00',
      },
      {
        ...EXAMPLE,
        name: 'EXAMPLE UNIVERSITY OF ARTS',
        shortName: 'EUA',
        contentUpdateDate: '2020-05-01 09:00:00',
      },
    ]);
    const older = shortName.toLowerCase();
    expect(file.value('SELECT short_names FROM org')).toBe(isFound ? `${older}\neua` : 'eua');
    expect(found('short_name : eua')).toHaveLength(1);
    expect(found(`short_name : "${older}"`)).toHaveLength(isFound ? 1 : 0);
  });

  it('keeps usual names that other programmes publish, whichever is loaded first', () => {
    const project = (id: string, shortNames: Record<string, string>) => [
      {
        id,
        participants: Object.entries(shortNames).map(([year, shortName]) => ({
          ...EXAMPLE,
          shortName,
          contentUpdateDate: `${year}-05-01 09:00:00`,
        })),
      },
    ];
    file.loadProjects('H2020', project('1', { 2022: 'EX' }));
    expect(file.value('SELECT short_names FROM org')).toBe('ex');
    file.loadProjects('FP7', project('2', { 2012: 'Example Town', 2010: 'TBC' }));
    expect(file.rows('SELECT short_name, short_names FROM org')).toEqual([
      { short_name: 'EX', short_names: 'ex\nexample town' },
    ]);
    file.loadProjects('HORIZON', project('3', { 2026: 'Łatest', 2025: 'EXAMPLE TOWN' }));
    expect(file.rows('SELECT short_name, short_key, short_names FROM org')).toEqual([
      { short_name: 'Łatest', short_key: 'latest', short_names: 'example town\nlatest' },
    ]);
    for (const word of ['town', 'latest']) {
      expect(found(`short_name : ${word}`), word).toEqual([EXAMPLE.name]);
    }
    expect(found('ex OR tbc')).toEqual([]);
    expect(found('name : example')).toEqual([EXAMPLE.name]);
  });

  it.each([
    ['NOTAPPLICABLE', null],
    ['', null],
    ['ATU 123-456.78', 'ATU12345678'],
  ])('with the VAT number %j has the key %j', (vatNumber, key) => {
    load('H2020', [{ ...EXAMPLE, vatNumber }]);
    expect(file.value('SELECT vat_key FROM org')).toBe(key);
  });

  it.each([
    ['ATU12345678', 'Example Lab (ATU 1234 5678)'],
    ['ES A12345678', 'A12345678'],
    ['DE123456789', 'DE12 345 67 89'],
  ])('has no short name when its VAT number %s is in it: %s', (vatNumber, shortName) => {
    load('H2020', [
      { ...EXAMPLE, vatNumber, shortName, contentUpdateDate: '2021-01-01 00:00:00' },
      { ...EXAMPLE, vatNumber, shortName, contentUpdateDate: '2020-01-01 00:00:00' },
    ]);
    expect(file.rows('SELECT short_name, short_key, short_names FROM org')).toEqual([
      { short_name: null, short_key: null, short_names: null },
    ]);
  });

  it('keeps a short name with other digits than those of its VAT number', () => {
    load('H2020', [
      { name: 'A', shortName: 'LAB 12', vatNumber: '12' },
      { name: 'B', shortName: 'LAB 1234567', vatNumber: 'BE12345678' },
      { name: 'C', shortName: 'LAB' },
    ]);
    expect(file.rows('SELECT short_name FROM org ORDER BY org_id')).toEqual([
      { short_name: 'LAB 12' },
      { short_name: 'LAB 1234567' },
      { short_name: 'LAB' },
    ]);
  });

  it('has no website when an e-mail address or a host that cannot exist stands in its place', () => {
    load('FP6', [
      { name: 'A', organizationURL: 'http://info@example.org' },
      { name: 'B', organizationURL: 'http://na' },
      { name: 'C', organizationURL: 'www.example.org' },
    ]);
    expect(file.rows('SELECT website FROM org ORDER BY org_id')).toEqual([
      { website: null },
      { website: null },
      { website: 'www.example.org' },
    ]);
  });

  describe('in two programmes', () => {
    const of = (id: string, name: string, contentUpdateDate: string) => [
      { id, participants: [{ ...EXAMPLE, name, contentUpdateDate }] },
    ];
    const stored = () => file.rows('SELECT org_id, name, project_count FROM org');

    it('takes the newer record, whichever loads last', () => {
      file.loadProjects('H2020', of('1', 'Older', '2020-01-01 00:00:00'));
      file.loadProjects('HORIZON', of('2', 'Newer', '2024-01-01 00:00:00'));
      expect(stored()).toEqual([{ org_id: 1, name: 'Newer', project_count: 2 }]);
      expect([found('newer'), found('older')]).toEqual([['Newer'], []]);

      file.loadProjects('FP7', of('3', 'Oldest', '2010-01-01 00:00:00'));
      expect(stored()).toEqual([{ org_id: 1, name: 'Newer', project_count: 3 }]);
      expect(found('oldest')).toEqual([]);
    });

    it('keeps the stored record over one of the same time', () => {
      file.loadProjects('H2020', of('1', 'First', '2024-01-01 00:00:00'));
      file.loadProjects('HORIZON', of('2', 'Second', '2024-01-01 00:00:00'));
      expect(stored()).toEqual([{ org_id: 1, name: 'First', project_count: 2 }]);
    });

    it('stays when one of them loads again without a newer record', () => {
      file.loadProjects('H2020', of('1', 'Newer', '2024-01-01 00:00:00'));
      file.loadProjects('HORIZON', of('2', 'Older', '2020-01-01 00:00:00'));
      file.loadProjects('H2020', of('1', 'Older again', '2020-01-01 00:00:00'));
      file.loadProjects('HORIZON', of('2', 'Older again', '2020-01-01 00:00:00'));
      expect(stored()).toEqual([{ org_id: 1, name: 'Newer', project_count: 2 }]);
      expect(found('newer')).toEqual(['Newer']);
    });

    it('stays while one of them has it, and goes with the last', () => {
      const other = [{ id: '9', participants: [SAMPLE] }];
      file.loadProjects('H2020', of('1', 'Example', '2024-01-01 00:00:00'));
      file.loadProjects('HORIZON', of('2', 'Example', '2024-01-01 00:00:00'));
      file.loadProjects('H2020', other);
      expect(found('example')).toEqual(['Example']);
      file.loadProjects('HORIZON', [{ id: '10', participants: [SAMPLE] }]);
      expect(file.rows('SELECT name, project_count FROM org')).toEqual([
        { name: 'SAMPLE INSTITUTE', project_count: 2 },
      ]);
      expect(found('example')).toEqual([]);
    });
  });
});
