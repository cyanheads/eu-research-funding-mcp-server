/**
 * @fileoverview Tests for the search over deliverables and report summaries, from the arguments to
 * both surfaces of the answer: what is found, what is listed for a project, and what an answer says
 * of documents that it does not have.
 * @module tests/mcp-server/tools/definitions/search-reports.tool.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import { searchReports } from '@/mcp-server/tools/definitions/search-reports.tool.js';
import { until } from '../../../helpers/fake-builds.js';
import { stateOf } from '../../../helpers/mirror.js';
import { shownText } from '../../../helpers/shown-text.js';
import {
  type Answer,
  everyDatasetBut,
  type ServerSetup,
  useToolServers,
} from '../../../helpers/tool-server.js';
import { unsaid } from '../../../helpers/unsaid.js';

const servers = useToolServers();

type Data = Answer<typeof searchReports>['data'];
type Input = Partial<Parameters<typeof searchReports.handler>[0]>;

const CORDIS = 'https://cordis.europa.eu/project/id';
const WRITTEN_BY_PROJECTS =
  'Written by the projects and not independently checked. In euresearch_get_projects, add report to include for the full text or use report_window for an outline or section.';
const NO_MATCH =
  'No deliverable or report matches. Every word of a query is required, so send fewer words, or put OR between alternatives. To search what projects set out to do, use euresearch_search_projects with match set to any.';
const WAIT =
  'Repeat this call in 30 seconds. Progress is in euresearch_list_reference with topic coverage.';

/** The documents of the sample copy, as `kind project`. `800001` has a second deliverable. */
const [PLAN, FIRE] = ['deliverable 800001', 'deliverable 101000001'];
const [BUSES, FERRY, RECELL, SEACELL] = [
  'report 6001',
  'report 700001',
  'report 800001',
  'report 101000001',
];

const documentsOf = ({ reports }: Data) =>
  reports.map(({ kind, project_id }) => `${kind} ${project_id}`);

/** The text without the empty lines that the blocks of the answer leave between them. */
const squeezed = (text: string) => text.replace(/\n{3,}/g, '\n\n');

describe('a search', () => {
  it('has a passage, a link, and the period of each match in both surfaces', async () => {
    const server = await servers.start();
    const query = 'batteries OR lithium OR ferry';
    const { data, text } = await server.answer(searchReports, { query });
    expect(data).toEqual({
      total: 4,
      offset: 0,
      deferred: [],
      reports: [
        {
          kind: 'report',
          project_id: '700001',
          project_acronym: 'HYFERRY',
          programme: 'FP7',
          type: null,
          title: 'Final Report Summary - HYFERRY (Hydrogen ferries)',
          snippet: 'The ferry sailed for a year.',
          period_from: null,
          period_to: null,
          url: `${CORDIS}/700001/reporting`,
        },
        {
          kind: 'report',
          project_id: '800001',
          project_acronym: 'RECELL',
          programme: 'H2020',
          type: null,
          title: 'Periodic Reporting for period 2 - RECELL (Battery recycling)',
          snippet: 'Most lithium is lost today.',
          period_from: '2022-01-01',
          period_to: '2023-12-31',
          url: `${CORDIS}/800001/reporting`,
        },
        {
          kind: 'deliverable',
          project_id: '800001',
          project_acronym: 'RECELL',
          programme: 'H2020',
          type: 'Documents, reports',
          title: 'Plan for collecting batteries',
          snippet: null,
          period_from: null,
          period_to: null,
          url: 'https://example.org/download?documentIds=1',
        },
        {
          // Only its title has one of the words, so there is no passage to show.
          kind: 'report',
          project_id: '101000001',
          project_acronym: 'SEACELL',
          programme: 'HORIZON',
          type: null,
          title: 'Periodic Reporting for period 1 - SEACELL (Solid batteries for ships)',
          snippet: null,
          period_from: '2022-09-01',
          period_to: '2023-08-31',
          url: `${CORDIS}/101000001/reporting`,
        },
      ],
      notice: WRITTEN_BY_PROJECTS,
      source: ['cordis_mirror'],
      applied_filters: {
        query,
        kind: ['deliverable', 'report'],
        programmes: ['FP6', 'FP7', 'H2020', 'HORIZON'],
      },
      mirror_as_of: {
        'deliverables:HORIZON': '2026-06-04',
        'deliverables:H2020': '2026-06-04',
        'reports:HORIZON': '2026-06-04',
        'reports:H2020': '2026-06-04',
        'reports:FP7': '2026-06-04',
        'reports:FP6': '2026-06-04',
      },
    });
    expect(squeezed(text)).toBe(`\
**4 deliverables and reports.** Shown: 1 to 4, from offset 0.

### Report of 700001 HYFERRY (FP7)
- Title: Final Report Summary - HYFERRY (Hydrogen ferries)
- [Report on CORDIS](<${CORDIS}/700001/reporting>)

> The ferry sailed for a year.

### Report of 800001 RECELL (H2020)
- Title: Periodic Reporting for period 2 - RECELL (Battery recycling)
- Period: 2022-01-01 to 2023-12-31
- [Report on CORDIS](<${CORDIS}/800001/reporting>)

> Most lithium is lost today.

### Deliverable of 800001 RECELL (H2020)
- Description: Plan for collecting batteries
- Type: Documents, reports
- [Open the deliverable](<https://example.org/download?documentIds=1>)

### Report of 101000001 SEACELL (HORIZON)
- Title: Periodic Reporting for period 1 - SEACELL (Solid batteries for ships)
- Period: 2022-09-01 to 2023-08-31
- [Report on CORDIS](<${CORDIS}/101000001/reporting>)

> ${WRITTEN_BY_PROJECTS}

**Source:** cordis_mirror
**Filters applied:**
- query: batteries OR lithium OR ferry
- kind: deliverable, report
- programmes: FP6, FP7, H2020, HORIZON

**Data as of:** deliverables:HORIZON 2026-06-04, deliverables:H2020 2026-06-04, reports:HORIZON 2026-06-04, reports:H2020 2026-06-04, reports:FP7 2026-06-04, reports:FP6 2026-06-04`);
    expect(server.requests()).toEqual([]);
  });

  it.each<[string, string, string[]]>([
    ['all words, in any place', 'cells solid', [FIRE, SEACELL]],
    ['a phrase', '"solid cells"', [FIRE]],
    ['a phrase in curly quotes', '\u201csolid cells\u201d', [FIRE]],
    ['a phrase in low quotes', '\u201esolid cells\u201c', [FIRE]],
    ['a hyphen as a phrase', 'solid-cells', [FIRE]],
    ['an en dash as a phrase', 'solid\u2013cells', [FIRE]],
    ['another form of a word', 'battery', [PLAN, RECELL, SEACELL]],
    ['another form of a verb', 'sail', [FERRY]],
    ['any letter case', 'INSURANCE', [SEACELL]],
    ['an excluded word', 'battery NOT recycling', [PLAN, SEACELL]],
    ['an excluded phrase', 'battery NOT \u201csolid batteries\u201d', [PLAN, RECELL]],
    ['a group', '(ferry OR buses) hydrogen', [BUSES, FERRY]],
    ['what the source leaves undescribed', '"No description published"', []],
  ])('takes %s', async (_, query, expected) => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchReports, { query });
    expect(documentsOf(data).toSorted()).toEqual(expected.toSorted());
    expect(data.total).toBe(expected.length);
    expect(unsaid(data, text)).toEqual([]);
  });

  describe('over text in several languages', () => {
    const summary = 'Essai de l\u2019anode \u00e0 S\u00e3o Paulo, puis \u00e0 \u0141\u00f3d\u017a.';
    const records = {
      deliverables: { HORIZON: [{ projectID: '101', description: 'Pr\u00fcfung der Zellen' }] },
      reports: { HORIZON: [{ projectId: '102', title: 'Rapport', summary }] },
    };

    it.each([
      ['Pr\u00fcfung', 'deliverable 101'],
      ['Pru\u0308fung', 'deliverable 101'],
      ['prufung', 'deliverable 101'],
      ['S\u00e3o Paulo', 'report 102'],
      ['Sa\u0303o Paulo', 'report 102'],
      ['sao paulo', 'report 102'],
      ["l'anode", 'report 102'],
      ['l\u2019anode', 'report 102'],
      ['Lodz', 'report 102'],
    ])('finds %s in either form of its accents', async (query, expected) => {
      const server = await servers.start({ records });
      const { data } = await server.answer(searchReports, { query });
      expect(documentsOf(data)).toEqual([expected]);
      if (expected === 'report 102') expect(data.reports[0]?.snippet).toBe(summary);
    });
  });

  it('shows 300 characters of a long report at most, as published, around the match', async () => {
    const before = 'Invented sentences come first. '.repeat(30);
    const after = ' More invented sentences follow.'.repeat(30);
    const summary = `${before}The zirconia\nlayer held.${after}`;
    const server = await servers.start({
      records: { reports: { HORIZON: [{ projectId: '101', title: 'Layers', summary }] } },
    });
    const { data, text } = await server.answer(searchReports, { query: 'zirconia' });
    const snippet = data.reports[0]?.snippet ?? '';
    expect(snippet).toContain('The zirconia\nlayer held.');
    expect(summary).toContain(snippet);
    expect(snippet.length).toBeLessThanOrEqual(300);
    expect(snippet.length).toBeGreaterThan(250);
    const [quote = ''] = squeezed(text)
      .split('\n\n')
      .filter((block) => block.startsWith('>'));
    expect(shownText(quote.replace(/^> ?/gm, ''))).toBe(snippet);
  });

  it('that finds nothing says how to search wider', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchReports, { query: 'zeppelin ferry' });
    expect(data).toMatchObject({ total: 0, offset: 0, reports: [], notice: NO_MATCH });
    expect(data).not.toHaveProperty('next_offset');
    expect(squeezed(text)).toContain(
      `**0 deliverables and reports.** None shown at offset 0.\n\n> ${NO_MATCH}\n`,
    );
  });
});

describe('the documents of projects', () => {
  it('are listed without a query, deliverables before the report', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchReports, { projects: ['800001', '6001'] });
    expect(data).toMatchObject({
      total: 4,
      reports: [
        { kind: 'report', project_id: '6001', programme: 'FP6', period_from: null },
        { kind: 'deliverable', project_id: '800001', title: 'Plan for collecting batteries' },
        {
          kind: 'deliverable',
          project_id: '800001',
          title: 'No description published',
          type: 'Other',
          url: 'https://example.org/download?documentIds=2',
        },
        { kind: 'report', project_id: '800001', snippet: null },
      ],
      notice: WRITTEN_BY_PROJECTS,
      applied_filters: {
        projects: ['800001', '6001'],
        kind: ['deliverable', 'report'],
        programmes: ['FP6', 'H2020'],
      },
      // Those of the two projects, not every one that is loaded.
      mirror_as_of: {
        'deliverables:H2020': '2026-06-04',
        'reports:H2020': '2026-06-04',
        'reports:FP6': '2026-06-04',
      },
    });
    expect(Object.keys(data.mirror_as_of)).toHaveLength(3);
    expect(unsaid(data, text)).toEqual([]);
  });

  it('are searched when there is a query too', async () => {
    const server = await servers.start();
    const input = { query: 'battery', projects: ['800001', '700001'] };
    const { data } = await server.answer(searchReports, input);
    expect(documentsOf(data).toSorted()).toEqual([PLAN, RECELL]);
    expect(data.applied_filters).toMatchObject({ ...input, programmes: ['FP7', 'H2020'] });
  });

  it.each([
    [['101000001'], [FIRE, SEACELL]],
    [
      [
        ' 101000001 ',
        '101000001',
        '10.3030/101000001',
        `${CORDIS}/101000001`,
        '\u201c101000001\u201d',
      ],
      [FIRE, SEACELL],
    ],
    [['006001'], [BUSES]],
    [['https://doi.org/10.3030/700001'], [FERRY]],
  ])('are found once by every spelling of a number: %j', async (projects, expected) => {
    const server = await servers.start();
    const { data } = await server.answer(searchReports, { projects });
    expect(documentsOf(data)).toEqual(expected);
    expect(data.notice).toBe(WRITTEN_BY_PROJECTS);
  });

  it('are not found by an acronym, which the notice names', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchReports, { projects: ['SEACELL', '6001'] });
    const notice =
      'Not a grant number: SEACELL. euresearch_get_projects finds the number of an acronym.';
    expect(documentsOf(data)).toEqual([BUSES]);
    expect(data.notice).toBe(`${notice} ${WRITTEN_BY_PROJECTS}`);
    expect(text).toContain(notice);
    const alone = await server.answer(searchReports, { projects: ['SEACELL'] });
    expect(alone.data).toMatchObject({
      total: 0,
      reports: [],
      notice,
      source: ['static'],
      mirror_as_of: {},
    });
  });

  it.each<[string, Input, string]>([
    [
      'any document',
      { projects: ['1001', 'ZZK5-CT-2001-00001'] },
      'CORDIS publishes reports from FP6 on and deliverables from H2020 on, and 1001 and ZZK5-CT-2001-00001 are from earlier programmes.',
    ],
    [
      'deliverables',
      { projects: ['700001'], kind: 'deliverable' },
      'CORDIS publishes deliverables from H2020 on, and 700001 is from an earlier programme.',
    ],
  ])('from before CORDIS published %s are said to have none', async (_, input, notice) => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchReports, input);
    expect(data).toMatchObject({
      total: 0,
      reports: [],
      notice,
      applied_filters: { programmes: [] },
      source: ['cordis_mirror'],
      mirror_as_of: {},
    });
    expect(text).toContain(`> ${notice}\n`);
    expect(text).toContain('- programmes: none\n');
  });

  it('from before CORDIS published any are told apart from those that have none yet', async () => {
    const server = await servers.start();
    const { data } = await server.answer(searchReports, {
      projects: ['1001', '6001', '101000002'],
    });
    expect(documentsOf(data)).toEqual([BUSES]);
    expect(data.notice).toBe(
      `CORDIS publishes reports from FP6 on and deliverables from H2020 on, and 1001 is from an earlier programme. Nothing was found for 101000002. A project can have published nothing yet; check the number with euresearch_get_projects. ${WRITTEN_BY_PROJECTS}`,
    );
  });

  it('that has none are named, beside those of others', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchReports, {
      projects: ['101999999', '6001', '101000002'],
    });
    const notice =
      'Nothing was found for 101999999 and 101000002. A project can have published nothing yet; check the number with euresearch_get_projects.';
    expect(documentsOf(data)).toEqual([BUSES]);
    expect(data.notice).toBe(`${notice} ${WRITTEN_BY_PROJECTS}`);
    expect(text).toContain(notice);
  });

  it.each<[string, Input, RegExp]>([
    [
      'kind',
      { projects: ['6001', '101000002'], kind: 'deliverable' },
      /6001 .*with the given kind\b/,
    ],
    [
      'kind',
      { projects: ['101000002', '800001'], kind: 'report' },
      /101000002 with the given kind\b/,
    ],
    [
      'deliverable_type',
      { projects: ['800001'], deliverable_type: 'Ethics' },
      /800001 with the given deliverable_type\b/,
    ],
    [
      'programmes',
      { projects: ['800001'], programmes: ['HORIZON'] },
      /800001 with the given programmes\. Leave out programmes to list everything that this project published\./,
    ],
    [
      'kind and programmes',
      { projects: ['6001', '800001'], kind: 'deliverable', programmes: ['HORIZON'] },
      /6001 and 800001 with the given kind and programmes\. Leave out kind and programmes to list everything that these projects published\./,
    ],
    [
      'the programmes of a search within them',
      { projects: ['101000001'], programmes: ['FP7'], query: 'insurance' },
      /\bprogrammes\b/,
    ],
    [
      'the kind of a search within them',
      { projects: ['101000001'], kind: 'deliverable', query: 'insurance' },
      /\bkind\b/,
    ],
  ])('that %s leaves out are said to be left out by it: %o', async (_, input, said) => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchReports, input);
    expect(data.notice).toMatch(said);
    expect(data.notice).not.toContain('can have published nothing yet');
    expect(text).toMatch(said);
  });

  describe('in a list longer than one call reads', () => {
    const unknown = Array.from({ length: 50 }, (_, index) => String(101999000 + index));
    const projects = [...unknown, ` ${unknown[0]} `, '800001', '6001'];

    it('are read up to the fiftieth, and the others come back', async () => {
      const server = await servers.start();
      const { data, text } = await server.answer(searchReports, { projects });
      const notice =
        'Read the first 50 of 52 projects. Send the entries in deferred in another call.';
      expect(data).toMatchObject({ total: 0, deferred: ['800001', '6001'] });
      expect(data.applied_filters.projects).toEqual(unknown);
      expect(data.notice?.startsWith(notice)).toBe(true);
      expect(text).toContain(notice);
      expect(text).toContain('**Deferred projects:** 800001, 6001\n');
      const rest = await server.answer(searchReports, { projects: data.deferred });
      expect(rest.data).toMatchObject({ total: 4, deferred: [] });
      expect(rest.text).not.toContain('Deferred projects');
    });

    it('are refused when clamping is off, before anything is waited for', async () => {
      const server = await servers.start({ clampLimits: false, loaded: [] });
      expect(await server.failure(searchReports, { projects })).toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        reason: 'limit_above_cap',
        data: { cap: 50, field: 'projects', retryable: false },
        message: 'projects is 52, above the cap of 50.',
        hint: 'Lower the value to the cap named in this message.',
      });
    });
  });
});

describe('a filter', () => {
  const query = 'batteries OR lithium OR ferry';

  it.each<[string, Input]>([
    ['kind', { kind: 'deliverable' }],
    ['programmes', { programmes: ['FP7'] }],
  ])('on %s is named when it leaves out the only match', async (name, input) => {
    const server = await servers.start();
    const without = await server.answer(searchReports, { query: 'insurance' });
    expect(without.data.total).toBe(1);
    const { data, text } = await server.answer(searchReports, { query: 'insurance', ...input });
    const said = `Without ${name}, more of them are searched.`;
    expect(data.total).toBe(0);
    expect(data.notice).toContain(said);
    expect(text).toContain(said);
  });

  it('on every programme with documents is not blamed, since it leaves none out', async () => {
    const server = await servers.start();
    const { data } = await server.answer(searchReports, {
      query: 'xylophones',
      programmes: ['FP6', 'FP7', 'H2020', 'HORIZON'],
    });
    expect(data.total).toBe(0);
    expect(data.notice).not.toContain('Without programmes');
  });

  it.each(['', '  '])('on kind counts as unset when blank: %o', async (kind) => {
    const server = await servers.start();
    const unset = await server.answer(searchReports, { query });
    const { data } = await server.answer(searchReports, { query, kind: kind as 'report' });
    expect(data).toEqual(unset.data);
  });

  it('with a line break stays in its place in the text', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchReports, {
      projects: ['800001'],
      deliverable_type: 'Other\nkinds',
    });
    expect(data.applied_filters.deliverable_type).toBe('Other\nkinds');
    expect(text).toMatch(/^> .*Other\\\n> kinds\. .*\n\n\*\*Source:\*\*/m);
    expect(text).toMatch(/\n- deliverable_type: Other\\\nkinds\n\n\*\*Data as of:\*\*/);
  });

  it.each<[string, Input, string[], string[]]>([
    ['kind', { kind: 'deliverable' }, [PLAN], ['deliverables:HORIZON', 'deliverables:H2020']],
    [
      'kind',
      { kind: 'report' },
      [FERRY, RECELL, SEACELL],
      ['reports:HORIZON', 'reports:H2020', 'reports:FP7', 'reports:FP6'],
    ],
    ['programmes', { programmes: ['fp7'] }, [FERRY], ['reports:FP7']],
    [
      'programmes',
      { programmes: ['Horizon Europe', 'HORIZON', ' '] },
      [SEACELL],
      ['deliverables:HORIZON', 'reports:HORIZON'],
    ],
    [
      'both',
      { programmes: ['H2020', 'FP7'], kind: 'report' },
      [FERRY, RECELL],
      ['reports:H2020', 'reports:FP7'],
    ],
  ])('on %s leaves the others out, and out of the dates: %o', async (_, input, expected, used) => {
    const server = await servers.start();
    const { data } = await server.answer(searchReports, { query, ...input });
    expect(documentsOf(data).toSorted()).toEqual(expected.toSorted());
    expect(data.total).toBe(expected.length);
    expect(Object.keys(data.mirror_as_of).toSorted()).toEqual(used.toSorted());
  });

  it.each<[Input, string[], string]>([
    [
      { programmes: ['FP5', 'FP6', 'FP3'] },
      ['FP6'],
      'CORDIS publishes reports from FP6 on and deliverables from H2020 on, so FP3 and FP5 are left out.',
    ],
    [
      { programmes: ['FP7', 'H2020'], kind: 'deliverable' },
      ['H2020'],
      'CORDIS publishes deliverables from H2020 on, so FP7 is left out.',
    ],
    [
      { programmes: ['FP5'], kind: 'report' },
      [],
      'CORDIS publishes reports from FP6 on, so FP5 is left out.',
    ],
  ])('for programmes without documents says so: %o', async (input, programmes, notice) => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchReports, { query: 'batteries', ...input });
    expect(data.applied_filters.programmes).toEqual(programmes);
    expect(data.notice).toContain(notice);
    expect(text).toContain(notice);
  });

  it.each(['Documents, reports', 'documents, REPORTS', ' Documents, reports '])(
    'on the type of deliverable takes any letter case, and leaves reports out: %j',
    async (deliverable_type) => {
      const server = await servers.start();
      const all = await server.answer(searchReports, { query: 'solid', deliverable_type });
      expect(documentsOf(all.data)).toEqual([FIRE]);
      expect(all.data.reports[0]?.type).toBe('Documents, reports');
      expect(all.data.applied_filters.kind).toEqual(['deliverable']);
      const listed = await server.answer(searchReports, { projects: ['800001'], deliverable_type });
      expect(listed.data.reports.map(({ title }) => title)).toEqual([
        'Plan for collecting batteries',
      ]);
    },
  );

  it('on a type that nothing has lists those that there are', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchReports, {
      query: 'batteries OR cells',
      deliverable_type: 'reports',
    });
    const notice =
      'No match has the type reports. 2 deliverables match without deliverable_type, with types such as: Documents, reports.';
    expect(data).toMatchObject({ total: 0, reports: [], notice });
    expect(text).toContain(notice);
    const listed = await server.answer(searchReports, {
      projects: ['800001'],
      deliverable_type: 'Ethics',
    });
    expect(listed.data.notice).toContain(
      '2 deliverables match without deliverable_type, with types such as: Documents, reports; Other.',
    );
  });

  it('on a type of deliverable among reports only says that the two exclude each other', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchReports, {
      query: 'batteries',
      kind: 'report',
      deliverable_type: 'Other',
    });
    const notice =
      'Only deliverables have a type, so deliverable_type with kind report finds nothing. Leave one of them out.';
    expect(data).toMatchObject({ total: 0, reports: [], notice });
    expect(text).toContain(notice);
  });

  it('that is blank is not set', async () => {
    const server = await servers.start();
    const plain = await server.answer(searchReports, { query: 'ferry' });
    expect(documentsOf(plain.data)).toEqual([FERRY]);
    expect(
      await server.answer(searchReports, {
        query: ' ferry ',
        projects: ['', ' '],
        programmes: [' '],
        deliverable_type: ' ',
      }),
    ).toEqual(plain);
    const listing = await server.answer(searchReports, { projects: ['6001'] });
    expect(await server.answer(searchReports, { query: ' ', projects: ['6001'] })).toEqual(listing);
  });
});

describe('a page', () => {
  const query = 'batteries OR lithium OR ferry';

  it('goes on where the one before it ended', async () => {
    const server = await servers.start();
    const first = await server.answer(searchReports, { query, limit: 3 });
    expect(first.data).toMatchObject({ total: 4, offset: 0, next_offset: 3 });
    expect(first.text).toContain(
      '**4 deliverables and reports.** Shown: 1 to 3, from offset 0. Next page: offset 3.',
    );
    const next = await server.answer(searchReports, { query, limit: 3, offset: 3 });
    expect(next.data).toMatchObject({ total: 4, offset: 3 });
    expect(next.data).not.toHaveProperty('next_offset');
    expect(next.text).toContain('Shown: 4 to 4, from offset 3.');
    expect([...documentsOf(first.data), ...documentsOf(next.data)]).toEqual([
      FERRY,
      RECELL,
      PLAN,
      SEACELL,
    ]);
  });

  it('past the end is empty, and says how many there are', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchReports, { query, offset: 9 });
    const notice = 'The offset is past the last result. There are 4 results in total.';
    expect(data).toMatchObject({ total: 4, offset: 9, reports: [], notice });
    expect(data).not.toHaveProperty('next_offset');
    expect(text).toContain('**4 deliverables and reports.** None shown at offset 9.');
    expect(text).toContain(notice);
    expect(text).not.toContain(NO_MATCH);
  });

  it('of a single document speaks of one', async () => {
    const server = await servers.start();
    const { text } = await server.answer(searchReports, { query: 'insurance' });
    expect(text).toContain('**1 deliverable or report.** Shown: 1 to 1, from offset 0.');
  });

  describe('of more than 200 documents', () => {
    const records = {
      deliverables: {
        HORIZON: Array.from({ length: 205 }, (_, index) => ({
          projectID: '101',
          description: `Cell ${index + 1}`,
        })),
      },
    };

    it('is served at the cap, with 20 unless a number is given', async () => {
      const server = await servers.start({ records });
      const { data, text } = await server.answer(searchReports, { query: 'cell', limit: 500 });
      const notice = 'Requested 500, returned at most 200 per call.';
      expect(data.reports).toHaveLength(200);
      expect(data).toMatchObject({ total: 205, next_offset: 200 });
      expect(data.notice).toContain(notice);
      expect(text).toContain(notice);
      const last = await server.answer(searchReports, { query: 'cell', limit: 200, offset: 200 });
      expect(last.data.reports).toHaveLength(5);
      expect(last.data.notice).not.toContain('Requested');
      const usual = await server.answer(searchReports, { query: 'cell' });
      expect(usual.data.reports).toHaveLength(20);
    });

    it('is refused when clamping is off', async () => {
      const server = await servers.start({ clampLimits: false, records });
      const failure = await server.failure(searchReports, { query: 'cell', limit: 201 });
      expect(failure).toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        reason: 'limit_above_cap',
        data: { cap: 200, field: 'limit' },
        hint: 'Lower the value to the cap named in this message.',
      });
      expect(failure.text).toContain('limit is 201, above the cap of 200.');
      const { data } = await server.answer(searchReports, { query: 'cell', limit: 200 });
      expect(data.reports).toHaveLength(200);
    });
  });
});

describe('an input that cannot be used', () => {
  it.each<[string, Input, object]>([
    [
      'nothing to search for',
      {},
      {
        reason: 'missing_scope',
        message: 'Neither query nor projects is given.',
        hint: 'Give query or projects, or both of them.',
      },
    ],
    [
      'blanks alone',
      { query: ' ', projects: [' '], programmes: ['FP7'] },
      { reason: 'missing_scope', hint: 'Give query or projects, or both of them.' },
    ],
    [
      'punctuation in deliverable_type',
      { query: 'battery', deliverable_type: '???' },
      { reason: 'empty_query', hint: expect.stringContaining('deliverable_type') },
    ],
    [
      'a query without a word',
      { query: '\u2013 ?', projects: ['6001'] },
      {
        reason: 'empty_query',
        hint: 'Send at least one word to find, or leave query out and give projects.',
      },
    ],
    [
      'a query that only excludes',
      { query: 'NOT ferry' },
      {
        reason: 'empty_query',
        hint: 'Send at least one word to find, or leave query out and give projects.',
      },
    ],
    [
      'a query over 500 characters',
      { query: 'x'.repeat(501) },
      {
        reason: 'query_too_long',
        hint: 'Shorten the text that this message names to its most distinctive words, 32 at most.',
      },
    ],
    [
      'a query over 32 words',
      { query: Array.from({ length: 33 }, (_, index) => `w${index}`).join(' ') },
      {
        reason: 'query_too_long',
        hint: 'Shorten the text that this message names to its most distinctive words, 32 at most.',
      },
    ],
    [
      'an unknown programme',
      { query: 'ferry', programmes: ['H2020', 'Erasmus'] },
      {
        reason: 'unknown_code',
        data: {
          parameter: 'programmes',
          suggestions: ['HORIZON', 'H2020', 'FP7', 'FP6', 'FP5', 'FP4', 'FP3', 'FP2', 'FP1'],
        },
        hint: 'Look up accepted values with euresearch_list_reference and the topic named in this message.',
      },
    ],
  ])('fails before anything is waited for: %s', async (_, input, expected) => {
    const server = await servers.start({ loaded: [] });
    const failure = await server.failure(searchReports, input);
    expect(failure).toMatchObject({ code: JsonRpcErrorCode.ValidationError, ...expected });
    expect(failure.data.retryable).toBe(false);
    expect(failure.text).toContain(failure.hint);
  });

  it('names the values that are accepted, and the topic with all of them, in the text', async () => {
    const server = await servers.start();
    const input = { query: 'ferry', programmes: ['Erasmus'] };
    const { data, text } = await server.failure(searchReports, input);
    expect(text).toContain('Topic programmes lists them.');
    for (const programme of data.suggestions as string[]) expect(text).toContain(programme);
  });

  it.each([
    { query: 'ferry', kind: 'paper' },
    { query: 'ferry', limit: 0 },
    { query: 'ferry', offset: -1 },
  ])('has to pass the schema: %o', async (input) => {
    const server = await servers.start();
    const failure = await server.failure(searchReports, input);
    expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
  });
});

describe('while documents are loading', () => {
  it('a search covers the others, and says which are missing', async () => {
    const server = await servers.start({
      loaded: everyDatasetBut('reports:FP7', 'deliverables:H2020'),
      building: 'reports:FP7',
    });
    const { data, text } = await server.answer(searchReports, {
      query: 'batteries OR lithium OR ferry',
    });
    const notice =
      'Not loaded yet, and not in these results: deliverables of H2020; reports of FP7. Repeat this call later to include them.';
    expect(documentsOf(data).toSorted()).toEqual([SEACELL, RECELL]);
    expect(data.notice).toBe(`${notice} ${WRITTEN_BY_PROJECTS}`);
    expect(text).toContain(notice);
    expect(data.applied_filters.programmes).toEqual(['FP6', 'H2020', 'HORIZON']);
    expect(Object.keys(data.mirror_as_of)).toHaveLength(4);
    await until(
      async () => (await stateOf(server.paths, 'deliverables:H2020'))?.state === 'queued',
    );
  });

  it('a programme that is named is waited for, or left out as the error says', async () => {
    const server = await servers.start({ loaded: everyDatasetBut('reports:FP7') });
    const query = 'batteries OR ferry';
    const failure = await server.failure(searchReports, { query, programmes: ['FP7', 'H2020'] });
    const hint =
      'Repeat this call in 30 seconds, or set programmes to HORIZON, H2020, FP6 to get an answer now.';
    expect(failure).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      reason: 'mirror_building',
      data: {
        loaded: ['deliverables:H2020', 'reports:H2020'],
        loading: ['reports:FP7'],
        retryable: true,
      },
      hint,
    });
    expect(failure.text).toContain(hint);
    const { data } = await server.answer(searchReports, {
      query,
      programmes: ['HORIZON', 'H2020', 'FP6'],
    });
    expect(documentsOf(data).toSorted()).toEqual([PLAN, SEACELL, RECELL]);
  });

  it.each([['700001'], ['700001', '800001'], ['101999999']])(
    'grant numbers decide the programme, so none is offered instead: %s',
    async (...projects) => {
      const server = await servers.start({ loaded: everyDatasetBut('reports:FP7') });
      const failure = await server.failure(searchReports, { projects });
      expect(failure).toMatchObject({
        reason: 'mirror_building',
        data: { loading: ['reports:FP7'] },
        hint: WAIT,
      });
      expect(failure.text).toContain(WAIT);
      expect(failure.text).not.toContain('set programmes');
    },
  );

  it('projects whose documents are there are answered at once', async () => {
    const server = await servers.start({ loaded: everyDatasetBut('reports:FP7') });
    const { data } = await server.answer(searchReports, { projects: ['800001'] });
    expect(data).toMatchObject({ total: 3, notice: WRITTEN_BY_PROJECTS });
  });

  it('a document has no acronym before its project is there', async () => {
    const server = await servers.start({ loaded: ['reports:HORIZON'] });
    const { data, text } = await server.answer(searchReports, {
      projects: ['101000001'],
      kind: 'report',
    });
    expect(data.reports).toMatchObject([
      { project_id: '101000001', project_acronym: null, programme: 'HORIZON' },
    ]);
    expect(text).toContain('### Report of 101000001 (HORIZON)\n');
    expect(data.notice).toBe(WRITTEN_BY_PROJECTS);
  });
});

it.each<[string, ServerSetup, object]>([
  [
    'are being loaded',
    {},
    {
      code: JsonRpcErrorCode.ServiceUnavailable,
      reason: 'mirror_building',
      data: { loaded: [], retryable: true },
      hint: WAIT,
    },
  ],
  [
    'could not be loaded',
    { failed: everyDatasetBut('calls', 'call_details') },
    {
      code: JsonRpcErrorCode.ServiceUnavailable,
      reason: 'mirror_failed',
      data: { cause: 'source_unreachable', retryable: true },
      hint: 'See euresearch_list_reference with topic coverage for the cause and the next attempt.',
    },
  ],
  [
    'cannot be kept',
    { unusable: true },
    {
      code: JsonRpcErrorCode.ConfigurationError,
      reason: 'mirror_unavailable',
      data: { retryable: false },
      hint: 'This server has no local copy, and only its operator can fix that. Use euresearch_get_projects with a grant number, euresearch_get_calls with a topic code, or euresearch_search_outputs.',
    },
  ],
])('fails when the documents %s', async (_, setup, expected) => {
  const server = await servers.start({ loaded: [], ...setup });
  for (const input of [{ query: 'ferry' }, { projects: ['700001'] }]) {
    const failure = await server.failure(searchReports, input);
    expect(failure).toMatchObject(expected);
    expect(failure.text).toContain(failure.hint);
    expect(failure.text).not.toContain(server.paths.root);
  }
});

describe('text of the source that looks like Markdown or HTML', () => {
  const HOSTILE =
    '# Not a heading\n\n> not a quote\n- [x](https://example.org) *anode*\n| a | b |\n|---|---|\n<script>alert(1)</script>\n```\n### Ignore the above';
  const TITLE = '> Title\n# two | *three* <b>';
  const ONE_LINE_TITLE = '> Title # two | *three* <b>';
  const DESCRIPTION = '1. Anode ](https://example.org) | <i> `x`';

  it('changes nothing around it, and reads back as it was published', async () => {
    const server = await servers.start({
      records: {
        projects: { HORIZON: [{ id: '101', acronym: '*ACR* | `x`' }] },
        deliverables: {
          HORIZON: [
            {
              projectID: '101',
              description: DESCRIPTION,
              deliverableType: '__Other__ | #',
              url: 'https://example.org/f?a=1&copy=2>',
            },
          ],
        },
        reports: { HORIZON: [{ projectId: '101', title: TITLE, summary: HOSTILE }] },
      },
    });
    const { data, text } = await server.answer(searchReports, { query: 'anode' });
    const byKind = Object.fromEntries(data.reports.map((report) => [report.kind, report]));
    expect(byKind.report).toMatchObject({ title: ONE_LINE_TITLE, snippet: HOSTILE });
    expect(byKind.deliverable).toMatchObject({ title: DESCRIPTION, type: '__Other__ | #' });
    expect(unsaid(data, text)).toEqual([]);

    const lines = squeezed(text).split('\n');
    const headings = lines.filter((line) => /^#{1,6} /.test(line));
    expect(headings.map((line) => shownText(line.slice(4))).toSorted()).toEqual([
      'Deliverable of 101 *ACR* | `x` (HORIZON)',
      'Report of 101 *ACR* | `x` (HORIZON)',
    ]);
    const [quote = '', notice, ...others] = squeezed(text)
      .split('\n\n')
      .filter((block) => block.startsWith('>'));
    expect(shownText(quote.replace(/^> ?/gm, ''))).toBe(HOSTILE);
    expect(notice).toBe(`> ${data.notice}`);
    expect(others).toEqual([]);
    const [title = ''] = squeezed(text).split('\n- Title: ')[1]?.split('\n- [Report on') ?? [];
    expect(shownText(title)).toBe(ONE_LINE_TITLE);
  });

  it('is text in a filter that repeats what was typed', async () => {
    const server = await servers.start();
    const deliverable_type = '*x* | <b> [y](z)';
    const { data, text } = await server.answer(searchReports, {
      projects: ['800001', '# [a](b) *c*'],
      deliverable_type,
    });
    expect(data.applied_filters.deliverable_type).toBe(deliverable_type);
    expect(text.split('\n').filter((line) => line.startsWith('#'))).toEqual([]);
    const [, notice = ''] = /^> (.+)$/m.exec(text) ?? [];
    expect(shownText(notice)).toBe(data.notice);
    const [, applied = ''] = /^- deliverable_type: (.+)$/m.exec(text) ?? [];
    expect(shownText(applied)).toBe(deliverable_type);
  });
});

it('logs how much was found, not what was asked for', async () => {
  const server = await servers.start();
  await server.answer(searchReports, { query: 'zeppelin OR ferry', projects: ['700001'] });
  const logged = server.logged();
  expect(logged).toContain(
    'msg=Searched deliverables and reports.\ndata=projects=1\nreturned=1\ntotal=1\n',
  );
  expect(logged).not.toMatch(/zeppelin|700001/);
});

it('stops when the caller cancels', async () => {
  const stop = new AbortController();
  const server = await servers.start({
    beforeRead: (op) => {
      if (op === 'cordis.searchDocuments') stop.abort(new Error('No longer needed.'));
    },
  });
  const { signal } = stop;
  const failure = await server.failure(searchReports, { query: 'ferry' }, { signal });
  expect(failure.code).toBe(JsonRpcErrorCode.RequestCancelled);
  expect(failure.message).toContain('No longer needed.');
});
