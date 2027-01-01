/**
 * @fileoverview Tests for reading stored calls by code, the types of action with their counts, and
 * which datasets are loaded.
 * @module tests/services/calls/calls-store.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import { at, coded, listedGrant, notice } from '../../fixtures/portal.js';
import { tempMirror } from '../../helpers/mirror.js';
import { callsOf, type Read, readsOver, useSampleReads } from '../../helpers/reads.js';
import { SAMPLE_DAY, SAMPLE_LOADED_AT } from '../../helpers/sample-copy.js';

const { read } = useSampleReads();

const lookUp = async (topics: string[], reads: Read = read, today = SAMPLE_DAY) =>
  (await reads('calls.get', { today, topics })).lookups;

describe('a stored call', () => {
  it('has everything the list and its detail say', async () => {
    expect(await lookUp(['HORIZON-INV-2026-01-02'])).toEqual([
      {
        requested: 'HORIZON-INV-2026-01-02',
        nearest: [],
        call: {
          topic: 'HORIZON-INV-2026-01-02',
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
          min_grant_eur: 4_000_000,
          max_grant_eur: 4_000_000,
          summary: 'Scope: engines that burn hydrogen.',
          description: '**Scope:** engines that burn hydrogen.',
          conditions: 'Admissibility as in Annex A.',
          support: 'Ask the help desk.',
          budget: [
            {
              action: 'HORIZON-INV-2026-01-02 - HORIZON-IA HORIZON Innovation Actions',
              amount_eur: 20_000_000,
              shared_with: ['HORIZON-INV-2026-01-03'],
              year: '2026',
            },
          ],
          links: [],
          detail_fetched_at: SAMPLE_LOADED_AT,
          grant_agreement_types: ['HORIZON-AG-LS'],
          tags: ['Hydrogen'],
          keywords: [],
          updates: [],
        },
      },
    ]);
  });

  it('has nulls and empty lists for what only a detail says', async () => {
    const [closed, unknownToPortal] = await lookUp(['H2020-INV-2019-1', 'ERASMUS-INV-2026-TEAM']);
    const withoutDetail = {
      description: null,
      conditions: null,
      support: null,
      summary: null,
      budget: [],
      budget_eur: null,
      budget_shared: false,
      links: [],
      detail_fetched_at: null,
      expected_grants: null,
      min_grant_eur: null,
      max_grant_eur: null,
    };
    expect(closed?.call).toMatchObject({
      ...withoutDetail,
      status: 'closed',
      stages: 'two',
      deadlines: ['2019-02-01', '2020-02-01'],
      next_deadline: null,
      keywords: ['Energy storage'],
      tags: [],
    });
    expect(unknownToPortal?.call).toMatchObject({ ...withoutDetail, status: 'open', stages: null });
  });

  it.each([
    ['single-stage', 'single'],
    ['two-stage', 'two'],
    ['multiple cut-off', 'multiple_cutoffs'],
    ['continuous', 'continuous'],
    ['something new', null],
  ])('with the deadline model %s has the stages %s', async (model, stages) => {
    const reads = await callsOf([listedGrant({ deadlineModel: coded(model) })]);
    expect((await lookUp(['HORIZON-INV-2026-01-01'], reads))[0]?.call?.stages).toBe(stages);
  });

  it('has its updates, newest first', async () => {
    const update = (date: string, text: string) => notice(`${date}T10:00:00.000`, `<p>${text}</p>`);
    const reads = await callsOf([
      listedGrant({
        latestInfos: [
          update('2026-03-01', 'Two questions were *answered*.'),
          update('2026-05-01', 'The call was extended.'),
          update('2026-04-01', 'A web session was held.'),
        ],
      }),
      listedGrant({
        identifier: 'HORIZON-INV-2026-01-02',
        latestInfos: [update('2026-02-01', 'The call was extended.')],
      }),
    ]);
    const lookups = await lookUp(['HORIZON-INV-2026-01-01', 'HORIZON-INV-2026-01-02'], reads);
    expect(lookups.map(({ call }) => call?.updates)).toEqual([
      [
        { date: '2026-05-01', text: 'The call was extended.' },
        { date: '2026-04-01', text: 'A web session was held.' },
        { date: '2026-03-01', text: 'Two questions were \\*answered\\*.' },
      ],
      [{ date: '2026-02-01', text: 'The call was extended.' }],
    ]);
    expect((await lookUp(['HORIZON-INV-2021-01-01']))[0]?.call?.updates).toEqual([
      { date: '2022-03-01', text: 'One proposal was selected.' },
    ]);
  });

  it('has the next deadline of the day asked about', async () => {
    const next = async (today: string) =>
      (await lookUp(['HORIZON-INV-2026-01-02'], read, today))[0]?.call?.next_deadline;
    expect(await next('2026-03-10')).toBe('2026-03-10');
    expect(await next('2026-03-11')).toBe('2026-11-10');
    expect(await next('2026-11-11')).toBeNull();
  });

  it('keeps the letters of its code, and is found under any others', async () => {
    const topic = 'HORIZON-INV-2027-04-Two-Stage-D2-07';
    const reads = await callsOf([listedGrant({ identifier: topic })]);
    const typed = [
      topic.toLowerCase(),
      topic.toUpperCase(),
      ' “HORIZON–INV–2027–04–Two\u2011Stage–D2–07” ',
      topic,
    ];
    const lookups = await lookUp(typed, reads);
    expect(lookups.map(({ requested }) => requested)).toEqual(typed);
    expect(lookups.map(({ call }) => call?.topic)).toEqual([topic, topic, topic, topic]);
  });
});

describe('a code that is no topic', () => {
  const nearest = async (topic: string, reads: Read = read) => {
    const [lookup] = await lookUp([topic], reads);
    expect(lookup).toMatchObject({ requested: topic, call: null });
    return lookup?.nearest;
  };

  it.each([
    [
      'the end of a code wrong',
      'HORIZON-INV-2026-01-04',
      ['HORIZON-INV-2026-01-03', 'HORIZON-INV-2026-01-01', 'HORIZON-INV-2026-01-02'],
    ],
    [
      'only the start of a code',
      'horizon–inv–2026',
      ['HORIZON-INV-2026-01-03', 'HORIZON-INV-2026-01-01', 'HORIZON-INV-2026-01-02'],
    ],
    ['more than the code', 'HORIZON-INV-2021-01-01-X', ['HORIZON-INV-2021-01-01']],
    ['another year', 'ERASMUS-INV-2031-TEAM', ['ERASMUS-INV-2026-TEAM']],
    ['a code before every other', 'E', ['ERASMUS-INV-2026-TEAM']],
    ['nothing in common with any', 'LIFE-2026', []],
    ['no text', '', []],
  ])('with %s gets those that start most alike', async (_, topic, topics) => {
    expect(await nearest(topic)).toEqual(topics);
  });

  it('puts past deadlines last before choosing the five nearest codes', async () => {
    const reads = await callsOf(
      [1, 2, 3, 4, 5, 6].map((n) =>
        listedGrant({
          identifier: `INV-0${n}`,
          deadlineDatesLong: n === 1 ? [at('2026-06-14')] : [],
        }),
      ),
    );
    expect(await nearest('INV-0', reads)).toEqual([
      'INV-02',
      'INV-03',
      'INV-04',
      'INV-05',
      'INV-06',
    ]);
    const page = await reads('calls.reference', {
      topic: 'action_types',
      today: SAMPLE_DAY,
      filter: null,
      limit: 1,
      offset: 0,
    });
    expect(page.entries[0]?.count).toBe(5);
  });

  it('gets five at most, those that still take applications and the newest first', async () => {
    const reads = await callsOf([
      ...[1, 2, 3].map((number) =>
        listedGrant({
          identifier: `HORIZON-INV-2026-0${number}`,
          status: coded('Closed'),
          plannedOpeningDateLong: at(`2026-05-0${number}`),
        }),
      ),
      ...[4, 5, 6].map((number) =>
        listedGrant({
          identifier: `HORIZON-INV-2026-0${number}`,
          plannedOpeningDateLong: at(`2026-01-0${number}`),
        }),
      ),
    ]);
    expect(await nearest('HORIZON-INV-2026-09', reads)).toEqual([
      'HORIZON-INV-2026-06',
      'HORIZON-INV-2026-05',
      'HORIZON-INV-2026-04',
      'HORIZON-INV-2026-03',
      'HORIZON-INV-2026-02',
    ]);
  });
});

it('answers every code asked for, in that order', async () => {
  const topics = ['NOTHING', 'HORIZON-INV-2021-01-01', 'NOTHING', 'ERASMUS-INV-2026-TEAM'];
  const lookups = await lookUp(topics);
  expect(lookups.map(({ requested }) => requested)).toEqual(topics);
  expect(lookups.map(({ call }) => call?.status ?? null)).toEqual([null, 'closed', null, 'open']);
  expect(await lookUp([])).toEqual([]);
});

describe('the types of action', () => {
  const page = (filter: string | null, limit = 50, offset = 0) =>
    read('calls.reference', { topic: 'action_types', today: SAMPLE_DAY, filter, limit, offset });

  it('come with their labels and the number of open calls, most first', async () => {
    const rest = { meaning: null, parent: null };
    expect(await page(null)).toEqual({
      entries: [
        { code: 'ERASMUS-LS', label: 'ERASMUS Lump Sum Grants', count: 1, ...rest },
        { code: 'HORIZON-IA', label: 'HORIZON Innovation Actions', count: 1, ...rest },
        {
          code: 'HORIZON-RIA',
          label: 'HORIZON Research and Innovation Actions',
          count: 1,
          ...rest,
        },
        {
          code: 'HORIZON-CSA',
          label: 'HORIZON Coordination and Support Actions',
          count: 0,
          ...rest,
        },
        { code: 'RIA', label: 'Research and Innovation action', count: 0, ...rest },
      ],
      revision: 3,
      total: 5,
    });
  });

  it('are filtered by code and label, and paged after that', async () => {
    const codes = async (filter: string, limit?: number, offset?: number) => {
      const { entries, total } = await page(filter, limit, offset);
      return [entries.map(({ code }) => code), total];
    };
    expect(await codes('research INNOVATION')).toEqual([['HORIZON-RIA', 'RIA'], 2]);
    expect(await codes('horizon–ia')).toEqual([['HORIZON-IA'], 1]);
    expect(await codes('action', 2, 1)).toEqual([['HORIZON-RIA', 'HORIZON-CSA'], 4]);
    expect(await codes('action', 2, 4)).toEqual([[], 4]);
    expect(await codes('bicycles')).toEqual([[], 0]);
  });
});

describe('the datasets', () => {
  it('that are loaded come in the order they are loaded in', async () => {
    expect(await read('calls.loaded', {})).toEqual({
      datasets: [
        {
          dataset: 'calls',
          loaded_at: SAMPLE_LOADED_AT,
          revision: 1,
          rows: 6,
          source_etag: '"sample-list"',
          source_last_modified: null,
        },
        {
          dataset: 'call_details',
          loaded_at: SAMPLE_LOADED_AT,
          revision: 2,
          rows: 3,
          source_etag: null,
          source_last_modified: null,
        },
        {
          dataset: 'project_calls',
          loaded_at: SAMPLE_LOADED_AT,
          revision: 3,
          rows: 0,
          source_etag: null,
          source_last_modified: null,
        },
      ],
      revision: 3,
    });
  });

  it('are none before the first load, when nothing else has an answer', async () => {
    const reads = readsOver(tempMirror());
    expect(await reads('calls.loaded', {})).toEqual({ datasets: [], revision: 0 });
    const building = {
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: { reason: 'mirror_building' },
    };
    await expect(lookUp(['HORIZON-INV-2026-01-01'], reads)).rejects.toMatchObject(building);
    await expect(
      reads('calls.reference', {
        topic: 'action_types',
        today: SAMPLE_DAY,
        filter: null,
        limit: 1,
        offset: 0,
      }),
    ).rejects.toMatchObject(building);
  });
});
