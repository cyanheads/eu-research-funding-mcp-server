/**
 * @fileoverview Tests for the search for calls, from the arguments to both surfaces of the answer.
 * @module tests/mcp-server/tools/definitions/search-calls.tool.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import { searchCalls } from '@/mcp-server/tools/definitions/search-calls.tool.js';
import { until } from '../../../helpers/fake-builds.js';
import { stateOf } from '../../../helpers/mirror.js';
import { everyDatasetBut, type ToolServer, useToolServers } from '../../../helpers/tool-server.js';
import { unsaid } from '../../../helpers/unsaid.js';

const servers = useToolServers();

type Input = Parameters<typeof searchCalls.handler>[0];

const PAGES =
  'https://ec.europa.eu/info/funding-tenders/opportunities/portal/screen/opportunities/topic-details';
const DEADLINES = 'Deadlines are dates in Brussels. Confirm the hour in the call on the portal.';
const CLOSED_TEXTS =
  'Closed results can include expired open or upcoming calls. Search covers titles, tags, keywords, exact topic and call codes, and any description saved in the local copy.';
const CLOSED_DETAILS =
  'The local copy has no budget, grant size, or text of most closed calls. euresearch_get_calls reads them from the portal.';

const HORIZON = { programme: 'HORIZON', name: 'Horizon Europe (HORIZON)' };
const ERASMUS = { programme: 'ERASMUS', name: 'Erasmus+ (ERASMUS+)' };

// Topics of the sample copy, without what they all start with.
const [BATTERIES, HYDROGEN, TRAINING, SCHOOLS, CELLS, RECYCLING] = [
  'HORIZON-INV-2026-01-01',
  'HORIZON-INV-2026-01-02',
  'HORIZON-INV-2026-01-03',
  'ERASMUS-INV-2026-TEAM',
  'HORIZON-INV-2021-01-01',
  'H2020-INV-2019-1',
];

/** The topics that a search finds, in order. */
async function topics(server: ToolServer, input: Partial<Input>): Promise<string[]> {
  const { data } = await server.answer(searchCalls, input);
  expect(data.total).toBe(data.calls.length);
  return data.calls.map(({ topic }) => topic);
}

it.each<[Partial<Input>, string]>([
  [{}, 'deadline'],
  [{ query: '  ', status: ['closed', 'closed'] }, 'newest'],
  [{ status: ['closed'] }, 'newest'],
  [{ status: ['open', 'closed'] }, 'deadline'],
  [{ call: 'horizon' }, 'deadline'],
  [{ query: 'hydrogen' }, 'relevance'],
])('resolves relevance and the omitted order alike for %o', async (input, expected) => {
  const server = await servers.start();
  const omitted = await server.answer(searchCalls, input);
  expect(omitted.data.applied_filters.sort).toBe(expected);
  const explicit = await server.answer(searchCalls, { ...input, sort: 'relevance' });
  expect(explicit.text).toContain(`- sort: ${expected}`);
  expect(explicit.data.calls).toEqual(omitted.data.calls);
  expect(explicit.data.applied_filters).toEqual(omitted.data.applied_filters);
});

it('keeps explicit sorts and rejects a punctuation-only query under relevance', async () => {
  const server = await servers.start();
  const page = await server.answer(searchCalls, { status: ['closed'], sort: 'deadline' });
  expect(page.data.calls.map((row) => row.topic)).toEqual([RECYCLING, CELLS]);
  expect(page.data.applied_filters.sort).toBe('deadline');
  expect((await server.answer(searchCalls, { sort: 'newest' })).data.applied_filters.sort).toBe(
    'newest',
  );
  expect((await server.failure(searchCalls, { sort: 'relevance', query: '!!!' })).reason).toBe(
    'empty_query',
  );
});

describe('the calls to apply for', () => {
  it('come soonest deadline first, with every fact in both surfaces', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchCalls, { limit: 3 });

    expect(data).toEqual({
      total: 4,
      offset: 0,
      next_offset: 3,
      counts_by_programme: [
        { ...HORIZON, count: 3 },
        { ...ERASMUS, count: 1 },
      ],
      calls: [
        {
          topic: SCHOOLS,
          run_by: 'eu',
          title: 'Invented school teams',
          call_code: 'ERASMUS-INV-2026',
          call_title: 'Invented schools',
          programme: 'ERASMUS',
          programme_name: 'Erasmus+ (ERASMUS+)',
          status: 'open',
          opens: '2026-02-01',
          next_deadline: '2026-07-01',
          deadlines: ['2026-07-01'],
          stages: null,
          action_types: ['ERASMUS-LS'],
          budget_eur: null,
          budget_shared: false,
          expected_grants: null,
          grant_size_eur: { min: null, max: null },
          portal_url: `${PAGES}/ERASMUS-INV-2026-TEAM`,
          summary: null,
          matched_in: [],
          funded_projects: null,
        },
        {
          topic: BATTERIES,
          run_by: 'eu',
          title: 'Invented batteries for grids',
          call_code: 'HORIZON-INV-2026-01',
          call_title: 'Invented energy',
          programme: 'HORIZON',
          programme_name: 'Horizon Europe (HORIZON)',
          status: 'open',
          opens: '2026-02-01',
          next_deadline: '2026-09-15',
          deadlines: ['2026-09-15'],
          stages: 'single',
          action_types: ['HORIZON-RIA'],
          budget_eur: 10_000_000,
          budget_shared: false,
          expected_grants: 4,
          grant_size_eur: { min: 2_000_000, max: 3_000_000 },
          portal_url: `${PAGES}/HORIZON-INV-2026-01-01`,
          summary: 'Expected outcome: batteries that last for thirty years.',
          matched_in: [],
          funded_projects: 0,
        },
        {
          topic: HYDROGEN,
          run_by: 'eu',
          title: 'Invented hydrogen engines',
          call_code: 'HORIZON-INV-2026-01',
          call_title: 'Invented energy',
          programme: 'HORIZON',
          programme_name: 'Horizon Europe (HORIZON)',
          status: 'open',
          opens: '2026-02-01',
          next_deadline: '2026-11-10',
          deadlines: ['2026-03-10', '2026-11-10'],
          stages: 'two',
          action_types: ['HORIZON-IA'],
          budget_eur: 20_000_000,
          budget_shared: true,
          expected_grants: 5,
          grant_size_eur: { min: 4_000_000, max: 4_000_000 },
          portal_url: `${PAGES}/HORIZON-INV-2026-01-02`,
          summary: 'Scope: engines that burn hydrogen.',
          matched_in: [],
          funded_projects: 0,
        },
      ],
      notice: DEADLINES,
      source: ['portal', 'cordis_mirror'],
      applied_filters: { status: ['open', 'upcoming'], sort: 'deadline' },
      details_loaded: { loaded: 3, of: 4 },
      mirror_as_of: {
        calls: '2026-06-15',
        call_details: '2026-06-15',
        project_calls: '2026-06-15',
        'projects:HORIZON': '2026-06-04',
      },
    });
    expect(text.replace(/\n{3,}/g, '\n\n')).toBe(`\
**4 calls.** Shown: 1 to 3, from offset 0. Next page: offset 3.

**By programme:** HORIZON 3 (Horizon Europe (HORIZON)); ERASMUS 1 (Erasmus+ (ERASMUS+))

### ERASMUS-INV-2026-TEAM: Invented school teams
- Status: open; next deadline 2026-07-01; opening day 2026-02-01; stages: not known
- Budget: not given; grants expected: not given; EU contribution per grant: not given
- Programme: ERASMUS, Erasmus+ (ERASMUS+); call: ERASMUS-INV-2026, Invented schools
- Types of action: ERASMUS-LS
- Run by: eu
- [Portal page](<${PAGES}/ERASMUS-INV-2026-TEAM>)
- Projects funded under it so far: not counted

No text in the local copy.

### HORIZON-INV-2026-01-01: Invented batteries for grids
- Status: open; next deadline 2026-09-15; opening day 2026-02-01; stages: single
- Budget: €10,000,000; grants expected: 4; EU contribution per grant: €2,000,000 to €3,000,000
- Programme: HORIZON, Horizon Europe (HORIZON); call: HORIZON-INV-2026-01, Invented energy
- Types of action: HORIZON-RIA
- Run by: eu
- [Portal page](<${PAGES}/HORIZON-INV-2026-01-01>)
- Projects funded under it so far: 0

> Expected outcome: batteries that last for thirty years.

### HORIZON-INV-2026-01-02: Invented hydrogen engines
- Status: open; next deadline 2026-11-10; all deadlines: 2026-03-10, 2026-11-10; opening day 2026-02-01; stages: two
- Budget: €20,000,000 shared with other topics, so not to be added to theirs (budget_shared); grants expected: 5; EU contribution per grant: €4,000,000
- Programme: HORIZON, Horizon Europe (HORIZON); call: HORIZON-INV-2026-01, Invented energy
- Types of action: HORIZON-IA
- Run by: eu
- [Portal page](<${PAGES}/HORIZON-INV-2026-01-02>)
- Projects funded under it so far: 0

> Scope: engines that burn hydrogen.

> ${DEADLINES}

**Source:** portal, cordis_mirror
**Filters applied:**
- status: open, upcoming
- sort: deadline

**Details loaded:** 3 of 4 open and upcoming calls
**Data as of:** calls 2026-06-15, call_details 2026-06-15, project_calls 2026-06-15, projects:HORIZON 2026-06-04`);
    expect(server.requests()).toEqual([]);
  });

  it.each([
    ['2026-09-15T21:59:00Z', '2026-09-15'],
    ['2026-09-15T22:00:00Z', null],
  ])('have a deadline until the day ends in Brussels, seen at %s', async (now, expected) => {
    const server = await servers.start({ now });
    const { data, text } = await server.answer(searchCalls, {
      call: BATTERIES,
      status: ['open', 'closed'],
    });
    expect(data.calls[0]).toMatchObject({ next_deadline: expected, deadlines: ['2026-09-15'] });
    expect(text).toContain(
      expected ? '; next deadline 2026-09-15;' : '; no deadline left; all deadlines: 2026-09-15;',
    );
  });

  it('come with closed when their deadlines are all past, and the notice says so', async () => {
    const over = 'the portal still marks';
    const server = await servers.start({ now: '2026-10-01T10:00:00Z' });
    const search = { call: BATTERIES, status: ['closed' as const] };
    const { data, text } = await server.answer(searchCalls, search);
    expect(data.calls).toMatchObject([{ topic: BATTERIES, status: 'open', next_deadline: null }]);
    const notice = `1 call here is over although ${over} it open or upcoming: every deadline that it gives is past.`;
    expect(data.notice).toContain(notice);
    expect(text).toContain(notice);
    const { data: ended } = await server.answer(searchCalls, { ...search, call: RECYCLING });
    expect(ended.total).toBe(1);
    expect(ended.notice).not.toContain(over);
  });

  it('leave out one whose deadlines are all past, and say how to see it', async () => {
    const left = (count: string) =>
      `${count} left out, since every deadline that the portal gives is past. Add closed to status to see them.`;
    const server = await servers.start({ now: '2026-10-01T10:00:00Z' });
    const { data, text } = await server.answer(searchCalls, {});
    expect(data.calls.map(({ topic }) => topic)).toEqual([HYDROGEN, TRAINING]);
    const notice = `${left('2 open or upcoming calls that fit otherwise are')} ${DEADLINES}`;
    expect(data.notice).toBe(notice);
    expect(text).toContain(`> ${notice}`);

    const { data: one } = await server.answer(searchCalls, { call: BATTERIES });
    expect(one).toMatchObject({ total: 0, calls: [] });
    expect(one.notice).toBe(
      '1 open or upcoming call that fits otherwise is left out, since every deadline that the portal gives is past. Add closed to status to see it. No other open or upcoming call matches.',
    );
    const { data: all } = await server.answer(searchCalls, {
      call: BATTERIES,
      status: ['open', 'upcoming', 'closed'],
    });
    expect(all.calls).toMatchObject([{ topic: BATTERIES, status: 'open', next_deadline: null }]);
  });
});

describe('query', () => {
  it('says where it is found', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchCalls, { query: ' hydrogen ' });
    expect(data).toMatchObject({
      total: 1,
      calls: [{ topic: HYDROGEN, matched_in: ['title', 'tags', 'description'] }],
      applied_filters: { query: 'hydrogen', status: ['open', 'upcoming'], sort: 'relevance' },
    });
    expect(text).toContain('- Query found in: title, tags, description\n');
    expect(unsaid(data, text)).toEqual([]);
  });

  it.each([
    ['a phrase', '"hydrogen engines"', [HYDROGEN]],
    ['a phrase in curly quotes', '\u201chydrogen engines\u201d', [HYDROGEN]],
    ['a phrase in the wrong order', '"engines hydrogen"', []],
    ['an en dash between words', 'hydrogen\u2013engines', [HYDROGEN]],
    ['a non-breaking space', 'hydrogen\u00a0engines', [HYDROGEN]],
    ['another word form in capitals', 'BATTERY', [BATTERIES]],
    ['a word of the text alone', 'thirty', [BATTERIES]],
    ['either of two words', 'battery OR training', [BATTERIES, TRAINING]],
    ['a word left out', 'invented NOT hydrogen NOT energy', [SCHOOLS]],
    ['a whole question mark', 'hydrogen engines?', [HYDROGEN]],
  ])('takes %s', async (_, query, expected) => {
    const server = await servers.start();
    expect((await topics(server, { query })).sort()).toEqual([...expected].sort());
  });

  it('does not read the text of calls whose details are still to come', async () => {
    const server = await servers.start({ loaded: ['calls'] });
    const { data, text } = await server.answer(searchCalls, { query: 'thirty' });
    expect(data.total).toBe(0);
    const notice =
      'Details of 0 of 4 open and upcoming calls are loaded so far. The others show no budget, grant size, or summary, and query does not read their text yet.';
    expect(data.notice).toContain(notice);
    expect(text).toContain(notice);
  });
});

describe('earlier calls', () => {
  it('come newest first, with the projects funded under them', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchCalls, { status: ['closed'] });
    expect(data).toMatchObject({
      total: 2,
      counts_by_programme: [
        { programme: 'H2020', count: 1 },
        { programme: 'HORIZON', count: 1 },
      ],
      calls: [
        {
          topic: CELLS,
          status: 'closed',
          opens: '2021-06-24',
          next_deadline: null,
          deadlines: ['2021-10-19'],
          budget_eur: null,
          summary: null,
          funded_projects: 1,
        },
        {
          topic: RECYCLING,
          next_deadline: null,
          deadlines: ['2019-02-01', '2020-02-01'],
          stages: 'two',
          funded_projects: 1,
        },
      ],
      notice: `${CLOSED_DETAILS} ${DEADLINES}`,
      applied_filters: { status: ['closed'], sort: 'newest' },
      mirror_as_of: { 'projects:HORIZON': '2026-06-04', 'projects:H2020': '2026-06-04' },
    });
    expect(text).toContain('; no deadline left; all deadlines: 2019-02-01, 2020-02-01;');
    expect(unsaid(data, text)).toEqual([]);
  });

  it('still searches indexed descriptions after the final deadline', async () => {
    const server = await servers.start({ now: '2026-11-11T10:00:00Z' });
    const { data, text } = await server.answer(searchCalls, { status: ['closed'], query: 'burn' });
    expect(data.calls).toMatchObject([
      { topic: HYDROGEN, status: 'open', matched_in: ['description'] },
    ]);
    expect(data.notice).toContain('every deadline');
    expect(text).toContain(CLOSED_TEXTS);
  });

  it('explains what is searched when a closed call has no details', async () => {
    const server = await servers.start();
    const { data } = await server.answer(searchCalls, {
      query: 'invented',
      status: ['closed', 'open', 'closed'],
    });
    expect(data.total).toBe(5);
    expect(data.applied_filters.status).toEqual(['closed', 'open']);
    expect(data.notice).toBe(`${CLOSED_TEXTS} ${CLOSED_DETAILS} ${DEADLINES}`);
  });
});

describe('funded projects', () => {
  it('are left out while CORDIS is not loaded, which nothing waits for or asks to load', async () => {
    const server = await servers.start({ loaded: ['calls', 'call_details'] });
    const { data, text } = await server.answer(searchCalls, { status: ['closed'] });
    expect(data.calls.map(({ funded_projects }) => funded_projects)).toEqual([null, null]);
    expect(data.source).toEqual(['portal']);
    expect(data.mirror_as_of).toEqual({ calls: '2026-06-15', call_details: '2026-06-15' });
    expect(text.match(/- Projects funded under it so far: not counted\n/g)).toHaveLength(2);
    expect(data.notice).toContain(
      'The projects funded under topics of H2020 and HORIZON are not counted, since the local copy does not have those programmes yet.',
    );
    expect(await stateOf(server.paths, 'projects:HORIZON')).toBeUndefined();
  });

  it('are counted for the programmes that are loaded', async () => {
    const server = await servers.start({ loaded: everyDatasetBut('projects:HORIZON') });
    const { data } = await server.answer(searchCalls, { status: ['closed'] });
    expect(data.calls.map(({ funded_projects, topic }) => [topic, funded_projects])).toEqual([
      [CELLS, null],
      [RECYCLING, 1],
    ]);
    expect(Object.keys(data.mirror_as_of)).toEqual([
      'calls',
      'call_details',
      'project_calls',
      'projects:H2020',
    ]);
  });

  it('are said to be missing only for the programmes of calls that are over', async () => {
    const server = await servers.start({ loaded: ['calls', 'call_details'] });
    const { data } = await server.answer(searchCalls, {
      status: ['open', 'closed'],
      call: 'HORIZON-INV-2026',
    });
    expect(data.calls.map(({ status }) => status)).toEqual(['open', 'open']);
    expect(data.notice).not.toContain('not counted');
    const withClosed = await server.answer(searchCalls, {
      status: ['open', 'closed'],
      programmes: ['HORIZON', 'H2020'],
      query: 'recycling OR hydrogen',
    });
    expect(withClosed.data.calls.map(({ topic }) => topic).sort()).toEqual([RECYCLING, HYDROGEN]);
    expect(withClosed.data.notice).toContain('funded under topics of H2020 are not counted');
  });

  it('cost the caller nothing else when they cannot be read', async () => {
    const server = await servers.start({
      beforeRead: (op) => {
        if (op === 'cordis.fundedByTopic') throw new Error('The reader broke.');
      },
    });
    const { data, text } = await server.answer(searchCalls, { call: BATTERIES });
    expect(data.calls).toMatchObject([{ topic: BATTERIES, funded_projects: null }]);
    expect(data.source).toEqual(['portal']);
    const notice =
      'The projects funded under these topics could not be counted this time. Deadlines are';
    expect(data.notice).toContain(notice);
    expect(text).toContain(notice);
    expect(server.logged()).toContain('Left out of the answer: funded projects.');
  });
});

describe('filters', () => {
  it.each<[string, Partial<Input>, string[]]>([
    ['a programme by its code', { programmes: ['HORIZON'] }, [BATTERIES, HYDROGEN, TRAINING]],
    ['a programme by its name', { programmes: ['erasmus plus'] }, [SCHOOLS]],
    ['a programme and a blank', { programmes: ['  ', 'Erasmus+'] }, [SCHOOLS]],
    ['a usual name of a programme', { programmes: ['HE'] }, [BATTERIES, HYDROGEN, TRAINING]],
    ['a short type of action', { action_type: 'RIA' }, [BATTERIES]],
    ['a type of action in words', { action_type: 'Innovation Action' }, [HYDROGEN]],
    ['a type of action in lower case', { action_type: 'horizon-csa' }, [TRAINING]],
    ['a type of action with en dashes', { action_type: 'HORIZON\u2013CSA' }, [TRAINING]],
    ['a kind of grant agreement', { action_type: 'lump sum' }, [SCHOOLS, HYDROGEN]],
    ['the start of a code', { call: 'horizon-inv-2026' }, [BATTERIES, HYDROGEN, TRAINING]],
    ['a code with en dashes', { call: 'ERASMUS\u2013INV\u20132026' }, [SCHOOLS]],
    ['a code in quotes', { call: '\u201cERASMUS-INV-2026\u201d' }, [SCHOOLS]],
    ['a code with spaces for its hyphens', { call: 'erasmus INV  2026' }, [SCHOOLS]],
    ['a code with an asterisk after it', { call: 'ERASMUS-INV-2026*' }, [SCHOOLS]],
    ['a code with a slash after it', { call: `${HYDROGEN}/` }, [HYDROGEN]],
    ['a link to the page of a call', { call: `${PAGES}/${HYDROGEN}` }, [HYDROGEN]],
    [
      'a link in small letters',
      { call: `${PAGES}/${HYDROGEN.toLowerCase()}?tenders=0` },
      [HYDROGEN],
    ],
    ['the first characters of a code', { call: 'e' }, [SCHOOLS]],
    ['a code that ends in a hyphen', { call: 'ERASMUS-INV-' }, [SCHOOLS]],
    [
      'a first and a last day',
      { deadline_from: '2026-07-01', deadline_to: '2026-09-15' },
      [SCHOOLS, BATTERIES],
    ],
    ['a year', { deadline_from: '2027' }, [TRAINING]],
    ['a year to its end', { deadline_to: '2026' }, [SCHOOLS, BATTERIES, HYDROGEN]],
  ])('take %s', async (_, input, expected) => {
    const server = await servers.start();
    expect(await topics(server, input)).toEqual(expected);
  });

  it('say what each became', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchCalls, {
      query: 'hydrogen',
      status: ['open'],
      programmes: ['Horizon Europe'],
      action_type: 'innovation action',
      deadline_from: '2026-11-01',
      deadline_to: '2026',
      min_grant_eur: 0,
      max_grant_eur: 4_000_000,
      call: 'horizon-inv-2026',
      sort: 'newest',
    });
    expect(data.calls.map(({ topic }) => topic)).toEqual([HYDROGEN]);
    expect(data.applied_filters).toEqual({
      query: 'hydrogen',
      status: ['open'],
      programmes: ['HORIZON'],
      action_type: ['HORIZON-IA'],
      deadline_from: '2026-11-01',
      deadline_to: '2026-12-31',
      min_grant_eur: '0',
      max_grant_eur: '4000000',
      call: 'codes that start with HORIZON-INV-2026',
      sort: 'newest',
    });
    expect(unsaid(data, text)).toEqual([]);
  });

  it('count a cut-off of an open call only while it is still to come', async () => {
    const march = { deadline_from: '2026-03-01', deadline_to: '2026-03-31' };
    const early = await servers.start({ now: '2026-03-10T10:00:00Z' });
    expect(await topics(early, march)).toEqual([HYDROGEN]);
  });

  it.each<[Partial<Input>, string[]]>([
    [{ min_grant_eur: 3_000_000 }, [BATTERIES, HYDROGEN]],
    [{ min_grant_eur: 3_000_000.01 }, [HYDROGEN]],
    [{ max_grant_eur: 1_999_999 }, [TRAINING]],
    [{ min_grant_eur: 1_500_000, max_grant_eur: 2_500_000 }, [BATTERIES]],
  ])('compare a range of grant sizes with that of the call: %o', async (input, expected) => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchCalls, input);
    expect(data.calls.map(({ topic }) => topic)).toEqual(expected);
    const notice =
      '1 call that fits otherwise is left out, since no grant size is known for it. Deadlines are';
    expect(data.notice).toContain(notice);
    expect(text).toContain(notice);
  });

  it('are the defaults when every optional input is blank', async () => {
    const server = await servers.start();
    const blank = {
      query: '',
      status: [],
      programmes: ['', ' '],
      action_type: ' ',
      deadline_from: '',
      deadline_to: ' ',
      call: '',
      sort: ' ',
    };
    const [asBlank, asLeftOut] = [
      await server.answer(searchCalls, blank),
      await server.answer(searchCalls, {}),
    ];
    expect(asBlank).toEqual(asLeftOut);
  });
});

describe('without a result', () => {
  const NONE = 'No open or upcoming call matches.';
  it.each<[string, Partial<Input>, string]>([
    [
      'only a closed call matches',
      { query: 'cells' },
      `${NONE} 1 closed call does; many calls return each year. Repeat with status closed.`,
    ],
    [
      'closed calls match, and so do others without one filter',
      { action_type: 'RIA', programmes: ['H2020'] },
      `${NONE} 1 closed call does; many calls return each year. Repeat with status closed, or drop programmes.`,
    ],
    [
      'one filter is the cause',
      { query: 'batteries', programmes: ['ERASMUS'] },
      `${NONE} Drop programmes to get results.`,
    ],
    [
      'a range of two inputs is the cause',
      { query: 'hydrogen', deadline_from: '2028', deadline_to: '2029' },
      `${NONE} Drop deadline_from and deadline_to to get results.`,
    ],
    [
      'half of a range is the cause',
      { query: 'hydrogen', min_grant_eur: 9_000_000 },
      `${NONE} Drop min_grant_eur to get results.`,
    ],
    [
      'the words are the cause',
      { query: 'zeppelin' },
      `${NONE} Calls are written in English and every word of a query is required, so send fewer words, or put OR between alternatives.`,
    ],
    [
      'the code is the cause',
      { call: 'LIFE-2031' },
      `${NONE} Send a shorter start of the code in call, or search by subject with query.`,
    ],
    [
      'two filters are the cause',
      { action_type: 'RIA', deadline_from: '2026-10-01', programmes: ['ERASMUS'] },
      `${NONE} No single filter causes this, so drop several.`,
    ],
    [
      'only some calls are searched',
      { query: 'hydrogen', status: ['closed'] },
      `${CLOSED_TEXTS} No closed call matches. Calls are written in English and every word of a query is required, so send fewer words, or put OR between alternatives. Calls with status open or upcoming were searched only if all their deadlines had passed.`,
    ],
  ])('says what to change when %s', async (_, input, notice) => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchCalls, input);
    expect(data).toMatchObject({ total: 0, offset: 0, counts_by_programme: [], calls: [], notice });
    expect(data).not.toHaveProperty('next_offset');
    expect(text).toMatch(/^\*\*0 calls\.\*\* None shown at offset 0\.\n/);
    expect(text).toContain(notice);
  });

  it('gives advice that works', async () => {
    const server = await servers.start();
    expect(await topics(server, { query: 'cells', status: ['closed'] })).toEqual([CELLS]);
    expect(await topics(server, { action_type: 'RIA' })).toEqual([BATTERIES]);
  });
});

describe('pages', () => {
  it('follow each other without a gap', async () => {
    const server = await servers.start();
    const [first, second] = [
      await server.answer(searchCalls, { limit: 2.9 }),
      await server.answer(searchCalls, { limit: 2, offset: 2.5 }),
    ];
    expect(first.data).toMatchObject({ total: 4, offset: 0, next_offset: 2 });
    expect(second.data).toMatchObject({ total: 4, offset: 2 });
    expect(second.data).not.toHaveProperty('next_offset');
    const listed = [...first.data.calls, ...second.data.calls].map(({ topic }) => topic);
    expect(listed).toEqual([SCHOOLS, BATTERIES, HYDROGEN, TRAINING]);
    expect(first.text).toMatch(
      /^\*\*4 calls\.\*\* Shown: 1 to 2, from offset 0\. Next page: offset 2\./,
    );
    expect(second.text).toMatch(/^\*\*4 calls\.\*\* Shown: 3 to 4, from offset 2\.\n/);
  });

  it.each([4, 1e300])('end with a word on the total at offset %d', async (offset) => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchCalls, { offset });
    expect(data).toMatchObject({
      total: 4,
      calls: [],
      notice: 'The offset is past the last result. There are 4 results in total.',
    });
    expect(data).not.toHaveProperty('next_offset');
    expect(text).toContain('There are 4 results in total.');
  });

  it('hold 200 calls at most, and say so', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchCalls, { limit: 5000 });
    expect(data.calls).toHaveLength(4);
    expect(data.notice).toBe(`Requested 5000, returned at most 200 per call. ${DEADLINES}`);
    expect(text).toContain('Requested 5000, returned at most 200 per call.');
  });

  it('are refused above 200 when clamping is off', async () => {
    const server = await servers.start({ clampLimits: false });
    expect((await server.answer(searchCalls, { limit: 200 })).data.total).toBe(4);
    expect(await server.failure(searchCalls, { limit: 201 })).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      reason: 'limit_above_cap',
      hint: 'Lower the value to the cap named in this message.',
      text: expect.stringContaining('limit is 201, above the cap of 200.'),
    });
  });
});

describe('inputs that cannot be used', () => {
  it.each(['*/', '***', '/', '???'])(
    'rejects punctuation in call %j before a read',
    async (call) => {
      const server = await servers.start({ unusable: true });
      const failure = await server.failure(searchCalls, { call });
      expect(failure.reason).toBe('empty_query');
      expect(failure.hint).toContain('call');
      expect(failure.text).toContain(failure.hint);
    },
  );

  it.each<[string, Partial<Input>, string, string, string]>([
    [
      'a day that does not exist',
      { deadline_from: '2026-02-30' },
      'invalid_date',
      'deadline_from',
      'Send dates as YYYY-MM-DD, with the start on or before the end.',
    ],
    [
      'a range that ends before it starts',
      { deadline_from: '2026-09-02', deadline_to: '2026-09-01' },
      'invalid_date',
      'deadline_to',
      'Send dates as YYYY-MM-DD, with the start on or before the end.',
    ],
    [
      'a query without a word',
      { query: '\u201c?\u201d' },
      'empty_query',
      'query',
      'Send at least one word, or leave query out to use the filters alone.',
    ],
    [
      'a query that only leaves words out',
      { query: 'NOT hydrogen' },
      'empty_query',
      'query',
      'Send at least one word, or leave query out to use the filters alone.',
    ],
    [
      'a query of 33 words',
      { query: Array.from({ length: 33 }, (_, n) => `word${n}`).join(' ') },
      'query_too_long',
      '32',
      'Shorten the text that this message names to its most distinctive words, 32 at most.',
    ],
    [
      'a least grant above the most',
      { min_grant_eur: 3_000_000, max_grant_eur: 2_000_000 },
      'invalid_range',
      'min_grant_eur (3000000) is above max_grant_eur (2000000).',
      'Send the smaller amount in the input that starts with min and the larger one in that with max.',
    ],
  ])('are refused before anything is waited for: %s', async (_, input, reason, named, hint) => {
    const server = await servers.start({ loaded: [] });
    const failure = await server.failure(searchCalls, input);
    expect(failure).toMatchObject({ code: JsonRpcErrorCode.ValidationError, hint, reason });
    expect(failure.message).toContain(named);
    expect(failure.text).toContain(failure.message);
    expect(failure.text).toContain(hint);
  });

  it.each<[Partial<Input>, string, Partial<Input>, string[]]>([
    [
      { programmes: ['HORIZON', 'ERASMSU'] },
      'Value 2 of programmes does not name one programme',
      { programmes: ['ERASMUS'] },
      [SCHOOLS],
    ],
    [
      { action_type: 'HORIZON-RAI' },
      'The value of action_type is no type of action',
      { action_type: 'RIA' },
      [BATTERIES],
    ],
  ])('come back with values that work: %o', async (input, message, accepted, found) => {
    const server = await servers.start();
    const failure = await server.failure(searchCalls, input);
    const [suggestion] = Object.values(accepted).flat();
    expect(failure).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      reason: 'unknown_code',
      hint: 'Send one of the accepted values that this message names, or look them up where it says.',
      data: { suggestions: expect.arrayContaining([suggestion]) },
      message: expect.stringContaining(message),
    });
    const { suggestions } = failure.data as { suggestions: string[] };
    expect(failure.text).toContain(
      `Accepted values include: ${suggestions.map((value) => `\`${value}\``).join('; ')}.`,
    );
    expect(await topics(server, accepted)).toEqual(found);
  });

  it.each([{ limit: 0 }, { offset: -1 }, { status: ['soon'] }, { min_grant_eur: -1 }])(
    'are refused by the schema: %o',
    async (input) => {
      const server = await servers.start({ loaded: [] });
      const { code, message } = await server.failure(searchCalls, input);
      expect(code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(message).toContain(Object.keys(input)[0]);
    },
  );
});

describe('while data loads', () => {
  it('answers from the list, says what is missing, and asks for the details', async () => {
    const server = await servers.start({ loaded: ['calls'] });
    const { data, text } = await server.answer(searchCalls, { call: BATTERIES });
    expect(data.calls).toMatchObject([
      { topic: BATTERIES, budget_eur: null, expected_grants: null, stages: null, summary: null },
    ]);
    expect(data.details_loaded).toEqual({ loaded: 0, of: 4 });
    expect(data.mirror_as_of).toEqual({ calls: '2026-06-15' });
    expect(data.notice).toBe(
      `The daily copy of project calls is unavailable, so matching calls from projects could not be counted. Details of 0 of 4 open and upcoming calls are loaded so far. The others show no budget, grant size, or summary, and query does not read their text yet. ${DEADLINES}`,
    );
    expect(text).toContain('**Details loaded:** 0 of 4 open and upcoming calls');
    expect(unsaid(data, text)).toEqual([]);
    await until(async () => (await stateOf(server.paths, 'call_details'))?.state === 'queued');
  });

  it('fails while the list is not there', async () => {
    const server = await servers.start({ loaded: everyDatasetBut('calls', 'call_details') });
    expect(await server.failure(searchCalls, {})).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      reason: 'mirror_building',
      data: { loaded: [], loading: ['calls'], retryable: true },
      hint: 'Repeat this call in 30 seconds. Progress is in euresearch_list_reference with topic coverage.',
      text: expect.stringContaining('Still loading: calls.'),
    });
  });

  it('gives the cause and the next attempt when the list could not be loaded', async () => {
    const server = await servers.start({ loaded: [], failed: ['calls'] });
    const failure = await server.failure(searchCalls, {});
    expect(failure).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      reason: 'mirror_failed',
      data: { dataset: 'calls', cause: 'source_unreachable', retryable: true },
      hint: 'See euresearch_list_reference with topic coverage for the cause and the next attempt.',
    });
    expect(failure.text).toContain('it answered with status 503');
    expect(failure.text).toContain('2026-06-15T08:01:00.000Z');
  });

  it('names the tools that work without a local copy', async () => {
    const server = await servers.start({ loaded: [], unusable: true });
    const failure = await server.failure(searchCalls, {});
    expect(failure).toMatchObject({
      code: JsonRpcErrorCode.ConfigurationError,
      reason: 'mirror_unavailable',
      data: { retryable: false },
      hint: 'This server has no local copy, and only its operator can fix that. Use euresearch_get_projects with a grant number, euresearch_get_calls with a topic code, or euresearch_search_outputs.',
    });
    expect(failure.text).toContain('euresearch_get_calls with a topic code');
    expect(failure.text).not.toContain(server.paths.root);
  });

  it('stops when the caller cancels', async () => {
    const stop = new AbortController();
    const server = await servers.start({
      beforeRead: (op) => {
        if (op === 'calls.search') stop.abort(new Error('No longer needed.'));
      },
    });
    const failure = await server.failure(searchCalls, {}, { signal: stop.signal });
    expect(failure.code).toBe(JsonRpcErrorCode.RequestCancelled);
    expect(failure.message).toContain('No longer needed.');
  });
});

it('keeps what was asked for out of the log', async () => {
  const server = await servers.start();
  await server.answer(searchCalls, { query: 'hydrogen', call: 'HORIZON-INV' });
  const logged = server.logged();
  expect(logged).toContain('Searched calls.');
  expect(logged).not.toMatch(/hydrogen|HORIZON-INV/i);
});

it('shows titles and texts of the portal as text, whatever they hold', () => {
  const [block] =
    searchCalls.format?.({
      total: 1,
      offset: 0,
      counts_by_programme: [
        { programme: 'X_1', name: '*Bold* [name](https://example.org)', count: 1 },
      ],
      calls: [
        {
          topic: 'X-2026',
          run_by: 'eu',
          title: '<b>Cells</b> | *now*',
          call_code: 'X',
          call_title: '`X`',
          programme: 'X_1',
          programme_name: '*Bold*',
          status: null,
          opens: null,
          next_deadline: null,
          deadlines: [],
          stages: null,
          action_types: ['A*B*'],
          budget_eur: 0.5,
          budget_shared: false,
          expected_grants: 1200,
          grant_size_eur: { min: null, max: 99.99 },
          portal_url: 'https://example.org/a',
          summary: 'First line\n# Not a heading\n<script>alert(1)</script>',
          matched_in: [],
          funded_projects: 1234,
        },
      ],
    }) ?? [];
  const text = block?.type === 'text' ? block.text : '';
  expect(text).not.toMatch(/(?<!\\)<(?:b|script)|(?<!\\)\*(?:Bold|now)|(?<!\\)`X|^#+ Not|^> # /m);
  expect(text).toContain('no deadline listed; opening day not published; stages: not known');
  expect(text).toContain('€0.50; grants expected: 1,200; EU contribution per grant: up to €99.99');
  expect(text).toContain('- Projects funded under it so far: 1,234');
  expect(text).toMatch(/^> First line/m);
  expect(text).toMatch(/^> \\# Not a heading/m);
});
