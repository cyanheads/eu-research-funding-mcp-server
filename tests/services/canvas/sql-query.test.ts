/**
 * @fileoverview Tests for statement limits, pagination and concurrency through the SQL tool
 * over a real engine.
 * @module tests/services/canvas/sql-query.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { analyzeFunding } from '@/mcp-server/tools/definitions/analyze-funding.tool.js';
import { dataframeQuery } from '@/mcp-server/tools/definitions/dataframe-query.tool.js';
import { getCanvas } from '@/services/canvas/canvas-accessor.js';
import { useToolServers } from '../../helpers/tool-server.js';

const servers = useToolServers();
const analyze = analyzeFunding({ staging: true });

afterEach(() => {
  vi.restoreAllMocks();
});

async function staged() {
  const server = await servers.start({ staging: true });
  const { data } = await server.answer(analyze, { programmes: ['H2020', 'HORIZON'], stage: true });
  const canvas_id = data.staged?.canvas_id ?? '';
  const answer = (sql: string, limit = 100) =>
    server.answer(dataframeQuery, { canvas_id, sql, limit });
  return {
    answer,
    canvas_id,
    failure: (sql: string, limit = 100) =>
      server.failure(dataframeQuery, { canvas_id, sql, limit }),
    query: async (sql: string, limit?: number) => (await answer(sql, limit)).data,
  };
}

/** Aliases that each hold the one before twice. */
const doubled = (first: string, times: number) =>
  `SELECT ${first} AS a0, ${Array.from({ length: times }, (_, n) => `a${n} || a${n} AS a${n + 1}`).join(', ')} FROM projects`;

/** The same text many times. */
const many = (count: number, text: string) => Array.from({ length: count }, () => text).join(', ');

/** `write` around itself, with `first` in the middle. */
const nested = (levels: number, first: string, write: (inside: string) => string) =>
  Array.from({ length: levels }).reduce<string>((inside) => write(inside), first);

/** A collected text of a project, under the name `t`. */
const COLLECTED =
  "(SELECT project_id, string_agg(organization, '; ') AS t FROM participations GROUP BY 1)";

/** Each gives its rows in one order only. */
const ORDINARY = [
  'SELECT programme, country, role, count(*) AS n FROM participations JOIN projects USING (project_id) GROUP BY ALL ORDER BY ALL',
  "SELECT country, sum(CASE WHEN activity_type = 'HES' THEN eu_contribution_eur ELSE 0 END) AS hes FROM participations GROUP BY country ORDER BY country",
  'SELECT country, role, count(*) AS n FROM participations GROUP BY ROLLUP (country, role) ORDER BY 1 NULLS LAST, 2 NULLS LAST, 3',
  'SELECT programme, status, count(*) FROM projects GROUP BY GROUPING SETS ((programme, status), (programme), ()) ORDER BY 1 NULLS LAST, 2 NULLS LAST, 3',
  'SELECT programme, median(max_eu_contribution_eur), quantile_cont(max_eu_contribution_eur, [0.25, 0.75]) FROM projects GROUP BY 1 ORDER BY 1',
  'SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY organization_count) AS p50 FROM projects',
  'SELECT country, round(100 * sum(eu_contribution_eur) / sum(sum(eu_contribution_eur)) OVER (), 1) AS pct FROM participations GROUP BY country ORDER BY country',
  'SELECT a.organization AS a, b.organization AS b, count(DISTINCT a.project_id) AS n FROM participations a JOIN participations b ON a.project_id = b.project_id AND a.organization_id < b.organization_id GROUP BY 1, 2 ORDER BY 3 DESC, 1, 2',
  'SELECT organization, min(start_year) AS first, max(start_year) AS last FROM participations JOIN projects USING (project_id) GROUP BY 1 ORDER BY 1',
  "WITH s(id, partners, codes) AS (SELECT project_id, string_agg(organization, '; ' ORDER BY organization), string_agg(DISTINCT country, ', ' ORDER BY country) FROM participations GROUP BY 1) SELECT p.title, strftime(p.start_date, '%d.%m.%Y') AS start, s.partners, s.codes FROM projects p JOIN s ON s.id = p.project_id ORDER BY s.id",
  "SELECT acronym, start_date + INTERVAL 6 MONTH AS mid, end_date - start_date AS days, date_trunc('quarter', start_date) AS q FROM projects ORDER BY project_id",
  'SELECT * FROM (PIVOT (SELECT country, start_year FROM participations JOIN projects USING (project_id)) ON start_year IN (2020, 2022) USING count(*) GROUP BY country) ORDER BY country',
  'SELECT country, coalesce("2020", 0) + coalesce("2022", 0) AS n FROM (PIVOT (SELECT country, start_year FROM participations JOIN projects USING (project_id)) ON start_year IN (2020, 2022) USING count(*) GROUP BY country) ORDER BY country',
  'SELECT * FROM (UNPIVOT (SELECT programme, count(*) AS n, count(DISTINCT status) AS states FROM projects GROUP BY 1) ON n, states INTO NAME what VALUE number) ORDER BY 1, 2',
  'SELECT start_date, count(*) OVER (ORDER BY start_date RANGE BETWEEN INTERVAL 90 DAY PRECEDING AND CURRENT ROW) AS n FROM projects ORDER BY 1',
  "SELECT p.project_id, m.name FROM projects p ASOF JOIN (VALUES (DATE '2014-01-01', 'H2020'), (DATE '2021-01-01', 'Horizon Europe')) m(since, name) ON p.start_date >= m.since ORDER BY 1",
  'SELECT count(*) FROM projects ANTI JOIN participations USING (project_id)',
  'SELECT p.project_id, x.organization FROM projects p, LATERAL (SELECT organization FROM participations WHERE project_id = p.project_id ORDER BY organization LIMIT 1) x ORDER BY 1',
  "WITH RECURSIVE m AS (SELECT DATE '2020-01-01' AS d UNION ALL SELECT (d + INTERVAL 1 YEAR)::DATE FROM m WHERE d < DATE '2023-01-01') SELECT d, count(project_id) FROM m LEFT JOIN projects ON date_trunc('year', start_date) = d GROUP BY d ORDER BY d",
  'WITH RECURSIVE r AS (SELECT project_id, title, 1 AS n FROM projects UNION ALL SELECT project_id, title, n + 1 FROM r WHERE n < 3) SELECT n, count(*) FROM r GROUP BY n ORDER BY n',
  'SELECT project_id FROM projects p WHERE EXISTS (SELECT * FROM participations x WHERE x.project_id = p.project_id AND x.sme) ORDER BY 1',
  "SELECT regexp_extract(call, '(\\d{4})', 1) AS y, regexp_replace(title, '\\s+', ' ', 'g') AS t FROM projects ORDER BY project_id",
  'SELECT country, list(organization ORDER BY organization, project_id)[1:2] AS first FROM participations GROUP BY country ORDER BY country',
  "SELECT country, string_agg(organization, ', ' ORDER BY organization) OVER (PARTITION BY project_id) AS s FROM participations ORDER BY project_id, organization_id",
  'SELECT * REPLACE (upper(acronym) AS acronym) RENAME (start_year AS year) FROM projects ORDER BY project_id',
  'SELECT p.* EXCLUDE (title), x.city FROM projects p JOIN participations x USING (project_id) ORDER BY ALL',
  'SELECT typeof(start_date) AS a, typeof(project_id) AS b FROM projects LIMIT 1',
  'SELECT count(*) FROM main.projects',
  'DESCRIBE projects',
];

describe('SQL as people write it', () => {
  it.each<[string, string, unknown[][]]>([
    [
      'a ranking inside each group',
      `SELECT programme, project_id FROM projects
       QUALIFY row_number() OVER (PARTITION BY programme ORDER BY project_id) = 1 ORDER BY 1`,
      [
        ['H2020', '800001'],
        ['HORIZON', '101000001'],
      ],
    ],
    [
      'texts collected in a WITH, grouped by, and built on',
      `WITH s AS (SELECT project_id, string_agg(DISTINCT country, '+' ORDER BY country) AS c
         FROM participations GROUP BY 1)
       SELECT upper(concat('(', c, ')')) AS partners, count(*)::INTEGER FROM s GROUP BY ALL ORDER BY 1 LIMIT 1`,
      [['(BE+DE+FR+UK)', 1]],
    ],
    [
      'the first few of a list',
      'SELECT (list(project_id ORDER BY project_id))[:2] FROM projects',
      [[['101000001', '101000002']]],
    ],
    [
      'shares as a text',
      `SELECT programme, format('{:.0f}%', 100 * count(*) / sum(count(*)) OVER ()) FROM projects GROUP BY 1 ORDER BY 1`,
      [
        ['H2020', '50%'],
        ['HORIZON', '50%'],
      ],
    ],
    [
      'dates taken apart, and years counted up',
      `WITH RECURSIVE y(n) AS (SELECT 2020 UNION ALL SELECT n + 1 FROM y WHERE n < 2022)
       SELECT n, max(strftime(start_date, '%Y-%m')) FROM y LEFT JOIN projects ON year(start_date) = n GROUP BY 1 ORDER BY 1 LIMIT 1`,
      [[2020, '2020-02']],
    ],
    [
      'a pivot, tuples, and comments',
      `SELECT * FROM (PIVOT projects ON never_started IN (true) USING count(*)::INTEGER GROUP BY programme)
       WHERE (programme, 1) IN (('H2020', 1)) -- the older one`,
      [['H2020', 1]],
    ],
  ])('runs: %s', async (_, sql, expected) => {
    const { query } = await staged();
    const { columns, rows } = await query(sql);
    expect(rows.map((row) => columns.map((name) => row[name]))).toEqual(expected);
  });

  it.each(ORDINARY)('matches the engine’s rows and column names for %s', async (sql) => {
    const { canvas_id, query } = await staged();
    const engine = await getCanvas().acquire(canvas_id, createMockContext());
    const { columns, rows } = await engine.query(sql);
    expect(await query(sql, 1_000)).toMatchObject({ columns, rows });
  });

  /** The numbers from 0 to 29,999, one after the other: 138,890 characters. */
  const LONG = "(SELECT string_agg(range, '') AS t FROM range(30000))";

  it.each<[string, string, Record<string, unknown>]>([
    [
      'a long text of each group in a subquery',
      `SELECT country, length(t)::INTEGER AS n, left(t, 5) AS first FROM (SELECT 'DE' AS country, t FROM ${LONG})`,
      { country: 'DE', n: 138_890, first: '01234' },
    ],
    [
      'the first few of a long list that a WITH collects',
      'WITH s AS (SELECT list(range ORDER BY range) AS l FROM range(100000)) SELECT l[1:2] AS first, len(l)::INTEGER AS n FROM s',
      { first: ['0', '1'], n: 100_000 },
    ],
    [
      'a long text beside other columns',
      `SELECT programme, length(t)::INTEGER AS n FROM (SELECT p.programme, s.t FROM projects p, (SELECT string_agg(range, '') AS t FROM range(10000)) s) ORDER BY 1 LIMIT 1`,
      { programme: 'H2020', n: 38_890 },
    ],
    [
      '800 titles in one concat',
      `SELECT strlen(concat(${many(800, 't')}))::INTEGER AS n FROM (SELECT '${'x'.repeat(240)}' AS t)`,
      { n: 192_000 },
    ],
    [
      'a CUBE of 7 columns over a join',
      'SELECT count(*)::INTEGER AS n FROM (SELECT 1 FROM participations JOIN projects USING (project_id) WHERE country IS NULL GROUP BY CUBE (country, city, role, sme, pic, status, organization))',
      { n: 1 },
    ],
    ['a SUMMARIZE of 400 columns', `SUMMARIZE SELECT ${many(400, '1')}`, { count: '1' }],
    [
      // The time the engine takes to plan these grows much faster than their number.
      '80 subqueries in FROM',
      `SELECT count(*)::INTEGER AS n FROM ${many(80, '(SELECT 1)')}`,
      { n: 1 },
    ],
    [
      '80 subqueries that each read a table',
      `SELECT ${many(80, '(SELECT count(*) FROM projects)')}`,
      { '(SELECT count_star() FROM projects)_79': '4' },
    ],
    [
      'a WITH whose parts each read the one before twice',
      `WITH t0 AS (SELECT 1 AS n), ${Array.from({ length: 14 }, (_, n) => `t${n + 1} AS (SELECT a.n FROM t${n} a JOIN t${n} b USING (n))`).join(', ')} SELECT n FROM t14`,
      { n: 1 },
    ],
    [
      'a pivot of 1,500 columns',
      `SELECT * FROM (PIVOT projects ON start_year IN (${Array.from({ length: 1_500 }, (_, n) => n + 600).join(', ')}) USING first(title))`,
      { '2099': null },
    ],
  ])('takes %s', async (_, sql, expected) => {
    const { query } = await staged();
    expect((await query(sql)).rows[0]).toMatchObject(expected);
  });

  it('names a collected column without a name as the engine does', async () => {
    const { query } = await staged();
    const sql =
      "SELECT * FROM (SELECT programme, STRING_AGG( project_id,',' ) FROM projects GROUP BY 1)";
    expect((await query(sql)).columns).toEqual(['programme', "string_agg(project_id, ',')"]);
  });

  it('finds an accent in either Unicode form', async () => {
    const { query } = await staged();
    const found =
      "SELECT DISTINCT country FROM participations WHERE organization ILIKE '%université%'";
    expect((await query(found.normalize('NFC'))).rows).toEqual([{ country: 'FR' }]);
    expect((await query(found.normalize('NFD'))).rows).toEqual([{ country: 'FR' }]);
  });

  it.each(['‘BE’', '“BE”'])('says which quotes to use in place of %s', async (text) => {
    const { failure } = await staged();
    const refused = await failure(`SELECT city FROM participations WHERE country = ${text}`);
    expect(refused.reason).toBe('invalid_sql');
    expect(refused.message).toContain(`Referenced column "${text}" not found`);
    expect(refused.hint).toBe("Put texts between straight quotes, as in country = 'DE'.");
    expect(refused.text).toContain(`Recovery: ${refused.hint}`);
  });
});

describe('a statement', () => {
  it.each([
    ["SELECT repeat('x', 3)", 'The function repeat is not available here.'],
    ['SELECT "REPEAT"(acronym, 2) FROM projects', 'The function repeat is not available here.'],
    ['SELECT to_json(title) FROM projects', 'The function to_json is not available here.'],
    ['SELECT list_transform([1, 2], x -> x + 1)', 'The function list_transform is not available'],
    ['SELECT title::JSON FROM projects', 'A cast to JSON is not available here.'],
    ["SELECT replace(title, 'a', topic) FROM projects", 'replace with these arguments'],
    ["SELECT format('{:9999}', 1)", 'format with these arguments'],
    ["SELECT regexp_extract(title, '(a)(b)', ['x', 'y']) FROM projects", 'regexp_extract with'],
    ["SELECT {'a': title} FROM projects", 'The function struct_pack is not available here.'],
    ['SELECT p FROM projects p', 'The table p as a value is not available here.'],
    ["SELECT sum(COLUMNS('_eur$')) FROM projects", 'COLUMNS, or a star inside an expression,'],
    ["SELECT * LIKE '%date' FROM projects", 'COLUMNS, or a star inside an expression,'],
    ['SELECT list(city) OVER () FROM participations', 'list with OVER is not available here.'],
    [`SELECT len(range(${'9'.repeat(400)}, ${'9'.repeat(400)}))`, 'range with these arguments'],
    [
      'WITH RECURSIVE r AS (SELECT 1 AS n UNION ALL SELECT n + 1 FROM r WHERE n < length(list_transform([n], x -> x))) SELECT n FROM r',
      'The function list_transform is not available',
    ],
    [
      "WITH RECURSIVE r AS (SELECT 'x' AS t UNION ALL SELECT t || 'x' FROM r WHERE length(t) < 9) SELECT t FROM r",
      'A recursive query that makes a text or list longer each time',
    ],
  ])('says what is not available in %s', async (sql, message) => {
    const { failure } = await staged();
    const refused = await failure(sql);
    expect(refused).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      reason: 'denied_function',
    });
    expect(refused.message).toContain(message);
    expect(refused.hint).toBeTruthy();
    expect(refused.text).toContain(`Recovery: ${refused.hint}`);
  });

  /** This many tables, each joined to the one before by a condition. */
  const joined = (count: number) =>
    `SELECT count(*) FROM projects t0 ${Array.from({ length: count - 1 }, (_, n) => `JOIN projects t${n + 1} ON t${n}.start_year = t${n + 1}.start_year`).join(' ')}`;

  it.each([
    [
      doubled('start_year', 13).replaceAll('||', '+'),
      'has more than 10,000 expressions. It goes above that in: a12',
      'Compute a repeated expression in a common table expression',
    ],
    [
      `SELECT acronym, concat(${many(900, 'title')}) AS t FROM (SELECT acronym, rpad(title, 100, '.') AS title FROM projects)`,
      `makes more than 200,000 characters of text from one row. It goes above that in: concat(${many(10, 'title')}, tit…`,
      'as in left(title, 100)',
    ],
    [
      'SELECT count(*) FROM projects GROUP BY CUBE (project_id, acronym, title, programme, call, topic, status, start_year, end_date)',
      'has more than 10,000 expressions. It goes above that in: GROUP BY',
      'group by fewer columns',
    ],
    [
      `SELECT count(*) FROM ${many(351, '(SELECT 1)')}`,
      'has more than 350 tables and subqueries.',
      'in place of a subquery for each value',
    ],
    [joined(65), 'joins more than 64 tables and subqueries.', 'in place of a join for each value'],
    [
      `SELECT ${many(120, 't')} FROM (SELECT rpad(title, 2500, '.') AS t FROM projects)`,
      'can give rows of more than 600,000 characters.',
      'Select fewer columns',
    ],
  ])('above a limit says which, where, and what to write: %#', async (sql, message, hint) => {
    const { failure } = await staged();
    const refused = await failure(sql);
    expect(refused.reason).toBe('query_too_large');
    expect(refused.message).toBe(`Written out in full, the query ${message}`);
    expect(refused.hint).toContain(hint);
    expect(refused.text).toContain(`Recovery: ${refused.hint}`);
  });

  it('counts a condition between any two columns as a join, however it is written', async () => {
    const { failure } = await staged();
    const tables = Array.from({ length: 65 }, (_, n) => `projects t${n}`).join(', ');
    for (const sql of [
      `SELECT count(*) FROM ${tables} WHERE t0.start_year = t1.start_year`,
      `SELECT count(*) FROM ${tables} NATURAL JOIN projects`,
      `SELECT count(*) FROM (SELECT t0.title AS a, t1.title AS b FROM ${tables}) WHERE a > b`,
    ]) {
      expect((await failure(sql)).message).toContain('joins more than 64 tables and subqueries');
    }
  });

  const TEXTS = 'makes more than 200,000 characters of text from one row';

  it.each<[string, string, string]>([
    [
      'lists that are added to themselves',
      `SELECT len(l) FROM ${nested(12, '(SELECT [title] AS l FROM projects)', (s) => `(SELECT l + l AS l FROM ${s})`)}`,
      TEXTS,
    ],
    [
      'quotes in a text in a list in a text',
      `SELECT strlen(${nested(20, "''''", (s) => `[${s}]::VARCHAR`)})`,
      TEXTS,
    ],
    [
      'a star with REPLACE',
      `SELECT strlen(title) FROM ${nested(3, 'projects', (s) => `(SELECT * REPLACE (concat(${many(40, 'title')}) AS title) FROM ${s})`)}`,
      TEXTS,
    ],
    [
      'a star with RENAME',
      `SELECT strlen(concat(${many(20, 'sme')})) FROM (SELECT * EXCLUDE (sme) RENAME (t AS sme) FROM (SELECT *, 1 AS sme FROM ${COLLECTED}))`,
      TEXTS,
    ],
    [
      'a column of the query around it, with the name of one inside',
      `SELECT (SELECT strlen(concat(${many(20, 'o.t')})) FROM (SELECT 1 AS t) AS i) FROM ${COLLECTED} AS o`,
      TEXTS,
    ],
    [
      'the second side of a UNION',
      `SELECT strlen(concat(${many(20, 't')})) FROM (SELECT 'x' AS t UNION ALL SELECT t FROM ${COLLECTED})`,
      TEXTS,
    ],
    [
      'a column of a pivot, with the name of another',
      `SELECT strlen(concat(${many(20, 'v."1"')})) FROM (PIVOT (SELECT t, 1 AS y FROM ${COLLECTED}) ON y IN (1) USING first(t)) AS v, (SELECT 1 AS "1") AS w`,
      TEXTS,
    ],
    [
      'every aggregate of a pivot',
      `SELECT * FROM (PIVOT projects ON start_year IN (${Array.from({ length: 900 }, (_, n) => n).join(', ')}) USING first(concat(${many(9, 'title')})))`,
      TEXTS,
    ],
    [
      'a WITH that is not to be kept, each time that it is read',
      `WITH t0 AS (SELECT 1 AS n), ${Array.from({ length: 14 }, (_, n) => `t${n + 1} AS NOT MATERIALIZED (SELECT a.n FROM t${n} a, t${n} b)`).join(', ')} SELECT n FROM t14`,
      'has more than 350 tables and subqueries',
    ],
    [
      'a value for each of many quantiles',
      `SELECT quantile_disc(t, [${many(200, '0.5')}]) FROM ${COLLECTED}`,
      TEXTS,
    ],
    [
      'stars of stars',
      `SELECT count(*) FROM ${nested(4, 'projects', (s) => `(SELECT ${many(10, '*')} FROM ${s})`)}`,
      'has more than 10,000 expressions',
    ],
    ['SUMMARIZE', `SUMMARIZE SELECT ${many(600, '1')}`, 'has more than 10,000 expressions'],
  ])('counts %s', async (_, sql, excess) => {
    const { failure } = await staged();
    const refused = await failure(sql);
    expect(refused.reason).toBe('query_too_large');
    expect(refused.message).toContain(`Written out in full, the query ${excess}.`);
  });

  it('that needs more working space than one query has says so', async () => {
    vi.stubEnv('CANVAS_DEFAULT_MEMORY_LIMIT_MB', '64');
    const { failure, query } = await staged();
    const refused = await failure(
      'SELECT len(list(a.range)) FROM range(100000) a, range(100000) b',
    );
    expect(refused).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      reason: 'query_too_large',
      message: 'The query needs more working space than one query has here.',
    });
    expect(refused.text).toContain(`Recovery: ${refused.hint}`);
    expect((await query('SELECT count(*)::INTEGER AS n FROM projects')).rows).toEqual([{ n: 4 }]);
  });

  it('with a NUL character is refused whole', async () => {
    const { failure } = await staged();
    const refused = await failure('SELECT 1 AS n \0 FROM nowhere');
    expect(refused).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      reason: 'invalid_sql',
      message: 'The SQL holds a NUL character.',
    });
    expect(refused.text).toContain(`Recovery: ${refused.hint}`);
  });

  it('can collect less the more texts it makes of what it collects', async () => {
    const { failure, query } = await staged();
    const collected = (count: number) => `(SELECT string_agg('x', '') AS t FROM range(${count}))`;
    for (const [most, use] of [
      [500_000, 't'],
      [100_000, 'length(upper(t))'],
      [50_000, 'length(concat(t, t, t))'],
      [15_000, `length(concat(${many(10, 't')}))`],
    ] as const) {
      expect.soft((await query(`SELECT ${use} FROM ${collected(most)}`)).row_count, use).toBe(1);
      const refused = await failure(`SELECT ${use} FROM ${collected(most + 1)}`);
      expect.soft(refused.reason, use).toBe('query_too_large');
      expect
        .soft(refused.message)
        .toBe(
          `string_agg('x', '') made more than ${most.toLocaleString('en')} characters, the most for how this query uses it.`,
        );
      expect.soft(refused.hint).toContain("as in left(string_agg(organization, '; '), 500)");
      expect.soft(refused.text).toContain(`Recovery: ${refused.hint}`);
    }
    const [row] = (await query(`${collected(600_000)}`)).rows;
    expect(row?.t).toHaveLength(600_000);
  });

  it('names the one that is too long among several', async () => {
    const { failure } = await staged();
    const refused = await failure(
      "SELECT concat(a, b) FROM (SELECT string_agg('x', '') AS a, string_agg('yy', '') AS b FROM range(60000))",
    );
    expect(refused.message).toBe(
      "string_agg('yy', '') made more than 100,000 characters, the most for how this query uses it.",
    );
  });

  it('can collect up to 15,000 characters for each row with OVER', async () => {
    const { failure, query } = await staged();
    const over = (count: number) =>
      `SELECT max(length(t))::INTEGER AS n FROM (SELECT string_agg('x', '') OVER () AS t FROM range(${count}))`;
    expect((await query(over(15_000))).rows).toEqual([{ n: 15_000 }]);
    expect((await failure(over(15_001))).message).toContain('made more than 15,000 characters');
  });
});

describe('a result', () => {
  const ordered =
    "SELECT i, string_agg('x','') AS t FROM range(11) r(i) CROSS JOIN range(185000) GROUP BY i ORDER BY i";

  it('respects an explicit SQL limit and offset for wide rows', async () => {
    const { query } = await staged();
    const page = await query(`${ordered} LIMIT 10`, 10);
    expect(page.truncated).toBe(false);
    expect(page.rows.map(({ i }) => i)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
    const last = await query(`${ordered} OFFSET 10`, 10);
    expect(last.truncated).toBe(false);
    expect(last.rows).toEqual([{ i: '10', t: 'x'.repeat(185_000) }]);
    expect((await query(`${ordered} OFFSET 11`, 10)).rows).toEqual([]);
  });

  it('uses the extra row only to signal continuation', async () => {
    const { answer } = await staged();
    const { data, text } = await answer(ordered, 10);
    expect(data.row_count).toBe(10);
    expect(data.truncated).toBe(true);
    expect(data.rows.map(({ i }) => i)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
    expect(text).toContain('Truncated: yes');
    expect(text).toContain(`| 9 | ${'x'.repeat(185_000)} |`);
    expect(text).not.toContain('| 10 |');
    expect(text).toContain('OFFSET');
  });

  it('returns a whole aggregate on either side of 2 MB', async () => {
    const { answer } = await staged();
    const wide = (count: number) => `SELECT string_agg('x', '') AS t FROM range(${count})`;
    for (const count of [1_990_000, 2_000_000, 2_100_000]) {
      const { data, text } = await answer(wide(count));
      expect(data.truncated).toBe(false);
      expect(data.rows).toEqual([{ t: 'x'.repeat(count) }]);
      expect(text).toContain(`| ${'x'.repeat(count)} |`);
    }
  });

  it.each([
    ["SELECT string_agg(chr(1), '') AS t FROM range(1000000)", 1_000_000],
    ['SELECT histogram(i) AS t FROM range(100000) r(i)', 100_000],
  ] as const)('keeps values that expand as JSON: %s', async (sql, length) => {
    const { query } = await staged();
    const { rows } = await query(sql);
    expect(rows[0]?.t).toHaveLength(length);
    expect(Buffer.byteLength(JSON.stringify(rows))).toBeGreaterThan(2_000_000);
  });

  it('returns wide rows up to the requested limit and the row cap', async () => {
    const { query } = await staged();
    const sql = "SELECT i, rpad('x', 9999, 'y') AS t FROM range(5000) r(i) ORDER BY i";
    const full = await query(sql, 1_000);
    expect(full.row_count).toBe(1_000);
    expect(full.truncated).toBe(true);
    expect(full.rows.at(-1)).toEqual({ i: '999', t: `x${'y'.repeat(9_998)}` });
    const { row_count, rows, truncated } = await query(sql, 100);
    expect([row_count, truncated, rows.at(-1)?.i]).toEqual([100, true, '99']);
  });
});

describe('statements of several callers', () => {
  const ENDLESS = 'SELECT count(*) FROM range(1000000000) a, range(1000000000) b';

  it('run two at a time, and the time of one that waits counts from its call', async () => {
    const { failure, query } = await staged();
    const clocks = Array.from({ length: 3 }, () => new AbortController());
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    for (const { signal } of clocks) timeout.mockReturnValueOnce(signal);
    const calls = clocks.map(() => failure(ENDLESS));
    await vi.waitFor(() => expect(timeout).toHaveBeenCalledTimes(3));
    clocks[2]?.abort(new DOMException('The time is up.', 'TimeoutError'));
    expect(await calls[2]).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      reason: 'query_timeout',
      message: 'Other queries were still running after 20 seconds, so this one was not run.',
      hint: 'Send the same query again in a few seconds.',
    });
    for (const clock of clocks) clock.abort(new DOMException('The time is up.', 'TimeoutError'));
    expect((await calls[0])?.reason).toBe('query_timeout');
    expect((await calls[1])?.reason).toBe('query_timeout');
    timeout.mockRestore();
    expect((await query('SELECT 1 AS n')).rows).toEqual([{ n: 1 }]);
  });

  it('wait in a line of 100, and the next one is asked to come back', async () => {
    const { failure, query } = await staged();
    const clock = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(clock.signal);
    const running = [failure(ENDLESS), failure(ENDLESS)];
    const waiting = Array.from({ length: 100 }, () => failure(ENDLESS));
    await vi.waitFor(() => expect(timeout).toHaveBeenCalledTimes(102));
    const refused = await failure('SELECT 1');
    expect(refused).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      reason: 'query_timeout',
      message: 'Too many other queries are waiting, so this one was not run.',
      hint: 'Send the same query again in a few seconds.',
    });
    expect(refused.text).toContain(`Recovery: ${refused.hint}`);
    clock.abort(new DOMException('The time is up.', 'TimeoutError'));
    await Promise.all([...running, ...waiting]);
    timeout.mockRestore();
    expect((await query('SELECT 1 AS n')).rows).toEqual([{ n: 1 }]);
  });
});
