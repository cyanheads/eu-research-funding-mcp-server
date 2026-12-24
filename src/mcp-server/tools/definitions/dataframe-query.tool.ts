/**
 * @fileoverview Runs one SELECT over the tables staged for SQL.
 * @module mcp-server/tools/definitions/dataframe-query.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { CanvasIdSchema } from '@cyanheads/mcp-ts-core/canvas';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { querySql } from '@/services/canvas/sql-query.js';
import { CONTEXT_FIELDS, CONTEXT_TRAILER } from '../answer-context.js';
import { applyCountLimit } from '../count-limit.js';
import { markdownTable } from '../markdown-table.js';
import { countOf, formatCount } from '../money.js';
import { joinNotices } from '../notices.js';

const MAX_ROWS = 1_000;

const NO_ROWS_NOTICE =
  "The query ran and gave no rows. If that is unexpected, compare its conditions with the values stored, for example with SELECT DISTINCT country FROM participations. Text compared with = has to match exactly, and codes are in capitals. For part of a name, use ILIKE '%name%'.";

function formatValue(value: unknown): string {
  return escapeMarkdownInline(
    typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value),
  );
}

export const dataframeQuery = tool('euresearch_dataframe_query', {
  title: 'Query staged EU funding tables with SQL',
  description:
    'Run one SQL SELECT over the tables that euresearch_analyze_funding staged: projects, with one row per project, and participations, with one row for each organization in a project, joined on project_id. Use it for what group_by cannot give, such as a cross-tab over more than two fields, a ranking inside each group, a median, or which organizations appear together. Read euresearch_dataframe_describe first for the columns and for which euro columns must not be added up after a join. The tables cannot be changed, and results are not kept.',
  annotations: { readOnlyHint: true, openWorldHint: false },
  input: z.object({
    canvas_id: CanvasIdSchema.describe(
      'canvas_id of a staged result, from euresearch_analyze_funding with stage set to true.',
    ),
    sql: z
      .string()
      .min(1)
      .max(10_000)
      .describe(
        'One SELECT in DuckDB SQL, WITH included, of at most 10,000 characters. Aggregates, window functions, and functions for numbers, dates, and texts are available; lambdas, COLUMNS, structs, JSON, and functions that repeat a text are not. The rows can take 2 MB. Example: SELECT country, round(sum(eu_contribution_eur), 2) AS eur FROM participations GROUP BY country ORDER BY eur DESC.',
      ),
    limit: z
      .number()
      .min(1)
      .default(100)
      .describe('Rows to return. Default 100, at most 1,000 per call.'),
  }),
  output: z.object({
    row_count: z.number().describe('Rows returned.'),
    truncated: z.boolean().describe('Whether the query gives more rows than were returned.'),
    columns: z
      .array(z.string())
      .describe(
        'Keys of each row, in the order of the SELECT. A repeated column name gets a number, as in project_id_1.',
      ),
    rows: z
      .array(z.looseObject({}).describe('One row, by column name.'))
      .describe(
        'Rows in the order of the query. count(*) and sums of whole numbers are 64-bit and come as strings; add ::INTEGER to get numbers. Dates are YYYY-MM-DD.',
      ),
  }),
  enrichment: { notice: CONTEXT_FIELDS.notice },
  enrichmentTrailer: { notice: CONTEXT_TRAILER.notice },
  errors: [
    {
      reason: 'canvas_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'The canvas_id does not exist or has expired.',
      retryable: false,
      thrownBy: 'service',
      recovery: 'Stage the data again with euresearch_analyze_funding and stage set to true.',
    },
    {
      reason: 'missing_table',
      code: JsonRpcErrorCode.NotFound,
      when: 'The query reads a table that is not staged.',
      retryable: false,
      thrownBy: 'service',
      recovery: 'List the staged tables with euresearch_dataframe_describe.',
    },
    {
      reason: 'query_timeout',
      code: JsonRpcErrorCode.Timeout,
      when: 'The query has not finished 20 seconds after the call, the wait for other queries included.',
      retryable: false,
      thrownBy: 'service',
      recovery:
        'Filter or aggregate the staged tables further, then run euresearch_dataframe_query again.',
    },
    {
      reason: 'invalid_sql',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The SELECT has a syntax error, or names a column that does not exist.',
      retryable: false,
      thrownBy: 'service',
      recovery:
        'Correct what the message names. euresearch_dataframe_describe lists the columns of each table.',
    },
    {
      reason: 'sql_parse_error',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The SQL cannot be split into statements.',
      retryable: false,
      thrownBy: 'service',
      recovery: 'Correct the syntax that the message points at, and send one SELECT.',
    },
    {
      reason: 'multi_statement',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The SQL holds more than one statement.',
      retryable: false,
      thrownBy: 'service',
      recovery: 'Send one SELECT per call, or join the statements with WITH.',
    },
    {
      reason: 'non_select_statement',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The statement is not a SELECT.',
      retryable: false,
      thrownBy: 'service',
      recovery: 'Rewrite the statement as one SELECT. The staged tables cannot be changed.',
    },
    {
      reason: 'sql_read_only',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The query names a file, or would write.',
      retryable: false,
      thrownBy: 'service',
      recovery: 'Read only the staged tables projects and participations.',
    },
    {
      reason: 'denied_function',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The query uses a function, a cast, or another part of SQL that is not available here.',
      retryable: false,
      thrownBy: 'service',
      recovery:
        'Replace what the message names. Aggregates, window functions, arithmetic, dates, and text functions such as concat, lower, and substring are available.',
    },
    {
      reason: 'query_too_large',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Written out in full, the query has more than 10,000 expressions, 350 tables and subqueries (64 when conditions join them), 200,000 characters of text made from one row, or 600,000 characters in a row of the result, or a text or list that it collects is too long for how the query uses it, or it needs more working space than one query has.',
      retryable: false,
      thrownBy: 'service',
      recovery:
        'Shorten the part that the message names, aggregate or filter in a first common table expression, or split the work over several queries.',
    },
    {
      reason: 'result_too_large',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The rows take more than 2 MB. No row is returned then.',
      retryable: false,
      thrownBy: 'service',
      recovery:
        'Select fewer columns, cut long texts, as in left(title, 100), or set a lower limit and page with ORDER BY and OFFSET.',
    },
    {
      reason: 'denied_function_in_plan',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A function that is not allowed shows up in the plan of the query.',
      retryable: false,
      thrownBy: 'service',
      recovery: 'Take out the function that the message names.',
    },
    {
      reason: 'plan_operator_not_allowed',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The plan of the query has a step that is not allowed.',
      retryable: false,
      thrownBy: 'service',
      recovery: 'Write the query with plain joins, aggregates, and window functions.',
    },
    {
      reason: 'sql_execution_error',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The query fails on a value while it runs, such as a cast.',
      retryable: false,
      thrownBy: 'service',
      recovery: 'Use TRY_CAST, or filter out the rows with the value that the message names.',
    },
    {
      reason: 'system_catalog_access',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The query names a system table, or uses the name of one for a column.',
      retryable: false,
      thrownBy: 'service',
      recovery:
        'List tables and columns with euresearch_dataframe_describe, and rename such an alias.',
    },
    {
      reason: 'limit_above_cap',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A count is above its cap, on a server set to refuse it rather than lower it.',
      retryable: false,
      thrownBy: 'service',
      recovery: 'Lower the value to the cap named in this message.',
    },
  ],

  async handler(input, ctx) {
    const { limit, notice: limitNotice } = applyCountLimit(input.limit, MAX_ROWS);
    const { canvas_id, sql } = input;
    const startedAt = performance.now();
    const {
      columns,
      rowCount,
      rows,
      truncated = false,
    } = await querySql({ canvas_id, limit, sql }, ctx);

    ctx.enrich({
      notice: joinNotices({
        limits: [
          limitNotice,
          truncated
            ? `The query gives more than the ${formatCount(limit)} rows returned. Aggregate them in SQL, or page through them with ORDER BY and an OFFSET that is ${limit} higher in each call.`
            : null,
        ],
        zeroHits: rowCount === 0 ? NO_ROWS_NOTICE : null,
      }),
    });
    ctx.log.info('Queried staged tables.', {
      columns: columns.length,
      durationMs: Math.round(performance.now() - startedAt),
      rows: rowCount,
      truncated,
    });
    return { row_count: rowCount, truncated, columns, rows };
  },

  format: ({ columns, row_count, rows, truncated }) => [
    {
      type: 'text',
      text: [
        `**${countOf(row_count, 'row', 'rows')}.** Truncated: ${truncated ? 'yes' : 'no'}.`,
        rows.length === 0
          ? `Columns: ${columns.map(formatValue).join(', ')}`
          : markdownTable(
              columns.map((column) => ({
                header: formatValue(column),
                cell: (row: Record<string, unknown>) => formatValue(row[column]),
              })),
              rows,
            ),
      ].join('\n\n'),
    },
  ],
});
