/**
 * @fileoverview Tests for the lists of codes and the state of the local copy, on both surfaces.
 * @module tests/mcp-server/tools/definitions/list-reference.tool.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import { listReference } from '@/mcp-server/tools/definitions/list-reference.tool.js';
import { DATASETS } from '@/services/mirror/programmes.js';
import type { DatasetId } from '@/services/mirror/types.js';
import { until } from '../../../helpers/fake-builds.js';
import { stateOf } from '../../../helpers/mirror.js';
import { type ToolServer, useToolServers } from '../../../helpers/tool-server.js';
import { unsaid } from '../../../helpers/unsaid.js';

const servers = useToolServers();

type Topic = Parameters<typeof listReference.handler>[0]['topic'];

const CORDIS_TOPICS = [
  'programmes',
  'programme_parts',
  'calls_and_topics',
  'funding_schemes',
  'fields_of_science',
] as const;
const STATIC_TOPICS = [
  'roles',
  'activity_types',
  'countries',
  'money_fields',
  'identifiers',
  'sources',
] as const;

/** Project datasets in the order they load. */
const PROJECTS: DatasetId[] = [
  'projects:HORIZON',
  'projects:H2020',
  'projects:FP7',
  'projects:FP6',
  'projects:FP5',
  'projects:FP4',
  'projects:FP3',
  'projects:FP2',
  'projects:FP1',
];
const PROJECTS_AS_OF = Object.fromEntries(PROJECTS.map((dataset) => [dataset, '2026-06-04']));

const row = (code: string, label: string, count: number | null, rest = {}) => ({
  code,
  label,
  count,
  meaning: null,
  parent: null,
  status: null,
  ...rest,
});

/** Codes of a topic with their counts, in order. */
async function counts(server: ToolServer, topic: Topic, filter?: string) {
  const { data } = await server.answer(listReference, { topic, ...(filter && { filter }) });
  return data.entries.map(({ code, count }) => [code, count]);
}

describe('codes of funded projects', () => {
  it('come with a label and a count on both surfaces', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(listReference, { topic: 'programmes', limit: 3 });
    expect(data).toEqual({
      total: 9,
      offset: 0,
      next_offset: 3,
      entries: [
        row('FP1', 'First Framework Programme', 1),
        row('FP2', 'Second Framework Programme', 2),
        row('FP3', 'Third Framework Programme', 1),
      ],
      notice: 'Counts are projects.',
      source: ['cordis_mirror'],
      applied_filters: { topic: 'programmes' },
      mirror_as_of: PROJECTS_AS_OF,
    });
    expect(text.replace(/\n{3,}/g, '\n\n')).toBe(`\
**9 entries.** Shown: 1 to 3, from offset 0. Next page: offset 3.

- **FP1**: First Framework Programme; count 1
- **FP2**: Second Framework Programme; count 2
- **FP3**: Third Framework Programme; count 1

> Counts are projects.

**Source:** cordis_mirror
**Filters applied:**
- topic: programmes

**Data as of:** ${PROJECTS.map((dataset) => `${dataset} 2026-06-04`).join(', ')}`);
  });

  it('count parts of programmes and fields of science with all below them', async () => {
    const server = await servers.start();
    const parts = await server.answer(listReference, {
      topic: 'programme_parts',
      filter: ' horizon.2.5 ',
    });
    expect(parts.data).toMatchObject({
      total: 2,
      entries: [
        row('HORIZON.2.5', 'Climate, Energy and Mobility', 2),
        row('HORIZON.2.5.1', 'Climate science and solutions', 1, { parent: 'HORIZON.2.5' }),
      ],
      applied_filters: { topic: 'programme_parts', filter: 'horizon.2.5' },
      notice:
        'Counts are projects, with those of every lower part, so counts of different levels do not add up.',
    });
    expect(parts.text).toContain(
      '- **HORIZON.2.5.1**: Climate science and solutions; count 1; under HORIZON.2.5\n',
    );
    const fields = await server.answer(listReference, { topic: 'fields_of_science' });
    expect(fields.data.entries.map(({ code, count, label }) => [code, label, count])).toEqual([
      ['/23', 'natural sciences', 3],
      ['/23/53', 'chemical sciences', 3],
      ['/23/53/373', 'electrochemistry', 3],
      ['/25', 'engineering and technology', 1],
      ['/25/67', 'environmental engineering', 1],
      ['/25/67/429', 'recycling', 1],
    ]);
  });

  it('are calls, topics, and funding schemes with the projects under each', async () => {
    const server = await servers.start();
    expect(await counts(server, 'funding_schemes')).toEqual([
      ['CP', 1],
      ['HORIZON-EIC', 1],
      ['HORIZON-RIA', 1],
      ['JTI-CS', 1],
      ['RIA', 1],
      ['SME-1', 1],
    ]);
    // Most projects first, and FP2 reuses the code 1.1 for topics of its own.
    expect(await counts(server, 'calls_and_topics', '1.1')).toEqual([['1.1', 2]]);
    const { data } = await server.answer(listReference, { topic: 'calls_and_topics' });
    expect(data.total).toBe(11);
    expect(data.notice).toBe(
      'Counts are projects funded under each code. For calls to apply to use euresearch_search_calls.',
    );
  });

  it('come from the programmes that are loaded, with the others named and asked for', async () => {
    const server = await servers.start({ loaded: ['projects:H2020', 'projects:FP7'] });
    const { data, text } = await server.answer(listReference, { topic: 'programmes' });
    expect(data.entries.map(({ code, count }) => [code, count])).toEqual([
      ['FP1', null],
      ['FP2', null],
      ['FP3', null],
      ['FP4', null],
      ['FP5', null],
      ['FP6', null],
      ['FP7', 2],
      ['H2020', 2],
      ['HORIZON', null],
    ]);
    expect(data.mirror_as_of).toEqual({
      'projects:H2020': '2026-06-04',
      'projects:FP7': '2026-06-04',
    });
    const missing =
      /^(.+) are not loaded yet, and results and totals do not include them\. The state of each is in euresearch_list_reference with topic coverage\. Counts are projects\.$/;
    const [, named = ''] = missing.exec(data.notice ?? '') ?? [];
    expect(named.split(/, (?:and )?/).sort()).toEqual([
      'FP1',
      'FP2',
      'FP3',
      'FP4',
      'FP5',
      'FP6',
      'HORIZON',
    ]);
    expect(text).toContain('- **HORIZON**: Horizon Europe\n');
    expect(text).toContain(`> ${named} are not loaded yet`);
    await until(async () => (await stateOf(server.paths, 'projects:FP1'))?.state === 'queued');
  });
});

describe('types of action', () => {
  it.each([
    ['2026-07-01T21:59:59Z', 1],
    ['2026-07-01T22:00:00Z', 0],
  ] as const)('counts a deadline through its Brussels day at %s', async (now, count) => {
    const server = await servers.start({ now, loaded: ['calls'] });
    const { data, text } = await server.answer(listReference, { topic: 'action_types' });
    expect(data.entries.find(({ code }) => code === 'ERASMUS-LS')?.count).toBe(count);
    expect(data.entries.find(({ code }) => code === 'HORIZON-IA')?.count).toBe(1);
    expect(text).toContain(`**ERASMUS-LS**: ERASMUS Lump Sum Grants; count ${count}`);
  });

  it('count the calls that are open now', async () => {
    const server = await servers.start({ loaded: ['calls'] });
    const { data, text } = await server.answer(listReference, { topic: 'action_types' });
    expect(data).toMatchObject({
      total: 5,
      entries: [
        row('ERASMUS-LS', 'ERASMUS Lump Sum Grants', 1),
        row('HORIZON-IA', 'HORIZON Innovation Actions', 1),
        row('HORIZON-RIA', 'HORIZON Research and Innovation Actions', 1),
        row('HORIZON-CSA', 'HORIZON Coordination and Support Actions', 0),
        row('RIA', 'Research and Innovation action', 0),
      ],
      source: ['portal'],
      mirror_as_of: { calls: '2026-06-15' },
      notice: 'Counts are calls open now, so a code that only upcoming or closed calls use has 0.',
    });
    expect(text).toContain('- **RIA**: Research and Innovation action; count 0');
    expect(await stateOf(server.paths, 'projects:HORIZON')).toBeUndefined();
  });
});

describe('every topic', () => {
  it.each([...CORDIS_TOPICS, 'action_types', ...STATIC_TOPICS, 'coverage'] as const)(
    '%s says the same on both surfaces',
    async (topic) => {
      const server = await servers.start();
      const { data, text } = await server.answer(listReference, { topic, limit: 500 });
      expect(data.total).toBe(data.entries.length);
      expect(data.total).toBeGreaterThan(4);
      expect(new Set(data.entries.map(({ code }) => code)).size).toBe(data.total);
      expect(data.applied_filters).toEqual({ topic });
      expect(unsaid(data, text)).toEqual([]);
      expect(text.match(/^- \*\*/gm)).toHaveLength(data.total);
      expect(text).not.toMatch(/\*\*: \.|undefined|NaN/);
      expect(server.requests()).toEqual([]);
    },
  );
});

describe('fixed lists', () => {
  it.each([
    ['identifiers', 'topic', ['topic for an exact match', 'call for a prefix']],
    ['identifiers', 'orcid', ['Only outputs', 'author_orcid', 'pending']],
    [
      'money_fields',
      'grant',
      ['most the EU committed', 'ecMaxContribution', 'euContributionAmount'],
    ],
    ['money_fields', 'budget_eur', ['budget_shared', 'whole call']],
    [
      'sources',
      'cordis_live',
      ['editorial articles', 'publications', 'intellectual property', 'ten minutes'],
    ],
  ] as const)('explains %s for %s on both surfaces', async (topic, filter, facts) => {
    const server = await servers.start({ loaded: [] });
    const { data, text } = await server.answer(listReference, { topic, filter });
    const meaning = data.entries.find(({ code }) => code === filter)?.meaning;
    for (const fact of facts) {
      expect(meaning).toContain(fact);
      expect(text).toContain(fact);
    }
  });

  it.each(STATIC_TOPICS)('%s need no local copy', async (topic) => {
    const server = await servers.start({ loaded: [], unusable: true });
    const { data } = await server.answer(listReference, { topic });
    expect(data.source).toEqual(['static']);
    expect(data.mirror_as_of).toEqual({});
    expect(data).not.toHaveProperty('notice');
    expect(data.entries.every(({ count, status }) => count === null && status === null)).toBe(true);
  });

  it('ask for nothing to be loaded', async () => {
    const server = await servers.start({ loaded: [] });
    await server.answer(listReference, { topic: 'roles' });
    await server.answer(listReference, { topic: 'coverage' });
    const states = await Promise.all(DATASETS.map(({ id }) => stateOf(server.paths, id)));
    expect(states.filter(Boolean)).toEqual([]);
  });
});

describe('filter', () => {
  it.each<[Topic, string, string[]]>([
    ['countries', 'Greece', ['EL']],
    ['countries', 'Ελλάδα', ['EL']],
    ['countries', 'cote d\u2019ivoire', ['CI']],
    ['countries', "Co\u0302te d'Ivoire", ['CI']],
    ['countries', 'GB', ['UK']],
    ['countries', 'grc', ['EL']],
    ['countries', 'Deutschland', ['DE']],
    ['countries', '??? Greece', ['EL']],
    ['fields_of_science', 'ELECTRO', ['/23/53/373']],
    ['fields_of_science', '\u201crecycling\u201d', ['/25/67/429']],
    ['funding_schemes', 'horizon\u2013ria', ['HORIZON-RIA']],
    ['action_types', 'innovation  research', ['HORIZON-RIA', 'RIA']],
    ['coverage', 'reports 2020', ['reports:H2020']],
  ])('of %s takes %j', async (topic, filter, codes) => {
    const server = await servers.start();
    const { data } = await server.answer(listReference, { topic, filter });
    expect(data.entries.map(({ code }) => code)).toEqual(codes);
  });

  it('keeps non-Latin letters, digits, codes, and mixed punctuation + words valid', async () => {
    const server = await servers.start();
    const accented = await server.answer(listReference, { topic: 'countries', filter: 'é' });
    expect(accented.data.total).toBe(124);
    expect(accented.data.applied_filters).toEqual({ topic: 'countries', filter: 'é' });

    for (const filter of ['μ', '2027', '999', 'CL5-2027', 'culture & society', '??? foo']) {
      const { data } = await server.answer(listReference, { topic: 'countries', filter });
      expect(data.total).toBe(0);
      expect(data.entries).toEqual([]);
      expect(data.applied_filters).toEqual({ topic: 'countries', filter });
      expect(data.notice).toContain('Nothing passes the filter.');
    }
  });

  it('that nothing passes says what to do', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(listReference, {
      topic: 'programme_parts',
      filter: 'zeppelin',
    });
    const notice =
      'Nothing passes the filter. Every word of it has to be in the code or the label, so send one distinctive word, or leave filter out to list the topic.';
    expect(data).toMatchObject({ total: 0, entries: [], notice });
    expect(text).toMatch(/^\*\*0 entries\.\*\* None shown at offset 0\.\n/);
    expect(text).toContain(notice);
  });

  it.each(['', '  '])('is unset when blank: %j', async (filter) => {
    const server = await servers.start();
    for (const topic of ['roles', 'programmes', 'coverage'] as const) {
      const blank = await server.answer(listReference, { topic, filter });
      expect(blank).toEqual(await server.answer(listReference, { topic }));
      expect(blank.data.applied_filters).toEqual({ topic });
    }
  });

  it.each(['???', '---', '.*', '()[]', '&', '  ---  ', '\u201c\u2013\u2019'])(
    'refuses punctuation-only filter %j with empty_query',
    async (filter) => {
      const server = await servers.start();
      const failure = await server.failure(listReference, { topic: 'countries', filter });
      expect(failure).toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        reason: 'empty_query',
        data: { retryable: false },
        hint: 'Send at least one word in filter, or leave filter out to list the topic.',
        text: expect.stringContaining('filter has no letters or digits.'),
      });
      expect(failure.text).toContain(
        'Send at least one word in filter, or leave filter out to list the topic.',
      );
    },
  );

  it.each([...CORDIS_TOPICS, 'action_types', ...STATIC_TOPICS, 'coverage'] as const)(
    'refuses punctuation-only filter on %s before touching the mirror',
    async (topic) => {
      const server = await servers.start({ loaded: [] });
      const failure = await server.failure(listReference, { topic, filter: '???' });
      expect(failure).toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        reason: 'empty_query',
        data: { retryable: false },
      });
      const states = await Promise.all(DATASETS.map(({ id }) => stateOf(server.paths, id)));
      expect(states.filter(Boolean)).toEqual([]);
    },
  );

  it.each(['programmes', 'action_types'] as const)(
    'refuses punctuation-only filter on %s with empty_query even when the mirror is unusable',
    async (topic) => {
      const server = await servers.start({ loaded: [], unusable: true });
      const failure = await server.failure(listReference, { topic, filter: '---' });
      expect(failure).toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        reason: 'empty_query',
        data: { retryable: false },
      });
    },
  );
});

describe('pages', () => {
  it('hold 50 entries unless told otherwise, and follow each other without a gap', async () => {
    const server = await servers.start();
    const seen: string[] = [];
    for (const [offset, returned, next] of [
      [0, 50, 50],
      [50, 50, 100],
      [100, 50, 150],
      [150, 50, 200],
      [200, 50, 250],
      [250, 3, undefined],
    ] as const) {
      const { data } = await server.answer(listReference, { topic: 'countries', offset });
      expect(data.entries).toHaveLength(returned);
      expect(data).toMatchObject({ total: 253, offset });
      expect(data.next_offset).toBe(next);
      seen.push(...data.entries.map(({ code }) => code));
    }
    expect(new Set(seen).size).toBe(253);
  });

  it('end with a word on the total', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(listReference, { topic: 'roles', offset: 6 });
    const notice = 'The offset is past the last result. There are 6 results in total.';
    expect(data).toMatchObject({ total: 6, offset: 6, entries: [], notice });
    expect(data).not.toHaveProperty('next_offset');
    expect(text).toContain(notice);
  });

  it('hold 500 at most, and say so', async () => {
    const server = await servers.start();
    const { data } = await server.answer(listReference, { topic: 'countries', limit: 900.5 });
    expect(data.entries).toHaveLength(253);
    expect(data.notice).toBe('Requested 900, returned at most 500 per call.');
  });

  it('are refused above 500 when clamping is off', async () => {
    const server = await servers.start({ clampLimits: false });
    expect(await server.failure(listReference, { topic: 'roles', limit: 501 })).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      reason: 'limit_above_cap',
      hint: 'Lower the value to the cap named in this message.',
      text: expect.stringContaining('limit is 501, above the cap of 500.'),
    });
  });
});

describe('coverage', () => {
  const states = async (server: ToolServer) => {
    const { data } = await server.answer(listReference, { topic: 'coverage' });
    return Object.fromEntries(
      data.entries.flatMap(({ code, status }) => (status === null ? [] : [[code, status]])),
    );
  };

  it('has the state, size, and dates of every dataset once all are loaded', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(listReference, { topic: 'coverage' });
    const datasets = data.entries.filter(({ status }) => status !== null);
    expect(datasets.map(({ code, count, status }) => [code, status, count])).toEqual([
      ['calls', 'loaded', 6],
      ['call_details', 'loaded', 3],
      ['project_calls', 'loaded', 0],
      ['projects:HORIZON', 'loaded', 2],
      ['projects:H2020', 'loaded', 2],
      ['projects:FP7', 'loaded', 2],
      ['projects:FP6', 'loaded', 3],
      ['projects:FP5', 'loaded', 1],
      ['projects:FP4', 'loaded', 1],
      ['projects:FP3', 'loaded', 1],
      ['projects:FP2', 'loaded', 2],
      ['projects:FP1', 'loaded', 1],
      ['deliverables:HORIZON', 'loaded', 1],
      ['deliverables:H2020', 'loaded', 2],
      ['reports:HORIZON', 'loaded', 1],
      ['reports:H2020', 'loaded', 1],
      ['reports:FP7', 'loaded', 1],
      ['reports:FP6', 'loaded', 1],
    ]);
    expect(data).not.toHaveProperty('notice');
    expect(data.source).toEqual(['static']);
    expect(data.mirror_as_of).toMatchObject({ calls: '2026-06-15', 'reports:FP6': '2026-06-04' });
    expect(text).toContain(
      '- **reports:HORIZON**: Project reports of Horizon Europe; status loaded; records 1. Source file of 2026-06-04 09:00 UTC. Loaded 2026-06-15 06:00 UTC.\n',
    );
  });

  it('works with nothing loaded', async () => {
    const server = await servers.start({ loaded: [] });
    const { data, text } = await server.answer(listReference, { topic: 'coverage' });
    expect(new Set(Object.values(await states(server)))).toEqual(new Set(['not_loaded']));
    expect(data).toMatchObject({ total: 29, mirror_as_of: {} });
    expect(data.notice).toBe('Loaded: 0 of 18 datasets.');
    expect(text).toContain(
      '- **calls**: List of EU calls for proposals; status not_loaded. Loads when a call first needs it.\n',
    );
    expect(text).toContain('**Data as of:** no local copy used');
  });

  it('tells what loads, waits, and failed, with the cause and the next attempt', async () => {
    const server = await servers.start({
      loaded: ['calls'],
      building: 'projects:HORIZON',
      queued: ['call_details', 'projects:H2020'],
      failed: ['projects:FP7'],
    });
    const { data, text } = await server.answer(listReference, { topic: 'coverage' });
    expect(await states(server)).toMatchObject({
      calls: 'loaded',
      call_details: 'queued',
      'projects:HORIZON': 'building',
      'projects:H2020': 'queued',
      'projects:FP7': 'failed',
      'projects:FP6': 'not_loaded',
    });
    expect(data.notice).toBe(
      'Loaded: 1 of 18 datasets. Failed, with no older copy to use (the row of each gives the cause and the next attempt): projects:FP7. Loading now: projects:HORIZON. Waiting to load: call_details and projects:H2020.',
    );
    expect(text).toContain(
      '- **projects:HORIZON**: Projects, participants, and money of Horizon Europe; status building. Loading is at step load.\n',
    );
    expect(text).toContain(
      '; status failed. The last attempt failed at step download (source_unreachable): cordis.europa.eu could not be read: it answered with status 503. Next attempt 2026-06-15 08:01 UTC. All or most FP7 records lack: ',
    );
    expect(unsaid(data, text)).toEqual([]);
  });

  it('keeps a dataset loaded while a refresh of it runs, waits, or fails', async () => {
    const server = await servers.start({
      building: 'calls',
      queued: ['reports:FP7'],
      failed: ['reports:FP6'],
    });
    const { data, text } = await server.answer(listReference, { topic: 'coverage' });
    expect(new Set(Object.values(await states(server)))).toEqual(new Set(['loaded']));
    expect(data.notice).toBe('The last refresh failed, with an older copy in use: reports:FP6.');
    expect(text).toMatch(/\*\*calls\*\*: .* A refresh is at step load\./);
    expect(text).toMatch(/\*\*reports:FP7\*\*: .* A check for a newer source is due\./);
    expect(text).toMatch(
      /\*\*reports:FP6\*\*: .* The last refresh failed at step download .* The older copy stays in use\./,
    );
  });

  it('names the tools that work when no local copy can be kept', async () => {
    const server = await servers.start({ loaded: [], unusable: true });
    const { data, text } = await server.answer(listReference, { topic: 'coverage' });
    expect(Object.values(await states(server))).toEqual(Array(18).fill('unavailable'));
    expect(data.notice).toBe(
      'No local copy can be kept here. The mirror directory cannot be used (ENOTDIR). Calls and projects can still be read by code with euresearch_get_calls and euresearch_get_projects, and outputs with euresearch_search_outputs.',
    );
    expect(text).not.toContain(server.paths.root);
    expect(text).not.toContain('Loads when a call first needs it');
  });

  it('has the dates of the datasets that are listed, and no others', async () => {
    const server = await servers.start();
    const { data } = await server.answer(listReference, { topic: 'coverage', filter: 'reports:' });
    expect(Object.keys(data.mirror_as_of)).toEqual([
      'reports:HORIZON',
      'reports:H2020',
      'reports:FP7',
      'reports:FP6',
    ]);
  });

  it('leads from a programme to what each value it lacks is', async () => {
    const server = await servers.start();
    const dataset = await server.answer(listReference, {
      topic: 'coverage',
      filter: 'projects:FP7',
    });
    const [, named = '', filter] =
      /All or most FP7 records lack: ([^.]+)\. Set filter to (\w+) for what each is\./.exec(
        dataset.data.entries[0]?.meaning ?? '',
      ) ?? [];
    expect(named.split(', ')).toEqual(['signature_date', 'sme', 'policy_priority']);
    expect(filter).toBe('published');
    const { data } = await server.answer(listReference, { topic: 'coverage', filter: 'published' });
    const explained = data.entries.map(({ code }) => code);
    for (const value of named.split(', ')) expect(explained).toContain(`published:${value}`);
    expect(data.entries.find(({ code }) => code === 'published:sme')?.meaning).toBe(
      'Published by H2020 and HORIZON. FP7 carries it on fewer than 1% of participations. Filters and groupings that need it: sme.',
    );
  });
});

describe('without the data that a topic needs', () => {
  const BUILDING =
    'Repeat this call in 30 seconds. Progress is in euresearch_list_reference with topic coverage.';

  it.each(CORDIS_TOPICS)('%s wait for one programme', async (topic) => {
    const server = await servers.start({ loaded: ['calls'], failed: ['projects:HORIZON'] });
    const failure = await server.failure(listReference, { topic });
    expect(failure).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      reason: 'mirror_building',
      hint: BUILDING,
      data: { loaded: [], loading: PROJECTS, retryable: true },
    });
    expect(failure.text).toContain(BUILDING);
  });

  it('types of action wait for the call list', async () => {
    const server = await servers.start({ loaded: PROJECTS });
    expect(await server.failure(listReference, { topic: 'action_types' })).toMatchObject({
      reason: 'mirror_building',
      data: { loading: ['calls'] },
      hint: BUILDING,
    });
  });

  it('says why once every programme failed', async () => {
    const server = await servers.start({ loaded: [], failed: PROJECTS });
    const failure = await server.failure(listReference, { topic: 'funding_schemes' });
    expect(failure).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      reason: 'mirror_failed',
      data: { cause: 'source_unreachable', next_attempt_at: '2026-06-15T08:01:00.000Z' },
      hint: 'See euresearch_list_reference with topic coverage for the cause and the next attempt.',
    });
    expect(failure.text).toContain('it answered with status 503');
  });

  it('names the tools that work when no local copy can be kept', async () => {
    const server = await servers.start({ loaded: [], unusable: true });
    expect(await server.failure(listReference, { topic: 'programmes' })).toMatchObject({
      code: JsonRpcErrorCode.ConfigurationError,
      reason: 'mirror_unavailable',
      hint: 'This server has no local copy, and only its operator can fix that. Use euresearch_get_projects with a grant number, euresearch_get_calls with a topic code, or euresearch_search_outputs.',
      data: { retryable: false },
    });
  });
});

it('refuses a topic that it does not have, and names those it has', async () => {
  const server = await servers.start({ loaded: [] });
  const { code, text } = await server.failure(listReference, { topic: 'grants' });
  expect(code).toBe(JsonRpcErrorCode.InvalidParams);
  for (const topic of ['coverage', 'programme_parts', 'sources']) expect(text).toContain(topic);
});
