/**
 * @fileoverview Tests for describing, querying, and deleting tables staged for SQL, over a real
 * canvas that `euresearch_analyze_funding` filled.
 * @module tests/mcp-server/tools/definitions/dataframe-tools.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it, vi } from 'vitest';
import { analyzeFunding } from '@/mcp-server/tools/definitions/analyze-funding.tool.js';
import { dataframeDescribe } from '@/mcp-server/tools/definitions/dataframe-describe.tool.js';
import { dataframeDrop } from '@/mcp-server/tools/definitions/dataframe-drop.tool.js';
import { dataframeQuery } from '@/mcp-server/tools/definitions/dataframe-query.tool.js';
import { getCanvas } from '@/services/canvas/canvas-accessor.js';
import { type ServerSetup, type ToolServer, useToolServers } from '../../../helpers/tool-server.js';
import { unsaid } from '../../../helpers/unsaid.js';

const servers = useToolServers();
const analyze = analyzeFunding({ staging: true });

type Filters = Parameters<typeof analyze.handler>[0];

/** A server with the projects of these filters staged. */
async function stagedWith(filters: Partial<Filters>, setup: ServerSetup = {}) {
  const server = await servers.start({ ...setup, staging: true });
  const { data } = await server.answer(analyze, { ...filters, stage: true });
  if (!data.staged) throw new Error('Nothing was staged.');
  const { canvas_id } = data.staged;
  const query = (sql: string, limit?: number) =>
    server.answer(dataframeQuery, { canvas_id, sql, ...(limit && { limit }) });
  const rowsOf = async (sql: string) => (await query(sql)).data.rows;
  return { canvas_id, query, rowsOf, server };
}

const FILTERED =
  'The table participations holds only the rows that meet the participant filters, not whole consortia. To see the partners too, stage again and choose the projects with with_organizations or with_countries, which keep every participant.';

// --- Describe ---

describe('the description of staged tables', () => {
  it('says what they hold on both surfaces', async () => {
    const { canvas_id, server } = await stagedWith({ programmes: ['H2020'] });
    const { data, text } = await server.answer(dataframeDescribe, { canvas_id });
    expect(data.tables.map(({ name, row_count }) => [name, row_count])).toEqual([
      ['projects', 2],
      ['participations', 5],
    ]);
    expect(data).toMatchObject({
      expires_at: '2026-06-16T08:00:00.000Z',
      applied_filters: { programmes: ['H2020'] },
      programmes_covered: ['H2020'],
      mirror_as_of: { 'projects:H2020': '2026-06-04' },
    });
    expect(data).not.toHaveProperty('notice');
    expect(data.money_note).toContain('wrap a sum in round(..., 2)');
    expect(unsaid(data, text)).toEqual([]);
    expect(text).toContain('### projects (2 rows)');
    expect(text).toContain('| start_date | DATE | Start date |');
  });

  it('names the columns and types that the tables have', async () => {
    const { canvas_id, rowsOf, server } = await stagedWith({ programmes: ['H2020'] });
    const { data } = await server.answer(dataframeDescribe, { canvas_id });
    for (const { columns, name } of data.tables) {
      const actual = await rowsOf(`DESCRIBE ${name}`);
      expect(columns.map(({ name, type }) => [name, type])).toEqual(
        actual.map(({ column_name, column_type }) => [column_name, column_type]),
      );
    }
  });

  it('says when partners are missing, and how to have them', async () => {
    const part = await stagedWith({ organizations: ['900000004'] });
    const described = await part.server.answer(dataframeDescribe, { canvas_id: part.canvas_id });
    expect(described.data.notice).toBe(FILTERED);
    expect(described.data.tables[1]).toMatchObject({ name: 'participations', row_count: 2 });

    const { data } = await part.server.answer(analyze, {
      with_organizations: ['900000004'],
      stage: true,
      canvas_id: part.canvas_id,
    });
    expect(data.staged?.tables[1]).toEqual({ name: 'participations', row_count: 6 });
    const whole = await part.server.answer(dataframeDescribe, { canvas_id: part.canvas_id });
    expect(whole.data).not.toHaveProperty('notice');
  });

  it('never shows the VAT number that chose the organization', async () => {
    const { canvas_id, server } = await stagedWith({ organizations: ['BE 0999.999.999'] });
    const { data, text } = await server.answer(dataframeDescribe, { canvas_id });
    expect(JSON.stringify(data.applied_filters)).toContain('900000001');
    expect(`${JSON.stringify(data)} ${text} ${server.logged()}`).not.toMatch(/0999\D*999\D*999/);
  });

  it('moves the end of the tables back with every use', async () => {
    const { canvas_id, server } = await stagedWith({ programmes: ['H2020'] });
    vi.setSystemTime('2026-06-16T07:59:00Z');
    const { data } = await server.answer(dataframeDescribe, { canvas_id });
    expect(data.expires_at).toBe('2026-06-17T07:59:00.000Z');
  });
});

// --- Query ---

describe('a query', () => {
  it('gives what group_by cannot, on both surfaces', async () => {
    const { query } = await stagedWith({ programmes: ['H2020', 'HORIZON'] });
    const { data, text } = await query(`SELECT p.programme, x.country, x.role,
        round(sum(x.eu_contribution_eur), 2) AS eur
      FROM participations x JOIN projects p USING (project_id)
      WHERE x.country IN ('BE', 'FR') GROUP BY ALL ORDER BY 1, 2, 3`);
    expect(data).toEqual({
      row_count: 4,
      truncated: false,
      columns: ['programme', 'country', 'role', 'eur'],
      rows: [
        { programme: 'H2020', country: 'BE', role: 'coordinator', eur: 2_500_000 },
        { programme: 'H2020', country: 'FR', role: 'partner', eur: 0 },
        { programme: 'HORIZON', country: 'BE', role: 'coordinator', eur: 3_000_000.25 },
        { programme: 'HORIZON', country: 'FR', role: 'participant', eur: 2_000_000.25 },
      ],
    });
    expect(unsaid(data, text)).toEqual([]);
    expect(text).toContain('| HORIZON | FR | participant | 2000000.25 |');
  });

  it('gives each kind of value as the tool says', async () => {
    const { query } = await stagedWith({ programmes: ['H2020'] });
    const { data, text } = await query(`SELECT count(*) AS n, count(*)::INTEGER AS whole,
        max(start_date) AS day, bool_or(never_started) AS stopped, max(termination_date) AS ended,
        any_value(topic) FILTER (topic IS NULL) AS none, list(project_id ORDER BY project_id) AS ids,
        'a|b' || chr(10) || '*c*' AS odd
      FROM projects`);
    expect(data.rows).toEqual([
      {
        n: '2',
        whole: 2,
        day: '2020-02-01',
        stopped: true,
        ended: '2020-01-15',
        none: null,
        ids: ['800001', '800002'],
        odd: 'a|b\n*c*',
      },
    ]);
    // The row stays one row of the table.
    expect(text.split('\n').at(-1)).toBe(
      '| 2 | 2 | 2020-02-01 | true | 2020-01-15 | null | \\["800001","800002"\\] | a\\|b&#10;\\*c\\* |',
    );
  });

  it('numbers repeated column names, as the keys of the rows are', async () => {
    const { query } = await stagedWith({ programmes: ['HORIZON'] });
    const { data, text } = await query(
      'SELECT p.project_id, x.project_id, 1 AS a, 2 AS a, 3 AS a FROM projects p JOIN participations x USING (project_id) ORDER BY 1 LIMIT 1',
    );
    expect(data.columns).toEqual(['project_id', 'project_id_1', 'a', 'a_1', 'a_2']);
    expect(data.rows).toEqual([
      { project_id: '101000001', project_id_1: '101000001', a: 1, a_1: 2, a_2: 3 },
    ]);
    expect(text).toContain('| 101000001 | 101000001 | 1 | 2 | 3 |');
  });

  it('without rows names its columns, and the advice it gives runs', async () => {
    const { query, rowsOf } = await stagedWith({ programmes: ['HORIZON'] });
    const { data, text } = await query(
      "SELECT organization, city FROM participations WHERE country = 'be'",
    );
    expect(data).toMatchObject({ row_count: 0, rows: [], columns: ['organization', 'city'] });
    expect(text).toContain('Columns: organization, city');
    const advice = /SELECT DISTINCT country FROM participations/.exec(data.notice ?? '')?.[0];
    const countries = (await rowsOf(advice ?? '')).map(({ country }) => country);
    expect(countries.toSorted()).toEqual(['BE', 'FR', 'UK']);
    expect(data.notice).toContain("ILIKE '%name%'");
    const like =
      "SELECT DISTINCT organization FROM participations WHERE organization ILIKE '%motors%'";
    expect(await rowsOf(like)).toEqual([{ organization: 'INVENTED MOTORS LTD' }]);
  });

  it('with more rows than asked for says so, and can be paged as it says', async () => {
    const { query } = await stagedWith({ programmes: ['H2020', 'HORIZON'] });
    const sql = 'SELECT project_id FROM projects ORDER BY project_id';
    const first = await query(sql, 2);
    expect(first.data).toMatchObject({ row_count: 2, truncated: true });
    expect(first.data.notice).toBe(
      'The query gives more than the 2 rows returned. Aggregate them in SQL, or page through them with ORDER BY and an OFFSET that is 2 higher in each call.',
    );
    expect(first.text).toContain('**2 rows.** Truncated: yes.');
    const second = await query(`${sql} OFFSET 2`, 2);
    expect(second.data).toMatchObject({ row_count: 2, truncated: false });
    expect(second.data).not.toHaveProperty('notice');
    expect([...first.data.rows, ...second.data.rows].map(({ project_id }) => project_id)).toEqual([
      '101000001',
      '101000002',
      '800001',
      '800002',
    ]);
  });

  it('gives at most 1,000 rows, or fails when counts are not lowered', async () => {
    const many = 'SELECT a.range FROM range(40) a, range(40) b';
    const lenient = await stagedWith({ programmes: ['H2020'] });
    const { data } = await lenient.query(many, 5_000);
    expect(data).toMatchObject({ row_count: 1_000, truncated: true });
    expect(data.notice).toMatch(
      /^Requested 5000, returned at most 1000 per call\. The query gives more than the 1,000 rows/,
    );

    const strict = await stagedWith({ programmes: ['H2020'] }, { clampLimits: false });
    const { canvas_id, server } = strict;
    expect(
      await server.failure(dataframeQuery, { canvas_id, sql: many, limit: 1_001 }),
    ).toMatchObject({ reason: 'limit_above_cap', data: { cap: 1_000, field: 'limit' } });
  });

  it('leaves neither its text nor its values in the log', async () => {
    const { query, server } = await stagedWith({ programmes: ['HORIZON'] });
    await query("SELECT city FROM participations WHERE organization = 'EXAMPLE UNIVERSITY'");
    expect(server.logged()).not.toMatch(/example university|antwerpen/i);
  });
});

describe('SQL that is refused', () => {
  it.each([
    ['invalid_sql', 'SELECT nope FROM projects', 'Referenced column "nope" not found'],
    ['denied_function', 'SELECT nofunc(1)', 'nofunc'],
    ['invalid_sql', "SELECT '", 'unterminated string literal'],
    ['missing_table', 'SELECT * FROM project', 'project'],
    ['multi_statement', 'SELECT 1; SELECT 2', 'exactly one SQL statement'],
    ['non_select_statement', 'DROP TABLE projects', 'must be SELECT'],
    ['non_select_statement', "UPDATE projects SET title = ''", 'must be SELECT'],
    ['non_select_statement', "COPY projects TO 'copy.csv'", 'must be SELECT'],
    ['non_select_statement', 'SELEC 1', 'could not be parsed'],
    ['non_select_statement', '  ', 'could not be parsed'],
    ['sql_read_only', "SELECT * FROM 'data.csv'", 'data.csv'],
    ['denied_function', "SELECT * FROM read_csv('data.csv')", 'read_csv'],
    ['denied_function', "SELECT * FROM query('SELECT * FROM duckdb_' || 'settings()')", 'query'],
    ['plan_operator_not_allowed', 'SHOW TABLES', 'DUCKDB_TABLES'],
    ['sql_execution_error', 'SELECT title::INTEGER FROM projects', 'Battery recycling'],
    ['system_catalog_access', 'SELECT * FROM information_schema.tables', 'information_schema'],
    ['system_catalog_access', 'SELECT 1 AS duckdb_tables', 'duckdb_tables'],
  ])('is %s for %s, and names the cause', async (reason, sql, cause) => {
    const { canvas_id, rowsOf, server } = await stagedWith({ programmes: ['H2020'] });
    const failure = await server.failure(dataframeQuery, { canvas_id, sql });
    expect(failure.reason).toBe(reason);
    expect(failure.code).toBe(
      reason === 'missing_table' ? JsonRpcErrorCode.NotFound : JsonRpcErrorCode.ValidationError,
    );
    expect(failure.message).toContain(cause);
    expect(dataframeQuery.errors?.map((error) => error.reason)).toContain(reason);
    expect(failure.text).toContain(`Recovery: ${failure.hint}`);
    expect(await rowsOf('SELECT count(*)::INTEGER AS n FROM projects')).toEqual([{ n: 2 }]);
  });

  it.each([
    ['empty', ''],
    ['over 10,000 characters', `SELECT 1${' '.repeat(10_000)}`],
  ])('is an invalid argument when it is %s', async (_, sql) => {
    const { canvas_id, server } = await stagedWith({ programmes: ['H2020'] });
    const { code } = await server.failure(dataframeQuery, { canvas_id, sql });
    expect(code).toBe(JsonRpcErrorCode.InvalidParams);
  });
});

describe('a query that does not end', () => {
  const ENDLESS = 'SELECT count(*) FROM range(1000000000) a, range(1000000000) b';

  /** Gives a query that has started time to run. */
  async function letItRun() {
    for (let turn = 0; turn < 100; turn += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  it('is stopped after 20 seconds, and the tables stay', async () => {
    const { canvas_id, rowsOf, server } = await stagedWith({ programmes: ['H2020'] });
    const clock = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(clock.signal);
    const call = server.failure(dataframeQuery, { canvas_id, sql: ENDLESS });
    await letItRun();
    clock.abort(new DOMException('The time is up.', 'TimeoutError'));
    const failure = await call;
    expect(timeout).toHaveBeenCalledWith(20_000);
    timeout.mockRestore();
    expect(failure).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      reason: 'query_timeout',
      message: 'The query was stopped after 20 seconds without a result.',
      hint: 'Filter or aggregate the staged tables further, then run euresearch_dataframe_query again.',
    });
    expect(await rowsOf('SELECT count(*)::INTEGER AS n FROM projects')).toEqual([{ n: 2 }]);
  });

  it('is stopped by its caller, which is no timeout', async () => {
    const { canvas_id, rowsOf, server } = await stagedWith({ programmes: ['H2020'] });
    const caller = new AbortController();
    const { signal } = caller;
    const call = server.failure(dataframeQuery, { canvas_id, sql: ENDLESS }, { signal });
    await letItRun();
    caller.abort(new Error('The caller left.'));
    const { code, message, reason } = await call;
    expect([code, reason]).toEqual([JsonRpcErrorCode.RequestCancelled, undefined]);
    expect(message).not.toContain('20 seconds');
    expect(await rowsOf('SELECT count(*)::INTEGER AS n FROM projects')).toEqual([{ n: 2 }]);
  });
});

// --- Canvas IDs ---

describe('a canvas_id', () => {
  /** Every tool that takes one, and the arguments that go with it. */
  const USES = [
    [dataframeDescribe, {}],
    [dataframeQuery, { sql: 'SELECT 1' }],
    [analyze, { stage: true, programmes: ['H2020'] }],
  ] as const;

  async function expectNotFound(server: ToolServer, canvas_id: string) {
    for (const [tool, input] of USES) {
      const { code, reason } = await server.failure(tool, { ...input, canvas_id });
      expect([tool.name, code, reason]).toEqual([
        tool.name,
        JsonRpcErrorCode.NotFound,
        'canvas_not_found',
      ]);
    }
    const { data, text } = await server.answer(dataframeDrop, { canvas_id });
    expect(data).toEqual({
      dropped: false,
      notice:
        'Nothing is staged under this canvas_id. It has expired, made room for newer tables, was deleted before, or was not copied exactly.',
    });
    expect(text).toContain('**Dropped:** no, nothing was staged.');
  }

  it('that nobody has is not found by any tool', async () => {
    await expectNotFound(await servers.start({ staging: true }), 'AAAAAAAAAA');
  });

  it('of a canvas that has expired is not found by any tool', async () => {
    const { canvas_id, server } = await stagedWith({ programmes: ['H2020'] });
    vi.setSystemTime('2026-06-16T08:00:00Z');
    await expectNotFound(server, canvas_id);
  });

  it('of someone else is not found by any tool, and stays theirs', async () => {
    const server = await servers.start({ staging: true });
    const owner = createMockContext({ tenantId: 'someone-else' });
    const { canvasId } = await getCanvas().acquire(undefined, owner);
    await expectNotFound(server, canvasId);
    expect(getCanvas().countForTenant(owner)).toBe(1);
  });

  it('trims surrounding whitespace on the dataframe tools but not on the optional staging ID', async () => {
    const { canvas_id, server } = await stagedWith({ programmes: ['H2020'] });
    const padded = { canvas_id: ` ${canvas_id} ` };
    const { data } = await server.answer(dataframeDescribe, padded);
    expect(data.programmes_covered).toEqual(['H2020']);
    const query = await server.answer(dataframeQuery, { ...padded, sql: 'SELECT 1 AS n' });
    expect(query.data.rows).toEqual([{ n: 1 }]);
    const stage = await server.failure(analyze, { stage: true, ...padded });
    expect(stage.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(stage.text).toContain('canvas_id: Expected a canvas ID exactly as an earlier response');
    const dropped = await server.answer(dataframeDrop, padded);
    expect(dropped.data).toEqual({ dropped: true });
    expect(dropped.text).toContain('**Dropped:** yes.');
  });

  it.each(['', ' ', 'projects', 'AAAAA AAAA'])('cannot be %j', async (canvas_id) => {
    const server = await servers.start({ staging: true });
    for (const [tool, input] of [...USES.slice(0, 2), [dataframeDrop, {}] as const]) {
      const { code, text } = await server.failure(tool, { ...input, canvas_id });
      expect(code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(text).toContain('canvas_id: Expected a canvas ID exactly as an earlier response');
    }
  });
});

// --- Drop ---

describe('deleting staged tables', () => {
  it('takes the canvas away with what is known of it, and is harmless twice', async () => {
    const { canvas_id, server } = await stagedWith({ programmes: ['H2020'] });
    const other = await server.answer(analyze, { stage: true, programmes: ['HORIZON'] });
    const context = createMockContext();
    expect(getCanvas().countForTenant(context)).toBe(2);

    const { data, text } = await server.answer(dataframeDrop, { canvas_id });
    expect(data).toEqual({ dropped: true });
    expect(text).toContain('**Dropped:** yes.');
    expect(getCanvas().countForTenant(context)).toBe(1);
    expect((await server.failure(dataframeDescribe, { canvas_id })).reason).toBe(
      'canvas_not_found',
    );
    expect((await server.answer(dataframeDrop, { canvas_id })).data.dropped).toBe(false);

    const kept = other.data.staged?.canvas_id ?? '';
    const described = await server.answer(dataframeDescribe, { canvas_id: kept });
    expect(described.data.programmes_covered).toEqual(['HORIZON']);
  });
});

describe('the way out of an error', () => {
  const RESTAGE = 'Stage the data again with euresearch_analyze_funding and stage set to true.';

  it.each([
    [
      analyze,
      { stage: true, programmes: ['H2020'] },
      'Repeat the call with stage set to true and without canvas_id.',
    ],
    [dataframeDescribe, {}, RESTAGE],
    [dataframeQuery, { sql: 'SELECT 1' }, RESTAGE],
  ])('from an unknown canvas is a call that works', async (tool, input, hint) => {
    const server = await servers.start({ staging: true });
    const failure = await server.failure(tool, { ...input, canvas_id: 'AAAAAAAAAA' });
    expect(failure).toMatchObject({ reason: 'canvas_not_found', hint });
    expect(failure.text).toContain(hint);
  });

  it('from a canvas that made room for another is staging again', async () => {
    vi.stubEnv('CANVAS_MAX_CANVASES_PER_TENANT', '1');
    const server = await servers.start({ staging: true });
    vi.unstubAllEnvs();
    const input = { stage: true, programmes: ['H2020'] };
    const { data } = await server.answer(analyze, input);
    const canvas_id = data.staged?.canvas_id ?? '';
    await server.answer(analyze, input);
    const failure = await server.failure(dataframeQuery, { canvas_id, sql: 'SELECT 1' });
    expect(failure).toMatchObject({ reason: 'canvas_not_found', hint: RESTAGE });
  });

  it('from an unknown table is the list of tables', async () => {
    const { canvas_id, server } = await stagedWith({ programmes: ['H2020'] });
    const sql = 'SELECT * FROM project';
    expect((await server.failure(dataframeQuery, { canvas_id, sql })).hint).toBe(
      'List the staged tables with euresearch_dataframe_describe.',
    );
  });
});

it('counts the organizations that the total has, also those without a name or PIC', async () => {
  const { rowsOf, server } = await stagedWith({});
  const { data } = await server.answer(analyze, {});
  expect(
    await rowsOf('SELECT count(DISTINCT organization_id)::INTEGER AS n FROM participations'),
  ).toEqual([{ n: data.total.organizations }]);
});
