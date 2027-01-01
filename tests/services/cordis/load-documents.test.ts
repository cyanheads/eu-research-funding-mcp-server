/**
 * @fileoverview Tests for loading deliverables and report summaries: what each holds, what stands in
 * for a value that CORDIS does not publish, and files that are not as known.
 * @module tests/services/cordis/load-documents.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { beforeEach, describe, expect, it } from 'vitest';
import { deliverableBundle, reportBundle, reportFile } from '../../helpers/cordis-bundle.js';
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

function failure(load: () => unknown): unknown {
  try {
    load();
  } catch (error) {
    return error;
  }
  throw new Error('The bundle was loaded without an error.');
}

/** Titles of the documents that a full-text expression finds. */
const found = (expression: string) =>
  file
    .rows<{ title: string }>(
      `SELECT title FROM doc WHERE pk IN (SELECT rowid FROM doc_fts WHERE doc_fts MATCH ?)
       ORDER BY pk`,
      expression,
    )
    .map(({ title }) => title);

it('stores titles on one line, and no address with white space inside', () => {
  file.loadReports('HORIZON', [{ projectId: '1', title: 'One\n# two', summary: 'a\nb' }]);
  file.loadDeliverables('HORIZON', [
    { projectID: '1', description: 'One\r# two', url: 'https://example.org/a\r# b' },
  ]);
  expect(file.rows('SELECT kind, title, url FROM doc ORDER BY kind')).toEqual([
    {
      kind: 'deliverable',
      title: 'One # two',
      url: 'https://cordis.europa.eu/project/id/1/results',
    },
    { kind: 'report', title: 'One # two', url: 'https://cordis.europa.eu/project/id/1/reporting' },
  ]);
  expect(file.rows('SELECT summary FROM doc_text')).toEqual([{ summary: 'a\nb' }]);
});

it('indexes decoded prose and keeps real NBSP acronyms searchable', () => {
  file.loadReports('FP7', [
    { projectId: '1', title: 'Meeting&nbsp;notes', summary: '10 &nbsp;to 11 July' },
    { projectId: '2', title: 'Prescribing', summary: 'Trial (NBSP)' },
  ]);
  file.loadDeliverables('HORIZON', [
    { projectID: '3', description: 'Plan&nbsp;for &ldquo;water&rdquo;' },
    { projectID: '4', description: 'NBSP protocol' },
  ]);
  expect(found('nbsp').sort()).toEqual(['NBSP protocol', 'Prescribing']);
  expect(found('water')).toEqual(['Plan for “water”']);
  expect(found('meeting')).toEqual(['Meeting notes']);
  expect(file.rows('SELECT summary FROM doc_text ORDER BY pk')).toEqual([
    { summary: '10  to 11 July' },
    { summary: 'Trial (NBSP)' },
  ]);
});

describe('a deliverable', () => {
  it('has its type, description, and link', () => {
    const loaded = file.loadDeliverables('H2020', [
      {
        projectID: '800001',
        deliverableType: 'Documents, reports',
        description: 'Plan for the "field tests"; second issue',
        url: 'https://example.org/download?documentIds=1&appId=PPGMS',
      },
    ]);
    expect(loaded).toEqual({ rows: 1 });
    expect(file.rows('SELECT * FROM doc')).toEqual([
      {
        pk: 810_000_000,
        kind: 'deliverable',
        project_id: '800001',
        type: 'Documents, reports',
        title: 'Plan for the "field tests"; second issue',
        period_from: null,
        period_to: null,
        url: 'https://example.org/download?documentIds=1&appId=PPGMS',
      },
    ]);
    expect(found('field test')).toEqual(['Plan for the "field tests"; second issue']);
    expect(file.rows('SELECT * FROM doc_text')).toEqual([]);
  });

  it('without a link points to the results of its project', () => {
    file.loadDeliverables('HORIZON', [{ projectID: '101000001', description: 'A plan' }]);
    expect(file.value('SELECT url FROM doc')).toBe(
      'https://cordis.europa.eu/project/id/101000001/results',
    );
  });

  it.each(['', '-', 'N/A'])('described as %j says so, and no search finds it', (description) => {
    file.loadDeliverables('HORIZON', [{ projectID: '1', description }]);
    expect(file.rows('SELECT title, type FROM doc')).toEqual([
      { title: 'No description published', type: null },
    ]);
    expect(found('description OR published')).toEqual([]);
  });

  it('is loaded once for each record, in their order', () => {
    const records = ['B', 'A', 'B'].map((description) => ({ projectID: '1', description }));
    expect(file.loadDeliverables('H2020', records)).toEqual({ rows: 3 });
    expect(file.rows('SELECT pk, title FROM doc ORDER BY pk')).toEqual([
      { pk: 810_000_000, title: 'B' },
      { pk: 810_000_001, title: 'A' },
      { pk: 810_000_002, title: 'B' },
    ]);
  });

  it.each<[string, ArchiveFiles]>([
    ['no table', deliverableBundle([], { 'projectDeliverables.csv': null })],
    ['a table in a folder', { 'csv/projectDeliverables.csv': '"a"\n' }],
    ['a table without records', deliverableBundle([])],
    ['an empty table', deliverableBundle([], { 'projectDeliverables.csv': '' })],
    [
      'a table without its links',
      { 'projectDeliverables.csv': '"deliverableType";"description";"projectID"\n"a";"b";"1"\n' },
    ],
    ['a record without a project', deliverableBundle([{ description: 'A plan' }])],
  ])('fails to load from a bundle with %s', (_, files) => {
    expect(failure(() => file.loadDeliverables('H2020', files))).toMatchObject(UNEXPECTED);
  });
});

describe('a report', () => {
  it('has its period and three texts, and is found by the words of each', () => {
    const loaded = file.loadReports('HORIZON', [
      {
        projectId: '101000001',
        title: 'Periodic Reporting for period 1 - INVENT1',
        summary: 'We mix salts.<br/>R&amp;amp;D is &lt;1&gt; year.',
        workPerformed: 'Built <p>three pumps',
        finalResults: 'Cheaper turbines',
        periodFrom: '2023-10-01',
        periodTo: '2024-09-30',
      },
    ]);
    expect(loaded).toEqual({ rows: 1 });
    const title = 'Periodic Reporting for period 1 - INVENT1';
    expect(file.rows('SELECT * FROM doc')).toEqual([
      {
        pk: 920_000_000,
        kind: 'report',
        project_id: '101000001',
        type: null,
        title,
        period_from: '2023-10-01',
        period_to: '2024-09-30',
        url: 'https://cordis.europa.eu/project/id/101000001/reporting',
      },
    ]);
    expect(file.rows('SELECT * FROM doc_text')).toEqual([
      {
        pk: 920_000_000,
        summary: 'We mix salts.\nR&D is <1> year.',
        work_performed: 'Built \nthree pumps',
        final_results: 'Cheaper turbines',
      },
    ]);
    for (const word of ['salt', 'pump', 'turbine', 'title : invent1', '"R D"']) {
      expect(found(word), word).toEqual([title]);
    }
  });

  it('of FP6 has a summary and nothing else', () => {
    file.loadReports('FP6', [
      { projectId: '13641', title: 'Final Report Summary - INVENT', summary: 'It worked.' },
      { projectId: '13642', title: 'Final Report Summary - EMPTY', summary: 'Not available' },
    ]);
    expect(file.rows('SELECT period_from, period_to FROM doc LIMIT 1')).toEqual([
      { period_from: null, period_to: null },
    ]);
    expect(file.rows('SELECT * FROM doc_text ORDER BY pk')).toEqual([
      { pk: 620_000_000, summary: 'It worked.', work_performed: null, final_results: null },
      { pk: 620_000_001, summary: null, work_performed: null, final_results: null },
    ]);
  });

  it('is read from every JSON file, wherever it is, and from no other file', () => {
    const report = JSON.stringify(reportFile({ projectId: '1', title: 'In a folder' }));
    const loaded = file.loadReports('FP7', { 'json/a.json': report, 'notes.txt': 'x' });
    expect(loaded).toEqual({ rows: 1 });
  });

  const whole = reportFile({ projectId: '1', title: 'A report' });
  const associations = (...items: object[]) => ({ ...whole, relations: { associations: items } });

  it.each<[string, unknown]>([
    ['is cut', JSON.stringify(whole).slice(0, -5)],
    ['has no title', { ...whole, title: ' ' }],
    ['has a period in words', { ...whole, periodFrom: 'October 2023' }],
    ['has a day that does not exist', { ...whole, periodTo: '2023-02-30' }],
    ['names no relations', { ...whole, relations: undefined }],
    ['names no project', associations({ contenttype: 'organization', rcn: '1' })],
    ['names a project without a number', associations({ contenttype: 'project' })],
    ['is a list', []],
  ])('that %s fails the load, and the message names its file', (_, content) => {
    const text = typeof content === 'string' ? content : JSON.stringify(content);
    const files = reportBundle([{ projectId: '1', title: 'Good' }], { 'result-2.json': text });
    const error = failure(() => file.loadReports('HORIZON', files));
    expect(error).toMatchObject(UNEXPECTED);
    expect(String(error)).toContain('result-2.json');
  });

  it('has to be in the bundle', () => {
    expect(failure(() => file.loadReports('HORIZON', { 'readme.txt': 'x' }))).toMatchObject(
      UNEXPECTED,
    );
  });
});
