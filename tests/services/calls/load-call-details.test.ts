/**
 * @fileoverview Tests for bringing the details of open and upcoming topics up to date: what is asked
 * for and stored, topics that cannot be read, and a run that is stopped.
 * @module tests/services/calls/load-call-details.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import type { FetchMockHarness } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JobLogRecord } from '@/services/mirror/build-job.js';
import { at, budgetAction, coded, listedGrant, topicFile } from '../../fixtures/portal.js';
import { type CallsFile, createCallsFile } from '../../helpers/calls-file.js';
import { answerTopic, type PortalTopic, portalRoutes } from '../../helpers/fake-portal.js';
import { failureOf, settle } from '../../helpers/live-request.js';
import { htmlPage, installRoutes } from '../../helpers/upstream.js';

const NOW = '2026-06-15T12:00:00.000Z';
const UNAVAILABLE = {
  code: JsonRpcErrorCode.ServiceUnavailable,
  data: { reason: 'portal_unavailable' },
};

let file: CallsFile;

beforeEach(async () => {
  file = await createCallsFile();
  vi.useFakeTimers({ now: Date.parse(NOW) });
});

afterEach(() => {
  vi.useRealTimers();
});

/** A topic's file whose description holds one word of its own. */
const about = (identifier: string, word: string, overrides: object = {}): PortalTopic => ({
  etag: `"${word}"`,
  file: topicFile({ identifier, description: `<p>On ${word}.</p>`, ...overrides }),
});

/** Open topics `T01`, `T02`, and so on, each with a later deadline than the one before. */
function numbered(count: number): string[] {
  const topics = Array.from({ length: count }, (_, n) => `T${String(n + 1).padStart(2, '0')}`);
  file.loadList(
    topics.map((identifier, n) =>
      listedGrant({ identifier, deadlineDatesLong: [at('2026-09-15') + n * 86_400_000] }),
    ),
  );
  return topics;
}

/** Requests as `HEAD T01`, in the order they were sent. */
const sent = ({ calls }: FetchMockHarness) =>
  calls.map(({ request }) => {
    const topic = /([^/]*)\.json$/.exec(request.url)?.[1]?.toUpperCase();
    return `${request.method} ${topic}`;
  });

/** Topics with a stored detail, and the first words of each description. */
const details = () =>
  Object.fromEntries(
    file
      .rows<{ description: string; topic: string }>(
        `SELECT t.topic, d.description FROM call_topic t JOIN call_detail d USING (pk)
         WHERE t.detail_loaded = 1 ORDER BY t.topic`,
      )
      .map(({ description, topic }) => [topic, description]),
  );

const found = (word: string) =>
  file
    .rows<{ topic: string }>(
      `SELECT topic FROM call_topic WHERE pk IN (
         SELECT rowid FROM call_fts WHERE call_fts MATCH ?
       ) ORDER BY topic`,
      word,
    )
    .map(({ topic }) => topic);

describe('a detail', () => {
  it('stores the total once per member but grants and stages only on the named topic', async () => {
    file.loadList([
      listedGrant({ identifier: 'AA' }),
      listedGrant({ identifier: 'Bb', callIdentifier: 'horizon-inv-2026-01' }),
      listedGrant({ identifier: 'CC', callIdentifier: 'OTHER' }),
    ]);
    const budget = { 1: budgetAction('aa - IA') };
    installRoutes(
      portalRoutes({
        AA: about('AA', 'One', { budget }),
        Bb: about('Bb', 'Two', { budget }),
        CC: about('CC', 'Three', { budget, callIdentifier: 'OTHER' }),
      }),
    );
    expect(await settle(file.loadDetails())).toEqual({ rows: 3 });
    expect(
      file.rows(
        'SELECT topic, budget_eur, budget_shared, expected_grants, min_grant_eur, deadline_model FROM call_topic ORDER BY topic',
      ),
    ).toEqual([
      {
        topic: 'AA',
        budget_eur: 10_000_000,
        budget_shared: 1,
        expected_grants: 4,
        min_grant_eur: 2_000_000,
        deadline_model: 'single-stage',
      },
      {
        topic: 'Bb',
        budget_eur: 10_000_000,
        budget_shared: 1,
        expected_grants: null,
        min_grant_eur: null,
        deadline_model: null,
      },
      {
        topic: 'CC',
        budget_eur: null,
        budget_shared: 0,
        expected_grants: null,
        min_grant_eur: null,
        deadline_model: null,
      },
    ]);
    expect(
      file.rows(
        "SELECT json_extract(budget,'$[0].shared_with') AS siblings FROM call_detail ORDER BY pk",
      ),
    ).toEqual([{ siblings: '["Bb"]' }, { siblings: '["AA"]' }, { siblings: null }]);
  });

  it('has each value of the topic file in its place', async () => {
    file.loadList([listedGrant({ identifier: 'A' })]);
    const [ria, other] = ['A - HORIZON-RIA Research', 'B - HORIZON-IA Innovation'];
    const link = { url: 'https://example.org/submit', criterionCode: 'RIA' };
    installRoutes(
      portalRoutes({
        A: {
          etag: '"v1"',
          lastModified: 'Tue, 22 Dec 2026 10:00:00 GMT',
          file: topicFile({
            identifier: 'A',
            budget: { 1: [budgetAction(ria), budgetAction(other)] },
            links: [link],
          }),
        },
      }),
    );
    expect(await settle(file.loadDetails())).toEqual({ rows: 1 });
    expect(file.rows('SELECT * FROM call_detail')).toEqual([
      {
        pk: 1,
        description: '**Expected outcome:** cheaper turbines.',
        conditions: 'Admissibility as in Annex A.',
        support: 'Ask the help desk.',
        budget: `[{"action":"${ria}","amount_eur":10000000,"shared_with":["B"],"year":"2026"}]`,
        links: '[{"label":"[RIA]","url":"https://example.org/submit"}]',
        source_etag: '"v1"',
        source_last_modified: 'Tue, 22 Dec 2026 10:00:00 GMT',
        fetched_at: NOW,
      },
    ]);
    expect(
      file.rows(
        `SELECT deadline_model, budget_eur, budget_shared, expected_grants, min_grant_eur,
           max_grant_eur, summary, detail_loaded FROM call_topic`,
      ),
    ).toEqual([
      {
        deadline_model: 'single-stage',
        budget_eur: 10_000_000,
        budget_shared: 1,
        expected_grants: 4,
        min_grant_eur: 2_000_000,
        max_grant_eur: 3_000_000,
        summary: 'Expected outcome: cheaper turbines.',
        detail_loaded: 1,
      },
    ]);
    expect(found('description : turbine')).toEqual(['A']);
    expect(found('tags : batteries')).toEqual(['A']);
  });

  it('that states nothing is stored as such', async () => {
    file.loadList([listedGrant({ identifier: 'A' })]);
    installRoutes(portalRoutes({ A: { file: { TopicDetails: { identifier: 'A' } } } }));
    await settle(file.loadDetails());
    expect(file.rows('SELECT description, budget, links, source_etag FROM call_detail')).toEqual([
      { description: null, budget: '[]', links: '[]', source_etag: null },
    ]);
    expect(file.value('SELECT detail_loaded FROM call_topic')).toBe(1);
    expect(found('storage')).toEqual(['A']);
  });
});

describe('a run', () => {
  it('asks for open and upcoming topics only, the soonest deadline first', async () => {
    const topic = (identifier: string, status: string, ...deadlines: string[]) =>
      listedGrant({
        identifier,
        status: coded(status),
        deadlineDatesLong: deadlines.map((date) => at(date)),
      });
    file.loadList([
      topic('CLOSED', 'Closed', '2026-09-01'),
      topic('UPCOMING', 'Forthcoming', '2026-07-01'),
      topic('PASSED', 'Open', '2026-01-01'),
      topic('LATE', 'Open', '2027-01-01'),
      topic('SOON', 'Open', '2026-07-01'),
    ]);
    const upstream = installRoutes(
      portalRoutes(
        Object.fromEntries(['UPCOMING', 'PASSED', 'LATE', 'SOON'].map((id) => [id, about(id, id)])),
      ),
    );
    expect(await settle(file.loadDetails())).toEqual({ rows: 4 });
    expect(sent(upstream).slice(0, 4)).toEqual([
      'HEAD SOON',
      'HEAD LATE',
      'HEAD PASSED',
      'HEAD UPCOMING',
    ]);
  });

  it('has at most six requests under way', async () => {
    const topics = numbered(20);
    const answers = Object.fromEntries(topics.map((id) => [id, about(id, id)]));
    let underWay = 0;
    let most = 0;
    installRoutes({
      match: /topicDetails/,
      respond: async ({ method, url }) => {
        underWay += 1;
        most = Math.max(most, underWay);
        await new Promise((resolve) => setTimeout(resolve, 100));
        underWay -= 1;
        const id = /([^/]*)\.json$/.exec(url)?.[1]?.toUpperCase() ?? '';
        return answerTopic(answers[id] ?? { file: null }, method);
      },
    });
    expect(await settle(file.loadDetails())).toEqual({ rows: 20 });
    expect(most).toBe(6);
  });

  it('reads only the files that have changed since the last', async () => {
    file.loadList(['A', 'B', 'C', 'D'].map((identifier) => listedGrant({ identifier })));
    const day = 'Tue, 22 Dec 2026 10:00:00 GMT';
    const undated = (id: string, word: string, lastModified?: string): PortalTopic => {
      const { file: json } = about(id, word);
      return { file: json, ...(lastModified && { lastModified }) };
    };
    const topics: Record<string, PortalTopic> = {
      A: about('A', 'salt'),
      B: about('B', 'wind'),
      C: undated('C', 'waves', day),
      D: undated('D', 'trees'),
    };
    const upstream = installRoutes(portalRoutes(topics));
    const log: JobLogRecord[] = [];
    await settle(file.loadDetails({ log }));
    const first = sent(upstream).length;
    expect(first).toBe(8);

    vi.setSystemTime(Date.parse(NOW) + 3_600_000);
    topics.B = about('B', 'sugar');
    expect(await settle(file.loadDetails({ log }))).toEqual({ rows: 4 });
    // A file without a validator is read again.
    expect(
      sent(upstream)
        .slice(first)
        .filter((request) => request.startsWith('GET')),
    ).toEqual(['GET B', 'GET D']);
    expect(details()).toEqual({ A: 'On salt.', B: 'On sugar.', C: 'On waves.', D: 'On trees.' });
    expect([found('wind'), found('sugar')]).toEqual([[], ['B']]);
    expect(file.rows('SELECT fetched_at FROM call_detail ORDER BY pk LIMIT 2')).toEqual([
      { fetched_at: NOW },
      { fetched_at: '2026-06-15T13:00:00.000Z' },
    ]);
    expect(log.map(({ data, level }) => [level, data])).toEqual([
      ['info', { topics: 4, stored: 4, unchanged: 0, unknown: 0, failed: 0 }],
      ['info', { topics: 4, stored: 2, unchanged: 2, unknown: 0, failed: 0 }],
    ]);
  });

  it('starts with the topics that have no detail yet', async () => {
    file.loadList([listedGrant({ identifier: 'OLD' })]);
    const upstream = installRoutes(
      portalRoutes({ OLD: about('OLD', 'salt'), NEW: about('NEW', 'wind') }),
    );
    await settle(file.loadDetails());
    const deadlineDatesLong = [at('2027-06-01')];
    file.loadList([
      listedGrant({ identifier: 'OLD' }),
      listedGrant({ identifier: 'NEW', deadlineDatesLong }),
    ]);
    await settle(file.loadDetails());
    expect(sent(upstream).slice(2, 4)).toEqual(['HEAD NEW', 'HEAD OLD']);
  });

  it('keeps the detail of a topic that has closed, without asking for it', async () => {
    file.loadList([listedGrant({ identifier: 'A' })]);
    const upstream = installRoutes(portalRoutes({ A: about('A', 'salt') }));
    await settle(file.loadDetails());
    file.loadList([listedGrant({ identifier: 'A', status: coded('Closed') })]);
    expect(await settle(file.loadDetails())).toEqual({ rows: 1 });
    expect(sent(upstream)).toHaveLength(2);
    expect(details()).toEqual({ A: 'On salt.' });
  });

  it('has nothing to do without topics', async () => {
    installRoutes();
    expect(await settle(file.loadDetails())).toEqual({ rows: 0 });
  });
});

describe('a topic that the portal does not know', () => {
  it('has no detail, and the others are loaded', async () => {
    file.loadList(['A', 'B'].map((identifier) => listedGrant({ identifier })));
    installRoutes(portalRoutes({ A: { file: null }, B: about('B', 'salt') }));
    expect(await settle(file.loadDetails())).toEqual({ rows: 1 });
    expect(file.rows('SELECT topic, detail_loaded FROM call_topic ORDER BY topic')).toEqual([
      { topic: 'A', detail_loaded: 0 },
      { topic: 'B', detail_loaded: 1 },
    ]);
  });

  it('any more keeps the detail it had', async () => {
    file.loadList([listedGrant({ identifier: 'A' })]);
    const topics = { A: about('A', 'salt') };
    installRoutes(portalRoutes(topics));
    await settle(file.loadDetails());
    topics.A = { file: null };
    expect(await settle(file.loadDetails())).toEqual({ rows: 1 });
    expect(details()).toEqual({ A: 'On salt.' });
    expect(found('salt')).toEqual(['A']);
  });
});

describe('a topic that cannot be read', () => {
  it.each([
    ['HEAD', 'a page of HTML with status 200', 200],
    ['GET', 'a page of HTML with status 200', 200],
    ['HEAD', 'status 503', 503],
    ['GET', 'status 503', 503],
  ])(
    'since the answer to %s is %s, fails the run after the others are loaded',
    async (method, _, status) => {
      file.loadList(['A', 'B', 'C'].map((identifier) => listedGrant({ identifier })));
      const log: JobLogRecord[] = [];
      const upstream = installRoutes(
        { match: /\/a\.json$/, method, respond: () => htmlPage(status) },
        portalRoutes({ A: about('A', 'x'), B: about('B', 'salt'), C: about('C', 'wind') }),
      );
      expect(await failureOf(file.loadDetails({ log }))).toMatchObject({
        ...UNAVAILABLE,
        data: { ...UNAVAILABLE.data, topic: 'A' },
      });
      expect(sent(upstream).filter((request) => request === `${method} A`)).toHaveLength(3);
      expect(details()).toEqual({ B: 'On salt.', C: 'On wind.' });
      expect(file.value("SELECT detail_loaded FROM call_topic WHERE topic = 'A'")).toBe(0);
      expect(log).toMatchObject([
        { level: 'warning', data: { topic: 'A' } },
        { level: 'info', data: { failed: 1, stored: 2, topics: 3 } },
      ]);
    },
  );

  it('keeps the detail it had', async () => {
    file.loadList([listedGrant({ identifier: 'A' })]);
    const topics = { A: about('A', 'salt') };
    installRoutes(portalRoutes(topics));
    await settle(file.loadDetails());
    topics.A = { etag: '"new"', file: { TopicDetails: { identifier: null } } };
    expect(await failureOf(file.loadDetails())).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: { reason: 'unsupported_topic_format', retryable: false },
    });
    expect(details()).toEqual({ A: 'On salt.' });
  });
});

describe('failures', () => {
  /** Topics that were asked for at least once. */
  const asked = (upstream: FetchMockHarness) => new Set(sent(upstream).map((s) => s.slice(-3)));

  it('of twelve topics in a row end the run, and a later one takes up the rest', async () => {
    const topics = numbered(40);
    const answers = Object.fromEntries(topics.map((id) => [id, about(id, id)]));
    let isDown = true;
    const upstream = installRoutes(
      { match: () => isDown, respond: () => htmlPage(503) },
      portalRoutes(answers),
    );
    expect(await failureOf(file.loadDetails())).toMatchObject(UNAVAILABLE);
    // Up to five more are under way when the twelfth fails.
    expect(asked(upstream).size).toBeGreaterThanOrEqual(12);
    expect(asked(upstream).size).toBeLessThanOrEqual(17);
    expect(details()).toEqual({});

    isDown = false;
    expect(await settle(file.loadDetails())).toEqual({ rows: 40 });
  });

  it('of up to one topic in fifty leave the run done, and the next one asks for them again', async () => {
    const topics = numbered(50);
    const answers = Object.fromEntries(topics.map((id) => [id, about(id, id)]));
    const { T07, ...others } = answers;
    const log: JobLogRecord[] = [];
    const served: Record<string, PortalTopic> = { ...others };
    installRoutes(
      portalRoutes(served),
      { match: () => served.T07 === undefined, respond: () => htmlPage(503) },
      portalRoutes(answers),
    );
    expect(await settle(file.loadDetails({ log }))).toEqual({ rows: 49 });
    expect(file.value("SELECT detail_loaded FROM call_topic WHERE topic = 'T07'")).toBe(0);
    expect(log).toMatchObject([
      { level: 'warning', data: { topic: 'T07' } },
      { level: 'info', data: { failed: 1, stored: 49, topics: 50 } },
    ]);

    if (T07) served.T07 = T07;
    expect(await settle(file.loadDetails())).toEqual({ rows: 50 });
  });

  it('with a topic in between that can be read do not end the run', async () => {
    const topics = numbered(40);
    const isGood = (id: string) => Number(id.slice(1)) % 8 === 0;
    const upstream = installRoutes(
      portalRoutes(Object.fromEntries(topics.filter(isGood).map((id) => [id, about(id, id)]))),
      { match: /topicDetails/, respond: () => htmlPage(403) },
    );
    expect(await failureOf(file.loadDetails())).toMatchObject(UNAVAILABLE);
    expect(asked(upstream).size).toBe(40);
    expect(Object.keys(details())).toEqual(topics.filter(isGood));
  });
});

describe('a run that is stopped', () => {
  it('keeps what it stored, and the next one does the rest', async () => {
    const topics = numbered(20);
    const reason = new Error('The server is closing.');
    const controller = new AbortController();
    const answers = Object.fromEntries(topics.map((id) => [id, about(id, id)]));
    let isStopping = true;
    const upstream = installRoutes({
      match: /topicDetails/,
      respond: async ({ method, signal, url }) => {
        const id = /([^/]*)\.json$/.exec(url)?.[1]?.toUpperCase() ?? '';
        if (isStopping && id === 'T10' && method === 'GET') controller.abort(reason);
        await new Promise((resolve) => setTimeout(resolve, 100));
        signal.throwIfAborted();
        return answerTopic(answers[id] ?? { file: null }, method);
      },
    });
    const log: JobLogRecord[] = [];
    expect(await failureOf(file.loadDetails({ log, signal: controller.signal }))).toBe(reason);
    const stored = Object.keys(details());
    expect(stored).toEqual(topics.slice(0, 6));
    expect(sent(upstream).some((request) => request.endsWith('T13'))).toBe(false);
    expect(log).toEqual([]);

    isStopping = false;
    const before = sent(upstream).length;
    expect(await settle(file.loadDetails())).toEqual({ rows: 20 });
    const next = sent(upstream).slice(before);
    expect(next.filter((request) => request.startsWith('GET'))).toHaveLength(14);
    expect(next.slice(0, 6)).toEqual(topics.slice(6, 12).map((id) => `HEAD ${id}`));
  });

  it('before it starts asks for nothing', async () => {
    numbered(2);
    const upstream = installRoutes();
    const reason = new Error('Too late.');
    expect(await failureOf(file.loadDetails({ signal: AbortSignal.abort(reason) }))).toBe(reason);
    expect(upstream.calls).toHaveLength(0);
  });
});
