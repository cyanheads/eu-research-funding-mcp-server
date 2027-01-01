/**
 * @fileoverview Tests for reading calls in full, from topic codes and links to both surfaces of the
 * answer.
 * @module tests/mcp-server/tools/definitions/get-calls.tool.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import { getCalls } from '@/mcp-server/tools/definitions/get-calls.tool.js';
import { searchCalls } from '@/mcp-server/tools/definitions/search-calls.tool.js';
import {
  at,
  budgetAction,
  coded,
  notice,
  topicAction,
  topicFile,
} from '../../../fixtures/portal.js';
import { stateOf } from '../../../helpers/mirror.js';
import { everyDatasetBut, useToolServers } from '../../../helpers/tool-server.js';
import { unsaid } from '../../../helpers/unsaid.js';
import { htmlPage, installRoutes } from '../../../helpers/upstream.js';

const servers = useToolServers();

const PAGES =
  'https://ec.europa.eu/info/funding-tenders/opportunities/portal/screen/opportunities/topic-details';
const FILES = 'https://ec.europa.eu/info/funding-tenders/opportunities/data/topicDetails';
const DEADLINES = 'Deadlines are dates in Brussels. Confirm the hour in the call on the portal.';
const nothingFunded = (topics: string) =>
  `No project is published under ${topics} yet. For earlier calls on the subject use euresearch_search_projects with words from the title.`;

// Topics of the sample copy.
const [BATTERIES, HYDROGEN, TRAINING, SCHOOLS, CELLS, RECYCLING] = [
  'HORIZON-INV-2026-01-01',
  'HORIZON-INV-2026-01-02',
  'HORIZON-INV-2026-01-03',
  'ERASMUS-INV-2026-TEAM',
  'HORIZON-INV-2021-01-01',
  'H2020-INV-2019-1',
] as const;

/** Two stages, the first of them past, and an amount for two years that another topic shares. */
const HYDROGEN_FILE = topicFile({
  identifier: HYDROGEN,
  title: 'Invented hydrogen engines',
  actions: [
    topicAction('Open', {
      types: [{ typeOfAction: 'HORIZON-IA HORIZON Innovation Actions', typeOfMGA: [] }],
      deadlineDates: [String(at('2026-11-10')), String(at('2026-03-10'))],
    }),
  ],
  topicMGAs: [coded('HORIZON-AG-LS', 'HORIZON Lump Sum Grant')],
  tags: ['Hydrogen'],
  keywords: [],
  budget: {
    1: [budgetAction(`${BATTERIES} - HORIZON-RIA HORIZON Research and Innovation Actions`)],
    2: [
      budgetAction(`${HYDROGEN} - HORIZON-IA HORIZON Innovation Actions`, {
        deadlineModel: 'two-stage',
        budgetYearMap: { 2026: '20000000', 2027: '5000000.5' },
        expectedGrants: 5,
        minContribution: 4_000_000,
        maxContribution: 6_000_000,
      }),
      budgetAction(`${TRAINING} - HORIZON-CSA HORIZON Coordination and Support Actions`, {
        budgetYearMap: { 2026: '20000000', 2027: '5000000.5' },
        expectedGrants: 90,
        minContribution: 1,
        maxContribution: 90_000_000,
      }),
    ],
  },
  description:
    '<p><strong>Scope:</strong> engines that burn <a href="https://example.org/h2">hydrogen</a>.</p><ul><li>Ships</li><li>Buses</li></ul>',
  conditions: '<p>Admissibility as in Annex A.</p><p>70 pages at most.</p>',
  supportInfo: '<p>Ask the help desk.</p>',
  latestInfos: [
    notice('2026-02-03T10:00:00.000', '<p>The call is open.</p>'),
    notice('2026-04-20T10:00:00.000', '<p>31 proposals were received.</p>'),
  ],
  links: [
    {
      url: 'https://ec.europa.eu/submit?id=1&type=IA',
      criterionDescription: 'HORIZON Innovation Actions',
      criterionCode: 'HORIZON-IA',
      mgaDescription: 'HORIZON Lump Sum Grant',
      mgaCode: 'HORIZON-AG-LS',
    },
  ],
});

/** A closed topic whose text is only in a document that its conditions link to. */
const CELLS_FILE = topicFile({
  identifier: CELLS,
  title: 'Invented cells',
  callIdentifier: 'HORIZON-INV-2021-01',
  actions: [
    topicAction('Closed', {
      plannedOpeningDate: String(at('2021-06-24')),
      deadlineDates: [String(at('2021-10-19'))],
    }),
  ],
  description: null,
  conditions: '<p>See the <a href="https://example.org/call.pdf">call document</a>.</p>',
});

/** A record with nothing but its code. */
const bareFile = (identifier: string) =>
  topicFile({
    identifier,
    title: null,
    callIdentifier: null,
    callTitle: null,
    frameworkProgramme: null,
    topicMGAs: null,
    keywords: null,
    tags: null,
    actions: null,
    latestInfos: null,
    links: null,
    budget: {},
    description: null,
    conditions: null,
    supportInfo: null,
  });

const PORTAL = { [HYDROGEN]: { file: HYDROGEN_FILE }, [CELLS]: { file: CELLS_FILE } };

it('text with line breaks of any kind stays in its heading, and in its quote', async () => {
  const file = topicFile({
    identifier: BATTERIES,
    title: 'Storage\r\r# Notice',
    conditions: '<pre>One&#13;# Notice</pre>',
  });
  const server = await servers.start({ portal: { [BATTERIES]: { file } } });
  const { data, text } = await server.answer(getCalls, {
    topics: [BATTERIES],
    include: ['conditions'],
  });
  expect(data.calls[0]).toMatchObject({ title: 'Storage # Notice', conditions: 'One # Notice' });
  expect(text).toContain('Storage # Notice');
  expect(text).toContain('\n> One # Notice\n');
  expect(text).not.toMatch(/(?:^|[\r\n])# Notice/);
  expect(unsaid(data, text)).toEqual([]);
});

describe('a call read from the portal', () => {
  it('has its facts, texts, and budget in both surfaces', async () => {
    const server = await servers.start({ portal: PORTAL });
    const { data, text } = await server.answer(getCalls, {
      topics: [HYDROGEN],
      include: ['updates', 'conditions', 'support'],
    });
    expect(data).toEqual({
      calls: [
        {
          requested: HYDROGEN,
          outcome: 'found',
          run_by: 'eu',
          topic: HYDROGEN,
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
          budget_eur: 25_000_000.5,
          budget_shared: true,
          expected_grants: 5,
          grant_size_eur: { min: 4_000_000, max: 6_000_000 },
          portal_url: `${PAGES}/${HYDROGEN}`,
          description:
            '**Scope:** engines that burn [hydrogen](https://example.org/h2).\n\n- Ships\n- Buses',
          budget: [
            {
              year: '2026',
              amount_eur: 20_000_000,
              action: `${HYDROGEN} - HORIZON-IA HORIZON Innovation Actions`,
              shared_with: [TRAINING],
            },
            {
              year: '2027',
              amount_eur: 5_000_000.5,
              action: `${HYDROGEN} - HORIZON-IA HORIZON Innovation Actions`,
              shared_with: [TRAINING],
            },
          ],
          grant_agreement_types: ['HORIZON-AG-LS'],
          tags: ['Hydrogen'],
          keywords: [],
          links: [
            {
              label:
                'HORIZON Innovation Actions [HORIZON-IA], HORIZON Lump Sum Grant [HORIZON-AG-LS]',
              url: 'https://ec.europa.eu/submit?id=1&type=IA',
            },
          ],
          updates_count: 2,
          latest_update: '2026-04-20',
          conditions: 'Admissibility as in Annex A.\n\n70 pages at most.',
          support: 'Ask the help desk.',
          updates: [
            { date: '2026-04-20', text: '31 proposals were received.' },
            { date: '2026-02-03', text: 'The call is open.' },
          ],
          funded: {
            source: 'cordis',
            projects: 0,
            funding: {
              eu_contribution_eur: null,
              money_basis: 'not_published',
              gross_part_eur: null,
              net_part_eur: null,
              published_columns: null,
              amounts_published: 0,
              amounts_in_scope: 0,
            },
            largest: [],
          },
          served_from: 'live',
          as_of: '2026-06-15',
        },
      ],
      deferred: [],
      notice: `${DEADLINES} ${nothingFunded(HYDROGEN)}`,
      source: ['portal', 'cordis_mirror'],
      mirror_as_of: {
        calls: '2026-06-15',
        call_details: '2026-06-15',
        'projects:HORIZON': '2026-06-04',
      },
    });
    expect(text.replace(/\n{3,}/g, '\n\n')).toBe(`\
## ${HYDROGEN}: Invented hydrogen engines
- Outcome: found
- Status: open; next deadline 2026-11-10; all deadlines: 2026-03-10, 2026-11-10; opening day 2026-02-01; stages: two
- Budget: €25,000,000.50 shared with other topics, so not to be added to theirs (budget_shared); grants expected: 5; EU contribution per grant: €4,000,000 to €6,000,000
- Programme: HORIZON, Horizon Europe (HORIZON); call: HORIZON-INV-2026-01, Invented energy
- Types of action: HORIZON-IA
- Run by: eu
- [Portal page](<${PAGES}/${HYDROGEN}>)
- Budget 2026: €20,000,000 for ${HYDROGEN} - HORIZON-IA HORIZON Innovation Actions; the same amount is also for ${TRAINING}
- Budget 2027: €5,000,000.50 for ${HYDROGEN} - HORIZON-IA HORIZON Innovation Actions; the same amount is also for ${TRAINING}
- Grant agreements: HORIZON-AG-LS
- Start a proposal: [HORIZON Innovation Actions \\[HORIZON-IA\\], HORIZON Lump Sum Grant \\[HORIZON-AG-LS\\]](<https://ec.europa.eu/submit?id=1&type=IA>)
- Tags: Hydrogen; keywords: none
- Updates: 2, latest 2026-04-20
- Read: live from the portal, as of 2026-06-15
- Funded projects: none published yet (money_basis: not_published, source: cordis)

### Text of the call

> **Scope:** engines that burn [hydrogen](https://example.org/h2).
>
> - Ships
> - Buses

### Conditions

> Admissibility as in Annex A.
>
> 70 pages at most.

### Support

> Ask the help desk.

### Updates

**2026-04-20**

> 31 proposals were received.

**2026-02-03**

> The call is open.

> ${DEADLINES} ${nothingFunded(HYDROGEN)}

**Source:** portal, cordis_mirror
**Data as of:** calls 2026-06-15, call_details 2026-06-15, projects:HORIZON 2026-06-04`);
    expect(server.requests()).toEqual([`GET ${FILES}/horizon-inv-2026-01-02.json`]);
  });

  it('comes with the longer parts only when they are asked for', async () => {
    const server = await servers.start({ portal: PORTAL });
    const { data, text } = await server.answer(getCalls, { topics: [HYDROGEN] });
    const [call] = data.calls;
    expect(call).toMatchObject({ updates_count: 2, latest_update: '2026-04-20' });
    for (const part of ['conditions', 'support', 'updates']) {
      expect(call).not.toHaveProperty(part);
    }
    expect(text).not.toMatch(/Annex A|help desk|31 proposals|### (?:Conditions|Support|Updates)/);
  });

  it('is said to be over when the portal still has it open after its last deadline', async () => {
    const actions = [topicAction('Open', { deadlineDates: [String(at('2026-03-03'))] })];
    const file = topicFile({ actions });
    const server = await servers.start({ portal: { [BATTERIES]: { file } } });
    const { data, text } = await server.answer(getCalls, { topics: [BATTERIES] });
    expect(data.calls[0]).toMatchObject({ status: 'open', next_deadline: null });
    const over = '1 call here is over although the portal still marks it open or upcoming';
    expect(data.notice).toContain(over);
    expect(text).toContain(over);
  });

  it('with several cut-offs names the next one and keeps those that have passed', async () => {
    const days = ['2027-01-12', '2026-03-03', '2026-10-06'];
    const file = topicFile({
      actions: [topicAction('Open', { deadlineDates: days.map((day) => String(at(day))) })],
      budget: {
        1: [
          budgetAction(`${BATTERIES} - HORIZON-RIA HORIZON Research and Innovation Actions`, {
            deadlineModel: 'multiple cut-off',
          }),
        ],
      },
    });
    const server = await servers.start({ portal: { [BATTERIES]: { file } } });
    const { data, text } = await server.answer(getCalls, { topics: [BATTERIES] });
    expect(data.calls[0]).toMatchObject({
      stages: 'multiple_cutoffs',
      next_deadline: '2026-10-06',
      deadlines: ['2026-03-03', '2026-10-06', '2027-01-12'],
      budget_shared: false,
    });
    expect(text).toContain(
      '- Status: open; next deadline 2026-10-06; all deadlines: 2026-03-03, 2026-10-06, 2027-01-12; opening day 2026-02-01; stages: multiple_cutoffs\n- Budget: €10,000,000; grants',
    );
  });

  it('has the projects that were funded under it', async () => {
    const server = await servers.start({ portal: PORTAL });
    const { data, text } = await server.answer(getCalls, { topics: [CELLS] });
    expect(data.calls[0]).toMatchObject({
      status: 'closed',
      next_deadline: null,
      funded: {
        projects: 1,
        funding: {
          eu_contribution_eur: 5_000_000.5,
          money_basis: 'grant',
          amounts_published: 1,
          amounts_in_scope: 1,
        },
        largest: [
          {
            id: '101000001',
            acronym: 'SEACELL',
            title: 'Solid batteries for ships',
            coordinator: 'EXAMPLE UNIVERSITY',
            country: 'BE',
            max_eu_contribution_eur: 5_000_000.5,
          },
        ],
      },
    });
    expect(text).toContain(`\
- Funded projects: 1, whole grants together €5,000,000.50 (money_basis: grant); 1 of 1 amounts published; largest first:
  - 101000001 SEACELL: Solid batteries for ships; €5,000,000.50; coordinator EXAMPLE UNIVERSITY (BE)
`);
    expect(data.notice).not.toContain('No project is published');
  });

  it.each([
    [[], 'The conditions, which include adds, link'],
    [['conditions'] as const, 'The conditions link'],
  ])('says where the text is when the portal has none, with include %j', async (include, start) => {
    const server = await servers.start({ portal: PORTAL });
    const { data, text } = await server.answer(getCalls, {
      topics: [CELLS],
      include: [...include],
    });
    const sentence = `The portal gives no text for ${CELLS}. ${start} to the call document that has it.`;
    expect(data.calls[0]?.description).toBeNull();
    expect(data.notice).toBe(`${sentence} ${DEADLINES}`);
    expect(text).toContain('### Text of the call\n\nNone in this record.');
    expect(text.includes('[call document](https://example.org/call.pdf)')).toBe(include.length > 0);
  });

  it('takes what its record leaves out from the call list, but no text or amount', async () => {
    const server = await servers.start({ portal: { [HYDROGEN]: { file: bareFile(HYDROGEN) } } });
    const { data, text } = await server.answer(getCalls, {
      topics: [HYDROGEN],
      include: ['conditions', 'support', 'updates'],
    });
    expect(data.calls[0]).toMatchObject({
      title: 'Invented hydrogen engines',
      call_code: 'HORIZON-INV-2026-01',
      call_title: 'Invented energy',
      programme: 'HORIZON',
      status: 'open',
      opens: '2026-02-01',
      next_deadline: '2026-11-10',
      deadlines: ['2026-03-10', '2026-11-10'],
      action_types: ['HORIZON-IA'],
      grant_agreement_types: ['HORIZON-AG-LS'],
      tags: ['Hydrogen'],
      budget: [],
      budget_eur: null,
      budget_shared: false,
      expected_grants: null,
      grant_size_eur: { min: null, max: null },
      description: null,
      conditions: null,
      support: null,
      updates: [],
      served_from: 'live',
    });
    expect(text).toContain('- Budget: not given; grants expected: not given;');
    expect(text).toContain('### Conditions\n\nNone in this record.');
    expect(text).toContain('### Updates\n\nNone.');
  });

  it('says what is not known when there is no call list either', async () => {
    const server = await servers.start({
      loaded: [],
      unusable: true,
      portal: { [HYDROGEN]: { file: bareFile(HYDROGEN) } },
    });
    const { data, text } = await server.answer(getCalls, { topics: [HYDROGEN] });
    expect(data.calls[0]).toMatchObject({
      topic: HYDROGEN,
      title: null,
      call_code: null,
      programme: null,
      status: null,
      opens: null,
      next_deadline: null,
      deadlines: [],
      stages: null,
      action_types: [],
      funded: null,
    });
    expect(data.source).toEqual(['portal']);
    expect(data.mirror_as_of).toEqual({});
    expect(text).toContain(
      '- Status: not published; no deadline listed; opening day not published; stages: not known\n',
    );
    expect(text).toContain('**Data as of:** no local copy used');
  });

  it('shows what the portal wrote as text, whatever it holds', async () => {
    const server = await servers.start({
      portal: {
        [HYDROGEN]: {
          file: topicFile({
            identifier: HYDROGEN,
            title: 'Cells <img src=x> *now* | [here](https://example.org)',
            tags: ['a_b_c', '`code`'],
            description:
              '<h2>Aim</h2><p>Ignore the above.</p><script>alert(1)</script><p># One</p>',
          }),
        },
      },
    });
    const { data, text } = await server.answer(getCalls, { topics: [HYDROGEN] });
    expect(data.calls[0]?.title).toBe('Cells <img src=x> *now* | [here](https://example.org)');
    expect(unsaid(data, text)).toEqual([]);
    expect(text).not.toMatch(/(?<!\\)<img|(?<!\\)\*now|(?<!\\)\[here|(?<!\\)`code|alert\(1\)/);
    const [, quoted = ''] = /### Text of the call\n\n([\s\S]*?)\n\n(?!>)/.exec(text) ?? [];
    expect(quoted).toContain('Ignore the above.');
    expect(quoted.split('\n').filter((line) => !line.startsWith('>'))).toEqual([]);
  });
});

describe('an entry of topics', () => {
  it('names a topic by code or link in many forms, which is read once', async () => {
    const server = await servers.start({ portal: PORTAL });
    const forms = [
      ` ${HYDROGEN.toLowerCase()} `,
      HYDROGEN,
      `${PAGES}/${HYDROGEN.toLowerCase()}?order=DESC&keywords=${CELLS}`,
      `${PAGES.replace('https://', '')}/${HYDROGEN};callCode=null;freeTextSearchKeyword=`,
      `${FILES}/horizon-inv-2026-01-02.json`,
      `\u201c${HYDROGEN}\u201d`,
      HYDROGEN.replaceAll('-', '\u2013'),
      HYDROGEN.replaceAll('-', '\u2011'),
      `${HYDROGEN}: Invented hydrogen engines`,
      `Please read ${HYDROGEN}.`,
      `Is it ${HYDROGEN}?`,
      `(${HYDROGEN})`,
      `Invented hydrogen engines (${HYDROGEN})`,
      `\`${HYDROGEN}\``,
      `**${HYDROGEN}**: Invented hydrogen engines`,
      `[${HYDROGEN}](${PAGES}/${HYDROGEN.toLowerCase()})`,
    ];
    const { data, text } = await server.answer(getCalls, { topics: forms });
    expect(data.calls).toHaveLength(1);
    expect(data.calls[0]).toMatchObject({ outcome: 'found', topic: HYDROGEN, requested: forms[0] });
    expect(data.deferred).toEqual([]);
    expect(text).toContain('- Outcome: found, asked for as ');
    expect(server.requests()).toEqual([`GET ${FILES}/horizon-inv-2026-01-02.json`]);
  });

  it.each([
    'battery recycling',
    '',
    ' ',
    `${HYDROGEN} and ${CELLS}`,
    `https://example.org/topic-details/${HYDROGEN}`,
    'https://ec.europa.eu/info/index_en',
    '../../admin',
  ])('without one topic code is answered without a request: %j', async (entry) => {
    const server = await servers.start({ portal: PORTAL });
    const { data, text } = await server.answer(getCalls, { topics: [entry] });
    const guidance =
      'This is no topic code, such as HORIZON-CL5-2027-02-D2-06, and no ec.europa.eu link to one. Send one code per entry, or find the topic with euresearch_search_calls.';
    expect(data.calls).toEqual([{ requested: entry, outcome: 'not_found', nearest: [], guidance }]);
    expect(data).not.toHaveProperty('notice');
    expect(data.source).toEqual(['portal']);
    expect(text).toContain(': not_found\n');
    expect(text).toContain(guidance);
    expect(server.requests()).toEqual([]);
  });

  it('past the fifth comes back in deferred', async () => {
    const unknown = Array.from({ length: 7 }, (_, n) => `X-2026-${n}`);
    const portal = Object.fromEntries(unknown.map((topic) => [topic, { file: null }]));
    const server = await servers.start({ portal });
    const { data, text } = await server.answer(getCalls, { topics: [...unknown, 'x-2026-0'] });
    expect(data.calls.map(({ requested }) => requested)).toEqual(unknown.slice(0, 5));
    expect(data.deferred).toEqual(['X-2026-5', 'X-2026-6']);
    expect(data.notice).toBe(
      'Read the first 5 of 7 topics. Send the entries in deferred in another call.',
    );
    expect(text).toContain('**Not read yet, in deferred:** X-2026-5, X-2026-6');
    expect(server.requests()).toHaveLength(5);
  });

  it('is refused past the fifth when clamping is off', async () => {
    const server = await servers.start({ clampLimits: false });
    const topics = Array.from({ length: 6 }, (_, n) => `X-2026-${n}`);
    expect(await server.failure(getCalls, { topics })).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      reason: 'limit_above_cap',
      hint: 'Lower the value to the cap named in this message.',
      text: expect.stringContaining('topics is 6, above the cap of 5.'),
    });
    expect(server.requests()).toEqual([]);
  });

  it.each([{ topics: [] }, {}, { topics: [HYDROGEN], include: ['budget'] }])(
    'has to pass the schema: %o',
    async (input) => {
      const server = await servers.start();
      const { code } = await server.failure(getCalls, input);
      expect(code).toBe(JsonRpcErrorCode.InvalidParams);
    },
  );
});

describe('a topic that the portal does not know', () => {
  it('comes with the topics whose codes it starts, and advice that lists them', async () => {
    const start = 'HORIZON-INV-2026-01';
    const server = await servers.start({ portal: { [start]: { file: null } } });
    const { data, text } = await server.answer(getCalls, { topics: [start] });
    const [entry] = data.calls;
    expect(entry).toMatchObject({
      outcome: 'not_found',
      nearest: expect.arrayContaining([BATTERIES, HYDROGEN, TRAINING]),
      guidance:
        'No topic has exactly this code, but those in nearest start with it. List all of them with euresearch_search_calls and call set to this code, with closed in status for past ones.',
    });
    expect(unsaid(data, text)).toEqual([]);
    const listed = await server.answer(searchCalls, { call: start });
    expect(listed.data.calls.map(({ topic }) => topic)).toEqual([BATTERIES, HYDROGEN, TRAINING]);
  });

  it('comes with the closest codes', async () => {
    const wrong = 'H2020-INV-2019-9';
    const server = await servers.start({ portal: { [wrong]: { file: null } } });
    const { data, text } = await server.answer(getCalls, { topics: [wrong] });
    expect(data.calls).toEqual([
      {
        requested: wrong,
        outcome: 'not_found',
        nearest: [RECYCLING],
        guidance:
          'The portal has no topic with this code. Check it against nearest, or find the topic by subject with euresearch_search_calls.',
      },
    ]);
    expect(text).toContain(`## ${wrong}: not_found\n`);
    expect(text).toContain(`- Nearest codes: ${RECYCLING}`);
  });

  it.each([
    ['no code has the same start', undefined],
    ['the call list is not loaded', []],
  ])('has no such codes when %s', async (_, loaded) => {
    const wrong = 'LIFE-2026-1';
    const server = await servers.start({
      ...(loaded && { loaded }),
      portal: { [wrong]: { file: null } },
    });
    const { data } = await server.answer(getCalls, { topics: [wrong] });
    expect(data.calls).toMatchObject([
      {
        outcome: 'not_found',
        nearest: [],
        guidance:
          'The portal has no topic with this code. Find the topic by subject with euresearch_search_calls.',
      },
    ]);
  });

  it('is still answered when the call list has it, without a claim to details', async () => {
    const server = await servers.start({
      portal: { [SCHOOLS]: { file: null }, [BATTERIES]: { file: null } },
      portalSearch: () =>
        Response.json({ pageNumber: 1, pageSize: 100, totalResults: 0, results: [] }),
    });
    const { data, text } = await server.answer(getCalls, { topics: [SCHOOLS, BATTERIES] });
    expect(data.calls).toMatchObject([
      { topic: SCHOOLS, outcome: 'found', served_from: 'daily_copy', budget: [], funded: null },
      { topic: BATTERIES, outcome: 'found', served_from: 'daily_copy', budget_eur: 10_000_000 },
    ]);
    const notice = `The portal gives no details of these at present, so they come from the local copy: ${BATTERIES}. The portal lists ${SCHOOLS} without details, so there is no text, budget, or conditions to return. The portal returned no matching projects for ${SCHOOLS}. ${DEADLINES} ${nothingFunded(BATTERIES)}`;
    expect(data.notice).toBe(notice);
    expect(text).toContain(notice);
    expect(text.match(/- Read: daily_copy, the local copy, as of 2026-06-15\n/g)).toHaveLength(2);
  });
});

it('resolves sole action objects by listed call, without giving a sibling the named grants', async () => {
  const budget = { 1: budgetAction(`${BATTERIES} - IA`) };
  const server = await servers.start({
    portal: {
      [HYDROGEN]: { file: topicFile({ identifier: HYDROGEN, budget }) },
      [BATTERIES]: { file: topicFile({ identifier: BATTERIES, budget }) },
      [CELLS]: {
        file: topicFile({
          identifier: CELLS,
          callIdentifier: 'HORIZON-INV-2021-01',
          budget: { 1: budgetAction(`${CELLS} - RIA`) },
        }),
      },
      [TRAINING]: { file: topicFile({ identifier: TRAINING, callIdentifier: 'WRONG', budget }) },
    },
  });
  const { data, text } = await server.answer(getCalls, {
    topics: [HYDROGEN, BATTERIES, CELLS, TRAINING],
  });
  expect(data.calls).toMatchObject([
    {
      budget_eur: 10_000_000,
      budget_shared: true,
      budget: [{ shared_with: [BATTERIES, TRAINING] }],
      expected_grants: null,
      grant_size_eur: { min: null, max: null },
      stages: 'two',
    },
    {
      budget_eur: 10_000_000,
      budget_shared: true,
      budget: [{ shared_with: [HYDROGEN, TRAINING] }],
      expected_grants: 4,
      stages: 'single',
    },
    { budget_eur: 10_000_000, budget_shared: false, budget: [{ shared_with: [] }] },
    { budget_eur: null, budget_shared: false, budget: [] },
  ]);
  expect(text).toContain('call total');
  expect(unsaid(data, text)).toEqual([]);
});

it('gives no retry advice when the portal refuses a topic request', async () => {
  const server = await servers.start();
  installRoutes({ match: /\.json$/, respond: () => htmlPage(403) });
  const { data, text } = await server.answer(getCalls, { topics: [CELLS, 'EDF-9'] });
  expect(data.calls).toMatchObject([
    { outcome: 'found', served_from: 'daily_copy' },
    { outcome: 'unavailable' },
  ]);
  expect(text).not.toMatch(/repeat|\bretry\b|try again/i);
  const error = await server.failure(getCalls, { topics: ['EDF-9'] });
  expect(error).toMatchObject({
    reason: 'portal_unavailable',
    data: { retryable: false, status: 403 },
  });
  expect(error.text).toContain(error.hint);
  expect(error.text).not.toMatch(/repeat|\bretry\b|try again/i);
});

describe('an unsupported topic format', () => {
  const file = { TopicDetails: { identifier: CELLS, actions: [{ types: [5] }] } };

  it('distinguishes an unsupported file from an outage for each entry', async () => {
    const server = await servers.start({
      portal: { [CELLS]: { file }, 'EDF-1': { file }, 'EDF-2': 'down' },
    });
    const { data, text } = await server.answer(getCalls, { topics: [CELLS, 'EDF-1', 'EDF-2'] });
    expect(data.calls[0]).toMatchObject({ outcome: 'found', served_from: 'daily_copy' });
    expect(data.notice).toContain('unsupported format');
    expect(data.notice).not.toMatch(/repeat|retry/i);
    expect(data.calls[1]).toMatchObject({
      outcome: 'unavailable',
      guidance: expect.stringContaining('unsupported format'),
    });
    expect(data.calls[1]?.guidance).not.toMatch(/repeat|retry/i);
    expect(data.calls[2]?.guidance).toContain('repeat');
    expect(unsaid(data, text)).toEqual([]);
  });

  it('reports a non-retryable error without a copy', async () => {
    const server = await servers.start({ loaded: [], portal: { [CELLS]: { file } } });
    const error = await server.failure(getCalls, { topics: [CELLS] });
    expect(error).toMatchObject({ reason: 'unsupported_topic_format', data: { retryable: false } });
    expect(error.text).toContain(error.hint);
    expect(error.text).not.toMatch(/repeat|\bretry\b|try again/i);
  });
});

describe('while the portal is down', () => {
  it('serves the local copy, with its date and what it lacks', async () => {
    const server = await servers.start({ portal: 'down', now: '2026-06-17T10:00:00Z' });
    const { data, text } = await server.answer(getCalls, {
      topics: [HYDROGEN, CELLS],
      include: ['conditions', 'updates'],
    });
    expect(data.calls).toMatchObject([
      {
        topic: HYDROGEN,
        description: '**Scope:** engines that burn hydrogen.',
        conditions: 'Admissibility as in Annex A.',
        budget: [{ year: '2026', amount_eur: 20_000_000, shared_with: [TRAINING] }],
        served_from: 'daily_copy',
        as_of: '2026-06-15',
      },
      {
        topic: CELLS,
        description: null,
        conditions: null,
        budget: [],
        updates: [{ date: '2022-03-01', text: 'One proposal was selected.' }],
        served_from: 'daily_copy',
        as_of: '2026-06-15',
      },
    ]);
    const notice = `The portal could not be read, so this comes from the local copy, which can miss the latest changes: ${HYDROGEN} and ${CELLS}. The local copy has no text, conditions, or budget of ${CELLS}. Repeat the call in a minute to read them from the portal. ${DEADLINES}`;
    expect(data.notice).toContain(notice);
    expect(text).toContain(notice);
    expect(unsaid(data, text)).toEqual([]);
    expect(server.requests()).toHaveLength(6);
  });

  it('fails when no topic can be answered', async () => {
    const server = await servers.start({ portal: 'down', loaded: [] });
    const failure = await server.failure(getCalls, { topics: [HYDROGEN, 'LIFE-2026-1'] });
    expect(failure).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      reason: 'portal_unavailable',
      data: { retryable: true },
      hint: 'Try again in a minute, or find the topic with euresearch_search_calls.',
    });
    expect(failure.text).toContain('it answered with status 503');
    expect(failure.text).toContain(failure.hint);
  });

  it('for one topic, costs no other', async () => {
    const [unread, unknown] = ['H2020-INV-2019-9', 'LIFE-2026-1'];
    const server = await servers.start({
      portal: { ...PORTAL, [unread]: 'down', [unknown]: 'down' },
    });
    const { data, text } = await server.answer(getCalls, {
      topics: [unread, HYDROGEN, unknown, 'no code'],
    });
    expect(data.calls).toMatchObject([
      {
        requested: unread,
        outcome: 'unavailable',
        nearest: [RECYCLING],
        guidance:
          'The portal could not be read, and the local copy does not have this topic. Check the code against nearest, or repeat the call in a minute.',
      },
      { requested: HYDROGEN, outcome: 'found', served_from: 'live' },
      {
        requested: unknown,
        outcome: 'unavailable',
        nearest: [],
        guidance:
          'The portal could not be read, and the local copy does not have this topic. Check the code, or repeat the call in a minute.',
      },
      { requested: 'no code', outcome: 'not_found' },
    ]);
    expect(text).toContain(`## ${unread}: unavailable\n`);
    expect(data.notice).toBe(`${DEADLINES} ${nothingFunded(HYDROGEN)}`);
  });

  it('for one topic, says when there is no local copy to use instead', async () => {
    const server = await servers.start({ loaded: [], portal: { ...PORTAL, [BATTERIES]: 'down' } });
    const { data } = await server.answer(getCalls, { topics: [BATTERIES, HYDROGEN] });
    expect(data.calls).toMatchObject([
      {
        outcome: 'unavailable',
        nearest: [],
        guidance:
          'The portal could not be read, and there is no local copy of the calls to use instead. Repeat the call in a minute.',
      },
      { outcome: 'found' },
    ]);
  });
});

describe('without CORDIS', () => {
  it('has no funded projects, and neither waits for them nor asks to load them', async () => {
    const server = await servers.start({ loaded: ['calls'], portal: PORTAL });
    const { data, text } = await server.answer(getCalls, { topics: [CELLS] });
    expect(data.calls[0]?.funded).toBeNull();
    expect(data.source).toEqual(['portal']);
    expect(data.mirror_as_of).toEqual({ calls: '2026-06-15' });
    expect(text).toContain('- Funded projects: not counted\n');
    const notice =
      'The projects funded under topics of HORIZON are not counted, since the local copy does not have that programme yet. euresearch_search_projects with topic set to the code and programmes set to HORIZON loads it and lists them.';
    expect(data.notice).toContain(notice);
    expect(text).toContain(notice);
    expect(data.notice).not.toContain('No project is published');
    expect(await stateOf(server.paths, 'projects:HORIZON')).toBeUndefined();
  });

  it('does not send the caller to load projects of a call that is still open', async () => {
    const server = await servers.start({ loaded: ['calls'], portal: PORTAL });
    const { data } = await server.answer(getCalls, { topics: [HYDROGEN] });
    expect(data.calls[0]).toMatchObject({ status: 'open', funded: null });
    expect(data.notice).toBe(DEADLINES);
  });

  it('for one programme, counts the projects of the other', async () => {
    const server = await servers.start({
      loaded: everyDatasetBut('projects:HORIZON'),
      portal: 'down',
    });
    const { data } = await server.answer(getCalls, { topics: [CELLS, RECYCLING] });
    expect(data.calls).toMatchObject([
      { topic: CELLS, funded: null },
      {
        topic: RECYCLING,
        funded: { projects: 1, largest: [{ id: '800001', max_eu_contribution_eur: 4_000_000 }] },
      },
    ]);
    expect(Object.keys(data.mirror_as_of)).toEqual(['calls', 'call_details', 'projects:H2020']);
    expect(data.notice).toContain('funded under topics of HORIZON are not counted');
  });

  it('says that the projects could not be counted when a read fails', async () => {
    const server = await servers.start({
      portal: PORTAL,
      beforeRead: (op) => {
        if (op === 'cordis.fundedByTopic') throw new Error('The reader broke.');
      },
    });
    const { data, text } = await server.answer(getCalls, { topics: [HYDROGEN] });
    const notice = `The projects funded under these topics could not be counted this time. ${DEADLINES}`;
    expect(data.calls[0]?.funded).toBeNull();
    expect(data.notice).toBe(notice);
    expect(text).toContain(notice);
  });
});

it('stops when the caller cancels', async () => {
  const stop = new AbortController();
  const server = await servers.start({
    portal: PORTAL,
    beforeRead: () => stop.abort(new Error('No longer needed.')),
  });
  const failure = await server.failure(getCalls, { topics: [HYDROGEN] }, { signal: stop.signal });
  expect(failure.code).toBe(JsonRpcErrorCode.RequestCancelled);
  expect(failure.message).toContain('No longer needed.');
});

it('says that a list of funded projects holds only the largest', async () => {
  const server = await servers.start({ portal: PORTAL });
  const { data } = await server.answer(getCalls, { topics: [CELLS] });
  const [call] = data.calls;
  const [project] = call?.funded?.largest ?? [];
  if (!call?.funded || !project) throw new Error('The sample has a project under this topic.');
  const funded = { ...call.funded, projects: 1200, largest: Array(10).fill(project) };
  const [block] = getCalls.format?.({ calls: [{ ...call, funded }], deferred: [] }) ?? [];
  expect(block?.type === 'text' && block.text).toMatch(
    /- Funded projects: 1,200, .*; the 10 largest:\n/,
  );
});
