/**
 * @fileoverview Tests for reading the portal's file of one topic: which budget lines are the topic's,
 * the forms of its dates and amounts, and what a file does not state.
 * @module tests/services/calls/topic-details.test
 */

import { describe, expect, it } from 'vitest';
import { createPortalClient } from '@/services/calls/portal-client.js';
import type { LiveCall } from '@/services/calls/types.js';
import { at, budgetAction, coded, notice, topicAction, topicFile } from '../../fixtures/portal.js';
import { callScope } from '../../helpers/live-request.js';
import { answerRequests } from '../../helpers/upstream.js';

const TOPIC = 'HORIZON-INV-2026-01-01';
const RIA = `${TOPIC} - HORIZON-RIA HORIZON Research and Innovation Actions`;
const IA = `${TOPIC} - HORIZON-IA HORIZON Innovation Actions`;

/** The topic as the client gives it for a file. */
async function read(file: Parameters<typeof topicFile>[0]): Promise<LiveCall> {
  answerRequests(Response.json(topicFile(file)));
  const call = await createPortalClient().getTopic(TOPIC, callScope());
  if (!call) throw new Error('The topic was not found.');
  return call;
}

it('has codes, names, and years on one line, and no page whose address has white space', async () => {
  const topic = 'HORIZON-INV\r\r# 1';
  const call = await read({
    identifier: topic,
    callIdentifier: 'HORIZON\n-INV',
    budget: { 1: [budgetAction(`${topic} - RIA\n# b`, { budgetYearMap: { '2026\n# b': '5' } })] },
    links: [{ url: 'https://example.org/a\r# b' }, { url: ' https://example.org/c ' }],
  });
  expect(call).toMatchObject({
    topic: 'HORIZON-INV # 1',
    call_code: 'HORIZON -INV',
    budget: [{ action: 'HORIZON-INV # 1 - RIA # b', year: '2026 # b' }],
    links: [{ url: 'https://example.org/c' }],
  });
});

describe('a topic', () => {
  it('has each value of its file in its place', async () => {
    const call = await read({
      title: ' Invented  storage ',
      actions: [
        topicAction('Open', {
          types: [
            { typeOfAction: 'HORIZON-RIA HORIZON Research and Innovation Actions' },
            { typeOfAction: ' HORIZON-IA HORIZON Innovation Actions' },
          ],
        }),
      ],
      latestInfos: [notice('2026-02-03T09:00:00.123', '<p>Open <b>now</b></p>')],
      links: [
        {
          url: ' https://example.org/submit/1 ',
          criterionCode: 'HORIZON-RIA',
          criterionDescription: 'Research and Innovation Actions',
          mgaCode: 'HORIZON-AG',
          mgaDescription: 'Action Grant',
        },
        { url: 'https://example.org/submit/2' },
        { url: '', criterionCode: 'X' },
      ],
    });
    expect(call).toEqual({
      topic: TOPIC,
      title: 'Invented storage',
      call_code: 'HORIZON-INV-2026-01',
      call_title: 'Invented energy',
      programme: 'HORIZON',
      programme_name: 'Horizon Europe (HORIZON)',
      status: 'open',
      opens: '2026-02-01',
      deadlines: ['2026-09-15'],
      deadline_model: 'single-stage',
      stages: 'single',
      action_types: ['HORIZON-RIA', 'HORIZON-IA'],
      grant_agreement_types: ['HORIZON-AG'],
      budget: [{ action: RIA, year: '2026', amount_eur: 10_000_000, shared_with: [] }],
      budget_eur: 10_000_000,
      budget_shared: false,
      expected_grants: 4,
      min_grant_eur: 2_000_000,
      max_grant_eur: 3_000_000,
      keywords: ['Energy storage'],
      tags: ['Batteries'],
      links: [
        {
          label: 'Research and Innovation Actions [HORIZON-RIA], Action Grant [HORIZON-AG]',
          url: 'https://example.org/submit/1',
        },
        { label: 'https://example.org/submit/2', url: 'https://example.org/submit/2' },
      ],
      updates: [{ date: '2026-02-03', text: 'Open **now**' }],
      summary: 'Expected outcome: cheaper turbines.',
      description: '**Expected outcome:** cheaper turbines.',
      conditions: 'Admissibility as in Annex A.',
      support: 'Ask the help desk.',
    });
  });

  it('has null for all that its file does not carry, and empty lists for those it carries', async () => {
    answerRequests(
      Response.json({ TopicDetails: { identifier: TOPIC } }),
      Response.json({
        TopicDetails: {
          identifier: TOPIC,
          actions: [],
          topicMGAs: [],
          keywords: [],
          tags: [],
          links: [],
          latestInfos: [],
          description: '<p>&nbsp;</p>',
        },
      }),
    );
    const client = createPortalClient();
    const bare = await client.getTopic(TOPIC, callScope());
    const { topic, budget_shared, ...unknown } = bare ?? {};
    expect([topic, budget_shared]).toEqual([TOPIC, false]);
    expect(new Set(Object.values(unknown))).toEqual(new Set([null]));
    expect(Object.keys(unknown)).toHaveLength(25);

    expect(await client.getTopic(TOPIC, callScope())).toMatchObject({
      action_types: [],
      grant_agreement_types: [],
      keywords: [],
      tags: [],
      links: [],
      updates: [],
      deadlines: null,
      description: null,
      summary: null,
      status: null,
    });
  });
});

describe('the budget of a topic', () => {
  it('keeps the named grants but withholds a sole object amount without list membership', async () => {
    const call = await read({
      actions: [
        topicAction('Open', {
          types: ['IMI2-RIA Research actions', { typeOfAction: 'RIA Research' }],
        }),
      ],
      budget: { 1: budgetAction(RIA) },
    });
    expect(call).toMatchObject({
      action_types: ['IMI2-RIA', 'RIA'],
      budget: [],
      budget_eur: null,
      expected_grants: 4,
    });
  });

  it('keeps a separately named object alongside a list', async () => {
    const call = await read({ budget: { 1: budgetAction(RIA), 2: [budgetAction('OTHER - IA')] } });
    expect(call).toMatchObject({ budget_eur: 10_000_000, budget_shared: false });
  });

  it.each([{}, 'oops', [5]])('refuses malformed budget entries %j', async (entry) => {
    await expect(read({ budget: { 1: entry } })).rejects.toMatchObject({
      data: { reason: 'unsupported_topic_format' },
    });
  });

  it('counts an amount once when two of its actions share it', async () => {
    const call = await read({ budget: { 1: [budgetAction(RIA), budgetAction(IA)] } });
    expect(call.budget).toEqual([
      {
        action: `${TOPIC} - HORIZON-RIA HORIZON Research and Innovation Actions; HORIZON-IA HORIZON Innovation Actions`,
        year: '2026',
        amount_eur: 10_000_000,
        shared_with: [],
      },
    ]);
    expect(call.budget_eur).toBe(10_000_000);
    expect(call.budget_shared).toBe(false);
  });

  it('filed under a year 0 has no year', async () => {
    const budgetYearMap = { 0: '3000000' };
    const call = await read({ budget: { 1: [budgetAction(RIA, { budgetYearMap })] } });
    expect(call.budget).toMatchObject([{ year: null, amount_eur: 3_000_000 }]);
    expect(call.budget_eur).toBe(3_000_000);
  });

  it('adds up two amounts of two actions', async () => {
    const call = await read({
      budget: {
        1: [budgetAction(RIA, { minContribution: 5_000_000, maxContribution: 6_000_000 })],
        2: [budgetAction(IA, { budgetYearMap: { 2026: '2500000.50' }, expectedGrants: 1 })],
      },
    });
    expect(call.budget?.map(({ amount_eur }) => amount_eur)).toEqual([10_000_000, 2_500_000.5]);
    expect(call).toMatchObject({
      budget_eur: 12_500_000.5,
      expected_grants: 5,
      min_grant_eur: 2_000_000,
      max_grant_eur: 6_000_000,
    });
  });

  it('has a line for each year', async () => {
    const budgetYearMap = { 2026: '0.1', 2027: 0.2, 2028: '0', 2029: null };
    const call = await read({ budget: { 1: [budgetAction(RIA, { budgetYearMap })] } });
    expect(call.budget?.map(({ amount_eur, year }) => [year, amount_eur])).toEqual([
      ['2026', 0.1],
      ['2027', 0.2],
    ]);
    expect(call.budget_eur).toBe(0.3);
  });

  it('is listed by year, whatever the order of the entries, with an amount of no year last', async () => {
    const of = (budgetYearMap: Record<string, number>) => [budgetAction(RIA, { budgetYearMap })];
    const call = await read({
      budget: {
        1: of({ 0: 7 }),
        2: of({ 2020: 3 }),
        3: of({ 2018: 1, 2021: 4 }),
        4: of({ 2019: 2 }),
      },
    });
    expect(call.budget?.map(({ year, amount_eur }) => [year, amount_eur])).toEqual([
      ['2018', 1],
      ['2019', 2],
      ['2020', 3],
      ['2021', 4],
      [null, 7],
    ]);
  });

  it('counts an amount once and the grants of each type of action that shares it', async () => {
    const call = await read({
      budget: {
        1: [
          budgetAction(RIA, { expectedGrants: 3, minContribution: 1_000_000 }),
          budgetAction(IA, { expectedGrants: 2, maxContribution: 4_000_000 }),
        ],
      },
    });
    expect(call.budget).toEqual([
      {
        action: `${RIA}; HORIZON-IA HORIZON Innovation Actions`,
        year: '2026',
        amount_eur: 10_000_000,
        shared_with: [],
      },
    ]);
    expect(call).toMatchObject({
      budget_eur: 10_000_000,
      budget_shared: false,
      expected_grants: 5,
      min_grant_eur: 1_000_000,
      max_grant_eur: 4_000_000,
    });
  });

  it('names the other topics that share an amount, and leaves out lines of other topics', async () => {
    const call = await read({
      budget: {
        1: [
          budgetAction(RIA.toLowerCase()),
          budgetAction('HORIZON-INV-2026-01-02 - HORIZON-RIA', { minContribution: 1 }),
          budgetAction('HORIZON-INV-2026-01-02 - HORIZON-IA', { expectedGrants: 90 }),
          budgetAction('HORIZON-INV-2026-01-03 - HORIZON-IA'),
        ],
        2: [budgetAction('HORIZON-INV-2026-01-02 - HORIZON-CSA')],
        3: [budgetAction(`${TOPIC}-two-stage - HORIZON-RIA`)],
      },
    });
    expect(call.budget).toEqual([
      {
        action: `${TOPIC} - horizon-ria horizon research and innovation actions`,
        year: '2026',
        amount_eur: 10_000_000,
        shared_with: ['HORIZON-INV-2026-01-02', 'HORIZON-INV-2026-01-03'],
      },
    ]);
    expect(call).toMatchObject({
      budget_eur: 10_000_000,
      budget_shared: true,
      expected_grants: 4,
      min_grant_eur: 2_000_000,
    });
  });

  it('is not stated where the portal writes 0 or nothing', async () => {
    const zero = { expectedGrants: 0, minContribution: 0, maxContribution: '0', budgetYearMap: {} };
    const unknown = {
      budget_eur: null,
      budget_shared: false,
      expected_grants: null,
      min_grant_eur: null,
      max_grant_eur: null,
    };
    expect(await read({ budget: { 1: [budgetAction(RIA, zero)] } })).toMatchObject({
      ...unknown,
      budget: [],
    });
    expect(await read({ budget: {} })).toMatchObject({ ...unknown, budget: null });
    expect(await read({ budgetOverviewJSONItem: null })).toMatchObject({
      ...unknown,
      budget: null,
    });
  });

  it('can be of a call that names no action of the topic', async () => {
    const budget = { 1: [budgetAction('HORIZON-INV-2026-01-02 - HORIZON-RIA')] };
    expect(await read({ budget })).toMatchObject({ budget: [], budget_eur: null, stages: null });
  });
});

describe('the deadline model', () => {
  const model = (deadlineModel: string | null) => ({ deadlineModel });
  it.each([
    ['two-stage', 'two-stage', 'two-stage', 'two'],
    ['two-stage', null, 'two-stage', 'two'],
    ['two-stage', 'single-stage', null, null],
    ['multiple cut-off', 'multiple cut-off', 'multiple cut-off', 'multiple_cutoffs'],
    ['continuous', 'continuous', 'continuous', 'continuous'],
    ['by invitation', 'by invitation', 'by invitation', null],
  ])('of actions with %s and %s is %s', async (first, second, deadline_model, stages) => {
    const budget = { 1: [budgetAction(RIA, model(first))], 2: [budgetAction(IA, model(second))] };
    expect(await read({ budget })).toMatchObject({ deadline_model, stages });
  });

  it('comes from the submission of its actions where the budget has none of the topic', async () => {
    const actions = [topicAction('Closed', { submissionProcedure: coded('two-stage') })];
    expect(await read({ actions, budget: {} })).toMatchObject({ stages: 'two' });
  });
});

describe('dates', () => {
  it.each([
    ['milliseconds as text', String(at('2026-09-14T22:30Z')), '2026-09-15'],
    ['milliseconds as a number', at('2026-12-31T23:30Z'), '2027-01-01'],
    ['the day first', '24 January 2019 17:00:00', '2019-01-24'],
    ['the day first with one digit', '5 Sept 2019', '2019-09-05'],
    ['the month first', 'Feb 6, 2019 2:10:30 PM', '2019-02-06'],
    ['the year first', '2026-10-19T10:16:38.497', '2026-10-19'],
  ])('can be %s', async (_, date, day) => {
    const actions = [topicAction('Open', { deadlineDates: [date], plannedOpeningDate: date })];
    expect(await read({ actions })).toMatchObject({ deadlines: [day], opens: day });
  });

  it.each([
    '30 February 2019',
    '24 Foo 2019',
    'Feb 30, 2019',
    '2026-13-01',
    'to be announced',
    '',
    '1000000000000000',
    '99999999999999999999',
  ])('are all unknown when one of them is %j', async (date) => {
    const deadlineDates = [String(at('2026-09-15')), date];
    const actions = [topicAction('Open', { deadlineDates, plannedOpeningDate: date })];
    expect(await read({ actions })).toMatchObject({ deadlines: null, opens: null, status: 'open' });
  });

  it('are those of all actions, sorted and once each', async () => {
    const deadlineDates = ['24 January 2019', '6 March 2018'];
    const actions = [
      topicAction('Closed', { deadlineDates }),
      topicAction('Closed', { deadlineDates: ['24 January 2019'] }),
      topicAction('Closed', { deadlineDates: null }),
    ];
    expect((await read({ actions })).deadlines).toEqual(['2018-03-06', '2019-01-24']);
  });
});

it('has the status that says most, and the opening day of the actions with that status', async () => {
  const on = (plannedOpeningDate: string) => ({ plannedOpeningDate });
  const actions = [
    topicAction('Closed', on('1 January 2020')),
    topicAction('Forthcoming', on('1 March 2027')),
    topicAction('Forthcoming', on('1 February 2027')),
  ];
  expect(await read({ actions })).toMatchObject({ status: 'upcoming', opens: '2027-02-01' });
  actions.push(topicAction('Open', on('1 January 2026')));
  expect(await read({ actions })).toMatchObject({ status: 'open', opens: '2026-01-01' });
});

it('has the notices of the topic and of its call, each once and newest first', async () => {
  const [result, corrigendum, opening] = [
    notice('2019-05-01T10:00:00', '<p>Results</p>'),
    notice('Feb 6, 2019 2:10:30 PM', '<p>Corrigendum</p>'),
    notice('2018-10-01T10:00:00', '<p>Open</p>'),
  ];
  const call = await read({
    latestInfos: [opening, corrigendum],
    callDetailsJSONItem: { latestInfos: [result, corrigendum] },
  });
  expect(call.updates).toEqual([
    { date: '2019-05-01', text: 'Results' },
    { date: '2019-02-06', text: 'Corrigendum' },
    { date: '2018-10-01', text: 'Open' },
  ]);
  const ofCall = await read({ latestInfos: null, callDetailsJSONItem: { latestInfos: [result] } });
  expect(ofCall.updates).toEqual([{ date: '2019-05-01', text: 'Results' }]);
});
