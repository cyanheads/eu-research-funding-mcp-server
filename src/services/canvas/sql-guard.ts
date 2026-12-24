/**
 * @fileoverview Checks a statement before the engine prepares it: the functions and types it uses,
 * and how large it is once it is written out. A text or list that it collects inside a subquery or
 * another function is kept to a length as it runs.
 * @module services/canvas/sql-guard
 */

import { z } from '@cyanheads/mcp-ts-core';
import type { CanvasInstance } from '@cyanheads/mcp-ts-core/canvas';
import { McpError, validationError } from '@cyanheads/mcp-ts-core/errors';
import { collectedTooLong, queryTooLarge } from './sql-refusals.js';
import {
  MAX_COLLECTED_BYTES,
  type Node,
  type Place,
  type Size,
  StatementSize,
  tableRows,
} from './sql-size.js';
import { STAGED_TABLES, type StagedTableName } from './types.js';

/** Limits on a statement written out. */
const MAX_EXPRESSIONS = 10_000;
const MAX_SOURCES = 64;
/** Bytes of the texts that one row can give rise to. */
const MAX_TEXT_BYTES = 100_000;

/** The engine's error for a collected value that is too long. */
const COLLECTED_ERROR = 'A collected value is too long.';

/** Takes the place of a collected value, which stands in it as `value`. */
const LIMITED = `SELECT CASE WHEN strlen(value::VARCHAR) > ${MAX_COLLECTED_BYTES} THEN error('${COLLECTED_ERROR}') ELSE value END`;

/** What `json_serialize_sql` gives. It has no statements when one of them is not a SELECT. */
const ParseSchema = z.object({
  error: z.boolean(),
  statements: z.array(z.record(z.string(), z.unknown())).default([]),
});
type Parse = z.infer<typeof ParseSchema>;

/** A SELECT in a parse. */
type Select = Node & { select_list: Node[] };

/** A text as SQL. */
export const quoteText = (text: string): string => `'${text.replaceAll("'", "''")}'`;

/** The engine writes a position that it does not have as the largest number, which JSON.parse rounds. */
const NO_POSITION = /("query_location(?:_length)?":)18446744073709551615/g;

const parseOf = (json: unknown): Parse =>
  ParseSchema.parse(JSON.parse(String(json).replace(NO_POSITION, '$10')));

/**
 * Returns the SQL to run in place of `sql`, which gives the same rows, or null when `sql` is not one
 * SELECT, and the framework says why.
 *
 * Rejects with `ValidationError`, reason `denied_function` or `query_too_large`.
 */
export async function checkSql(
  canvas: CanvasInstance,
  sql: string,
  signal: AbortSignal,
): Promise<string | null> {
  // The engine would read no further.
  if (sql.includes('\0')) {
    throw validationError('The SQL holds a NUL character.', { reason: 'invalid_sql' });
  }
  const { rows } = await canvas.query(
    `SELECT json_serialize_sql(${quoteText(sql)})::VARCHAR AS parse, json_serialize_sql(${quoteText(LIMITED)})::VARCHAR AS limited`,
    { signal },
  );
  const parse = parseOf(rows[0]?.parse);
  const [statement, ...others] = parse.statements;
  if (parse.error || !statement || others.length > 0) return null;

  const tables = new Map<string, ReturnType<typeof tableRows>>();
  for (const name of Object.keys(STAGED_TABLES) as StagedTableName[]) {
    const widths = await textWidths(canvas, name, signal);
    if (widths) tables.set(name, tableRows(widths));
  }
  const measurement = new StatementSize(tables);
  assertWithinLimits(measurement.measure(statement, 'node'));
  if (measurement.collected.size === 0) return sql;

  const { node: select } = parseOf(rows[0]?.limited).statements[0] as { node: Select };
  const collected = [...measurement.collected];
  // The engine names a column by its expression, as it writes that.
  const alone = collected.map(([node]) => ({
    ...parse,
    statements: [{ node: { ...select, select_list: [node] } }],
  }));
  const names = await writtenOut(canvas, alone, signal);
  collected.forEach(([node, place], index) => {
    limitLength(node, place, select, names[index]?.slice('SELECT '.length) ?? '');
  });
  const [limited = null] = await writtenOut(canvas, [parse], signal);
  return limited;
}

/** The SQL of each parse. */
async function writtenOut(
  canvas: CanvasInstance,
  parses: readonly object[],
  signal: AbortSignal,
): Promise<string[]> {
  const columns = parses.map(
    (parse, index) =>
      `json_deserialize_sql(${quoteText(JSON.stringify(parse))}::JSON)::VARCHAR AS sql_${index}`,
  );
  const { rows } = await canvas.query(`SELECT ${columns.join(', ')}`, { signal });
  return Object.values(rows[0] ?? {}).map(String);
}

/** The error to give for one of the engine's, when it is that of a collected value. */
export const isCollectedError = (message: string): boolean => message.endsWith(COLLECTED_ERROR);
export const collectedError = (): McpError =>
  collectedTooLong(MAX_COLLECTED_BYTES.toLocaleString('en'));

/** Bytes of the longest text in each column of a table, or null when the table is not there. */
async function textWidths(
  canvas: CanvasInstance,
  table: StagedTableName,
  signal: AbortSignal,
): Promise<[column: string, bytes: number][] | null> {
  const columns = STAGED_TABLES[table].map(({ name, type }) =>
    type === 'VARCHAR' ? `max(strlen(${name}))::INTEGER AS ${name}` : `0 AS ${name}`,
  );
  try {
    const { rows } = await canvas.query(`SELECT ${columns.join(', ')} FROM ${table}`, { signal });
    return Object.entries(rows[0] ?? {}).map(([name, bytes]) => [name, Number(bytes ?? 0)]);
  } catch (error) {
    if (error instanceof McpError && error.data?.reason === 'missing_table') return null;
    throw error;
  }
}

function assertWithinLimits({ expressions, sources, texts }: Size): void {
  const inWords = (count: number) => count.toLocaleString('en');
  // A size can be too large for a number, and is no number then.
  if (!(expressions <= MAX_EXPRESSIONS)) {
    throw queryTooLarge(`has more than ${inWords(MAX_EXPRESSIONS)} expressions`);
  }
  if (!(sources <= MAX_SOURCES)) {
    throw queryTooLarge(`has more than ${MAX_SOURCES} SELECTs and tables`);
  }
  if (!(texts <= MAX_TEXT_BYTES)) {
    throw queryTooLarge(
      `makes texts of more than ${inWords(MAX_TEXT_BYTES)} characters from one row`,
    );
  }
}

/** Puts a check of its length around a collected value, under the name that its column has. */
function limitLength(
  node: Node,
  { holder, key }: Place,
  { select_list }: Select,
  name: string,
): void {
  const [check] = structuredClone(select_list) as [Node];
  const alias = node.alias || (Array.isArray(holder) ? name : '');
  const value = { ...node, alias: '' };
  // The check names the value twice.
  const fill = (part: Node): void => {
    for (const [name, child] of Object.entries(part)) {
      if (typeof child !== 'object' || child === null) continue;
      if ((child as Node).class === 'COLUMN_REF') part[name] = value;
      else fill(child as Node);
    }
  };
  fill(check);
  holder[key] = { ...check, alias };
}
