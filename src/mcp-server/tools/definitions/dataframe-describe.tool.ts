/**
 * @fileoverview Lists the tables staged for SQL: their columns, how to add up their money, and which
 * projects they hold.
 * @module mcp-server/tools/definitions/dataframe-describe.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { CanvasIdSchema } from '@cyanheads/mcp-ts-core/canvas';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { getCanvas, leaveHintToTool } from '@/services/canvas/canvas-accessor.js';
import { readStagedContext } from '@/services/canvas/staged-context.js';
import { MONEY_NOTE, STAGED_TABLES, type StagedTableName } from '@/services/canvas/types.js';
import { CONTEXT_FIELDS, CONTEXT_TRAILER } from '../answer-context.js';
import { markdownTable } from '../markdown-table.js';
import { formatCount } from '../money.js';
import { joinNotices, mirrorAsOf } from '../notices.js';

const TABLE_NAMES = Object.keys(STAGED_TABLES) as StagedTableName[];

const TableSchema = z
  .object({
    name: z.string().describe('Table name in SQL.'),
    row_count: z.number().describe('Rows in the table.'),
    columns: z
      .array(
        z
          .object({
            name: z.string().describe('Column name in SQL.'),
            type: z.string().describe('DuckDB type.'),
            meaning: z.string().describe('What the column holds, and where it is null.'),
          })
          .describe('One column.'),
      )
      .describe('Columns in table order.'),
  })
  .describe('One staged table.');

type Table = z.infer<typeof TableSchema>;

const INCOMPLETE_NOTICE =
  'Tables are missing on this canvas. Either they are being staged right now, and this call shows them when repeated in a few seconds, or staging failed, and euresearch_analyze_funding with stage set to true and this canvas_id stages them again.';

const FILTERED_PARTICIPATIONS_NOTICE =
  'The table participations holds only the rows that meet the participant filters, not whole consortia. To see the partners too, stage again and choose the projects with with_organizations or with_countries, which keep every participant.';

function formatTable({ columns, name, row_count }: Table): string {
  return [
    `### ${name} (${formatCount(row_count)} ${row_count === 1 ? 'row' : 'rows'})`,
    markdownTable(
      [
        { header: 'Column', cell: (column) => escapeMarkdownInline(column.name) },
        { header: 'Type', cell: ({ type }) => type },
        { header: 'Meaning', cell: ({ meaning }) => escapeMarkdownInline(meaning) },
      ],
      columns,
    ),
  ].join('\n\n');
}

export const dataframeDescribe = tool('euresearch_dataframe_describe', {
  title: 'Describe staged EU funding tables',
  description:
    'List the tables that euresearch_analyze_funding staged for SQL: projects, with one row per project counted, and participations, with one row for each organization in a project, joined on project_id. Returns every column with its type and meaning, how to add up the euro columns without counting money twice, the filters and programmes the rows come from, and when the tables expire. Read it before the first euresearch_dataframe_query on a canvas_id.',
  annotations: { readOnlyHint: true, openWorldHint: false },
  input: z.object({
    canvas_id: CanvasIdSchema.describe(
      'canvas_id of a staged result, from euresearch_analyze_funding with stage set to true.',
    ),
  }),
  output: z.object({
    tables: z.array(TableSchema).describe('projects and participations.'),
    money_note: z.string().describe('How to add up the euro columns.'),
    expires_at: z
      .string()
      .describe('When the tables are deleted. Every use of the canvas_id moves it back.'),
  }),
  enrichment: {
    notice: CONTEXT_FIELDS.notice,
    applied_filters: CONTEXT_FIELDS.applied_filters.optional(),
    programmes_covered: CONTEXT_FIELDS.programmes_covered.optional(),
    mirror_as_of: CONTEXT_FIELDS.mirror_as_of.optional(),
  },
  enrichmentTrailer: {
    notice: CONTEXT_TRAILER.notice,
    applied_filters: CONTEXT_TRAILER.applied_filters,
    programmes_covered: CONTEXT_TRAILER.programmes_covered,
    mirror_as_of: CONTEXT_TRAILER.mirror_as_of,
  },
  errors: [
    {
      reason: 'canvas_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'The canvas_id does not exist or has expired.',
      retryable: false,
      thrownBy: 'service',
      recovery: 'Stage the data again with euresearch_analyze_funding and stage set to true.',
    },
  ],

  async handler({ canvas_id }, ctx) {
    const canvas = await getCanvas()
      .acquire(canvas_id, ctx, { signal: ctx.signal })
      .catch(leaveHintToTool);
    const staged = await canvas.describe({ signal: ctx.signal });
    const context = await readStagedContext(canvas_id, ctx);
    const tables = TABLE_NAMES.flatMap((name) => {
      const table = staged.find((entry) => entry.name === name);
      if (!table) return [];
      const columns = STAGED_TABLES[name].map(({ meaning, name: column, type }) => ({
        name: column,
        type,
        meaning,
      }));
      return [{ name, row_count: table.rowCount, columns }];
    });
    const isComplete = context !== null && tables.length === TABLE_NAMES.length;

    ctx.enrich({
      notice: joinNotices({
        scope: isComplete ? null : INCOMPLETE_NOTICE,
        filters: context?.participations_filtered ? FILTERED_PARTICIPATIONS_NOTICE : null,
      }),
      ...(context && {
        applied_filters: context.applied_filters,
        programmes_covered: context.programmes,
        mirror_as_of: mirrorAsOf(context.loaded),
      }),
    });
    ctx.log.info('Described staged tables.', {
      rows: tables.map(({ row_count }) => row_count),
      isComplete,
    });
    return { tables, money_note: MONEY_NOTE, expires_at: canvas.expiresAt };
  },

  format: ({ expires_at, money_note, tables }) => [
    {
      type: 'text',
      text: [
        `**Adding up money:** ${escapeMarkdownInline(money_note)}`,
        ...(tables.length > 0 ? tables.map(formatTable) : ['**Tables:** none.']),
        `**Expires:** ${expires_at}, later with every use.`,
      ].join('\n\n'),
    },
  ],
});
