/**
 * @fileoverview Tests for loading a bundle of projects: where each value goes, the codes and texts a
 * project is found by, and bundles that are not as known.
 * @module tests/services/cordis/load-projects.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ProgrammeCode } from '@/services/mirror/types.js';
import { projectBundle, quotedTwice, type SourceProject } from '../../helpers/cordis-bundle.js';
import { type CordisFile, createCordisFile } from '../../helpers/cordis-file.js';
import type { ArchiveFiles } from '../../helpers/zip-file.js';

const UNEXPECTED = {
  code: JsonRpcErrorCode.SerializationError,
  data: { reason: 'unexpected_format' },
};

let file: CordisFile;

beforeEach(async () => {
  file = await createCordisFile();
});

function failure(source: ArchiveFiles, programme: ProgrammeCode = 'HORIZON'): unknown {
  try {
    file.loadProjects(programme, source);
  } catch (error) {
    return error;
  }
  throw new Error('The bundle was loaded without an error.');
}

/** Grant numbers of the projects that a full-text expression finds. */
function found(expression: string): unknown[] {
  return file
    .rows<{ id: string }>(
      `SELECT id FROM project WHERE pk IN (
         SELECT rowid FROM project_fts WHERE project_fts MATCH ?
       ) ORDER BY pk`,
      expression,
    )
    .map(({ id }) => id);
}

const FULL: SourceProject = {
  id: '101000001',
  acronym: 'INVENT1',
  status: 'SIGNED',
  title: 'Invented cells in the field',
  startDate: '2022-09-01',
  endDate: '2025-08-31',
  terminationDate: '',
  totalCost: '2500000,5',
  ecMaxContribution: '2073781,25',
  ecSignatureDate: '2021-12-31',
  frameworkProgramme: 'HORIZON',
  masterCall: 'HORIZON-CL5-2021-D2-01',
  subCall: 'HORIZON-CL5-2021-D2-01-sub',
  fundingScheme: 'HORIZON-RIA',
  objective: 'We test cells.<br/>R&amp;D on salt.',
  contentUpdateDate: '2026-03-27 15:10:23',
  rcn: '237915',
  grantDoi: '10.3030/101000001',
  keywords: 'batteries, storage',
  topics: [['HORIZON-CL5-2021-D2-01-11', 'Storage for grids']],
  parts: [['HORIZON.2.5', 'Climate, Energy and Mobility', true]],
  fields: [['/23/53/373', 'natural sciences/chemical sciences/electrochemistry']],
  priorities: { climate: '100', digitalAgenda: '40', ai: '0' },
  participants: [{ name: 'EXAMPLE UNIVERSITY', country: 'BE' }],
};

describe('a project', () => {
  it('has each published value in its place', () => {
    expect(file.loadProjects('HORIZON', [FULL])).toEqual({ rows: 1 });
    const pk = 90_000_000;
    expect(file.rows('SELECT * FROM project')).toEqual([
      {
        pk,
        prog: 'HORIZON',
        id: '101000001',
        acronym: 'INVENT1',
        title: 'Invented cells in the field',
        status: 'SIGNED',
        start_date: '2022-09-01',
        end_date: '2025-08-31',
        termination_date: null,
        signed_date: '2021-12-31',
        start_year: 2022,
        signed_year: 2021,
        grant_cents: 207_378_125,
        cost_cents: 250_000_050,
        scheme: 'HORIZON-RIA',
        topic: 'HORIZON-CL5-2021-D2-01-11',
        master_call: 'HORIZON-CL5-2021-D2-01',
        sub_call: 'HORIZON-CL5-2021-D2-01-sub',
        main_part: 'HORIZON.2.5',
        never_started: 0,
        grant_doi: '10.3030/101000001',
        n_part: 1,
        n_org: 1,
        coord_pk: pk,
        updated: '2026-03-27',
        acronym_key: 'invent1',
      },
    ]);
    expect(file.rows('SELECT * FROM project_text')).toEqual([
      { pk, keywords: 'batteries, storage', objective: 'We test cells.\nR&D on salt.' },
    ]);
    expect(file.rows('SELECT * FROM project_code ORDER BY code_key')).toEqual([
      { code_key: 'HORIZON-CL5-2021-D2-01', project_pk: pk, kind: 'call' },
      { code_key: 'HORIZON-CL5-2021-D2-01-11', project_pk: pk, kind: 'topic' },
      { code_key: 'HORIZON-CL5-2021-D2-01-SUB', project_pk: pk, kind: 'call' },
    ]);
    expect(file.rows('SELECT priority, weight FROM project_priority ORDER BY priority')).toEqual([
      { priority: 'ai', weight: 0 },
      { priority: 'climate', weight: 100 },
      { priority: 'digital_agenda', weight: 40 },
    ]);
  });

  it('has null for everything that an early programme does not publish', () => {
    file.loadProjects('FP1', [
      { id: 'ST2*0480', title: 'An early project', participants: [] },
      { id: '1017' },
    ]);
    expect(file.rows("SELECT * FROM project WHERE id = 'ST2*0480'")).toEqual([
      {
        pk: 10_000_000,
        prog: 'FP1',
        id: 'ST2*0480',
        acronym: null,
        title: 'An early project',
        status: null,
        start_date: null,
        end_date: null,
        termination_date: null,
        signed_date: null,
        start_year: null,
        signed_year: null,
        grant_cents: null,
        cost_cents: null,
        scheme: null,
        topic: null,
        master_call: null,
        sub_call: null,
        main_part: 'EXAMPLE-1',
        never_started: 0,
        grant_doi: null,
        n_part: 0,
        n_org: 0,
        coord_pk: null,
        updated: null,
        acronym_key: null,
      },
    ]);
    expect(file.rows('SELECT * FROM project_text ORDER BY pk LIMIT 1')).toEqual([
      { pk: 10_000_000, keywords: null, objective: null },
    ]);
  });

  it.each([
    ['grant', 'ecMaxContribution', 'grant_cents'],
    ['cost', 'totalCost', 'cost_cents'],
  ])('has no %s when 0 is published for it', (_, column, stored) => {
    file.loadProjects('H2020', [
      { id: '1', [column]: '0' },
      { id: '2', [column]: '0,00' },
      { id: '3', [column]: '0.01' },
    ]);
    expect(file.rows(`SELECT ${stored} AS cents FROM project ORDER BY pk`)).toEqual([
      { cents: null },
      { cents: null },
      { cents: 1 },
    ]);
  });

  it.each([
    ['before it started', '2020-01-01', '2019-12-31', 1],
    ['on the day it started', '2020-01-01', '2020-01-01', 1],
    ['a day after it started, with a time', '2020-01-01', '2020-01-02 00:00:00', 0],
    ['without a start date', '', '2020-01-02', 0],
  ])('that was terminated %s', (_, startDate, terminationDate, neverStarted) => {
    file.loadProjects('H2020', [{ id: '1', startDate, terminationDate }]);
    expect(file.rows('SELECT termination_date, never_started FROM project')).toEqual([
      { termination_date: terminationDate.slice(0, 10), never_started: neverStarted },
    ]);
  });

  it('keeps quotations, line separators, and semicolons of its texts', () => {
    const title = '"SALT" - "SUGAR"; the "Fit for 55" package';
    const objective = 'First line\u2028second "line"; third';
    file.loadProjects('HORIZON', [{ id: '1', title, objective: quotedTwice(objective) }]);
    expect(file.value('SELECT title FROM project')).toBe(title);
    expect(file.value('SELECT objective FROM project_text')).toBe(objective);
  });

  it('is found by the words of every text and code title it has', () => {
    file.loadProjects('HORIZON', [FULL, { id: '2', title: 'Another one' }]);
    for (const column of [
      'acronym : invent1',
      'title : cells',
      'keywords : battery',
      'topic : grid',
      'field : electrochemistry',
      'objective : salt',
    ]) {
      expect(found(column), column).toEqual(['101000001']);
    }
    expect(found('field : chemical')).toEqual([]);
    expect(found('nothing')).toEqual([]);
  });

  it('is found by a word without its accents', () => {
    file.loadProjects('HORIZON', [{ id: '1', title: 'Énergie für Łódź, CO₂ und Straßen' }]);
    for (const word of ['energie', 'fur', 'lodz', 'co2', 'strassen']) {
      expect(found(word), word).toEqual(['1']);
    }
  });
});

it('stores every value but the objective on one line', () => {
  const broken = 'One\r\r# two  three';
  const line = 'One # two three';
  file.loadProjects('HORIZON', [
    {
      id: '101000001',
      acronym: broken,
      title: broken,
      keywords: broken,
      objective: broken,
      topics: [['HORIZON-INV-1', broken]],
      participants: [{ name: broken, shortName: broken, city: broken, country: 'BE' }],
    },
  ]);
  expect(file.rows('SELECT acronym, title FROM project')).toEqual([{ acronym: line, title: line }]);
  expect(file.rows('SELECT keywords, objective FROM project_text')).toEqual([
    { keywords: line, objective: broken },
  ]);
  expect(file.rows('SELECT title FROM topic')).toEqual([{ title: line }]);
  expect(file.rows('SELECT name, short_name, city FROM org')).toEqual([
    { name: line, short_name: line, city: line },
  ]);
});

describe('call topics', () => {
  const topicRows = () => file.rows('SELECT code_key, prog, code, title FROM topic ORDER BY code');

  it('of a code that stands for two topics have no title, and each project keeps its own', () => {
    file.loadProjects('FP3', [
      { id: 'A1', topics: [['1.1', 'Soil science']] },
      { id: 'A2', topics: [['1.1', 'Marine fish stocks']] },
      { id: 'A3', topics: [['2.1', 'Wind maps']] },
      { id: 'A4', topics: [['2.1', 'WIND  maps.']] },
    ]);
    expect(topicRows()).toEqual([
      { code_key: '1.1', prog: 'FP3', code: '1.1', title: null },
      { code_key: '2.1', prog: 'FP3', code: '2.1', title: 'Wind maps' },
    ]);
    expect(file.rows('SELECT code_key, title FROM project_topic ORDER BY project_pk')).toEqual([
      { code_key: '1.1', title: 'Soil science' },
      { code_key: '1.1', title: 'Marine fish stocks' },
      { code_key: '2.1', title: 'Wind maps' },
      { code_key: '2.1', title: 'WIND maps.' },
    ]);
    expect(found('topic : soil')).toEqual(['A1']);
    expect(found('topic : fish')).toEqual(['A2']);
  });

  it('are all kept when a project has several, and the first in the table is its own', () => {
    const topics = [
      ['ENERGY.2', 'Fuel cells'],
      ['ENERGY.1', 'Wind'],
      ['energy.2', 'Fuel cells again'],
    ] as const;
    file.loadProjects('FP7', [{ id: '1', topics }]);
    expect(file.value('SELECT topic FROM project')).toBe('ENERGY.2');
    expect(file.rows('SELECT code_key, title FROM project_topic ORDER BY code_key')).toEqual([
      { code_key: 'ENERGY.1', title: 'Wind' },
      { code_key: 'ENERGY.2', title: 'Fuel cells' },
    ]);
  });

  it('take their title from the first record that has one, and none when no record does', () => {
    file.loadProjects('FP7', [
      { id: '1', topics: [['A-1', '']] },
      { id: '2', topics: [['A-1', 'Fuel cells']] },
      { id: '3', topics: [['A-2', '-']] },
      { id: '4', topics: [['', 'A title without a code']] },
    ]);
    expect(topicRows()).toEqual([
      { code_key: 'A-1', prog: 'FP7', code: 'A-1', title: 'Fuel cells' },
      { code_key: 'A-2', prog: 'FP7', code: 'A-2', title: null },
    ]);
  });

  it('of one code in two programmes stay apart', () => {
    file.loadProjects('H2020', [{ id: '1', topics: [['ERC', 'European Research Council']] }]);
    file.loadProjects('HORIZON', [{ id: '2', topics: [['ERC', 'ERC grants']] }]);
    expect(topicRows().map(({ prog, title }) => [prog, title])).toEqual([
      ['H2020', 'European Research Council'],
      ['HORIZON', 'ERC grants'],
    ]);
  });
});

describe('programme parts', () => {
  /** The parts of a project by code: `main`, `counted` for one below the main part, or `other`. */
  function filedUnder(programme: ProgrammeCode, parts: NonNullable<SourceProject['parts']>) {
    file.loadProjects(programme, [{ id: '1', parts }]);
    const rows = file.rows<{ code: string; counted: number; is_main: number }>(
      'SELECT code, is_main, counted FROM project_part ORDER BY code',
    );
    expect(rows.filter(({ is_main }) => is_main).map(({ code }) => code)).toEqual([
      file.value('SELECT main_part FROM project'),
    ]);
    return Object.fromEntries(
      rows.map(({ code, counted, is_main }) => {
        if (is_main) expect(counted).toBe(1);
        return [code, is_main ? 'main' : counted ? 'counted' : 'other'];
      }),
    );
  }

  it('count the main part and what lies below it, not what only starts the same', () => {
    expect(
      filedUnder('HORIZON', [
        ['HORIZON.2.10', 'Ten'],
        ['HORIZON.2.1', 'One', true],
        ['HORIZON.2.1.3', 'One three'],
        ['HORIZON.2', 'Two'],
        ['HORIZON.3.1', 'Other'],
      ]),
    ).toEqual({
      'HORIZON.2': 'other',
      'HORIZON.2.1': 'main',
      'HORIZON.2.1.3': 'counted',
      'HORIZON.2.10': 'other',
      'HORIZON.3.1': 'other',
    });
  });

  it('of H2020 end with a dot', () => {
    expect(
      filedUnder('H2020', [
        ['H2020-EU.1.', 'Excellent science', true],
        ['H2020-EU.1.1.', 'ERC'],
        ['H2020-EU.1.10.', 'Ten'],
        ['H2020-EU.10.', 'Other'],
        ['H2020-Euratom', 'Euratom'],
      ]),
    ).toEqual({
      'H2020-EU.1.': 'main',
      'H2020-EU.1.1.': 'counted',
      'H2020-EU.1.10.': 'counted',
      'H2020-EU.10.': 'other',
      'H2020-Euratom': 'other',
    });
  });

  it('of Euratom in Horizon Europe lie below it under other names', () => {
    expect(
      filedUnder('HORIZON', [
        ['EURATOM2027', 'Euratom', true],
        ['EURATOM.1.2', 'Fission'],
        ['EURATOMIC', 'Not a part of it'],
        ['HORIZON.1', 'Other'],
      ]),
    ).toEqual({
      'EURATOM.1.2': 'counted',
      EURATOM2027: 'main',
      EURATOMIC: 'other',
      'HORIZON.1': 'other',
    });
  });

  it('of Euratom in H2020 follow a dash', () => {
    expect(
      filedUnder('H2020', [
        ['H2020-Euratom', 'Euratom', true],
        ['H2020-Euratom-1.1.', 'Fission'],
        ['H2020-EU.1.', 'Other'],
      ]),
    ).toEqual({ 'H2020-EU.1.': 'other', 'H2020-Euratom': 'main', 'H2020-Euratom-1.1.': 'counted' });
  });

  it('take the first flagged as the main one, and the first of all when none is', () => {
    expect(
      filedUnder('H2020', [
        ['A.1.', 'a'],
        ['B.1.', 'b', true],
        ['C.1.', 'c', true],
      ]),
    ).toEqual({ 'A.1.': 'other', 'B.1.': 'main', 'C.1.': 'other' });
  });
});

describe('fields of science', () => {
  const fieldsOf = (id: string) =>
    file
      .rows<{ code: string }>(
        `SELECT f.code FROM field f JOIN project_field l USING (field_id)
         JOIN project p ON p.pk = l.project_pk WHERE p.id = ? ORDER BY f.code`,
        id,
      )
      .map(({ code }) => code);

  it('come with every field above them, which no project is filed under', () => {
    file.loadProjects('HORIZON', [
      {
        id: '1',
        fields: [
          ['/23/53/373', 'natural sciences/chemical sciences/Électrochemistry'],
          ['/23/53', 'natural sciences/chemical sciences'],
          ['/23/53/373', 'natural sciences/chemical sciences/Électrochemistry'],
        ],
      },
      { id: '2', fields: [['/23', 'natural sciences']] },
      { id: '3' },
    ]);
    expect(file.rows('SELECT code, title, title_key, path FROM field ORDER BY code')).toEqual([
      {
        code: '/23',
        title: 'natural sciences',
        title_key: 'natural sciences',
        path: 'natural sciences',
      },
      {
        code: '/23/53',
        title: 'chemical sciences',
        title_key: 'chemical sciences',
        path: 'natural sciences/chemical sciences',
      },
      {
        code: '/23/53/373',
        title: 'Électrochemistry',
        title_key: 'electrochemistry',
        path: 'natural sciences/chemical sciences/Électrochemistry',
      },
    ]);
    expect(fieldsOf('1')).toEqual(['/23/53', '/23/53/373']);
    expect(fieldsOf('2')).toEqual(['/23']);
    expect(fieldsOf('3')).toEqual([]);
  });

  it('that the bundle never names count as the nearest one above that it does', () => {
    file.loadProjects('HORIZON', [
      { id: '1', fields: [['/23/53/373/9', '']] },
      { id: '2', fields: [['/23/53', 'natural sciences/chemical sciences']] },
      { id: '3', fields: [['/99/1', '']] },
    ]);
    expect(fieldsOf('1')).toEqual(['/23/53']);
    expect(fieldsOf('3')).toEqual([]);
    expect(found('field : chemical')).toEqual(['1', '2']);
  });

  it('keep their key when another programme names them too', () => {
    const path = 'natural sciences/chemical sciences';
    file.loadProjects('HORIZON', [{ id: '1', fields: [['/23/53', path]] }]);
    const before = file.rows('SELECT field_id, code FROM field ORDER BY code');
    file.loadProjects('H2020', [{ id: '2', fields: [['/23/53', path]] }]);
    expect(file.rows('SELECT field_id, code FROM field ORDER BY code')).toEqual(before);
    expect([fieldsOf('1'), fieldsOf('2')]).toEqual([['/23/53'], ['/23/53']]);
  });
});

describe('a bundle', () => {
  const files = projectBundle([FULL]);
  const without = (name: string) => projectBundle([FULL], { [name]: null });

  it.each(['topics.csv', 'euroSciVoc.csv', 'policyPriorities.csv'])('can lack %s', (name) => {
    expect(file.loadProjects('HORIZON', without(name))).toEqual({ rows: 1 });
    const [topics, fields, priorities] = ['project_topic', 'project_field', 'project_priority'].map(
      (table) => file.value(`SELECT COUNT(*) FROM ${table}`),
    );
    expect({ topics, fields, priorities }).toEqual({
      topics: name === 'topics.csv' ? 0 : 1,
      fields: name === 'euroSciVoc.csv' ? 0 : 1,
      priorities: name === 'policyPriorities.csv' ? 0 : 3,
    });
  });

  it.each(['project.csv', 'organization.csv', 'legalBasis.csv'])('fails without %s', (name) => {
    const error = failure(without(name));
    expect(error).toMatchObject(UNEXPECTED);
    expect(String(error)).toContain(name);
  });

  it('fails when its tables are in a folder', () => {
    const inFolder = Object.entries(files).map(([name, content]) => [`csv/${name}`, content]);
    expect(failure(Object.fromEntries(inFolder))).toMatchObject(UNEXPECTED);
  });

  it.each([
    ['project.csv', 'grantDoi'],
    ['organization.csv', 'netEcContribution'],
    ['legalBasis.csv', 'uniqueProgrammePart'],
    ['topics.csv', 'topic'],
    ['euroSciVoc.csv', 'euroSciVocPath'],
    ['policyPriorities.csv', 'cleanAir'],
  ])('fails when %s has no column %s', (name, column) => {
    const table = String(files[name]).replace(`"${column}"`, '"renamed"');
    const error = failure({ ...files, [name]: table });
    expect(error).toMatchObject(UNEXPECTED);
    expect(String(error)).toContain(`${name} has no column ${column}`);
  });

  it('can have a column that is new and columns in another order', () => {
    const table = '"projectID";"added";"title";"legalBasis";"uniqueProgrammePart"\n';
    const record = '"101000001";"x";"Climate";"HORIZON.2.5";"true"\n';
    file.loadProjects('HORIZON', { ...files, 'legalBasis.csv': table + record });
    expect(file.rows('SELECT code, title, prog FROM part')).toEqual([
      { code: 'HORIZON.2.5', title: 'Climate', prog: 'HORIZON' },
    ]);
  });

  it('fails when its tables hold no records', () => {
    const headers = Object.fromEntries(
      Object.entries(files).map(([name, content]) =>
        name.endsWith('.csv')
          ? [name, String(content).slice(0, String(content).indexOf('\n') + 1)]
          : [name, content],
      ),
    );
    expect(failure(headers)).toMatchObject(UNEXPECTED);
    expect(failure({ ...headers, 'project.csv': '' })).toMatchObject(UNEXPECTED);
  });

  it.each(['organization.csv', 'legalBasis.csv'])(
    'fails when %s holds no records while there are projects',
    (name) => {
      const content = String(files[name]);
      const header = content.slice(0, content.indexOf('\n') + 1);
      expect(failure({ ...files, [name]: header })).toMatchObject(UNEXPECTED);
    },
  );

  it.each([
    'organization.csv',
    'legalBasis.csv',
    'topics.csv',
    'euroSciVoc.csv',
    'policyPriorities.csv',
  ])('fails when %s names a project that it does not hold', (name) => {
    const table = String(files[name]).replace('"101000001"', '"101000002"');
    const error = failure({ ...files, [name]: table });
    expect(error).toMatchObject(UNEXPECTED);
    expect(String(error)).toMatch(/101000002/);
  });

  it('fails when it holds a grant number twice', () => {
    expect(failure(projectBundle([{ id: '1' }, { id: '2' }, { id: '1' }]))).toMatchObject(
      UNEXPECTED,
    );
  });

  it.each<[string, Partial<SourceProject>]>([
    ['a date that does not exist', { startDate: '2022-02-30' }],
    ['a date in another form', { endDate: '31/12/2022' }],
    ['a date without a day', { ecSignatureDate: '2022-05' }],
    ['a termination in words', { terminationDate: 'terminated' }],
    ['an amount in words', { ecMaxContribution: 'one million' }],
    ['an amount with separators', { totalCost: '1.000.000,00' }],
    ['an amount below zero', { totalCost: '-1' }],
    ['a priority without a whole weight', { priorities: { climate: '40%' } }],
    ['no title', { title: '' }],
  ])('fails for a project with %s, and names table and line', (_, change) => {
    const error = failure(projectBundle([{ id: '1' }, { id: '2', ...change }]));
    expect(error).toMatchObject(UNEXPECTED);
    const [column = ''] = Object.keys(change);
    expect(String(error)).toMatch(
      column === 'priorities'
        ? /Line 2 of policyPriorities\.csv: climate/
        : new RegExp(`Line 3 of project\\.csv: ${column}`),
    );
  });
});
