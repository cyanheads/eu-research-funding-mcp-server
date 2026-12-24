/**
 * @fileoverview Tests for reading the deliverables and reports of projects, and for searching them:
 * scope, order, passages around a match, and pages.
 * @module tests/services/cordis/document-reads.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import type { DocumentSearchArgs } from '@/services/cordis/types.js';
import { cordisOf, type Read, useSampleReads } from '../../helpers/reads.js';

const { read } = useSampleReads();

const DEFAULTS: DocumentSearchArgs = {
  deliverable_type: null,
  kinds: ['deliverable', 'report'],
  limit: 20,
  offset: 0,
  programmes: ['HORIZON', 'H2020', 'FP7', 'FP6'],
  project_ids: null,
  query: null,
};

const search = (args: Partial<DocumentSearchArgs>, reads: Read = read) =>
  reads('cordis.searchDocuments', { ...DEFAULTS, ...args });

/** The documents of an answer, as the project and the start of the kind: `800001 d`. */
const found = async (args: Partial<DocumentSearchArgs>, reads?: Read) => {
  const { documents, total } = await search(args, reads);
  expect(total).toBe(documents.length);
  return documents.map(({ kind, project_id }) => `${project_id} ${kind.charAt(0)}`);
};

const titles = async (args: Partial<DocumentSearchArgs>, reads?: Read) =>
  (await search(args, reads)).documents.map(({ title }) => title);

const documentsOf = async (project_ids: string[], reads: Read = read) =>
  (await reads('cordis.documents', { kinds: ['deliverable', 'report'], project_ids })).documents;

describe('the documents of a project', () => {
  it('are its deliverables in file order and its report', async () => {
    expect(await documentsOf(['800001'])).toEqual([
      {
        project_id: '800001',
        deliverables: [
          {
            title: null,
            description: 'Plan for collecting batteries',
            type: 'Documents, reports',
            url: 'https://example.org/download?documentIds=1',
          },
          {
            title: null,
            description: 'No description published',
            type: 'Other',
            url: 'https://example.org/download?documentIds=2',
          },
        ],
        report: {
          title: 'Periodic Reporting for period 2 - RECELL (Battery recycling)',
          period_from: '2022-01-01',
          period_to: '2023-12-31',
          summary: 'Most lithium is lost today.',
          work_performed: 'We ran a pilot plant.',
          final_results: 'The plant recovers 90% of the lithium.',
          url: 'https://cordis.europa.eu/project/id/800001/reporting',
        },
      },
    ]);
  });

  it('come for the kinds asked for, and empty for the others', async () => {
    const only = async (kind: 'deliverable' | 'report') =>
      (await read('cordis.documents', { kinds: [kind], project_ids: ['101000001'] })).documents;
    expect(await only('deliverable')).toEqual([
      {
        project_id: '101000001',
        deliverables: [
          {
            title: null,
            description: 'Fire tests of solid cells',
            type: 'Documents, reports',
            url: 'https://cordis.europa.eu/project/id/101000001/results',
          },
        ],
        report: null,
      },
    ]);
    expect(await only('report')).toMatchObject([
      { deliverables: [], report: { summary: 'Ships need safe cells.' } },
    ]);
  });

  it('come once per number, in the order asked, and empty without any', async () => {
    const documents = await documentsOf(['1001', '6001', 'NOTHING', '800001']);
    expect(
      documents.map(({ deliverables, project_id, report }) => [
        project_id,
        deliverables.length,
        report?.summary ?? null,
      ]),
    ).toEqual([
      ['1001', 0, null],
      ['6001', 0, 'The buses ran in two cities.'],
      ['NOTHING', 0, null],
      ['800001', 2, 'Most lithium is lost today.'],
    ]);
  });

  it('has the report whose period ends last, wherever the file lists it', async () => {
    const report = (title: string, periodTo?: string) => ({
      projectId: '101000001',
      title,
      ...(periodTo && { periodTo }),
    });
    const reads = await cordisOf({
      reports: {
        HORIZON: [
          report('First', '2023-08-31'),
          report('Third', '2025-08-31'),
          report('Second', '2024-08-31'),
          report('Undated'),
        ],
      },
    });
    expect((await documentsOf(['101000001'], reads))[0]?.report?.title).toBe('Third');
  });

  it('can have a report with every section empty', async () => {
    const reads = await cordisOf({
      reports: { HORIZON: [{ projectId: '101000001', title: 'An empty report', summary: ' ' }] },
    });
    expect((await documentsOf(['101000001'], reads))[0]?.report).toEqual({
      title: 'An empty report',
      period_from: null,
      period_to: null,
      summary: null,
      work_performed: null,
      final_results: null,
      url: 'https://cordis.europa.eu/project/id/101000001/reporting',
    });
    expect(await search({ query: 'empty' }, reads)).toMatchObject({
      total: 1,
      documents: [{ title: 'An empty report', snippet: null }],
    });
  });
});

describe('a search without a query', () => {
  it('lists every document by project, deliverables before reports', async () => {
    const { documents, revision, total } = await search({});
    expect(total).toBe(7);
    expect(revision).toBe(15);
    expect(
      documents.map(({ kind, programme, project_id }) => [project_id, programme, kind]),
    ).toEqual([
      ['101000001', 'HORIZON', 'deliverable'],
      ['101000001', 'HORIZON', 'report'],
      ['6001', 'FP6', 'report'],
      ['700001', 'FP7', 'report'],
      ['800001', 'H2020', 'deliverable'],
      ['800001', 'H2020', 'deliverable'],
      ['800001', 'H2020', 'report'],
    ]);
    expect(documents.at(-1)).toEqual({
      kind: 'report',
      programme: 'H2020',
      project_id: '800001',
      project_acronym: 'RECELL',
      type: null,
      title: 'Periodic Reporting for period 2 - RECELL (Battery recycling)',
      snippet: null,
      period_from: '2022-01-01',
      period_to: '2023-12-31',
      url: 'https://cordis.europa.eu/project/id/800001/reporting',
    });
  });
});

describe('the scope of a search', () => {
  it.each([
    ['one kind', { kinds: ['deliverable'] }, ['101000001 d', '800001 d', '800001 d']],
    ['one programme', { programmes: ['FP6'] }, ['6001 r']],
    ['a programme without documents', { programmes: ['FP5'] }, []],
    [
      'a kind that a programme does not publish',
      { programmes: ['FP7'], kinds: ['deliverable'] },
      [],
    ],
    ['a type', { deliverable_type: 'Documents, reports' }, ['101000001 d', '800001 d']],
    [
      'a type typed otherwise',
      { deliverable_type: ' documents, REPORTS ' },
      ['101000001 d', '800001 d'],
    ],
    ['a type and a programme', { deliverable_type: 'Other', programmes: ['HORIZON'] }, []],
    ['a part of a type', { deliverable_type: 'Documents' }, []],
    ['a type, asked of reports', { deliverable_type: 'Other', kinds: ['report'] }, []],
    [
      'projects',
      { project_ids: ['800001', '6001'] },
      ['6001 r', '800001 d', '800001 d', '800001 r'],
    ],
    ['a project typed with a zero', { project_ids: ['006001'] }, ['6001 r']],
    [
      'a project by its address',
      { project_ids: ['https://cordis.europa.eu/project/id/6001'] },
      ['6001 r'],
    ],
    ['a project twice', { project_ids: ['6001', '006001'] }, ['6001 r']],
    ['a project outside the programmes', { project_ids: ['6001'], programmes: ['H2020'] }, []],
    ['a project without documents', { project_ids: ['101000002'] }, []],
    ['a project that does not exist', { project_ids: ['999999'] }, []],
    ['no project', { project_ids: [] }, []],
  ] satisfies [string, Partial<DocumentSearchArgs>, string[]][])(
    'is %s',
    async (_, args, documents) => {
      expect(await found(args)).toEqual(documents);
    },
  );

  it.each([
    ['one kind', { kinds: ['report'] }, ['101000001 r', '800001 r']],
    ['one programme', { programmes: ['H2020'] }, ['800001 d', '800001 r']],
    ['a type', { deliverable_type: 'Documents, reports' }, ['800001 d']],
    ['another type', { deliverable_type: 'Other' }, []],
    ['projects', { project_ids: ['101000001', '6001'] }, ['101000001 r']],
    ['projects without a match', { project_ids: ['6001'] }, []],
    ['no programme with documents', { programmes: ['FP1', 'FP5'] }, []],
  ] satisfies [string, Partial<DocumentSearchArgs>, string[]][])(
    'is %s for a query too',
    async (_, args, documents) => {
      expect((await found({ query: 'batteries', ...args })).sort()).toEqual(documents);
    },
  );

  it('takes the documents of the project meant, not of one whose number differs by a zero', async () => {
    const reads = await cordisOf({
      projects: { FP6: [{ id: '19991' }, { id: '019991' }] },
      reports: { FP6: [{ projectId: '19991', title: 'Of the short number' }] },
    });
    expect(await titles({ project_ids: ['19991'] }, reads)).toEqual(['Of the short number']);
    expect(await titles({ project_ids: ['019991'] }, reads)).toEqual([]);
  });

  it('takes documents whose projects are not loaded, without an acronym', async () => {
    const reads = await cordisOf({
      projects: { HORIZON: [{ id: '101000001', acronym: 'SEACELL' }] },
      deliverables: { HORIZON: [{ projectID: '101000001', description: 'A plan' }] },
      reports: { FP6: [{ projectId: '019991', title: 'A plan that was kept' }] },
    });
    const { documents } = await search(
      { query: 'plan', project_ids: ['19991', '101000001'] },
      reads,
    );
    expect(
      documents.map(({ programme, project_acronym, project_id }) => [
        project_id,
        programme,
        project_acronym,
      ]),
    ).toEqual([
      ['101000001', 'HORIZON', 'SEACELL'],
      ['019991', 'FP6', null],
    ]);
  });
});

describe('a query', () => {
  const report = (projectId: string, title: string, texts: Record<string, string> = {}) => ({
    projectId,
    title,
    ...texts,
  });

  it('finds words of titles and of every section, with other endings', async () => {
    expect((await found({ query: 'battery' })).sort()).toEqual([
      '101000001 r',
      '800001 d',
      '800001 r',
    ]);
    expect(await found({ query: 'pilot' })).toEqual(['800001 r']);
    expect(await found({ query: 'insurance' })).toEqual(['101000001 r']);
    expect(await found({ query: '"solid cells" OR ferry' })).toEqual(['101000001 d', '700001 r']);
    expect(await found({ query: 'cells NOT insurance' })).toEqual(['101000001 d']);
  });

  it('that the source leaves undescribed finds nothing', async () => {
    expect(await found({ query: 'description published' })).toEqual([]);
  });

  it('puts the title that it is first, then titles with it, then texts with it', async () => {
    const reads = await cordisOf({
      reports: {
        HORIZON: [
          report('101000001', 'In the text alone', { summary: 'We ran field tests.' }),
          report('101000002', 'Field tests, field tests, and field tests'),
          report('101000003', 'Field Tests'),
          report('101000004', 'Something else'),
        ],
      },
    });
    expect(await titles({ query: 'field–tests' }, reads)).toEqual([
      'Field Tests',
      'Field tests, field tests, and field tests',
      'In the text alone',
    ]);
  });

  it.each(['Cells that do NOT burn', 'Cells OR no cells', 'Cells (NOT batteries)'])(
    'that is the title %s finds it, although it holds an operator',
    async (title) => {
      const reads = await cordisOf({
        reports: {
          HORIZON: [
            report('101000001', 'No cells'),
            report('101000002', title, { summary: 'Text.' }),
          ],
        },
      });
      const [first] = (await search({ query: title }, reads)).documents;
      expect(first).toMatchObject({ project_id: '101000002', title });
    },
  );

  it.each([
    ['', 'empty_query'],
    ['NOT cells', 'empty_query'],
    ['w'.repeat(501), 'query_too_long'],
  ])('is refused when it is %j', async (query, reason) => {
    await expect(search({ query })).rejects.toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason },
    });
  });

  it('finds nothing among the documents of early programmes, and still has to be a query', async () => {
    expect(await found({ query: 'cells', programmes: ['FP1'] })).toEqual([]);
    await expect(search({ query: '?!', programmes: ['FP1'] })).rejects.toMatchObject({
      data: { reason: 'empty_query' },
    });
  });
});

describe('the passage around a match', () => {
  /** The passage of a query in the only report, whose texts these are. */
  async function passage(query: string, texts: Record<string, string>) {
    const reads = await cordisOf({
      reports: { HORIZON: [{ projectId: '101000001', title: 'Invented cells', ...texts }] },
    });
    const { documents, total } = await search({ query }, reads);
    expect(total).toBe(1);
    return documents[0]?.snippet;
  }
  const FILLER = Array.from({ length: 80 }, (_, index) => `word${index}`).join(' ');

  it('is from the section that has it', async () => {
    const snippets = async (query: string) =>
      Object.fromEntries(
        (await search({ query })).documents.map(({ project_id, snippet }) => [project_id, snippet]),
      );
    expect(await snippets('insurance')).toEqual({
      '101000001': 'Cells that do not burn make insurance cheaper.',
    });
    expect(await snippets('ferry')).toEqual({ '700001': 'The ferry sailed for a year.' });
  });

  it('is null when only the title matches, and for every deliverable', async () => {
    expect(await passage('invented', { summary: 'A text about something.' })).toBeNull();
    const { documents } = await search({ query: 'collecting' });
    expect(documents).toMatchObject([{ kind: 'deliverable', snippet: null }]);
  });

  it('is from the first section that has any word of the query', async () => {
    const texts = {
      summary: 'Nothing to see.',
      workPerformed: 'We built a kiln.',
      finalResults: 'The kiln held for a year.',
    };
    expect(await passage('kiln', texts)).toBe('We built a kiln.');
    expect(await passage('year kiln', texts)).toBe('We built a kiln.');
    expect(await passage('"held for a year"', texts)).toBe('The kiln held for a year.');
  });

  it.each([
    ['at the very start', `Émaux ${FILLER}`, /^Émaux word0 word1 /],
    ['at the very end', `${FILLER} émaux`, / word78 word79 émaux$/],
    ['in the middle', `${FILLER} émaux ${FILLER}`, / word79 émaux word0 /],
  ])('has 300 characters at most with a match %s', async (_, summary, shape) => {
    for (const query of ['émaux', 'emaux', 'ÉMAUX', 'émaux'.normalize('NFD')]) {
      const snippet = (await passage(query, { summary })) ?? '';
      expect(snippet).toMatch(shape);
      expect(summary).toContain(snippet);
      expect(snippet.length).toBeLessThanOrEqual(300);
      expect(snippet.length).toBeGreaterThan(280);
    }
  });

  it('is as published where the text writes accents as separate marks', async () => {
    const summary = 'Des émaux du Brésil.'.normalize('NFD');
    expect(await passage('émaux', { summary })).toBe(summary);
    expect(await passage('bresil', { summary })).toBe(summary);
  });
});

describe('the pages', () => {
  it.each([null, 'plan'])(
    'show every document that is level once, for the query %j',
    async (query) => {
      const ids = Array.from({ length: 12 }, (_, index) => String(101000001 + index));
      const reads = await cordisOf({
        deliverables: {
          HORIZON: ids.map((projectID) => ({ projectID, description: 'A plan' })),
        },
      });
      const pages = await Promise.all(
        [0, 5, 10].map((offset) => search({ query, limit: 5, offset }, reads)),
      );
      expect(pages.map(({ documents }) => documents.length)).toEqual([5, 5, 2]);
      expect(pages.map(({ total }) => total)).toEqual([12, 12, 12]);
      expect(pages.flatMap(({ documents }) => documents.map((hit) => hit.project_id))).toEqual(ids);
    },
  );

  it.each([
    ['at the last one', 6, 1, 1],
    ['with a limit above what is left', 5, 200, 2],
    ['at the end', 7, 20, 0],
    ['past the end', 5000, 20, 0],
  ])('start %s', async (_, offset, limit, count) => {
    const { documents, total } = await search({ offset, limit });
    expect([documents.length, total]).toEqual([count, 7]);
  });

  it('past the end of the matches still say how many there are', async () => {
    expect(await search({ query: 'batteries', offset: 3 })).toMatchObject({
      documents: [],
      total: 3,
    });
  });
});
