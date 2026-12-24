/**
 * @fileoverview Tests for loading a dataset again: it replaces its own rows and no others, and a load
 * that fails half-way changes nothing.
 * @module tests/services/cordis/reload.test
 */

import { beforeEach, describe, expect, it } from 'vitest';
import {
  deliverableBundle,
  projectBundle,
  reportBundle,
  type SourceProject,
} from '../../helpers/cordis-bundle.js';
import { type CordisFile, createCordisFile } from '../../helpers/cordis-file.js';
import { withFlippedByte, zipOf } from '../../helpers/zip-file.js';

let file: CordisFile;

beforeEach(async () => {
  file = await createCordisFile();
});

const EXAMPLE = { name: 'EXAMPLE UNIVERSITY', country: 'BE', organisationID: '900000001' };

/** A project that puts a row in every table that projects fill. */
function project(id: string, subject: string, code: string): SourceProject {
  return {
    id,
    acronym: `${subject}-${id}`,
    title: `A project on ${subject}`,
    keywords: subject,
    objective: `We study ${subject}.`,
    ecMaxContribution: '1000',
    masterCall: `CALL-${subject}`,
    topics: [[`TOPIC-${subject}`, `Topic of ${subject}`]],
    parts: [[`PART-${subject}`, `Part of ${subject}`]],
    fields: [[`/1/${code}`, `sciences/${subject}`]],
    priorities: { climate: '100' },
    participants: [
      EXAMPLE,
      { name: `INSTITUTE OF ${subject}`, country: 'DE', netEcContribution: '1000' },
    ],
  };
}

const WIND = project('8001', 'wind', '10');
const SALT = project('8002', 'salt', '20');
const TREES = project('9001', 'trees', '30');

/** All documents there can be of the programmes, so that every table holds rows. */
function loadDocuments(): void {
  for (const programme of ['H2020', 'HORIZON'] as const) {
    const id = programme === 'H2020' ? '8001' : '9001';
    file.loadDeliverables(programme, [{ projectID: id, description: `A plan for ${id}` }]);
    file.loadReports(programme, [{ projectId: id, title: `Report ${id}`, summary: 'It works.' }]);
  }
}

describe('loading a programme again', () => {
  it('leaves the same rows when the bundle is the same', () => {
    file.loadProjects('H2020', [WIND, SALT]);
    file.loadProjects('HORIZON', [TREES]);
    loadDocuments();
    const before = file.dump();
    expect(Object.entries(before).filter(([, rows]) => rows.length === 0)).toEqual([
      ['loaded', []],
    ]);

    // Last, so that its organizations and fields get the keys they had.
    file.loadProjects('HORIZON', [TREES]);
    expect(file.dump()).toEqual(before);
  });

  it('gives what a first load of the new bundle gives', async () => {
    file.loadProjects('H2020', [WIND, SALT]);
    file.loadProjects('H2020', [TREES]);

    const fresh = await createCordisFile();
    fresh.loadProjects('H2020', [TREES]);
    // The number of a row in these two tables depends on what was there before.
    const tables = ({
      org,
      org_fts,
      field,
      project_field,
      participation,
      ...rest
    }: ReturnType<typeof fresh.dump>) => rest;
    expect(tables(file.dump())).toEqual(tables(fresh.dump()));
    const byName = [
      'SELECT org_key, name, project_count, identity_id = org_id AS stands_for_itself FROM org ORDER BY org_key',
      'SELECT code, title, title_key, path FROM field ORDER BY code',
      `SELECT x.pk, x.project_pk, o.org_key, x.role, x.share_cents, x.ord
         FROM participation x JOIN org o USING (org_id) ORDER BY x.pk`,
      'SELECT l.project_pk, f.code FROM project_field l JOIN field f USING (field_id)',
      "SELECT o.org_key FROM org o JOIN org_fts t ON t.rowid = o.org_id WHERE org_fts MATCH 'trees OR wind OR example'",
    ];
    for (const sql of byName) expect(file.rows(sql), sql).toEqual(fresh.rows(sql));
  });

  it('leaves the other programmes and all documents as they were', () => {
    file.loadProjects('HORIZON', [TREES]);
    file.loadProjects('FP7', [project('7001', 'waves', '40')]);
    loadDocuments();
    const others = () => ({
      projects: file.rows("SELECT * FROM project WHERE prog <> 'H2020' ORDER BY pk"),
      texts: file.rows('SELECT * FROM project_text WHERE pk NOT BETWEEN 80000000 AND 89999999'),
      codes: file.rows(
        'SELECT * FROM project_code WHERE project_pk NOT BETWEEN 80000000 AND 89999999',
      ),
      topics: file.rows("SELECT * FROM topic WHERE prog <> 'H2020'"),
      parts: file.rows("SELECT * FROM part WHERE prog <> 'H2020'"),
      ofProjects: ['project_topic', 'project_part', 'project_field', 'project_priority'].map(
        (table) =>
          file.rows(`SELECT * FROM ${table} WHERE project_pk NOT BETWEEN 80000000 AND 89999999`),
      ),
      participations: file.rows(
        'SELECT * FROM participation WHERE pk NOT BETWEEN 80000000 AND 89999999',
      ),
      documents: file.rows('SELECT * FROM doc ORDER BY pk'),
      documentTexts: file.rows('SELECT * FROM doc_text ORDER BY pk'),
      found: file.rows(
        `SELECT rowid FROM project_fts
         WHERE project_fts MATCH 'trees OR waves OR salt OR wind' AND rowid NOT BETWEEN 80000000 AND 89999999`,
      ),
    });
    const before = others();
    expect(before.projects).toHaveLength(2);
    file.loadProjects('H2020', [WIND, SALT]);
    expect(others()).toEqual(before);
    file.loadProjects('H2020', [WIND]);
    expect(others()).toEqual(before);
  });

  it('deletes the fields of science that no project has any more, and those above them', () => {
    const deep = (id: string, code: string, path: string) => ({
      id,
      fields: [[code, path] as const],
    });
    file.loadProjects('H2020', [
      deep('1', '/1/2/3/4', 'a/b/c/d'),
      deep('2', '/1/9', 'a/z'),
      deep('3', '/5/6/7', 'e/f/g'),
    ]);
    file.loadProjects('H2020', [deep('2', '/1/9', 'a/z')]);
    expect(file.rows('SELECT code FROM field ORDER BY code')).toEqual([
      { code: '/1' },
      { code: '/1/9' },
    ]);
  });
});

describe('loading documents again', () => {
  it('replaces those of one kind and programme only', () => {
    loadDocuments();
    file.loadDeliverables('H2020', [{ projectID: '8002', description: 'A new plan' }]);
    file.loadReports('HORIZON', [{ projectId: '9002', title: 'New report', summary: 'Salt.' }]);
    expect(file.rows('SELECT pk, kind, project_id, title FROM doc ORDER BY pk')).toEqual([
      { pk: 810_000_000, kind: 'deliverable', project_id: '8002', title: 'A new plan' },
      { pk: 820_000_000, kind: 'report', project_id: '8001', title: 'Report 8001' },
      { pk: 910_000_000, kind: 'deliverable', project_id: '9001', title: 'A plan for 9001' },
      { pk: 920_000_000, kind: 'report', project_id: '9002', title: 'New report' },
    ]);
    expect(file.rows('SELECT pk, summary FROM doc_text ORDER BY pk')).toEqual([
      { pk: 820_000_000, summary: 'It works.' },
      { pk: 920_000_000, summary: 'Salt.' },
    ]);
    const found = (word: string) =>
      file.rows('SELECT rowid AS pk FROM doc_fts WHERE doc_fts MATCH ? ORDER BY rowid', word);
    expect(found('plan')).toEqual([{ pk: 810_000_000 }, { pk: 910_000_000 }]);
    expect(found('works')).toEqual([{ pk: 820_000_000 }]);
    expect(found('8001')).toEqual([{ pk: 820_000_000 }]);
  });
});

describe('a load that fails half-way', () => {
  const later = (id: string) => ({ ...SALT, id });
  const files = projectBundle([WIND, later('8003')]);
  const broken = (name: string, from: string, to: string) => ({
    ...files,
    [name]: String(files[name]).replace(from, to),
  });

  beforeEach(() => {
    file.loadProjects('H2020', [SALT]);
    file.loadProjects('HORIZON', [TREES]);
    loadDocuments();
  });

  it.each<[string, () => unknown]>([
    ['the last project', () => broken('project.csv', '"8003"', '""')],
    ['the last participant', () => broken('organization.csv', '"1000";"";""', '"x";"";""')],
    ['the priorities', () => broken('policyPriorities.csv', '"8003"', '"8009"')],
    ['the checksum of the participants', () => withFlippedByte(zipOf(files), 'organization.csv')],
  ])('at %s leaves the file as it was', (_, source) => {
    const before = file.dump();
    expect(() => file.loadProjects('H2020', source() as Buffer)).toThrow(
      expect.objectContaining({ name: 'McpError' }),
    );
    expect(file.dump()).toEqual(before);
  });

  it('at a document leaves the file as it was', () => {
    const before = file.dump();
    const reports = reportBundle(
      [
        { projectId: '1', title: 'Good' },
        { projectId: '2', title: 'Bad' },
      ],
      { 'result-rcn-1001_en.json': '{' },
    );
    expect(() => file.loadReports('H2020', reports)).toThrow('result-rcn-1001_en.json');
    const deliverables = deliverableBundle([{ projectID: '1', description: 'Good' }, {}]);
    expect(() => file.loadDeliverables('H2020', deliverables)).toThrow('projectID is blank');
    expect(file.dump()).toEqual(before);
  });
});
