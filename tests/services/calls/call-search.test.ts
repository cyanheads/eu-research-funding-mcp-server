/**
 * @fileoverview Tests for searching calls: which calls each filter lets through, the order and the
 * pages they come in, where a query matches, and what an answer without calls says.
 * @module tests/services/calls/call-search.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CallSearchArgs, CallSearchValue } from '@/services/calls/types.js';
import { brusselsDate } from '@/services/text/dates.js';
import { at, budgetAction, listedGrant, topicFile } from '../../fixtures/portal.js';
import { callsOf, type Read, useSampleReads } from '../../helpers/reads.js';
import { SAMPLE_DAY } from '../../helpers/sample-copy.js';

const { read } = useSampleReads();

// The calls of the sample copy, by what they are about. The last two are closed.
const BATTERIES = 'HORIZON-INV-2026-01-01';
const HYDROGEN = 'HORIZON-INV-2026-01-02';
const TRAINING = 'HORIZON-INV-2026-01-03';
const SCHOOLS = 'ERASMUS-INV-2026-TEAM';
const CELLS = 'HORIZON-INV-2021-01-01';
const RECYCLING = 'H2020-INV-2019-1';

/** What a caller who sets nothing asks for. */
const DEFAULTS: CallSearchArgs = {
  action_type: null,
  call: null,
  deadline_from: null,
  deadline_to: null,
  limit: 20,
  max_grant_eur: null,
  min_grant_eur: null,
  offset: 0,
  programmes: null,
  query: null,
  sort: 'deadline',
  statuses: ['open', 'upcoming'],
  today: SAMPLE_DAY,
};
const ANY_STATUS: CallSearchArgs['statuses'] = ['open', 'upcoming', 'closed'];

const search = (args: Partial<CallSearchArgs>, reads: Read = read): Promise<CallSearchValue> =>
  reads('calls.search', { ...DEFAULTS, ...args });

/** Codes of the calls in the order of the answer. */
const found = async (args: Partial<CallSearchArgs>, reads: Read = read): Promise<string[]> =>
  (await search(args, reads)).calls.map(({ topic }) => topic);

/** Where the query matches in each call of the answer. */
const matches = async (args: Partial<CallSearchArgs>, reads: Read = read) =>
  Object.fromEntries(
    (await search({ sort: 'relevance', ...args }, reads)).calls.map((call) => [
      call.topic,
      call.matched_in,
    ]),
  );

const invalid = (reason: string) => ({
  code: JsonRpcErrorCode.ValidationError,
  data: { reason },
});

afterEach(() => {
  vi.useRealTimers();
});

describe('a search without filters', () => {
  it('gives what is open or upcoming, with counts of all of it', async () => {
    expect(await search({ limit: 1 })).toEqual({
      applied: { action_types: null, programmes: null },
      calls: [
        {
          topic: SCHOOLS,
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
          min_grant_eur: null,
          max_grant_eur: null,
          summary: null,
          matched_in: [],
        },
      ],
      counts_by_programme: [
        { programme: 'HORIZON', name: 'Horizon Europe (HORIZON)', count: 3 },
        { programme: 'ERASMUS', name: 'Erasmus+ (ERASMUS+)', count: 1 },
      ],
      details_loaded: { loaded: 3, of: 4 },
      expired: 0,
      no_grant_size: 0,
      revision: 2,
      total: 4,
      zero_hits: null,
    });
  });

  it('gives what the detail of a call adds, and says that two calls share a budget', async () => {
    const { calls } = await search({ query: 'hydrogen' });
    expect(calls).toEqual([
      {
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
        budget_eur: 20_000_000,
        budget_shared: true,
        expected_grants: 5,
        min_grant_eur: 4_000_000,
        max_grant_eur: 4_000_000,
        summary: 'Scope: engines that burn hydrogen.',
        matched_in: ['title', 'tags', 'description'],
      },
    ]);
    const budgets = Object.fromEntries(
      (await search({})).calls.map((call) => [call.topic, [call.budget_eur, call.budget_shared]]),
    );
    expect(budgets).toEqual({
      [BATTERIES]: [10_000_000, false],
      [HYDROGEN]: [20_000_000, true],
      [TRAINING]: [20_000_000, true],
      [SCHOOLS]: [null, false],
    });
  });
});

describe('the status', () => {
  it.each([
    [['open'], [SCHOOLS, BATTERIES, HYDROGEN]],
    [['upcoming'], [TRAINING]],
    [['closed'], [RECYCLING, CELLS]],
    [
      ['closed', 'upcoming', 'open'],
      [SCHOOLS, BATTERIES, HYDROGEN, TRAINING, RECYCLING, CELLS],
    ],
  ] as const)('%j selects its calls', async (statuses, topics) => {
    const { calls, total } = await search({ statuses: [...statuses] });
    expect(calls.map(({ topic }) => topic)).toEqual(topics);
    expect(total).toBe(topics.length);
  });
});

describe('the order', () => {
  /** An open call with a title and other changes. */
  const call = (identifier: string, changes: Record<string, unknown> = {}) =>
    listedGrant({ identifier, title: 'Storage', tags: [], keywords: [], ...changes });

  it('by deadline puts the soonest coming one first, and calls without one last', async () => {
    const reads = await callsOf([
      call('A-NONE', { deadlineDatesLong: [] }),
      call('B-PAST', { deadlineDatesLong: [at('2026-01-01')] }),
      call('C-LATE', { deadlineDatesLong: [at('2026-12-01')] }),
      call('D-CUTOFFS', { deadlineDatesLong: [at('2026-01-02'), at('2026-08-01')] }),
      call('E-SOON', { deadlineDatesLong: [at('2026-07-01')] }),
    ]);
    expect(await found({ statuses: ANY_STATUS }, reads)).toEqual([
      'E-SOON',
      'D-CUTOFFS',
      'C-LATE',
      'A-NONE',
      'B-PAST',
    ]);
  });

  it('by newest puts the last opening first, and calls without one last', async () => {
    const reads = await callsOf([
      call('A-NONE', { plannedOpeningDateLong: null }),
      call('B-OLD', { plannedOpeningDateLong: at('2025-01-01') }),
      call('C-NEW', { plannedOpeningDateLong: at('2026-05-01') }),
      call('D-NEW', { plannedOpeningDateLong: at('2026-05-01') }),
    ]);
    expect(await found({ sort: 'newest' }, reads)).toEqual(['C-NEW', 'D-NEW', 'B-OLD', 'A-NONE']);
    expect(await found({ sort: 'newest', statuses: ANY_STATUS })).toEqual([
      TRAINING,
      SCHOOLS,
      BATTERIES,
      HYDROGEN,
      CELLS,
      RECYCLING,
    ]);
  });

  it('by relevance without a query is the order by deadline', async () => {
    const byDeadline = [SCHOOLS, BATTERIES, HYDROGEN, TRAINING];
    expect(await found({ sort: 'relevance' })).toEqual(byDeadline);
    expect(await found({ sort: 'deadline' })).toEqual(byDeadline);
  });

  it('by relevance puts the call first that says more, and the sooner of two that say the same', async () => {
    const reads = await callsOf([
      call('A-TAGGED', { title: 'Something else', tags: ['Wind'] }),
      call('B-LATER', { title: 'Wind', deadlineDatesLong: [at('2026-12-01')] }),
      call('C-SOONER', { title: 'Wind', deadlineDatesLong: [at('2026-08-01')] }),
      call('D-BOTH', { title: 'Wind', tags: ['Wind'], callTitle: 'Wind' }),
      call('E-NONE'),
    ]);
    // Without a title that is the query, since that would decide it.
    const query = 'wind OR sun';
    expect(await found({ query, sort: 'relevance' }, reads)).toEqual([
      'D-BOTH',
      'C-SOONER',
      'B-LATER',
      'A-TAGGED',
    ]);
    expect(await found({ query, sort: 'newest' }, reads)).toEqual([
      'A-TAGGED',
      'B-LATER',
      'C-SOONER',
      'D-BOTH',
    ]);
  });

  it('puts the topic with the code first, then the title, then the call with the code, then the rest', async () => {
    const reads = await callsOf([
      call('A-MENTIONS', {
        title: 'Wind 2026 and wind 2026',
        tags: ['Wind 2026'],
        callTitle: 'Wind 2026',
      }),
      // Its texts say more of the words than the title below, which still comes first.
      call('B-IN-CALL', {
        title: 'Wind 2026 plans',
        tags: ['Wind 2026'],
        callTitle: 'Wind 2026',
        callIdentifier: 'WIND-2026',
      }),
      call('C-TITLED', { title: 'Wind 2026' }),
      call('WIND-2026', { title: 'Something else', callIdentifier: 'OTHER' }),
    ]);
    const query = 'wind-2026';
    expect(await matches({ query }, reads)).toEqual({
      'WIND-2026': ['call'],
      'C-TITLED': ['title'],
      'B-IN-CALL': ['title', 'call', 'tags'],
      'A-MENTIONS': ['title', 'call', 'tags'],
    });
    expect(await found({ query, sort: 'relevance' }, reads)).toEqual([
      'WIND-2026',
      'C-TITLED',
      'B-IN-CALL',
      'A-MENTIONS',
    ]);
  });
});

describe('the pages', () => {
  const CODES = Array.from(
    { length: 13 },
    (_, index) => `HORIZON-INV-2026-09-${String(index + 1).padStart(2, '0')}`,
  );
  /** Every third code, then those after them, so that no order of the source is that of the codes. */
  const shuffled = [0, 1, 2].flatMap((first) => CODES.filter((_, index) => index % 3 === first));

  it.each(['deadline', 'newest', 'relevance'] as const)(
    'by %s show every one of calls that are level once',
    async (sort) => {
      const reads = await callsOf(shuffled.map((identifier) => listedGrant({ identifier })));
      const pages = await Promise.all(
        [0, 5, 10].map((offset) => found({ query: 'grids', sort, limit: 5, offset }, reads)),
      );
      expect(pages.map((page) => page.length)).toEqual([5, 5, 3]);
      expect(pages.flat()).toEqual(CODES);
    },
  );

  it.each([
    ['at the last one', 3, 1, [TRAINING]],
    ['with a limit above what is left', 2, 200, [HYDROGEN, TRAINING]],
    ['at the end', 4, 20, []],
    ['past the end', 5000, 20, []],
  ])('start %s', async (_, offset, limit, topics) => {
    const { calls, counts_by_programme, total, zero_hits } = await search({ offset, limit });
    expect(calls.map(({ topic }) => topic)).toEqual(topics);
    expect(total).toBe(4);
    expect(counts_by_programme.map(({ count }) => count)).toEqual([3, 1]);
    expect(zero_hits).toBeNull();
  });
});

describe('the deadline filter', () => {
  it.each([
    ['both ends on the day', '2026-09-15', '2026-09-15', [BATTERIES]],
    ['a start on the day', '2026-11-10', null, [HYDROGEN, TRAINING]],
    ['a start after the day', '2026-11-11', null, [TRAINING]],
    ['an end on the day', null, '2026-07-01', [SCHOOLS]],
    ['an end before every day', null, '2026-06-30', []],
    ['a day between two cut-offs', '2026-04-01', '2026-06-30', []],
  ])('counts coming days only for an open call, with %s', async (_, from, to, topics) => {
    expect(await found({ deadline_from: from, deadline_to: to })).toEqual(topics);
  });

  it('leaves out an open call whose only day in the range has passed', async () => {
    const march = { deadline_from: '2026-03-01', deadline_to: '2026-03-31' };
    expect(await found({ ...march, statuses: ANY_STATUS })).toEqual([]);
    expect(await found({ ...march, today: '2026-03-10' })).toEqual([HYDROGEN]);
    expect(await found({ ...march, today: '2026-03-11' })).toEqual([]);
  });

  it('counts every day of a closed call', async () => {
    const closed = (from: string, to: string) =>
      found({ deadline_from: from, deadline_to: to, statuses: ['closed'] });
    expect(await closed('2019-02-01', '2019-02-01')).toEqual([RECYCLING]);
    expect(await closed('2020-01-01', '2021-12-31')).toEqual([RECYCLING, CELLS]);
    expect(await closed('2020-02-02', '2021-10-18')).toEqual([]);
  });
});

describe('today', () => {
  /** The call with a deadline on a day, as a caller at a moment sees it. */
  async function seenAt(moment: string, topic: string, day: string) {
    vi.useFakeTimers({ now: new Date(moment), toFake: ['Date'] });
    const today = brusselsDate();
    const { calls } = await search({ call: topic, statuses: ANY_STATUS, today });
    const inRange = await found({ call: topic, today, deadline_from: day, deadline_to: day });
    return { next_deadline: calls[0]?.next_deadline, isInRange: inRange.length === 1 };
  }

  it.each([
    ['summer', BATTERIES, '2026-09-15', '2026-09-15T21:59:00Z', '2026-09-15T22:01:00Z'],
    ['winter', TRAINING, '2027-02-02', '2027-02-02T22:59:00Z', '2027-02-02T23:01:00Z'],
  ])('ends at midnight in Brussels, in %s', async (_, topic, day, before, after) => {
    expect(await seenAt(before, topic, day)).toEqual({ next_deadline: day, isInRange: true });
    expect(await seenAt(after, topic, day)).toEqual({ next_deadline: null, isInRange: false });
  });

  it('moves a call with several cut-offs on to the next', async () => {
    const next = async (today: string) =>
      (await search({ call: HYDROGEN, today })).calls[0]?.next_deadline;
    expect(await next('2026-03-10')).toBe('2026-03-10');
    expect(await next('2026-03-11')).toBe('2026-11-10');
  });
});

describe('a call whose every deadline is past, though the portal does not list it as closed', () => {
  const reads = () =>
    callsOf([
      listedGrant({ identifier: 'PAST', deadlineDatesLong: [at('2025-10-01'), at('2026-06-14')] }),
      listedGrant({
        identifier: 'PAST-UPCOMING',
        status: { id: 31094501, abbreviation: 'Forthcoming', description: 'Forthcoming' },
        deadlineDatesLong: [at('2026-01-31')],
      }),
      listedGrant({ identifier: 'TODAY', deadlineDatesLong: [at('2026-06-15')] }),
      listedGrant({
        identifier: 'ONE-LEFT',
        deadlineDatesLong: [at('2026-01-31'), at('2026-12-01')],
      }),
      listedGrant({ identifier: 'UNKNOWN', deadlineDatesLong: [] }),
      listedGrant({
        identifier: 'CLOSED',
        status: { id: 31094503, abbreviation: 'Closed', description: 'Closed' },
        deadlineDatesLong: [at('2025-10-01')],
      }),
    ]);

  it('is left out and counted, unless closed calls are searched too', async () => {
    const read = await reads();
    const topicsOf = async (args: Partial<CallSearchArgs>) => {
      const { calls, counts_by_programme, expired, total } = await search(args, read);
      expect(total).toBe(calls.length);
      expect(counts_by_programme.reduce((sum, { count }) => sum + count, 0)).toBe(total);
      return { expired, topics: calls.map(({ topic }) => topic) };
    };
    expect(await topicsOf({})).toEqual({ expired: 2, topics: ['TODAY', 'ONE-LEFT', 'UNKNOWN'] });
    expect(await topicsOf({ statuses: ['upcoming'] })).toEqual({ expired: 1, topics: [] });
    expect(await topicsOf({ call: 'PAST' })).toEqual({ expired: 2, topics: [] });
    expect(await topicsOf({ statuses: ['closed'] })).toEqual({
      expired: 0,
      topics: ['CLOSED', 'PAST', 'PAST-UPCOMING'],
    });
    expect(await topicsOf({ statuses: ['closed', 'open'] })).toEqual({
      expired: 0,
      topics: ['TODAY', 'ONE-LEFT', 'CLOSED', 'PAST', 'PAST-UPCOMING', 'UNKNOWN'],
    });
    expect(await topicsOf({ statuses: ANY_STATUS })).toEqual({
      expired: 0,
      topics: ['TODAY', 'ONE-LEFT', 'CLOSED', 'PAST', 'PAST-UPCOMING', 'UNKNOWN'],
    });
  });

  it('keeps the status that the portal gives it, without a deadline to come', async () => {
    const { calls } = await search({ call: 'PAST', statuses: ['closed'] }, await reads());
    expect(calls.map(({ next_deadline, status }) => [status, next_deadline])).toEqual([
      ['open', null],
      ['upcoming', null],
    ]);
  });

  it('is found by a deadline that has passed, as a closed call is', async () => {
    const read = await reads();
    const january = { deadline_from: '2026-01-01', deadline_to: '2026-01-31' };
    expect(await found({ ...january, statuses: ['closed'] }, read)).toEqual(['PAST-UPCOMING']);
    expect(await found({ ...january, statuses: ANY_STATUS }, read)).toEqual(['PAST-UPCOMING']);
    expect(await search(january, read)).toMatchObject({ expired: 1, total: 0 });
  });

  it('is counted either as left out or among the closed calls, never as both', async () => {
    const read = await reads();
    const counts = async (statuses: CallSearchArgs['statuses']) => {
      const { expired, zero_hits } = await search({ statuses, deadline_to: '2026-06-14' }, read);
      return [expired, zero_hits?.closed_matches];
    };
    expect(await counts(['open', 'upcoming'])).toEqual([2, 1]);
    expect(await counts(['upcoming'])).toEqual([1, 2]);
  });
});

describe('the grant size filter', () => {
  /** Calls that state from 2 to 3 million, only a least, only a most, or no size. */
  function sizedCalls(): Promise<Read> {
    const sizes = {
      BOTH: { minContribution: 2_000_000, maxContribution: 3_000_000 },
      LEAST: { minContribution: 2_000_000, maxContribution: 0 },
      MOST: { minContribution: 0, maxContribution: 3_000_000 },
      NONE: { minContribution: 0, maxContribution: 0 },
    };
    const detail = (identifier: string, size: Record<string, number>) => ({
      file: topicFile({
        identifier,
        budget: { 1: [budgetAction(`${identifier} - HORIZON-RIA Actions`, size)] },
      }),
    });
    return callsOf(
      Object.keys(sizes).map((identifier) => listedGrant({ identifier })),
      Object.fromEntries(
        Object.entries(sizes).map(([topic, size]) => [topic, detail(topic, size)]),
      ),
    );
  }

  it.each([
    ['at least less than all', 1_000_000, null, ['BOTH', 'LEAST', 'MOST']],
    ['at least the most that is stated', 3_000_000, null, ['BOTH', 'LEAST', 'MOST']],
    ['at least more than that', 3_000_001, null, ['LEAST']],
    ['at most the least that is stated', null, 2_000_000, ['BOTH', 'LEAST', 'MOST']],
    ['at most less than that', null, 1_999_999, ['MOST']],
    ['within the range', 2_400_000, 2_600_000, ['BOTH', 'LEAST', 'MOST']],
    ['around the range', 0, 90_000_000, ['BOTH', 'LEAST', 'MOST']],
    ['above the range', 4_000_000, 5_000_000, ['LEAST']],
    ['below the range', 500_000, 1_000_000, ['MOST']],
  ])('of %s keeps the calls whose range overlaps', async (_, min, max, topics) => {
    const reads = await sizedCalls();
    const { calls, no_grant_size } = await search(
      { min_grant_eur: min, max_grant_eur: max },
      reads,
    );
    expect(calls.map(({ topic }) => topic)).toEqual(topics);
    expect(no_grant_size).toBe(1);
  });

  it('gives an end that is not stated as null', async () => {
    const { calls } = await search({}, await sizedCalls());
    expect(calls.map((call) => [call.topic, call.min_grant_eur, call.max_grant_eur])).toEqual([
      ['BOTH', 2_000_000, 3_000_000],
      ['LEAST', 2_000_000, null],
      ['MOST', null, 3_000_000],
      ['NONE', null, null],
    ]);
  });

  it('counts the calls without a size that every other filter lets through', async () => {
    const without = async (args: Partial<CallSearchArgs>) =>
      (await search({ min_grant_eur: 1, ...args })).no_grant_size;
    expect(await without({})).toBe(1);
    expect(await without({ statuses: ANY_STATUS })).toBe(3);
    expect(await without({ programmes: ['HORIZON'] })).toBe(0);
    expect(await without({ statuses: ['closed'], query: 'cells' })).toBe(1);
  });
});

describe('the call filter', () => {
  it.each([
    ['a topic code', BATTERIES, [BATTERIES]],
    ['a call code', 'HORIZON-INV-2026-01', [BATTERIES, HYDROGEN, TRAINING]],
    ['the start of a code', 'H', [BATTERIES, HYDROGEN, TRAINING, RECYCLING, CELLS]],
    ['another letter case', 'horizon-inv-2026-01-02', [HYDROGEN]],
    ['the dashes and quotes of a document', ' “HORIZON–INV–2026–01–02” ', [HYDROGEN]],
    ['the middle of a code', 'INV-2026', []],
    ['a longer code than there is', `${BATTERIES}-X`, []],
    ['a wildcard', 'HORIZON%', []],
    ['a wildcard for one character', 'HORIZON_INV', []],
    ['nothing but quotes', '“”', []],
  ])('takes %s', async (_, call, topics) => {
    expect(await found({ call, statuses: ANY_STATUS })).toEqual(topics);
  });
});

describe('a query', () => {
  it.each([
    ['a word of titles, tags, and descriptions', 'batteries', ['title', 'tags', 'description']],
    ['another ending of it', 'battery', ['title', 'tags', 'description']],
    ['a word of a keyword', 'storage', ['tags']],
    ['a word of the description', 'thirty', ['description']],
    ['two words that one field holds', 'batteries years', ['description']],
    ['two words that no field holds together', 'grids years', ['title', 'description']],
    ['a phrase', '“batteries for grids”', ['title']],
    ['a phrase that only one of two fields holds', '"energy storage"', ['tags']],
    ['words joined by an en dash', 'batteries–for–grids', ['title']],
    ['an alternative that matches', 'thirty OR hydrogen', ['description']],
    ['an exclusion that does not apply', 'thirty NOT hydrogen', ['description']],
  ])('finds %s, and says where', async (_, query, fields) => {
    const where = await matches({ query });
    expect(where[BATTERIES]).toEqual(fields);
  });

  it('finds the calls under a call title, and those alone', async () => {
    expect(await matches({ query: 'energy' })).toEqual({
      [BATTERIES]: ['call', 'tags'],
      [HYDROGEN]: ['call'],
      [TRAINING]: ['call'],
    });
  });

  it('searches closed calls by what the list says of them', async () => {
    expect(await found({ query: 'batteries', sort: 'relevance', statuses: ANY_STATUS })).toEqual([
      BATTERIES,
      CELLS,
    ]);
  });

  it.each([
    ['as published', HYDROGEN],
    ['in lower case', 'horizon-inv-2026-01-02'],
    ['with the dashes and quotes of a document', '“HORIZON–INV–2026–01–02”'],
  ])('that is a topic code %s finds the topic', async (_, query) => {
    expect(await matches({ query })).toEqual({ [HYDROGEN]: ['call'] });
  });

  it('that is a call code finds its topics, soonest deadline first', async () => {
    const query = 'horizon-inv-2026-01';
    expect(await matches({ query })).toEqual({
      [BATTERIES]: ['call'],
      [HYDROGEN]: ['call'],
      [TRAINING]: ['call'],
    });
    expect(await found({ query, sort: 'relevance' })).toEqual([BATTERIES, HYDROGEN, TRAINING]);
  });

  describe('that is a title', () => {
    const titled = (titles: Readonly<Record<string, string>>) =>
      callsOf(
        Object.entries(titles).map(([identifier, title]) =>
          listedGrant({ identifier, title, tags: [], keywords: [] }),
        ),
      );

    it.each([
      ['as published', 'Économies d’énergie – l’hydrogène', ['B', 'A']],
      ['with straight quotes and a hyphen', "Économies d'énergie - l'hydrogène", ['B', 'A']],
      ['without accents', 'economies d’energie – l’hydrogene', ['B', 'A']],
      [
        'with accents as separate marks',
        'Économies d’énergie – l’hydrogène'.normalize('NFD'),
        ['B', 'A'],
      ],
      ['between quotation marks', '« Économies d’énergie – l’hydrogène »', ['B']],
      ['on two lines', 'Économies d’énergie –\nl’hydrogène', ['B', 'A']],
    ])('%s finds that call first', async (_, query, topics) => {
      const reads = await titled({
        A: 'L’hydrogène et l’hydrogène : économies d’énergie, encore des économies d’énergie',
        B: 'Économies d’énergie – l’hydrogène',
        C: 'L’hydrogène',
      });
      expect(await found({ query, sort: 'relevance' }, reads)).toEqual(topics);
    });

    it.each([
      ['OR', 'Quality schemes OR merits of invented products'],
      ['NOT', 'Cells that do NOT burn'],
      ['AND', 'Cells AND ships'],
      ['NOT and OR', 'Cells that do NOT burn OR melt'],
      ['an operator in front', 'OR else: invented products'],
      ['parentheses around an operator', 'Cells (NOT batteries) for ships (IA)'],
    ])('with %s as a word finds that call first', async (_, title) => {
      const reads = await titled({
        A: 'Merits of invented products, and products that melt',
        B: 'Cells for ships that do (IA)',
        C: title,
      });
      const [first] = (await search({ query: title, sort: 'relevance' }, reads)).calls;
      expect(first).toMatchObject({ topic: 'C', matched_in: ['title'] });
    });

    it('of one word finds it with 500 characters, and is refused with 501', async () => {
      const word = 'w'.repeat(500);
      const reads = await titled({ LONG: word, OTHER: 'w' });
      expect(await found({ query: word }, reads)).toEqual(['LONG']);
      expect(await found({ query: ` ${word} ` }, reads)).toEqual(['LONG']);
      await expect(search({ query: `${word}w` }, reads)).rejects.toMatchObject(
        invalid('query_too_long'),
      );
    });
  });

  it.each([
    ['', 'empty_query'],
    [' ?! ', 'empty_query'],
    ['NOT batteries', 'empty_query'],
    [Array.from({ length: 33 }, (_, index) => `w${index}`).join(' '), 'query_too_long'],
  ])('is refused when it is %j', async (query, reason) => {
    await expect(search({ query })).rejects.toMatchObject(invalid(reason));
  });

  it('takes 32 words, and any mark of the search engine as text', async () => {
    const words = Array.from({ length: 32 }, (_, index) => `w${index}`).join(' ');
    expect(await found({ query: words })).toEqual([]);
    expect(await found({ query: 'title:batteries*' })).toEqual([]);
    expect(await found({ query: '^batteries' })).toEqual([BATTERIES]);
  });
});

describe('an answer without calls', () => {
  /** What to change about a search that finds nothing. */
  async function advice(args: Partial<CallSearchArgs>) {
    const { calls, counts_by_programme, total, zero_hits } = await search(args);
    expect({ calls, counts_by_programme, total }).toEqual({
      calls: [],
      counts_by_programme: [],
      total: 0,
    });
    return zero_hits;
  }
  const june2027 = { deadline_from: '2027-06-01' };

  it.each([
    ['grant size', { query: 'batteries', min_grant_eur: 5_000_000 }, 'grant_size'],
    [
      'grant size before action type',
      { action_type: 'CSA', programmes: ['HORIZON'], min_grant_eur: 2_000_000 },
      'grant_size',
    ],
    ['action type', { query: 'batteries', action_type: 'CSA' }, 'action_type'],
    [
      'action type before programme',
      { programmes: ['ERASMUS'], action_type: 'CSA' },
      'action_type',
    ],
    ['deadline', { query: 'batteries', ...june2027 }, 'deadline'],
    [
      'deadline before programme',
      { programmes: ['ERASMUS'], deadline_from: '2026-11-01' },
      'deadline',
    ],
    ['programme', { query: 'hydrogen', programmes: ['ERASMUS'] }, 'programmes'],
    [
      'the one filter of several that is in the way',
      { action_type: 'IA', max_grant_eur: 9_000_000, programmes: ['ERASMUS'] },
      'programmes',
    ],
    [
      'nothing when two are in the way',
      { programmes: ['ERASMUS'], ...june2027, query: 'hydrogen' },
      null,
    ],
    ['nothing when the query is', { query: 'bicycles', programmes: ['HORIZON'] }, null],
    ['nothing when the code is', { call: 'LIFE', programmes: ['HORIZON'] }, null],
  ] satisfies [string, Partial<CallSearchArgs>, string | null][])(
    'names %s',
    async (_, args, relax) => {
      expect(await advice(args)).toEqual({ closed_matches: 0, relax });
    },
  );

  it('counts the closed calls that every other filter lets through', async () => {
    expect(await advice({ query: 'recycling' })).toEqual({ closed_matches: 1, relax: null });
    expect(await advice({ programmes: ['H2020'] })).toEqual({
      closed_matches: 1,
      relax: 'programmes',
    });
    expect(await advice({ deadline_from: '2019-01-01', deadline_to: '2021-12-31' })).toEqual({
      closed_matches: 2,
      relax: 'deadline',
    });
  });

  it('counts no closed calls when they were searched', async () => {
    expect(await advice({ query: 'bicycles', statuses: ANY_STATUS })).toEqual({
      closed_matches: 0,
      relax: null,
    });
  });
});
