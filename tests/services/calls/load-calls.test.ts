/**
 * @fileoverview Tests for loading the portal's list of calls: one topic out of repeated records, the
 * values it states, and what a later load leaves as it was.
 * @module tests/services/calls/load-calls.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  at,
  callList,
  coded,
  listedGrant,
  listedTender,
  notice,
  topicFile,
} from '../../fixtures/portal.js';
import { type CallsFile, createCallsFile } from '../../helpers/calls-file.js';
import { portalRoutes } from '../../helpers/fake-portal.js';
import { installRoutes } from '../../helpers/upstream.js';

let file: CallsFile;

beforeEach(async () => {
  file = await createCallsFile();
});

/** One column of the only topic, with JSON read. */
function stored(column: string): unknown {
  const value = file.value(`SELECT ${column} FROM call_topic`);
  return typeof value === 'string' && value.startsWith('[') ? JSON.parse(value) : value;
}

/** Codes of the topics that a full-text expression finds. */
const found = (expression: string) =>
  file
    .rows<{ topic: string }>(
      `SELECT topic FROM call_topic WHERE pk IN (
         SELECT rowid FROM call_fts WHERE call_fts MATCH ?
       ) ORDER BY topic`,
      expression,
    )
    .map(({ topic }) => topic);

/** Updates of a topic in their order. */
const updatesOf = (topic: string) =>
  file.rows(
    `SELECT l.date, u.text FROM call_topic_update l JOIN call_update u USING (update_id)
     JOIN call_topic t ON t.pk = l.call_pk WHERE t.topic = ? ORDER BY l.ord`,
    topic,
  );

describe('a listed topic', () => {
  it('has its codes on one line', () => {
    const frameworkProgramme = coded('HORIZON\r', 'Horizon\n# Europe');
    file.loadList([listedGrant({ identifier: 'HORIZON-INV\r\r# 1', frameworkProgramme })]);
    expect(file.rows('SELECT topic, programme, programme_name FROM call_topic')).toEqual([
      { topic: 'HORIZON-INV # 1', programme: 'HORIZON', programme_name: 'Horizon # Europe' },
    ]);
  });

  it('has each stated value in its place', () => {
    const loaded = file.loadList([
      listedTender(),
      listedGrant({
        identifier: ' HORIZON-INV-2026-01-two-stage ',
        title: ' Invented  storage\tfor grids ',
        latestInfos: [notice('2026-02-03T09:00:00.123', '<p>Open <b>now</b></p>')],
      }),
    ]);
    expect(loaded).toEqual({ rows: 1 });
    expect(file.rows('SELECT * FROM call_topic')).toEqual([
      {
        pk: 1,
        topic: 'HORIZON-INV-2026-01-two-stage',
        topic_key: 'horizon-inv-2026-01-two-stage',
        title: 'Invented storage for grids',
        call_code: 'HORIZON-INV-2026-01',
        call_title: 'Invented energy',
        programme: 'HORIZON',
        programme_name: 'Horizon Europe (HORIZON)',
        status: 'open',
        opens: '2026-02-01',
        next_deadline: '2026-09-15',
        deadlines: '["2026-09-15"]',
        deadline_model: null,
        run_by: 'eu',
        project_page: null,
        project_id: null,
        project_acronym: null,
        project_topic: null,
        duration: null,
        beneficiary_administration: null,
        further_information: null,
        action_types: '["HORIZON-RIA"]',
        mga: '["HORIZON-AG"]',
        tags: '["Batteries"]',
        keywords: '["Energy storage"]',
        parts: '["HORIZON.2.5"]',
        budget_eur: null,
        budget_shared: 0,
        expected_grants: null,
        min_grant_eur: null,
        max_grant_eur: null,
        summary: null,
        detail_loaded: 0,
      },
    ]);
    expect(updatesOf('HORIZON-INV-2026-01-two-stage')).toEqual([
      { date: '2026-02-03', text: 'Open **now**' },
    ]);
  });

  it.each([
    ['Open', 'open'],
    ['Forthcoming', 'upcoming'],
    ['Closed', 'closed'],
  ])('that is %s has the status %s', (abbreviation, status) => {
    file.loadList([listedGrant({ status: coded(abbreviation) })]);
    expect(stored('status')).toBe(status);
  });

  it.each([
    ['H2020', 'H2020'],
    ['ERASMUS2027', 'ERASMUS'],
    ['HORIZON', 'HORIZON'],
    ['EURATOM2027', 'EURATOM'],
    ['3HP', '3HP'],
  ])('of %s belongs to the programme %s', (abbreviation, programme) => {
    file.loadList([listedGrant({ frameworkProgramme: coded(abbreviation) })]);
    expect(stored('programme')).toBe(programme);
  });

  it('has its dates as days in Brussels, in summer and in winter', () => {
    file.loadList([
      listedGrant({
        plannedOpeningDateLong: at('2026-03-31T22:00Z'),
        deadlineDatesLong: [
          at('2027-01-14T23:00Z'),
          at('2026-09-15T21:59Z'),
          at('2026-09-15T00:00Z'),
        ],
      }),
    ]);
    expect(stored('opens')).toBe('2026-04-01');
    expect(stored('deadlines')).toEqual(['2026-09-15', '2027-01-15']);
  });

  it.each([
    ['2026-09-14', '2026-09-15'],
    ['2026-09-15', '2026-09-15'],
    ['2026-09-16', '2027-01-15'],
    ['2027-01-16', null],
  ])('on %s has the next deadline %s', (today, next) => {
    const deadlineDatesLong = [at('2027-01-15'), at('2026-09-15')];
    file.loadList([listedGrant({ deadlineDatesLong })], today);
    expect(stored('next_deadline')).toBe(next);
  });

  it.each(['two-stage', 'something new', null])('has the deadline model %s', (model) => {
    file.loadList([listedGrant({ deadlineModel: model === null ? {} : coded(model) })]);
    expect(stored('deadline_model')).toBe(model);
  });

  it('can leave out every list', () => {
    const missing = ['programmeDivision', 'topicActions', 'topicMGAs', 'tags', 'keywords'];
    file.loadList([
      listedGrant({
        ...Object.fromEntries(missing.map((field) => [field, null])),
        deadlineDatesLong: undefined,
        plannedOpeningDateLong: null,
        latestInfos: undefined,
        deadlineModel: undefined,
      }),
    ]);
    for (const column of ['deadlines', 'action_types', 'mga', 'tags', 'keywords', 'parts']) {
      expect(stored(column), column).toEqual([]);
    }
    expect([stored('opens'), stored('next_deadline')]).toEqual([null, null]);
  });

  it('is found by its title, call title, tags, and keywords, without accents or endings', () => {
    file.loadList([
      listedGrant({ title: 'Énergie storages', tags: ['CO₂'], keywords: ['Fuel cells'] }),
      listedGrant({ identifier: 'OTHER', title: 'Chairs', callTitle: 'x', tags: [], keywords: [] }),
    ]);
    for (const query of [
      'title : energie',
      'storage',
      'call_title : invented',
      'co2',
      '"fuel cell"',
    ]) {
      expect(found(query), query).toEqual(['HORIZON-INV-2026-01-01']);
    }
  });
});

describe('repeated records of one topic', () => {
  it('make one topic with the dates and types of action of all', () => {
    file.loadList([
      listedGrant({
        identifier: 'INV-08-2018-2019',
        status: coded('Closed'),
        plannedOpeningDateLong: at('2018-10-01'),
        deadlineDatesLong: [at('2019-02-01')],
        topicActions: [coded('RIA'), coded('IA')],
      }),
      listedGrant({ identifier: 'OTHER' }),
      listedGrant({
        identifier: 'inv-08-2018-2019',
        status: coded('Closed'),
        plannedOpeningDateLong: at('2017-10-01'),
        deadlineDatesLong: [at('2018-02-01'), at('2019-02-01')],
        topicActions: [coded('IA'), coded('CSA')],
      }),
    ]);
    expect(
      file.rows(
        "SELECT topic, opens, deadlines, action_types FROM call_topic WHERE topic <> 'OTHER'",
      ),
    ).toEqual([
      {
        topic: 'INV-08-2018-2019',
        opens: '2017-10-01',
        deadlines: '["2018-02-01","2019-02-01"]',
        action_types: '["RIA","IA","CSA"]',
      },
    ]);
  });

  it.each([
    [['Closed', 'Open'], 'open', '2026-02-02'],
    [['Forthcoming', 'Closed'], 'upcoming', '2026-02-01'],
    [['Closed', 'Forthcoming', 'Open', 'Open'], 'open', '2026-02-03'],
  ])(
    'with the statuses %j are %s, and open on the first day of those',
    (statuses, status, opens) => {
      file.loadList(
        statuses.map((abbreviation, index) =>
          listedGrant({
            status: coded(abbreviation),
            plannedOpeningDateLong: at(`2026-02-0${index + 1}`),
          }),
        ),
      );
      expect([stored('status'), stored('opens')]).toEqual([status, opens]);
    },
  );

  it.each([
    [['two-stage', 'two-stage'], 'two-stage'],
    [['two-stage', undefined], 'two-stage'],
    [['two-stage', 'single-stage'], null],
  ])('with the deadline models %j have the model %s', (models, shared) => {
    file.loadList(models.map((model) => listedGrant({ deadlineModel: model ? coded(model) : {} })));
    expect(stored('deadline_model')).toBe(shared);
  });
});

describe('updates', () => {
  it('are newest first, one text is stored once, and blank ones are left out', () => {
    const shared = notice('2026-03-01T10:00:00.000', '<p>Results are out.</p>');
    file.loadList([
      listedGrant({
        latestInfos: [
          notice('2026-02-01T10:00:00.000', '<p>First of the day</p>'),
          notice('2026-02-01T18:00:00.000', '<p>Second of the day</p>'),
          shared,
          notice('2026-04-01T10:00:00.000', '<p>&nbsp;</p>'),
          { content: '<p>No date</p>' },
        ],
      }),
      listedGrant({ identifier: 'B', latestInfos: [shared, shared] }),
    ]);
    expect(updatesOf('HORIZON-INV-2026-01-01')).toEqual([
      { date: '2026-03-01', text: 'Results are out.' },
      { date: '2026-02-01', text: 'First of the day' },
      { date: '2026-02-01', text: 'Second of the day' },
      { date: null, text: 'No date' },
    ]);
    expect(updatesOf('B')).toHaveLength(2);
    expect(file.value("SELECT COUNT(*) FROM call_update WHERE text = 'Results are out.'")).toBe(1);
  });
});

describe('names that all topics share', () => {
  it('of a programme are those of the topic that opens last', () => {
    const named = (
      identifier: string,
      description: string,
      plannedOpeningDateLong: number | null,
    ) =>
      listedGrant({
        identifier,
        plannedOpeningDateLong,
        frameworkProgramme: coded('ERASMUS2027', description),
      });
    file.loadList([
      named('A', 'Erasmus old', at('2021-01-01')),
      named('B', 'Erasmus+ (ERASMUS+)', at('2026-01-01')),
      named('C', 'Erasmus undated', null),
      listedGrant({ identifier: 'D' }),
    ]);
    expect(
      file.rows('SELECT programme_name, COUNT(*) AS topics FROM call_topic GROUP BY 1 ORDER BY 2'),
    ).toEqual([
      { programme_name: 'Horizon Europe (HORIZON)', topics: 1 },
      { programme_name: 'Erasmus+ (ERASMUS+)', topics: 3 },
    ]);
  });

  it('of a type of action are its label, or its code without one', () => {
    file.loadList([
      listedGrant({ topicActions: [coded('RIA', ''), coded('IA', 'Innovation Actions')] }),
      listedGrant({
        identifier: 'B',
        topicActions: [coded('RIA', 'Research  Actions'), coded('X', '')],
      }),
    ]);
    expect(file.rows('SELECT code, label FROM action_type ORDER BY code')).toEqual([
      { code: 'IA', label: 'Innovation Actions' },
      { code: 'RIA', label: 'Research Actions' },
      { code: 'X', label: 'X' },
    ]);
  });
});

describe('a later list', () => {
  const TOPIC = 'HORIZON-INV-2026-01-01';

  async function loadWithDetails(): Promise<void> {
    file.loadList([listedGrant(), listedGrant({ identifier: 'GONE', status: coded('Open') })]);
    installRoutes(
      portalRoutes({
        [TOPIC]: { etag: '"1"', file: topicFile() },
        GONE: { file: topicFile({ identifier: 'GONE' }) },
      }),
    );
    expect(await file.loadDetails()).toEqual({ rows: 2 });
  }

  it('keeps the detail of a topic, and a word of its description still finds it', async () => {
    await loadWithDetails();
    expect(found('turbine')).toEqual(['GONE', TOPIC]);
    const detail = () => file.rows('SELECT * FROM call_detail WHERE pk = 1');
    const ofDetail = () =>
      file.rows(
        `SELECT budget_eur, expected_grants, min_grant_eur, max_grant_eur, deadline_model, summary,
           detail_loaded
         FROM call_topic WHERE pk = 1`,
      );
    const before = [detail(), ofDetail()];
    expect(before[1]).toEqual([
      {
        budget_eur: 10_000_000,
        expected_grants: 4,
        min_grant_eur: 2_000_000,
        max_grant_eur: 3_000_000,
        deadline_model: 'single-stage',
        summary: 'Expected outcome: cheaper turbines.',
        detail_loaded: 1,
      },
    ]);

    file.loadList([
      listedGrant({ identifier: 'NEW', title: 'Another' }),
      listedGrant({ title: 'A new title', status: coded('Closed'), tags: ['Hydrogen'] }),
    ]);
    expect([detail(), ofDetail()]).toEqual(before);
    expect(file.rows('SELECT pk, title, status FROM call_topic WHERE topic = ?', TOPIC)).toEqual([
      { pk: 1, title: 'A new title', status: 'closed' },
    ]);
    expect(found('turbine')).toEqual([TOPIC]);
    expect(found('hydrogen')).toEqual([TOPIC]);
    expect(found('batteries')).toEqual(['NEW']);
    expect(found('invented')).toEqual([TOPIC, 'NEW']);
  });

  it('deletes a topic that it no longer holds, with its detail and updates', async () => {
    await loadWithDetails();
    file.loadList([listedGrant()]);
    expect(file.rows('SELECT topic FROM call_topic')).toEqual([{ topic: TOPIC }]);
    expect(file.rows('SELECT pk FROM call_detail')).toEqual([{ pk: 1 }]);

    // A new topic can get the key of the deleted one, and must not get its detail.
    file.loadList([listedGrant(), listedGrant({ identifier: 'NEW' })]);
    expect(
      file.rows(
        `SELECT t.detail_loaded, d.description FROM call_topic t LEFT JOIN call_detail d USING (pk)
         WHERE t.topic = 'NEW'`,
      ),
    ).toEqual([{ detail_loaded: 0, description: null }]);
    expect(found('turbine')).toEqual([TOPIC]);
  });

  it('states the deadline model of an older topic over that of its detail', async () => {
    await loadWithDetails();
    file.loadList([listedGrant({ deadlineModel: coded('two-stage') })]);
    expect(stored('deadline_model')).toBe('two-stage');
  });

  it('gives the same rows when it is the same', async () => {
    await loadWithDetails();
    const list = [
      listedGrant({ latestInfos: [notice('2026-03-01T10:00:00.000', '<p>News</p>')] }),
      listedGrant({ identifier: 'B' }),
    ];
    file.loadList(list);
    const before = file.dump();
    file.loadList(list);
    expect(file.dump()).toEqual(before);
  });
});

describe('a list that is not as known', () => {
  const reason = (name: string) => ({
    code: JsonRpcErrorCode.SerializationError,
    data: { reason: name },
  });

  function failure(list: Parameters<CallsFile['loadList']>[0]): unknown {
    try {
      file.loadList(list);
    } catch (error) {
      return error;
    }
    throw new Error('The list was loaded without an error.');
  }

  it.each([
    ['is cut', callList([listedGrant()]).slice(0, -20)],
    ['is empty', ''],
    ['is a page of HTML', '<!DOCTYPE html><html></html>'],
  ])('and %s has to be fetched again', (_, text) => {
    expect(failure(text)).toMatchObject(reason('corrupt_download'));
  });

  it.each<[string, Parameters<CallsFile['loadList']>[0]]>([
    ['holds another object', '{"fundingData":{}}'],
    ['holds no records', []],
    ['holds tenders only', [listedTender()]],
    ['has a grant without a code', [listedGrant({ identifier: ' ' })]],
    ['has a grant with a status of its own', [listedGrant({ status: coded('Suspended') })]],
    ['has a grant without a programme', [listedGrant({ frameworkProgramme: null })]],
    ['has a deadline in words', [listedGrant({ deadlineDatesLong: ['15 September 2026'] })]],
    ['has a deadline after the last date there is', [listedGrant({ deadlineDatesLong: [1e20] })]],
  ])('and %s is not fetched again', (_, list) => {
    expect(failure(list)).toMatchObject(reason('unexpected_format'));
  });

  it('leaves the file as it was', () => {
    file.loadList([listedGrant()]);
    const before = file.dump();
    failure([listedGrant({ title: 'New' }), listedGrant({ identifier: 'B', status: coded('?') })]);
    expect(file.dump()).toEqual(before);
  });

  it('names the record and the field in its message', () => {
    const error = failure([listedGrant(), listedTender(), listedGrant({ callTitle: null })]);
    expect(String(error)).toContain('callTitle of record 2');
  });
});

it('counts topics, not records', () => {
  const list = [listedGrant(), listedGrant(), listedTender(), listedGrant({ identifier: 'B' })];
  expect(file.loadList(list)).toEqual({ rows: 2 });
});
