/**
 * @fileoverview Tests for listing the outputs of EU projects, from what a caller types to both
 * surfaces of the answer, over a fake OpenAIRE that filters and pages as the real one does.
 * @module tests/mcp-server/tools/definitions/search-outputs.tool.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it, vi } from 'vitest';
import { searchOutputs } from '@/mcp-server/tools/definitions/search-outputs.tool.js';
import { searchProjects } from '@/mcp-server/tools/definitions/search-projects.tool.js';
import { encodeCursor } from '@/services/openaire/openaire-cursor.js';
import { productParams } from '@/services/openaire/openaire-params.js';
import { projectRecord } from '../../../fixtures/cordis.js';
import {
  answerPage,
  organizationRecord,
  productQuery,
  productRecord,
} from '../../../fixtures/openaire.js';
import {
  matchesInstanceType,
  organizationsOver,
  searchOver,
} from '../../../helpers/fake-openaire.js';
import { type ToolServer, useToolServers } from '../../../helpers/tool-server.js';
import { unsaid } from '../../../helpers/unsaid.js';
import { htmlPage, noAnswer, paramsOf } from '../../../helpers/upstream.js';

const servers = useToolServers();

type Input = Parameters<ToolServer['failure']>[1];
type Json = Record<string, unknown>;

const SEVERAL =
  'An output can belong to several projects, so counts do not add up across projects.';
const COVERED = 'OpenAIRE links outputs to projects of FP7, H2020, and HORIZON only';
const ALL_PROGRAMMES = ['FP7', 'H2020', 'HORIZON'];
const [EXU_RECORD, ROR] = ['openorgs____::exu', 'https://ror.org/00examp01'];

// --- A fake OpenAIRE ---

interface Item {
  id: string;
  /** Records of the institutions of its authors. */
  organizations?: string[];
  /** Grant numbers. */
  projects?: string[];
  record?: Json;
  type?: string;
}

const PROGRAMME_OF = [
  ['101', 'HE'],
  ['8', 'H2020'],
  ['7', 'FP7'],
] as const;

/** The values of a parameter that joins them with `OR`. */
const valuesOf = (parameter = '') =>
  [...parameter.matchAll(/"([^"]*)"/g)].map(([, value]) => value);

/** Answers a search over items, in their order, by project, programme, institution, and type. */
function productsOver(items: readonly Item[]): (request: Request) => Response {
  return (request) => {
    const params = paramsOf(request);
    const isAnyOf = (parameter: string | undefined, values: readonly string[] = []) =>
      parameter === undefined || valuesOf(parameter).some((value) => values.includes(value ?? ''));
    const found = items.filter((item) => {
      const { organizations, projects = ['101000001'], type = 'publication' } = item;
      const streams = projects.map(
        (id) => `ec__________::EC::${PROGRAMME_OF.find(([start]) => id.startsWith(start))?.[1]}`,
      );
      return (
        isAnyOf(params.relProjectCode, projects) &&
        isAnyOf(params.relFundingLevel0Id, streams) &&
        isAnyOf(params.relOrganizationId, organizations) &&
        (params.type === undefined || params.type === type) &&
        matchesInstanceType(item.record, params.instanceType)
      );
    });
    const [page, size] = [Number(params.page), Number(params.pageSize)];
    const count = (type: string) =>
      found.filter((item) => (item.type ?? 'publication') === type).length;
    const records = found
      .slice((page - 1) * size, page * size)
      .map(({ id, projects = ['101000001'], record, type }) =>
        productRecord({
          id,
          ...(type && { type }),
          projects: projects.map((code) => ({ code, funder: 'European Commission' })),
          ...record,
        }),
      );
    return answerPage(records, {
      numFound: found.length,
      countsByType: {
        publication: count('publication'),
        dataset: count('dataset'),
        software: count('software'),
        other: count('other'),
      },
      totalCitationsCount: found.length * 12,
    });
  };
}

/** Both searches of OpenAIRE. */
function graph(items: readonly Item[], organizations: readonly Json[] = []) {
  const [products, records] = [productsOver(items), organizationsOver(organizations)];
  return (request: Request) =>
    new URL(request.url).pathname.endsWith('/organizations') ? records(request) : products(request);
}

const items = (count: number): Item[] =>
  Array.from({ length: count }, (_, index) => ({ id: `p${index}` }));

/** An institution that OpenAIRE has reviewed. */
const institution = (id: string, legalName: string, overrides: Json = {}) =>
  organizationRecord({
    id: `openorgs____::${id}`,
    legalName,
    legalShortName: null,
    alternativeNames: [],
    pids: [],
    ...overrides,
  });

const EXU = institution('exu', 'Example University', {
  pids: [
    { scheme: 'ROR', value: ROR },
    { scheme: 'PIC', value: '900000001' },
  ],
});

/** Parameters of the last product search. */
function lastSearch(server: ToolServer): Record<string, string> {
  const url = server.requests().findLast((request) => request.includes('/research-products'));
  return paramsOf(new Request((url ?? '').replace('GET ', '')));
}

const idsOf = ({ outputs }: { outputs: { openaire_id: string }[] }) =>
  outputs.map(({ openaire_id }) => openaire_id);

// --- Answers ---

describe('an output', () => {
  it('pairs iDs with displayed author positions even when cleaned names repeat', async () => {
    const confirmed = { id: { scheme: 'orcid', value: '0000000218250097' } };
    const pending = { id: { scheme: 'orcid_pending', value: '0000-0000-0000-001x' } };
    const authors = [
      { pid: confirmed },
      { fullName: 'A. Example' },
      { fullName: 'A.&nbsp;Example', pid: pending },
      ...Array.from({ length: 8 }, () => ({ fullName: 'C' })),
      { fullName: 'Last', pid: confirmed },
    ];
    const server = await servers.start({ openaire: graph([{ id: 'p', record: { authors } }]) });
    const first = await server.answer(searchOutputs, { query: 'cells' });
    const second = {
      position: 2,
      name: 'A. Example',
      orcid: '0000-0000-0000-001X',
      scheme: 'orcid_pending',
    };
    expect(first.data.outputs[0]).toMatchObject({ author_count: 11, author_orcids: [second] });
    expect(first.text).toContain('A. Example; A. Example (2, orcid_pending: 0000-0000-0000-001X)');
    expect(first.text).not.toContain('0000-0002-1825-0097');
    const all = await server.answer(searchOutputs, { query: 'cells', include: ['authors'] });
    expect(all.data.outputs[0]?.author_orcids).toEqual([
      second,
      { position: 11, name: 'Last', orcid: '0000-0002-1825-0097', scheme: 'orcid' },
    ]);
    expect(all.text).toContain('Last (11, orcid: 0000-0002-1825-0097)');
    expect(unsaid(all.data, all.text)).toEqual([]);
  });

  it('shows the licences of all copies even when only one copy matches', async () => {
    const instances = [
      { type: 'Article', license: 'CC BY', urls: ['https://doi.org/10.5555/invented.1'] },
      { type: 'Other', license: 'A *label*' },
      { type: 'Other', license: 'https://example.org/terms' },
      { type: 'Article', license: 'CC BY' },
    ];
    const server = await servers.start({ openaire: graph([{ id: 'p', record: { instances } }]) });
    const { data, text } = await server.answer(searchOutputs, {
      query: 'cells',
      resource_type: 'Article',
    });
    expect(data.outputs[0]).toMatchObject({
      resource_types: ['Article', 'Other'],
      licences: ['CC BY', 'A *label*', 'https://example.org/terms'],
    });
    expect(text).toContain(
      '- Licences: CC BY; A \\*label\\*; [https://example.org/terms](<https://example.org/terms>)',
    );
    expect(unsaid(data, text)).toEqual([]);
  });

  const FULL: Item = {
    id: 'full',
    projects: ['101000001', '800001'],
    record: {
      mainTitle: 'Cells at 10&lt;sup&gt;5&lt;/sup&gt; Pa: a <i>new</i> [test]',
      version: 'Version 1.0 *test*',
      embargoEndDate: '2027-03-29',
      descriptions: ['<jats:p>We heat cells.</jats:p><jats:p>They *last*.</jats:p>'],
      pids: [
        { scheme: 'doi', value: '10.5555/invented.1' },
        { scheme: 'pmid', value: '90000001' },
      ],
      projects: [
        { code: '101000001', acronym: 'SEACELL', funder: 'European Commission' },
        { code: '800001', acronym: 'RECELL', funder: 'European Commission' },
      ],
    },
  };
  /** A record with an ID and a type, and nothing else. */
  const BARE: Item = {
    id: 'bare',
    type: 'dataset',
    record: Object.fromEntries(
      Object.keys(productRecord())
        .filter((field) => !['id', 'type'].includes(field))
        .map((field) => [field, null]),
    ),
  };

  it('has its facts on both surfaces, and says what is not published', async () => {
    const server = await servers.start({ openaire: graph([FULL, BARE]) });
    const { data, text } = await server.answer(searchOutputs, {
      projects: ['101000001'],
      include: ['abstract', 'authors', 'organizations'],
    });
    expect(data).toEqual({
      coverage: 'covered',
      total: 2,
      counts_by_type: { publication: 1, dataset: 1, software: 0, other: 0 },
      total_citations: 24,
      deferred: [],
      outputs: [
        {
          openaire_id: 'full',
          version: 'Version 1.0 *test*',
          embargo_end_date: '2027-03-29',
          type: 'publication',
          resource_types: ['Article'],
          title: 'Cells at 10⁵ Pa: a new [test]',
          doi: '10.5555/invented.1',
          pids: [
            { scheme: 'doi', value: '10.5555/invented.1' },
            { scheme: 'pmid', value: '90000001' },
          ],
          published: '2025-03-01',
          venue: 'Journal of Invented Results',
          access_right: 'Open Access',
          open_access_colour: 'gold',
          peer_reviewed: true,
          citation_count: 12,
          citation_class: 'top_10',
          authors: ['A. Example', 'B. Sample'],
          author_orcids: [
            { position: 2, name: 'B. Sample', scheme: 'orcid', orcid: '0000-0000-0000-0028' },
          ],
          licences: ['CC BY'],
          author_count: 2,
          projects: [
            { id: '101000001', acronym: 'SEACELL' },
            { id: '800001', acronym: 'RECELL' },
          ],
          url: 'https://doi.org/10.5555/invented.1',
          abstract: 'We heat cells.\n\nThey *last*.',
          organizations: [{ name: 'Example University', ror: 'https://ror.org/00example1' }],
        },
        {
          openaire_id: 'bare',
          version: null,
          embargo_end_date: null,
          type: 'dataset',
          resource_types: [],
          title: 'No title published',
          doi: null,
          pids: [],
          published: null,
          venue: null,
          access_right: null,
          open_access_colour: null,
          peer_reviewed: null,
          citation_count: null,
          citation_class: null,
          authors: [],
          author_orcids: [],
          licences: [],
          author_count: 0,
          projects: [],
          url: null,
          abstract: null,
          organizations: [],
        },
      ],
      notice: SEVERAL,
      source: ['openaire', 'cordis_mirror'],
      mirror_as_of: { 'projects:HORIZON': '2026-06-04' },
      applied_filters: {
        projects: ['101000001 (SEACELL, HORIZON)'],
        programmes: ALL_PROGRAMMES,
        sort: 'citations',
      },
    });
    expect(unsaid(data, text)).toEqual([]);
    expect(text.replace(/\n{3,}/g, '\n\n')).toBe(`\
**2 outputs** (covered): 1 publication, 1 dataset, 0 software, 0 other. OpenAIRE counts 24 citations of all of them, which can differ from the sum of citation_count. Shown: 2.

### [Cells at 10⁵ Pa: a new \\[test\\]](<https://doi.org/10.5555/invented.1>)
- publication, published 2025-03-01; venue: Journal of Invented Results; resource types: Article
- Citations: 12; class: top_10; peer reviewed: yes
- Access: Open Access; colour at the publisher: gold
- Version: Version 1.0 \\*test\\*; recorded embargo end: 2027-03-29
- Licences: CC BY
- Authors (2): A. Example; B. Sample (2, orcid: 0000-0000-0000-0028)
- EU projects: 101000001 (SEACELL), 800001 (RECELL)
- DOI: 10.5555/invented.1; pmid: 90000001; OpenAIRE: full
- Institutions: Example University (https://ror.org/00example1)

> We heat cells.\\
> \\
> They \\*last\\*.

### No title published
- dataset, published on an unknown date; venue: not published; resource types: none published
- Citations: not stated; class: not stated; peer reviewed: unknown
- Access: not published; colour at the publisher: none
- Version: not published; recorded embargo end: not published
- Licences: not published
- Authors (0): none published
- EU projects: none published
- DOI: not published; OpenAIRE: bare
- Address: none published
- Institutions: none published
- Abstract: none published

> ${SEVERAL}

**Source:** openaire, cordis_mirror
**Data as of:** projects:HORIZON 2026-06-04
**Filters applied:**
- projects:
  - 101000001 (SEACELL, HORIZON)
- programmes: FP7, H2020, HORIZON
- sort: citations
`);
  });

  it('decodes publication fields in the preview and the full author list', async () => {
    const record = {
      mainTitle: 'A &beta; decay',
      authors: [{ fullName: 'A.&nbsp;Example' }],
      container: { name: '&ldquo;Physics&rdquo;' },
      descriptions: ['At &alpha; = 2'],
    };
    const server = await servers.start({ openaire: graph([{ id: 'p', record }]) });
    for (const include of [['abstract' as const], ['abstract' as const, 'authors' as const]]) {
      const { data, text } = await server.answer(searchOutputs, { query: 'cells', include });
      expect(data.outputs[0]).toMatchObject({
        title: 'A β decay',
        authors: ['A. Example'],
        venue: '“Physics”',
        abstract: 'At α = 2',
      });
      for (const value of ['A β decay', 'A. Example', '“Physics”', 'At α = 2']) {
        expect(text).toContain(value);
      }
    }
  });

  it('has the longer parts only when they are asked for, and says how many authors there are', async () => {
    const authors = Array.from({ length: 200 }, (_, index) => ({
      fullName: `Author ${index + 1}`,
    }));
    const server = await servers.start({ openaire: graph([{ id: 'p', record: { authors } }]) });
    const short = await server.answer(searchOutputs, { query: 'cells' });
    const [output] = short.data.outputs;
    expect(output).toMatchObject({ author_count: 200 });
    expect(output?.authors).toHaveLength(10);
    expect(output?.authors.at(-1)).toBe('Author 10');
    expect(output).not.toHaveProperty('abstract');
    expect(output).not.toHaveProperty('organizations');
    expect(short.text).toContain('- Authors (200 or more, the first 10): Author 1; ');
    expect(short.text).not.toMatch(/Author 11|We measured|Institutions/);

    const all = await server.answer(searchOutputs, { query: 'cells', include: ['authors'] });
    expect(all.data.outputs[0]?.authors).toHaveLength(200);
    expect(all.text).toContain('Author 200');
  });

  it.each(['No abstract available.', 'no description', 'N/A', '<p> </p>'])(
    'has no abstract where %j stands in its place',
    async (placeholder) => {
      const record = { descriptions: [placeholder] };
      const server = await servers.start({ openaire: graph([{ id: 'p', record }]) });
      const input = { query: 'cells', include: ['abstract' as const] };
      const { data, text } = await server.answer(searchOutputs, input);
      expect(data.outputs[0]?.abstract).toBeNull();
      expect(text).toContain('- Abstract: none published');
    },
  );

  it('says when a DOI comes from a repository alone', async () => {
    const instances = [{ alternateIdentifiers: [{ scheme: 'doi', value: '10.5555/copy' }] }];
    const record = { instances, pids: [{ scheme: 'handle', value: '1/2' }] };
    const server = await servers.start({ openaire: graph([{ id: 'p', record }]) });
    const { data, text } = await server.answer(searchOutputs, { query: 'cells' });
    expect(data.outputs[0]).toMatchObject({ doi: '10.5555/copy' });
    expect(text).toContain('- DOI: 10.5555/copy (from a repository); handle: 1/2; OpenAIRE: p');
    expect(unsaid(data, text)).toEqual([]);
  });
});

// --- Projects ---

describe('projects', () => {
  it('can be named in several ways, and count once', async () => {
    const server = await servers.start({ openaire: graph(items(1)) });
    const { data } = await server.answer(searchOutputs, {
      projects: [
        ' 101000001 ',
        '101000001',
        'https://cordis.europa.eu/project/id/101000001',
        'https://doi.org/10.3030/101000001',
        'seacell',
      ],
    });
    expect(lastSearch(server).relProjectCode).toBe('"101000001"');
    expect(data.applied_filters.projects).toEqual(['101000001 (SEACELL, HORIZON)']);
  });

  it('past the first five come back, and give their outputs in the next call', async () => {
    const [first, last] = [['101000001', '101000002', '800001', '800002', '700001'], '700002'];
    const outputs = [...first, last].map((id) => ({ id: `of-${id}`, projects: [id] }));
    const server = await servers.start({ openaire: graph(outputs) });
    const { data, text } = await server.answer(searchOutputs, { projects: [...first, last] });
    expect(data).toMatchObject({ total: 5, deferred: ['700002'] });
    expect(data.notice).toBe(
      `Read the first 5 of 6 projects. Send the entries in deferred in another call. ${SEVERAL}`,
    );
    expect(text).toContain('**Deferred projects:** 700002');
    const next = await server.answer(searchOutputs, { projects: data.deferred });
    expect(idsOf(next.data)).toEqual(['of-700002']);
  });

  it('before FP7 are left out by name, and the others are searched', async () => {
    const server = await servers.start({ openaire: graph(items(1)) });
    const { data } = await server.answer(searchOutputs, { projects: ['006001', '101000001'] });
    expect(data).toMatchObject({ coverage: 'covered', total: 1 });
    expect(data.notice).toBe(`Left out: 6001 (HYBUS, FP6). ${COVERED}. ${SEVERAL}`);
    expect(data.applied_filters.projects).toEqual(['101000001 (SEACELL, HORIZON)']);
  });

  it.each<[string, Input, string, object, string[]]>([
    [
      'projects',
      { projects: ['6001', 'ZZK5-CT-2001-00001'], query: 'hydrogen' },
      '6001 (HYBUS, FP6) and ZZK5-CT-2001-00001 (FP5)',
      { projects: ['6001 (HYBUS, FP6)', 'ZZK5-CT-2001-00001 (FP5)'] },
      ['cordis_mirror'],
    ],
    [
      'programmes',
      { programmes: ['FP5', 'fp6'], query: 'hydrogen' },
      'FP5 and FP6',
      { programmes: ['FP5', 'FP6'] },
      ['static'],
    ],
  ])('asks nothing when all %s are from before FP7', async (_, input, names, filters, source) => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchOutputs, input);
    expect(data).toEqual({
      coverage: 'not_covered',
      total: null,
      counts_by_type: null,
      total_citations: null,
      deferred: [],
      outputs: [],
      notice: `Nothing was searched for ${names}. ${COVERED}, so this says nothing about what was published. CORDIS has report summaries from FP6 on: use euresearch_search_reports.`,
      source,
      applied_filters: filters,
      mirror_as_of: source.includes('cordis_mirror')
        ? { 'projects:FP6': '2026-06-04', 'projects:FP5': '2026-06-04' }
        : {},
    });
    expect(text).toMatch(
      /^\*\*Not searched\.\*\* Coverage: not_covered\. The counts are null, not zero\./,
    );
    expect(unsaid(data, text)).toEqual([]);
    expect(server.requests()).toEqual([]);
  });

  it('of another programme than the one asked for count only what they share with it', async () => {
    const shared = { id: 'shared', projects: ['800001', '101000001'] };
    const server = await servers.start({
      openaire: graph([shared, { id: 'own', projects: ['800001'] }]),
    });
    const { data } = await server.answer(searchOutputs, {
      projects: ['800001'],
      programmes: ['Horizon Europe'],
    });
    expect(idsOf(data)).toEqual(['shared']);
    expect(data.notice).toBe(
      `800001 (RECELL, H2020) is not in the programmes asked for, so of its outputs only those also linked to a project of HORIZON count. ${SEVERAL}`,
    );
  });

  it('without an output are named when the page has every output', async () => {
    const outputs = [{ id: 'a' }, { id: 'b', projects: ['101000001', '800001'] }];
    const server = await servers.start({ openaire: graph(outputs) });
    const projects = ['101000001', '800001', '101000002'];
    const whole = await server.answer(searchOutputs, { projects });
    expect(whole.data.notice).toBe(
      `None of these outputs is linked to 101000002 (WINDEYE, HORIZON). ${SEVERAL}`,
    );
    // The next page could have one of any project.
    const part = await server.answer(searchOutputs, { projects, limit: 1 });
    expect(part.data.notice).toBe(SEVERAL);
  });

  it('that are newer than the copy are looked up on CORDIS', async () => {
    const server = await servers.start({
      cordis: { 101000009: projectRecord({ id: '101000009' }) },
      openaire: graph([{ id: 'new', projects: ['101000009'] }]),
    });
    const { data } = await server.answer(searchOutputs, { projects: ['101000009'] });
    expect(data).toMatchObject({ total: 1, source: ['openaire', 'cordis_live'], notice: SEVERAL });
    expect(data.mirror_as_of).toEqual({});
  });
});

describe('a project that is not certain', () => {
  it.each([
    ['nothing is loaded', { loaded: [] }],
    ['the copy does not have it', {}],
    [
      'the copy cannot be read',
      {
        beforeRead: (op: string) => {
          if (op === 'cordis.getProjects') throw new Error('The file is locked.');
        },
      },
    ],
  ])('is searched when CORDIS is down and %s, and the notice says so', async (_, setup) => {
    const server = await servers.start({ ...setup, cordis: 'down', openaire: graph([]) });
    const { data, text } = await server.answer(searchOutputs, { projects: ['101999999'] });
    expect(data).toMatchObject({ coverage: 'covered', total: 0, source: ['openaire'] });
    expect(data.applied_filters.projects).toEqual(['101999999']);
    expect(data.notice).toMatch(
      /^CORDIS could not be read, so it is not certain that 101999999 exists\. OpenAIRE links no output to 101999999\./,
    );
    expect(unsaid(data, text)).toEqual([]);
  });

  it('is certain once OpenAIRE has an output of it', async () => {
    const server = await servers.start({
      loaded: [],
      cordis: 'down',
      openaire: graph([{ id: 'p', projects: ['101999998'] }]),
    });
    const { data } = await server.answer(searchOutputs, { projects: ['101999998', '101999999'] });
    expect(data.notice).toBe(
      `CORDIS could not be read, so it is not certain that 101999999 exists. None of these outputs is linked to 101999999. ${SEVERAL}`,
    );
  });

  it('fails when CORDIS does not know it, whatever comes with it', async () => {
    const server = await servers.start({ cordis: { 123456: null } });
    const failure = await server.failure(searchOutputs, { projects: ['101000001', '123456'] });
    expect(failure).toMatchObject({
      code: JsonRpcErrorCode.NotFound,
      reason: 'unknown_project',
      hint: 'Check the grant number with euresearch_search_projects.',
    });
    expect(failure.text).toContain('123456: CORDIS has no framework programme project');
    // Grant numbers are tried as they are and with six digits, and OpenAIRE is not asked.
    expect(server.requests().every((request) => request.includes('/project/id/123456?'))).toBe(
      true,
    );
  });

  it.each([
    ['nothing is loaded', []],
    ['its programme is not loaded', ['projects:H2020' as const]],
  ])('fails by acronym while %s, and works by number', async (_, loaded) => {
    const server = await servers.start({ loaded, cordis: 'down', openaire: graph(items(1)) });
    const failure = await server.failure(searchOutputs, { projects: ['SEACELL'] });
    expect(failure.reason).toBe('unknown_project');
    expect(failure.text).toContain(
      'No project of the programmes loaded so far has this acronym. Send the grant number instead, which needs no local copy.',
    );
    const { data } = await server.answer(searchOutputs, { projects: ['101000001'] });
    expect(data.total).toBe(1);
  });

  it('fails with the numbers to choose from when an acronym is that of several', async () => {
    const twin = (id: string, title: string) => ({ id, acronym: 'TWIN', title });
    const server = await servers.start({
      records: {
        projects: { H2020: [twin('800011', 'One')], HORIZON: [twin('101000011', 'Two')] },
      },
      openaire: graph([{ id: 'p', projects: ['101000011', '800011'] }]),
    });
    const { data, hint, reason, text } = await server.failure(searchOutputs, {
      projects: ['Twin'],
    });
    expect(reason).toBe('unknown_project');
    expect(hint).toBe('Repeat the call with the grant number of the project you mean.');
    const numbers = (data.candidates as { id: string }[]).map(({ id }) => id);
    expect(numbers.toSorted()).toEqual(['101000011', '800011']);
    for (const id of numbers) {
      expect(text).toContain(id);
      const answer = await server.answer(searchOutputs, { projects: [id] });
      expect(answer.data.total).toBe(1);
    }
  });
});

// --- Organizations ---

describe('an organization', () => {
  const WORK = [{ id: 'of-exu', organizations: [EXU_RECORD] }, { id: 'of-others' }];

  it.each([
    ['its PIC', '900000001', ['openaire']],
    ['its legal name', 'Example University', ['openaire', 'cordis_mirror']],
    ['its short name', 'exu', ['openaire', 'cordis_mirror']],
    ['its VAT number', 'BE 0999.999.999', ['openaire', 'cordis_mirror']],
    ['its ROR ID', '00examp01', ['openaire']],
    ['the address of its ROR ID', `${ROR}/`, ['openaire']],
  ])(
    'named by %s is the same one, and leaves no trace in the log',
    async (_, organization, source) => {
      const server = await servers.start({ openaire: graph(WORK, [EXU]) });
      const { data, text } = await server.answer(searchOutputs, { organization });
      expect(idsOf(data)).toEqual(['of-exu']);
      expect(data.source).toEqual(source);
      if (source.includes('cordis_mirror')) {
        expect(Object.keys(data.mirror_as_of)).toHaveLength(9);
        expect(data.mirror_as_of['projects:HORIZON']).toBe('2026-06-04');
        expect(text).toContain('projects:FP6 2026-06-04');
      } else {
        expect(data.mirror_as_of).toEqual({});
        expect(text).toContain('no local copy used');
      }
      expect(data.applied_filters.organization).toEqual([`Example University [BE], ${ROR}`]);
      expect(unsaid(data, text)).toEqual([]);
      expect(server.logged()).not.toMatch(/example university|0999|00examp01|900000001/i);
      expect(text).not.toContain('0999');
    },
  );

  it('with several records in OpenAIRE is searched in all of them at once', async () => {
    const twins = [institution('one', 'Twin Institute'), institution('two', 'Twin Institute')];
    const outputs = [
      { id: 'both', organizations: ['openorgs____::one', 'openorgs____::two'] },
      { id: 'second', organizations: ['openorgs____::two'] },
      { id: 'other' },
    ];
    const server = await servers.start({ loaded: [], openaire: graph(outputs, twins) });
    const { data } = await server.answer(searchOutputs, { organization: 'Twin Institute' });
    expect(data).toMatchObject({ total: 2, notice: SEVERAL });
    expect(idsOf(data)).toEqual(['both', 'second']);
    expect(data.applied_filters.organization).toEqual(['Twin Institute [BE]']);
  });

  it.each([1, 2])(
    'checks the affiliation dates after %i copy replacements',
    async (replacements) => {
      let replace = false;
      let left = replacements;
      const server: ToolServer = await servers.start({
        openaire: graph(WORK, [EXU]),
        beforeRead: async (op) => {
          if (op === 'cordis.loaded') replace = true;
          if (op !== 'cordis.lookupOrganizations' || !replace || left === 0) return;
          replace = false;
          left--;
          await server.replaceCopy('cordis');
        },
      });
      const { data, text } = await server.answer(searchOutputs, {
        organization: 'Example University',
      });
      expect(idsOf(data)).toEqual(['of-exu']);
      if (replacements === 1) {
        expect(data.source).toEqual(['openaire', 'cordis_mirror']);
        expect(data.mirror_as_of['projects:HORIZON']).toBe('2026-06-04');
        return;
      }
      expect(data.source).toEqual(['openaire']);
      expect(data.mirror_as_of).toEqual({});
      expect(text).toContain('no local copy used');
    },
  );

  it('dates only loaded project datasets that contributed to a local affiliation', async () => {
    const server = await servers.start({
      loaded: ['projects:HORIZON', 'projects:H2020', 'reports:HORIZON', 'calls'],
      openaire: graph(WORK, [EXU, institution('new', 'New Institute')]),
    });
    const local = await server.answer(searchOutputs, { organization: 'Example University' });
    expect(local.data.mirror_as_of).toEqual({
      'projects:HORIZON': '2026-06-04',
      'projects:H2020': '2026-06-04',
    });
    expect(unsaid(local.data, local.text)).toEqual([]);
    const direct = await server.answer(searchOutputs, { organization: 'New Institute' });
    expect(direct.data.source).toEqual(['openaire']);
    expect(direct.data.mirror_as_of).toEqual({});
    expect(direct.text).toContain('no local copy used');
  });

  const unreviewed = (count: number) =>
    Array.from({ length: count }, (_, index) =>
      institution('', 'Raw Institute', { id: `pending_org_::${index}` }),
    );

  it.each([
    [
      5,
      'OpenAIRE has not reviewed its records of this organization, so outputs under another spelling of the name are missing.',
    ],
    [
      6,
      'OpenAIRE has 1 more record of this organization than one search takes, so some of its outputs are missing.',
    ],
    [
      8,
      'OpenAIRE has 3 more records of this organization than one search takes, so some of its outputs are missing.',
    ],
  ])(
    'with %i records that nobody reviewed says that outputs are missing',
    async (count, notice) => {
      const outputs = [{ id: 'p', organizations: ['pending_org_::4'] }];
      const server = await servers.start({
        loaded: [],
        openaire: graph(outputs, unreviewed(count)),
      });
      const { data } = await server.answer(searchOutputs, { organization: 'Raw Institute' });
      expect(valuesOf(lastSearch(server).relOrganizationId)).toHaveLength(5);
      expect(data).toMatchObject({ total: 1, notice: `${notice} ${SEVERAL}` });
    },
  );

  it('whose PIC is only on a record nobody reviewed is searched by its reviewed one', async () => {
    const pids = [{ scheme: 'PIC', value: '900000077' }];
    const records = [
      institution('', 'CENTRE FOR CELLS', { id: 'pending_org_::1', pids }),
      institution('real', 'Centre for Cells'),
      institution('namesake', 'Centre for Cells', { country: { code: 'FR' } }),
    ];
    const outputs = [{ id: 'p', organizations: ['openorgs____::real'] }];
    const server = await servers.start({ loaded: [], openaire: graph(outputs, records) });
    const { data } = await server.answer(searchOutputs, { organization: 'PIC 900000077' });
    expect(lastSearch(server).relOrganizationId).toBe('"openorgs____::real"');
    expect(data).toMatchObject({ total: 1, notice: SEVERAL });
  });

  it('with a reviewed record is searched by that one alone', async () => {
    const records = [
      institution('', 'Mixed Institute', { id: 'pending_org_::1', country: { code: 'FR' } }),
      institution('real', 'Mixed Institute'),
    ];
    const outputs = [{ id: 'p', organizations: ['openorgs____::real'] }];
    const server = await servers.start({ loaded: [], openaire: graph(outputs, records) });
    const { data } = await server.answer(searchOutputs, { organization: 'Mixed Institute' });
    expect(lastSearch(server).relOrganizationId).toBe('"openorgs____::real"');
    expect(data).toMatchObject({ total: 1, notice: SEVERAL });
  });

  it('with namesakes fails with values that each name one of them', async () => {
    const namesakes = [
      institution('be', 'Twin Institute'),
      institution('gr', 'Twin Institute', { country: { code: 'GR' } }),
      institution('none', 'Twin Institute', { country: null }),
      institution('ror', 'Twin Institute', { pids: [{ scheme: 'ROR', value: ROR }] }),
    ];
    const outputs = ['be', 'gr', 'none', 'ror'].map((id) => ({
      id,
      organizations: [`openorgs____::${id}`],
    }));
    const server = await servers.start({ loaded: [], openaire: graph(outputs, namesakes) });
    const failure = await server.failure(searchOutputs, { organization: 'twin institute' });
    expect(failure).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      reason: 'ambiguous_organization',
      hint: 'Repeat the call with the select value of the organization you mean.',
    });
    const selects = (failure.data.candidates as { select: string }[]).map(({ select }) => select);
    expect(selects).toEqual([
      'Twin Institute [BE]',
      'Twin Institute [EL]',
      'Twin Institute [no country]',
      ROR,
    ]);
    expect(failure.text).toContain(ROR);
    const found: string[][] = [];
    for (const organization of selects) {
      found.push(idsOf((await server.answer(searchOutputs, { organization })).data));
    }
    expect(found).toEqual([['be'], ['gr'], ['none'], ['ror']]);
  });

  it('that is unclear in CORDIS fails with its candidates, which work when sent back', async () => {
    const motors = (pic: string, name: string, country: string) => ({
      organisationID: pic,
      name,
      country,
    });
    const makers = [
      motors('900000021', 'INVENTED MOTORS LTD', 'UK'),
      motors('900000022', 'INVENTED MOTORS GMBH', 'DE'),
    ];
    const records = [
      institution('uk', 'Invented Motors Ltd', {
        country: { code: 'GB' },
        pids: [{ scheme: 'PIC', value: '900000021' }],
      }),
    ];
    const server = await servers.start({
      records: { projects: { HORIZON: [{ id: '101000021', participants: makers }] } },
      openaire: graph([{ id: 'p', organizations: ['openorgs____::uk'] }], records),
    });
    // OpenAIRE has reviewed one of the two, but under a longer name than what was typed.
    const failure = await server.failure(searchOutputs, { organization: 'Invented Motors' });
    expect(failure.reason).toBe('ambiguous_organization');
    expect(failure.text).toMatch(/900000021.*INVENTED MOTORS LTD, UK/);
    expect(failure.text).toMatch(/900000022.*INVENTED MOTORS GMBH, DE/);
    const { data } = await server.answer(searchOutputs, { organization: '900000021' });
    expect(idsOf(data)).toEqual(['p']);
  });

  it('that OpenAIRE does not have can be searched through its projects, as the error says', async () => {
    const server = await servers.start({
      openaire: graph([{ id: 'p', projects: ['800001'] }]),
    });
    const { hint, reason, text } = await server.failure(searchOutputs, {
      organization: '900000002',
    });
    expect(reason).toBe('unknown_organization');
    expect(text).toContain('SAMPLE INSTITUTE is in CORDIS, but OpenAIRE has no record of it');
    expect(hint).toBe(
      'Find its projects with euresearch_search_projects and organizations, then send their grant numbers in projects.',
    );
    const found = await server.answer(searchProjects, { organizations: ['900000002'] });
    const projects = found.data.projects.map(({ id }) => id);
    expect(projects).toContain('800001');
    const { data } = await server.answer(searchOutputs, { projects });
    expect(idsOf(data)).toEqual(['p']);
  });

  it.each<[string, object, string, string]>([
    [
      'with the copy',
      {},
      'matches no organization in OpenAIRE or in the local copy of CORDIS',
      'Search with euresearch_search_organizations and name set to one distinctive word.',
    ],
    [
      'without the copy',
      { loaded: [] },
      'The local copy of CORDIS, which knows short names and VAT numbers, is not loaded.',
      'Send the full legal name of the organization, its PIC, or its ROR ID.',
    ],
  ])('that nobody knows fails %s, and says what was read', async (_, setup, message, advice) => {
    const server = await servers.start({ ...setup, openaire: graph([]) });
    const { code, hint, reason, text } = await server.failure(searchOutputs, {
      organization: 'Nowhere Institute',
    });
    expect([code, reason]).toEqual([JsonRpcErrorCode.NotFound, 'unknown_organization']);
    expect(text).toContain(message);
    expect(hint).toBe(advice);
  });

  it('named by a VAT number is never sent to OpenAIRE by it, nor repeated in an error', async () => {
    const server = await servers.start({ loaded: [] });
    const { reason, text } = await server.failure(searchOutputs, {
      organization: 'BE 0999.999.999',
    });
    expect(reason).toBe('unknown_organization');
    expect(server.requests()).toEqual([]);
    expect(`${text} ${server.logged()}`).not.toContain('0999');
  });
});

// --- Authors and words ---

describe('an author', () => {
  it('is found by an iD in any form', async () => {
    const server = await servers.start({ openaire: graph(items(1)) });
    for (const author_orcid of ['0000-0000-0000-001x', 'https://orcid.org/0000-0000-0000-001X']) {
      const { data } = await server.answer(searchOutputs, { author_orcid });
      expect(data.applied_filters.author_orcid).toBe('0000-0000-0000-001X');
      expect(data).not.toHaveProperty('notice');
    }
    expect(lastSearch(server).authorId).toBe('"0000-0000-0000-001X" OR "0000-0000-0000-001x"');
  });

  it('with a wrong iD fails, and the example of the hint works', async () => {
    const server = await servers.start({ openaire: graph(items(1)) });
    const { code, hint, reason, text } = await server.failure(searchOutputs, {
      author_orcid: '0000-0002-1825-0098',
    });
    expect([code, reason]).toEqual([JsonRpcErrorCode.ValidationError, 'invalid_orcid']);
    expect(`${text} ${server.logged()}`).not.toContain('1825-0098');
    const author_orcid = /\d{4}(?:-\d{4}){3}/.exec(hint ?? '')?.[0];
    const { data } = await server.answer(searchOutputs, { author_orcid });
    expect(data.total).toBe(1);
  });
});

it('rejects punctuation in organization before looking up projects or ruling out coverage', async () => {
  const server = await servers.start();
  const failure = await server.failure(searchOutputs, {
    organization: '???',
    programmes: ['FP6'],
    projects: ['6001'],
  });
  expect(failure.reason).toBe('empty_query');
  expect(failure.hint).toContain('organization');
  expect(failure.text).toContain(failure.hint);
  expect(server.requests()).toEqual([]);
});

describe('words', () => {
  it.each([
    ['10.1/A(II)-x:2', 'DOI : hTtPs://DX.DOI.ORG/10.1/A(II)-x:2', '"10.1/A(II)-x:2"'],
    ['38339756', 'pMiD: 38339756', '38339756'],
    ['10.1/a–b', 'doi:10.1/a–b', '"10.1/a–b"'],
  ])('shares filters, requests and pages for %s and %s', async (bare, query, search) => {
    const server = await servers.start({ openaire: graph(items(2)) });
    const first = await server.answer(searchOutputs, { query, limit: 1 });
    expect(first.data.applied_filters.query).toBe(bare);
    expect(first.text).toContain(`- query: ${bare}`);
    expect(lastSearch(server).search).toBe(search);
    const repeated = await server.answer(searchOutputs, { query: bare, limit: 1 });
    expect(repeated.data).toEqual(first.data);
    expect(server.requests()).toHaveLength(1);
    const next = await server.answer(searchOutputs, {
      query: bare,
      limit: 1,
      cursor: first.data.next_cursor,
    });
    expect(idsOf(next.data)).toEqual(['p1']);
    expect(next.data.next_cursor).toBeUndefined();
    expect(lastSearch(server).search).toBe(search);
  });

  it.each([
    ['https://doi.org/10.1/a', 'https://doi.org/10.1/a'],
    ['10.1/a–b', '10.1/a-b'],
    ['https://doi.org/10.1/a−b', 'https://doi.org/10.1/a-b'],
  ])('continues an existing cursor for %s in the original search order', async (query, legacy) => {
    const server = await servers.start({ openaire: graph(items(3)) });
    const key = new URLSearchParams({
      relFundingLevel0Id:
        '"ec__________::EC::FP7" OR "ec__________::EC::H2020" OR "ec__________::EC::HE"',
      search: `"${legacy}"`,
      sortBy: 'relevance DESC,citationCount DESC,popularity DESC',
    });
    const cursor = encodeCursor({ offset: 1, postponed: 0 }, key.toString());
    const page = await server.answer(searchOutputs, { query, cursor, limit: 1 });
    expect(lastSearch(server).search).toBe(`"${legacy}"`);
    expect(idsOf(page.data)).toEqual(['p1']);
    expect(page.data.applied_filters.query).toBe(legacy);
    expect(page.text).toContain(`- query: ${legacy}`);
    expect(page.data.next_cursor).toBe(encodeCursor({ offset: 2, postponed: 0 }, key.toString()));
  });

  it.each(['doi:10.1/a', 'PMID38339756', 'PMC4750478'])(
    'keeps a project link possible after no hits for %s',
    async (query) => {
      const server = await servers.start({ openaire: graph([]) });
      const { data, text } = await server.answer(searchOutputs, { query });
      expect(data.notice).toContain('does not rule out a project link');
      expect(text).toContain('does not rule out a project link');
    },
  );

  it.each([
    ['arXiv:1206.4325', '"arXiv:1206.4325"'],
    ['PMC4750478', 'PMC4750478'],
    ['doi:climate', '"doi:climate"'],
    ['pmid:123A', '"pmid:123A"'],
    ['doi:10.a/f', '"doi:10.a/f"'],
    ['doi:10.77/', '"doi:10.77/"'],
    ['doi:10.77/x"word"', '"doi:10.77/x" word'],
    ['doi:10.77/x NOT(cell)', '"doi:10.77/x" NOT cell'],
    ['doi.org/10.1/a%ZZ', '"doi.org/10.1/a%ZZ"'],
    ['doi.org/10.1/a%20b', '"doi.org/10.1/a%20b"'],
    ['doi.org/10.1/a?part=1 OR test', '"doi.org/10.1/a?part=1" OR test'],
    ['http://example.org/10.1/a', '"http://example.org/10.1/a"'],
    ['doi:10.77/x OR cells', '"doi:10.77/x" OR cells'],
    ['"doi:10.77/x"', '"doi:10.77/x"'],
    ['PMID 12345 cells', 'PMID 12345 cells'],
    ['10.77/A(II)-x:2', '"10.77/A(II)-x:2"'],
    ['10.77/x(2)', '"10.77/x(2)"'],
  ])('retains the query and search syntax of %j', async (query, search) => {
    const server = await servers.start({ openaire: graph(items(1)) });
    const { data } = await server.answer(searchOutputs, { query });
    expect(data.applied_filters.query).toBe(query);
    expect(lastSearch(server).search).toBe(search);
  });

  it.each([
    ['solid-state “fuel cells”', 'solid-state "fuel cells"'],
    ['solid\u2013state „fuel cells”', 'solid-state "fuel cells"'],
    ['solid\u2212state cells', 'solid-state cells'],
    ['Universite\u0301', 'Universit\u00e9'],
    ['ferry NOT (bus OR truck)', 'ferry NOT (bus OR truck)'],
  ])('typed as %j are searched as %j', async (query, search) => {
    const server = await servers.start({ openaire: graph(items(1)) });
    const { data } = await server.answer(searchOutputs, { query });
    expect(lastSearch(server).search).toBe(search);
    expect(data.applied_filters.sort).toBe('relevance');
  });

  it.each([
    ['empty_query', '?!'],
    ['empty_query', 'NOT hydrogen'],
    ['query_too_long', 'cell '.repeat(33)],
    ['query_too_long', 'c'.repeat(501)],
    ['query_too_long', `doi:10.1/${'a'.repeat(492)}`],
    ['query_too_long', `PMID ${'1'.repeat(496)}`],
  ])('fail with %s for %j, before anything is asked', async (reason, query) => {
    const server = await servers.start();
    expect(await server.failure(searchOutputs, { query })).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      reason,
    });
    expect(server.requests()).toEqual([]);
  });

  it('are needed for an order by relevance', async () => {
    const server = await servers.start({ openaire: graph(items(1)) });
    const { data } = await server.answer(searchOutputs, {
      projects: ['101000001'],
      sort: 'relevance',
    });
    expect(data.applied_filters.sort).toBe('citations');
    expect(lastSearch(server).sortBy).toMatch(/^citationCount DESC/);
  });
});

// --- Filters ---

describe('filters', () => {
  it('keeps the provider page even when its record classes disagree with the filter', async () => {
    const server = await servers.start({
      openaire: graph([
        { id: 'different' },
        { id: 'missing', record: { indicators: null } },
        { id: 'unreadable', record: { id: null } },
        {
          id: 'matching',
          record: { indicators: { citationImpact: { citationClass: 'C3', citationCount: 42 } } },
        },
      ]),
    });
    const { data, text } = await server.answer(searchOutputs, {
      query: 'battery',
      citation_class: 'top_1',
      published_from: '2020',
      sort: 'citations',
    });
    expect(lastSearch(server).citationCountClass).toBe('C3');
    expect(server.requests()).toHaveLength(1);
    expect(data.total).toBe(4);
    expect(data.outputs.map((row) => row.citation_class)).toEqual(['top_10', null, 'top_1']);
    expect(data.notice).toContain('could not be read');
    expect(data.notice).toContain('published_from leaves out');
    expect(data.notice).toContain('OpenAIRE sorts by counts');
    expect(data.notice).toContain('1 output with a different citation class');
    expect(data.notice).toContain('1 output without a known citation class');
    expect(text).toContain('1 output without a known citation class');
    expect(unsaid(data, text)).toEqual([]);
  });

  it('keeps live and stored grant sources when some grants are excluded', async () => {
    const server = await servers.start({
      cordis: { 101000009: projectRecord({ id: '101000009' }) },
      openaire: graph([{ id: 'new', projects: ['101000009'] }]),
    });
    const { data, text } = await server.answer(searchOutputs, { projects: ['6001', '101000009'] });
    expect(data.source).toEqual(['openaire', 'cordis_mirror', 'cordis_live']);
    expect(data.notice).toContain('HYBUS');
    expect(data.mirror_as_of).toEqual({ 'projects:FP6': '2026-06-04' });
    expect(text).toContain('**Data as of:** projects:FP6 2026-06-04');
    expect(unsaid(data, text)).toEqual([]);
  });

  it('say what each became, and all reach OpenAIRE', async () => {
    const server = await servers.start({ openaire: graph([{ id: 'p', type: 'dataset' }]) });
    const { data, text } = await server.answer(searchOutputs, {
      query: 'cells',
      type: 'dataset',
      programmes: ['horizon', 'FP6'],
      published_from: '2024',
      published_to: '2025',
      open_access: false,
      peer_reviewed: true,
      citation_class: 'top_1',
      sdg: 7,
      sort: 'newest',
    });
    expect(data.applied_filters).toEqual({
      query: 'cells',
      type: 'dataset',
      programmes: ['HORIZON'],
      published_from: '2024-01-01',
      published_to: '2025-12-31',
      open_access: 'false',
      peer_reviewed: 'true',
      citation_class: 'top_1',
      sdg: '7',
      sort: 'newest',
    });
    expect(data.notice).toBe(
      `Left out: FP6. ${COVERED}. published_from and published_to leave out outputs without a publication date. Repeat the call without them to see undated outputs. OpenAIRE totals count index matches. This page includes 1 output with a different citation class.`,
    );
    expect(lastSearch(server)).toMatchObject({
      accessRightLabel: 'NOT ("Open Access" OR "Open Source")',
      citationCountClass: 'C3',
      fromPublicationDate: '2024-01-01',
      isPeerReviewed: 'true',
      relFundingLevel0Id: '"ec__________::EC::HE"',
      sdgLabel: '"7. Clean energy"',
      toPublicationDate: '2025-12-31',
      type: 'dataset',
    });
    expect(unsaid(data, text)).toEqual([]);
  });

  const BLANK = {
    resource_type: '  ',
    projects: ['', ' '],
    organization: ' ',
    author_orcid: '',
    query: ' ',
    type: '',
    programmes: [''],
    published_from: '',
    published_to: ' ',
    citation_class: '',
    sort: '',
    cursor: ' ',
  };

  it('that are blank are not set', async () => {
    const server = await servers.start({ openaire: graph(items(1)) });
    const input = { ...BLANK, projects: ['', '101000001'] } as unknown as { projects: string[] };
    const { data } = await server.answer(searchOutputs, input);
    expect(data.applied_filters).toEqual({
      projects: ['101000001 (SEACELL, HORIZON)'],
      programmes: ALL_PROGRAMMES,
      sort: 'citations',
    });
  });

  it('sends no instanceType and keeps counts_by_type intact when no deliverable filter is set', async () => {
    const mixed: Item[] = [
      { id: 'art', record: { instances: [{ type: 'Article' }] } },
      { id: 'deliv', record: { instances: [{ type: 'Project deliverable' }] } },
      { id: 'ds', type: 'dataset', record: { instances: [{ type: 'Dataset' }] } },
    ];
    const server = await servers.start({ openaire: graph(mixed) });
    const { data } = await server.answer(searchOutputs, { projects: ['101000001'] });
    expect(lastSearch(server)).not.toHaveProperty('instanceType');
    expect(data.total).toBe(3);
    expect(data.counts_by_type).toEqual({ publication: 2, dataset: 1, software: 0, other: 0 });
    expect(idsOf(data)).toEqual(['art', 'deliv', 'ds']);
    expect(data.applied_filters).not.toHaveProperty('project_deliverables');
  });

  it.each<[string, Input, Record<string, string>, Record<string, string>]>([
    [
      'year bounds',
      { published_from: '2024', published_to: '2025' },
      { published_from: '2024-01-01', published_to: '2025-12-31' },
      { fromPublicationDate: '2024-01-01', toPublicationDate: '2025-12-31' },
    ],
    [
      'month bounds',
      { published_from: '2024-02', published_to: '2024-02' },
      { published_from: '2024-02-01', published_to: '2024-02-29' },
      { fromPublicationDate: '2024-02-01', toPublicationDate: '2024-02-29' },
    ],
    [
      'day bounds',
      { published_from: '2024-03-15', published_to: '2024-06-30' },
      { published_from: '2024-03-15', published_to: '2024-06-30' },
      { fromPublicationDate: '2024-03-15', toPublicationDate: '2024-06-30' },
    ],
  ])('normalizes published date %s identically', async (_, dateInput, applied, params) => {
    const server = await servers.start({ openaire: graph(items(2)) });
    const { data } = await server.answer(searchOutputs, { query: 'cells', ...dateInput });
    expect(data.total).toBe(2);
    expect(data.applied_filters).toMatchObject(applied);
    expect(lastSearch(server)).toMatchObject(params);
  });

  it('documents that published_from and published_to never match outputs without a publication date', () => {
    const { shape } = searchOutputs.input;
    expect(shape.published_from.description).toMatch(/without a publication date never match/i);
    expect(shape.published_to.description).toMatch(/without a publication date never match/i);
  });

  it.each<[string, Input, string]>([
    [
      'published_from alone',
      { published_from: '2024' },
      'published_from leaves out outputs without a publication date. Repeat the call without it to see undated outputs.',
    ],
    [
      'published_to alone',
      { published_to: '2025' },
      'published_to leaves out outputs without a publication date. Repeat the call without it to see undated outputs.',
    ],
    [
      'both published_from and published_to',
      { published_from: '2024', published_to: '2025' },
      'published_from and published_to leave out outputs without a publication date. Repeat the call without them to see undated outputs.',
    ],
  ])(
    'warns about undated outputs for %s with no extra OpenAIRE request',
    async (_, dateInput, notice) => {
      const server = await servers.start({ openaire: graph(items(2)) });
      const { data, text } = await server.answer(searchOutputs, {
        query: 'cells',
        ...dateInput,
      });
      expect(data.coverage).toBe('covered');
      expect(data.notice).toBe(notice);
      expect(text).toContain(`> ${notice}`);
      expect(
        server.requests().filter((request) => request.includes('/research-products')),
      ).toHaveLength(1);
    },
  );

  it('omits the undated-outputs notice when no publication date filter is set or coverage is not_covered', async () => {
    const server = await servers.start({ openaire: graph(items(2)) });
    const withoutDate = await server.answer(searchOutputs, { query: 'cells' });
    expect(withoutDate.data.notice).toBeUndefined();
    expect(withoutDate.text).not.toContain('without a publication date');

    const notCovered = await server.answer(searchOutputs, {
      programmes: ['FP6'],
      query: 'cells',
      published_from: '2004',
      published_to: '2006',
    });
    expect(notCovered.data.coverage).toBe('not_covered');
    expect(notCovered.data.notice).not.toContain('without a publication date');
    expect(notCovered.text).not.toContain('without a publication date');
    expect(
      server.requests().filter((request) => request.includes('/research-products')),
    ).toHaveLength(1);
  });

  it.each([{}, BLANK, { programmes: ['HORIZON'], type: 'dataset', sdg: 7 }])(
    'alone are not enough: %j',
    async (input) => {
      const server = await servers.start();
      expect(await server.failure(searchOutputs, input)).toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        reason: 'missing_scope',
        hint: 'Give at least one of projects, organization, author_orcid, or query.',
      });
    },
  );

  it.each([
    ['invalid_date', { published_from: '2024-02-30' }, 'published_from is "2024-02-30"'],
    ['invalid_date', { published_from: '2025', published_to: '2024' }, 'is after published_to'],
    ['unknown_code', { programmes: ['Erasmus+'] }, 'HORIZON; H2020; FP7'],
  ])('fail with %s for %j', async (reason, input, message) => {
    const server = await servers.start();
    const failure = await server.failure(searchOutputs, { query: 'cells', ...input });
    expect([failure.code, failure.reason]).toEqual([JsonRpcErrorCode.ValidationError, reason]);
    expect(failure.message).toContain(message);
    expect(server.requests()).toEqual([]);
  });
});

// --- Pages ---

describe('pages', () => {
  it('serve every output once, with the counts of all on each', async () => {
    const all: Item[] = [
      ...items(20),
      ...items(5).map(({ id }) => ({ id: `d-${id}`, type: 'dataset' })),
    ];
    const server = await servers.start({ openaire: graph(all) });
    const seen: string[] = [];
    let cursor: string | undefined;
    for (const limit of [10, 3, 10, 10]) {
      const { data, text } = await server.answer(searchOutputs, { query: 'cells', limit, cursor });
      expect(data).toMatchObject({
        total: 25,
        counts_by_type: { publication: 20, dataset: 5, software: 0, other: 0 },
        total_citations: 300,
      });
      expect(unsaid(data, text)).toEqual([]);
      seen.push(...idsOf(data));
      cursor = data.next_cursor;
      expect(text.includes('**Next page:**')).toBe(cursor !== undefined);
      if (cursor === undefined) break;
    }
    expect(seen).toEqual(all.map(({ id }) => id));
  });

  it.each<[string, Input]>([
    ['other words', { query: 'engines' }],
    ['another type', { type: 'dataset' }],
    ['fewer programmes', { programmes: ['HORIZON'] }],
    ['a project', { projects: ['101000001'] }],
    ['another order', { sort: 'newest' }],
    ['a date', { published_to: '2026' }],
    ['a changed cursor', { cursor: '20.0.AAAAAAAAAAAAAAAAAAAAAA' }],
    ['part of a cursor', { cursor: '10.0' }],
  ])('refuse a cursor with %s, and work again without it', async (_, change) => {
    const server = await servers.start({ openaire: graph(items(25)) });
    const first = await server.answer(searchOutputs, { query: 'cells' });
    const input = { query: 'cells', cursor: first.data.next_cursor, ...change };
    expect(await server.failure(searchOutputs, input)).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      reason: 'invalid_cursor',
      hint: 'Repeat euresearch_search_outputs without a cursor.',
    });
    const { data } = await server.answer(searchOutputs, { ...input, cursor: undefined });
    expect(data.coverage).toBe('covered');
  });

  it('say when a record is missing that the total counts', async () => {
    const odd = (id: string): Item => ({ id, record: { type: 'poem' } });
    const server = await servers.start({ openaire: graph([odd('x'), ...items(12), odd('y')]) });
    const first = await server.answer(searchOutputs, { query: 'cells', limit: 5 });
    expect(first.data).toMatchObject({
      total: 14,
      notice: '1 record on this page could not be read and is missing here, but counted in total.',
    });
    expect(first.data.outputs).toHaveLength(4);
    const next = await server.answer(searchOutputs, {
      query: 'cells',
      limit: 5,
      cursor: first.data.next_cursor,
    });
    expect(next.data).not.toHaveProperty('notice');
    expect(idsOf(next.data)).toEqual(['p4', 'p5', 'p6', 'p7', 'p8']);
  });

  it('say when a search has more outputs than can be reached', async () => {
    const answer = () => answerPage([productRecord()], { numFound: 10_001 });
    const server = await servers.start({ openaire: answer });
    const { data } = await server.answer(searchOutputs, { query: 'cells', limit: 1 });
    expect(data.notice).toBe(
      'Only the first 10,000 outputs can be paged through. The counts are of all 10,001. Narrow the filters to reach the others.',
    );
  });

  it('hold at most 100, or fail when counts are not lowered', async () => {
    const lenient = await servers.start({ openaire: graph(items(120)) });
    const { data } = await lenient.answer(searchOutputs, { query: 'cells', limit: 5000.7 });
    expect(data.outputs).toHaveLength(100);
    expect(data.notice).toBe('Requested 5000, returned at most 100 per call.');

    const strict = await servers.start({ clampLimits: false });
    const failure = await strict.failure(searchOutputs, { query: 'cells', limit: 101 });
    expect(failure).toMatchObject({ reason: 'limit_above_cap', data: { cap: 100 } });
    expect(failure.message).toBe('limit is 101, above the cap of 100.');
    const projects = ['101000001', '101000002', '800001', '800002', '700001', '700002'];
    const list = await strict.failure(searchOutputs, { projects });
    expect(list.message).toBe('projects is 6, above the cap of 5.');
  });

  it('say when the order by citations is not that of the counts shown', async () => {
    const cited = (id: string, citationCount: number | null): Item => ({
      id,
      record: { indicators: { citationImpact: { citationCount } } },
    });
    const notice =
      'OpenAIRE sorts by counts of its own that differ from citation_count, so an output with more citations can come later, also on another page. To name the most cited, ask for more outputs than needed and compare.';
    const server = await servers.start({ openaire: graph([cited('a', 9), cited('b', 40)]) });
    const byCitations = { query: 'cells', sort: 'citations' as const };
    expect((await server.answer(searchOutputs, byCitations)).data.notice).toBe(notice);
    expect((await server.answer(searchOutputs, { query: 'cells' })).data).not.toHaveProperty(
      'notice',
    );

    const inOrder = await servers.start({
      openaire: graph([cited('a', 40), cited('b', 9), cited('c', 9), cited('d', null)]),
    });
    expect((await inOrder.answer(searchOutputs, byCitations)).data).not.toHaveProperty('notice');
  });
});

// --- Nothing found ---

describe('an empty answer', () => {
  it.each<[string, Input, RegExp]>([
    [
      'a project',
      { projects: ['101000001'] },
      /^OpenAIRE links no output to 101000001 \(SEACELL, HORIZON\)\. .*use euresearch_search_reports with projects\.$/,
    ],
    [
      'an organization',
      { organization: '900000001' },
      /^No output linked to an EU project has an author at this organization in OpenAIRE\. .*euresearch_search_projects with organizations\.$/,
    ],
    [
      'an author',
      { author_orcid: '0000-0002-1825-0097' },
      /^No output linked to an EU project has this iD in OpenAIRE\. .*surname and a subject in query\.$/,
    ],
    ['words', { query: 'cells' }, /^No output matches\. Every word of a query is required/],
    [
      'two of them',
      { projects: ['101000001'], author_orcid: '0000-0002-1825-0097' },
      /^No output matches projects and author_orcid together\. Leave one of them out\.$/,
    ],
  ])('for %s says what it can mean', async (_, input, notice) => {
    const server = await servers.start({ openaire: graph([], [EXU]) });
    const { data, text } = await server.answer(searchOutputs, input);
    expect(data).toMatchObject({ coverage: 'covered', total: 0, outputs: [] });
    expect(data.notice).toMatch(notice);
    expect(text).toMatch(
      /^\*\*0 outputs\*\* \(covered\): 0 publications, 0 datasets, 0 software, 0 other\. OpenAIRE counts 0 citations of all of them\. Shown: 0\./,
    );
  });

  it('says how much the filters left out, once more without them', async () => {
    const server = await servers.start({ openaire: graph(items(3)) });
    const { data } = await server.answer(searchOutputs, {
      projects: ['101000001'],
      type: 'dataset',
      open_access: false,
      published_from: '2024',
      programmes: ['HORIZON'],
    });
    expect(data.notice).toBe(
      'published_from leaves out outputs without a publication date. Repeat the call without it to see undated outputs. No output matches all filters. Without open_access, programmes, published_from, and type there are 3: 3 publications, 0 datasets, 0 software, 0 other.',
    );
  });

  it.each([
    ['fails', () => htmlPage(503)],
    ['does not come', noAnswer],
  ])('is given all the same when that second look %s', async (_, second) => {
    // The limit on that look is a timer that fake time does not reach.
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException('Too late', 'TimeoutError')), ms);
      return controller.signal;
    });
    const search = graph(items(3));
    const server = await servers.start({
      openaire: (request) => (paramsOf(request).type ? search(request) : second(request)),
    });
    const { data } = await server.answer(searchOutputs, { query: 'cells', type: 'dataset' });
    vi.restoreAllMocks();
    expect(data).toMatchObject({
      total: 0,
      notice: 'No output matches all filters. Leave some of them out.',
    });
  });
});

// --- OpenAIRE in trouble ---

describe('without OpenAIRE', () => {
  it.each<Input>([
    { projects: ['101000001'] },
    { organization: 'Example University' },
    { organization: ROR },
  ])('%j fails, and says what still works', async (input) => {
    const server = await servers.start({ openaire: 'down' });
    const failure = await server.failure(searchOutputs, input);
    expect(failure).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      reason: 'openaire_unavailable',
      data: { retryable: true },
      hint: 'Try again in a minute. Project and funding facts are still available from euresearch_get_projects.',
    });
    expect(server.logged()).not.toMatch(/example university/i);
  });

  it('a spent quota says how long to wait, also in the text', async () => {
    const headers = { 'retry-after': '90' };
    const server = await servers.start({
      openaire: () => new Response('{}', { status: 429, headers }),
    });
    const failure = await server.failure(searchOutputs, { query: 'cells' });
    expect(failure).toMatchObject({
      code: JsonRpcErrorCode.RateLimited,
      reason: 'rate_limited',
      data: { retryAfter: 90 },
    });
    expect(failure.text).toMatch(/\b90\b/);
  });

  it('a cancelled call ends as cancelled', async () => {
    const controller = new AbortController();
    const server = await servers.start({
      openaire: (request) => {
        setImmediate(() => controller.abort(new Error('The caller left.')));
        return noAnswer(request);
      },
    });
    const { code } = await server.failure(
      searchOutputs,
      { projects: ['101000001'] },
      { signal: controller.signal },
    );
    expect(code).toBe(JsonRpcErrorCode.RequestCancelled);
  });
});

describe('a search without projects', () => {
  it('does not read the local copy of projects', async () => {
    const reads: string[] = [];
    const server = await servers.start({
      beforeRead: (op) => void reads.push(op),
      openaire: searchOver([{ id: 'a', date: '2025-01-01' }]),
    });
    await server.answer(searchOutputs, { query: 'cells' });
    expect(reads).toEqual([]);
  });

  it('that is cancelled leaves no rejection that nobody handles, which would end the server', async () => {
    const unhandled: string[] = [];
    const note = (error: unknown) => unhandled.push(String(error));
    process.prependListener('unhandledRejection', note);
    const controller = new AbortController();
    const server = await servers.start({
      openaire: (request) => {
        setImmediate(() => controller.abort(new Error('The caller left.')));
        return noAnswer(request);
      },
    });
    await server.failure(searchOutputs, { query: 'cells' }, { signal: controller.signal });
    await new Promise((resolve) => setImmediate(resolve));
    process.removeListener('unhandledRejection', note);
    expect(unhandled).toEqual([]);
  });

  it('does not send a part of a programme to an input that this tool lacks', async () => {
    const server = await servers.start();
    const { message } = await server.failure(searchOutputs, { query: 'x', programmes: ['ERC'] });
    expect(message).toContain(
      'Value 1 of programmes is a part of several programmes. Topic programmes lists the programmes.',
    );
  });
});

describe('records that do not have the form of an output', () => {
  const odd = (date: string) => ({ id: 'odd', date, record: { type: 'poem' } });
  const UNREADABLE =
    '1 record on this page could not be read and is missing here, but counted in total.';

  it('are named when the page has no other', async () => {
    const server = await servers.start({ openaire: searchOver([odd('2026-01-01')]) });
    const { data } = await server.answer(searchOutputs, { query: 'x' });
    expect([data.total, data.outputs, data.notice]).toEqual([1, [], UNREADABLE]);
  });

  it('are named on the last page, which a cursor leads to', async () => {
    const outputs = Array.from({ length: 12 }, (_, n) => ({ id: `p${n}`, date: '2025-01-01' }));
    const server = await servers.start({ openaire: searchOver([...outputs, odd('2024-01-01')]) });
    const first = await server.answer(searchOutputs, { query: 'x' });
    const last = await server.answer(searchOutputs, { query: 'x', cursor: first.data.next_cursor });
    expect([last.data.total, last.data.outputs.length, last.data.next_cursor]).toEqual([
      13,
      2,
      undefined,
    ]);
    expect(last.data.notice).toContain(UNREADABLE);
  });
});

it('says that outputs are left when the last page that can be reached is not the last', async () => {
  const total = 9_995;
  const server = await servers.start({
    openaire: (request) => {
      const params = new URL(request.url).searchParams;
      const [size, page] = [Number(params.get('pageSize')), Number(params.get('page'))];
      const before = (page - 1) * size;
      const records = Array.from({ length: Math.min(size, total - before) }, (_, index) =>
        productRecord({ id: `p${before + index}` }),
      );
      return answerPage(records, { numFound: total });
    },
  });
  const query = productQuery({
    query: 'x',
    project_ids: [],
    programmes: ['FP7', 'H2020', 'HORIZON'],
    sort: 'relevance',
  });
  const key = new URLSearchParams(productParams(query)).toString();
  const { data } = await server.answer(searchOutputs, {
    query: 'x',
    limit: 30,
    cursor: encodeCursor({ offset: 9_960, postponed: 0 }, key),
  });
  expect([data.outputs.at(-1)?.openaire_id, data.next_cursor]).toEqual(['p9989', undefined]);
  expect(data.notice).toContain('Only the first 9,990 outputs can be paged through.');
});

describe('an organization that is not found for certain', () => {
  const record = (id: string, legalName: string) =>
    organizationRecord({
      id: `openorgs____::${id}`,
      legalName,
      legalShortName: null,
      alternativeNames: [],
      pids: [],
    });

  it('can be in a programme that is still loading, which the error names', async () => {
    const server = await servers.start({
      loaded: ['projects:HORIZON'],
      openaire: organizationsOver([]),
    });
    const failure = await server.failure(searchOutputs, { organization: 'Sample Institute' });
    expect(failure).toMatchObject({
      reason: 'unknown_organization',
      message:
        'The value of organization matches no organization in OpenAIRE or in the programmes loaded so far. Not loaded yet: FP1, FP2, FP3, FP4, FP5, FP6, FP7, H2020.',
    });
    expect(failure.hint).toContain('Repeat the call once the other programmes are loaded');
  });

  it('is one when its records differ in letter case only', async () => {
    const twins = organizationsOver([record('1', 'Twin Institute'), record('2', 'TWIN INSTITUTE')]);
    const outputs = searchOver([{ id: 'a', date: '2025-01-01' }]);
    const server = await servers.start({
      loaded: [],
      openaire: (request) =>
        new URL(request.url).pathname.endsWith('/organizations')
          ? twins(request)
          : outputs(request),
    });
    const { data } = await server.answer(searchOutputs, { organization: 'Twin Institute' });
    expect(data.total).toBe(1);
  });

  it('comes with ten candidates, and how many more there are', async () => {
    const records = Array.from({ length: 14 }, (_, n) => record(String(n), `Raw Institute ${n}`));
    const server = await servers.start({ loaded: [], openaire: organizationsOver(records) });
    const failure = await server.failure(searchOutputs, { organization: 'Raw Institute' });
    expect((failure.data as { candidates: unknown[] }).candidates).toHaveLength(10);
    expect(failure.message).toContain('4 more fit and are not listed.');
  });
});

describe('project deliverables and resource_types', () => {
  // Grounded in live OpenAIRE captures for 815012, 955768, and H2020 top-100 deliverables.
  const MIXED: Item[] = [
    {
      id: 'article-only',
      projects: ['800001'],
      record: {
        mainTitle: 'Autonomous inland shipping study',
        instances: [
          { type: 'Article', urls: ['https://doi.org/10.5555/invented.1'] },
          { type: 'Article', urls: ['https://example.org/repo/1'] },
        ],
      },
    },
    {
      id: 'deliverable-only',
      projects: ['800001'],
      record: {
        mainTitle: 'Initial demonstrator report',
        pids: [],
        instances: [
          {
            type: 'Project deliverable',
            urls: [
              'https://ec.europa.eu/research/participants/documents/downloadPublic?documentIds=1',
            ],
          },
        ],
      },
    },
    {
      id: 'dual-article-deliverable',
      projects: ['800001'],
      record: {
        mainTitle: 'Effects of crosswind and burner aspect ratio',
        instances: [
          { type: 'Article', urls: ['https://doi.org/10.5555/invented.1'] },
          { type: 'Project deliverable', urls: ['https://example.org/deliverable'] },
          { type: 'Other literature type', urls: null },
          { type: 'Article', urls: ['https://example.org/article'] },
        ],
      },
    },
    {
      id: 'dataset-item',
      projects: ['800001'],
      type: 'dataset',
      record: {
        mainTitle: 'AUTOBarge telemetry dataset',
        instances: [{ type: 'Dataset', urls: ['https://doi.org/10.5555/invented.1'] }],
      },
    },
    {
      id: 'other-item',
      projects: ['800001'],
      type: 'other',
      record: {
        mainTitle: 'Project workshop slides',
        pids: [],
        instances: [{ type: 'Other ORP type', urls: ['https://example.org/slides'] }],
      },
    },
  ];

  it('documents that publications include project deliverables and how multi-copy records count', () => {
    expect(searchOutputs.description).toMatch(/project deliverable/i);
    const countsByType = searchOutputs.output.shape.counts_by_type.unwrap();
    expect(countsByType.shape.publication.description).toMatch(/project deliverable/i);
    const filterDesc = searchOutputs.input.shape.project_deliverables.description;
    expect(filterDesc).toMatch(/Project deliverable/);
    expect(filterDesc).toMatch(/Article/);
  });

  it('filters by any instance, echoes the label, and pages over only the matches', async () => {
    const server = await servers.start({ openaire: graph(MIXED) });
    const input = { projects: ['800001'], resource_type: '  ARTICLE. ', limit: 1 };
    const { data, text } = await server.answer(searchOutputs, input);
    expect(data.total).toBe(2);
    expect(idsOf(data)).toEqual(['article-only']);
    expect(data.applied_filters).toMatchObject({ type: 'publication', resource_type: 'Article' });
    expect(unsaid(data, text)).toEqual([]);
    const second = await server.answer(searchOutputs, {
      ...input,
      resource_type: 'Article',
      cursor: data.next_cursor,
    });
    expect(idsOf(second.data)).toEqual(['dual-article-deliverable']);
    expect(second.data.next_cursor).toBeUndefined();
    expect(second.data.outputs[0]?.resource_types).toEqual([
      'Article',
      'Project deliverable',
      'Other literature type',
    ]);
    const other = await server.failure(searchOutputs, {
      ...input,
      resource_type: 'Book',
      cursor: data.next_cursor,
    });
    expect(other.reason).toBe('invalid_cursor');
    for (const project_deliverables of [true, false]) {
      const page = await server.answer(searchOutputs, { ...input, project_deliverables });
      expect(idsOf(page.data)).toEqual([
        project_deliverables ? 'dual-article-deliverable' : 'article-only',
      ]);
    }
  });

  it('clears the label and implied publication type for a zero-hit comparison', async () => {
    const server = await servers.start({ openaire: graph(MIXED) });
    const { data, text } = await server.answer(searchOutputs, {
      projects: ['800001'],
      resource_type: 'data-management_plan',
    });
    expect(data.total).toBe(0);
    expect(data.applied_filters.resource_type).toBe('Data Management Plan');
    expect(data.notice).toContain('Without resource_type and type there are 5');
    expect(lastSearch(server)).not.toHaveProperty('instanceType');
    expect(lastSearch(server)).not.toHaveProperty('type');
    expect(unsaid(data, text)).toEqual([]);
  });

  it('refuses bad labels and conflicts before any lookup', async () => {
    const server = await servers.start();
    for (const resource_type of ['Artcle', '!!!', 'Article" OR "Book']) {
      const error = await server.failure(searchOutputs, { projects: ['101999999'], resource_type });
      expect(error.reason).toBe('unknown_resource_type');
      expect(error.data.suggestions).toContain('Article');
      expect(error.text).toContain('Article');
      expect(error.hint).toContain('suggested resource_type');
    }
    const clash = await server.failure(searchOutputs, {
      query: 'cells',
      resource_type: 'Dataset',
      type: 'dataset',
    });
    expect(clash.reason).toBe('conflicting_output_type');
    expect(clash.text).toContain('set type to publication');
    expect((await server.failure(searchOutputs, { resource_type: 'Article' })).reason).toBe(
      'missing_scope',
    );
    expect(server.requests()).toEqual([]);
  });

  it.each([
    'Dataset',
    'Software',
    'UNKNOWN',
    'Conference object',
    'PhysicalObject',
    'InteractiveResource',
  ])('accepts %s on publication instances', async (label) => {
    const server = await servers.start({
      openaire: graph([
        {
          id: 'mixed',
          record: {
            instances: [
              { type: 'Article', urls: ['https://doi.org/10.5555/invented.1'] },
              { type: label },
            ],
          },
        },
        { id: 'dataset', type: 'dataset', record: { instances: [{ type: label }] } },
      ]),
    });
    const { data, text } = await server.answer(searchOutputs, {
      query: 'cells',
      resource_type: label.toLowerCase(),
      type: 'publication',
    });
    expect(idsOf(data)).toEqual(['mixed']);
    expect(data.outputs[0]?.resource_types).toEqual(['Article', label]);
    expect(lastSearch(server)).toMatchObject({ instanceType: `"${label}"`, type: 'publication' });
    expect(unsaid(data, text)).toEqual([]);
  });

  it('keeps matching and unfiltered pages quiet and counts unknown classes only on their page', async () => {
    const server = await servers.start({
      openaire: graph([
        { id: 'match' },
        { id: 'unknown', record: { indicators: { citationImpact: { citationClass: 'C9' } } } },
      ]),
    });
    const input = { query: 'cells', citation_class: 'top_10', limit: 1 } as const;
    const first = await server.answer(searchOutputs, input);
    expect(first.data.notice).toBeUndefined();
    const second = await server.answer(searchOutputs, { ...input, cursor: first.data.next_cursor });
    expect(second.data.notice).toBe(
      'OpenAIRE totals count index matches. This page includes 1 output without a known citation class.',
    );
    expect((await server.answer(searchOutputs, { query: 'cells' })).data.notice).toBeUndefined();
  });

  it('filters deliverables in or out while keeping datasets and other types intact under false', async () => {
    const server = await servers.start({ openaire: graph(MIXED) });

    const onlyDeliverables = await server.answer(searchOutputs, {
      projects: ['800001'],
      project_deliverables: true,
    });
    expect(lastSearch(server).instanceType).toBe('"Project deliverable"');
    expect(idsOf(onlyDeliverables.data)).toEqual(['deliverable-only', 'dual-article-deliverable']);
    expect(onlyDeliverables.data.applied_filters.project_deliverables).toBe('true');
    expect(onlyDeliverables.data.outputs[1]?.resource_types).toEqual([
      'Article',
      'Project deliverable',
      'Other literature type',
    ]);
    expect(unsaid(onlyDeliverables.data, onlyDeliverables.text)).toEqual([]);

    const withoutDeliverables = await server.answer(searchOutputs, {
      projects: ['800001'],
      project_deliverables: false,
    });
    expect(lastSearch(server).instanceType).toBe('NOT "Project deliverable"');
    expect(idsOf(withoutDeliverables.data)).toEqual(['article-only', 'dataset-item', 'other-item']);
    expect(withoutDeliverables.data.counts_by_type).toEqual({
      publication: 1,
      dataset: 1,
      software: 0,
      other: 1,
    });
    expect(withoutDeliverables.data.applied_filters.project_deliverables).toBe('false');
    expect(unsaid(withoutDeliverables.data, withoutDeliverables.text)).toEqual([]);
  });

  it('renders empty and hostile Markdown resource_types safely on both surfaces', async () => {
    const hostile: Item[] = [
      {
        id: 'hostile-rt',
        projects: ['800001'],
        record: {
          pids: [],
          instances: [
            { type: '*Deliverable* | [x](https://example.org)' },
            { type: '# Not a heading' },
          ],
        },
      },
      {
        id: 'empty-rt',
        projects: ['800001'],
        record: { pids: [], instances: [] },
      },
    ];
    const server = await servers.start({ openaire: graph(hostile) });
    const { data, text } = await server.answer(searchOutputs, { projects: ['800001'] });
    expect(data.outputs[0]?.resource_types).toEqual([
      '*Deliverable* | [x](https://example.org)',
      '# Not a heading',
    ]);
    expect(data.outputs[1]?.resource_types).toEqual([]);
    expect(unsaid(data, text)).toEqual([]);
    expect(text).not.toMatch(/^# Not a heading/m);
  });

  it('combines project_deliverables with other filters, rejects mismatched cursors, and clears it in zeroHitNotice', async () => {
    const server = await servers.start({ openaire: graph(MIXED) });

    // Combined with type: 'dataset', open_access, and published_from.
    const combined = await server.answer(searchOutputs, {
      projects: ['800001'],
      type: 'dataset',
      open_access: true,
      published_from: '2024',
      project_deliverables: false,
    });
    expect(idsOf(combined.data)).toEqual(['dataset-item']);
    expect(combined.data.applied_filters).toMatchObject({
      type: 'dataset',
      open_access: 'true',
      published_from: '2024-01-01',
      project_deliverables: 'false',
    });
    expect(combined.data.notice).toContain(
      'published_from leaves out outputs without a publication date.',
    );

    // Zero-hit notice names and clears project_deliverables alongside published_from.
    const empty = await server.answer(searchOutputs, {
      projects: ['800001'],
      type: 'dataset',
      published_from: '2024',
      project_deliverables: true,
    });
    expect(empty.data.total).toBe(0);
    expect(empty.data.notice).toContain(
      'published_from leaves out outputs without a publication date.',
    );
    expect(empty.data.notice).toContain(
      'Without project_deliverables, published_from, and type there are 5: 3 publications, 1 dataset, 0 software, 1 other.',
    );

    // Changing project_deliverables invalidates a cursor.
    const paged = await server.answer(searchOutputs, { projects: ['800001'], limit: 2 });
    const mismatch = await server.failure(searchOutputs, {
      projects: ['800001'],
      limit: 2,
      cursor: paged.data.next_cursor,
      project_deliverables: false,
    });
    expect(mismatch).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      reason: 'invalid_cursor',
    });

    // project_deliverables alone is not a scope.
    expect(await server.failure(searchOutputs, { project_deliverables: true })).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      reason: 'missing_scope',
    });
  });
});
