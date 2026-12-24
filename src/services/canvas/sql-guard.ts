/**
 * @fileoverview Checks a statement before the engine prepares it: the functions and types it uses,
 * and how large it is once it is written out. A text or list that it collects inside a subquery or
 * another function is kept to a length as it runs.
 * @module services/canvas/sql-guard
 */

import { z } from '@cyanheads/mcp-ts-core';
import type { CanvasInstance } from '@cyanheads/mcp-ts-core/canvas';
import { McpError, validationError } from '@cyanheads/mcp-ts-core/errors';
import { collectedTooLong } from './sql-refusals.js';
import { type Node, StatementSize, tableColumns } from './sql-size.js';
import { STAGED_TABLES, type StagedTableName } from './types.js';

/**
 * Bytes that a collected text or list can have, from any number down. A statement gets the first
 * that keeps it within its limits: any length where the text is only read, and less where it goes
 * into other texts, a join, or a row of the result.
 */
const COLLECTED_LIMITS = [Number.POSITIVE_INFINITY, 500_000, 100_000, 50_000, 15_000];

/** The engine's error for a collected value that is too long, before its number. */
const COLLECTED_ERROR = 'A collected value is too long: ';

/** What `json_serialize_sql` gives. It has no statements when one of them is not a SELECT. */
const ParseSchema = z.object({
  error: z.boolean(),
  statements: z.array(z.record(z.string(), z.unknown())).default([]),
});
type Parse = z.infer<typeof ParseSchema>;

/** SQL that can run. */
interface CheckedSql {
  /** The values that are kept to a length as it runs. */
  readonly collected: readonly { most: number; sql: string }[];
  /** Gives the same rows as the SQL that was checked. */
  readonly sql: string;
}

/** A text as SQL. */
export const quoteText = (text: string): string => `'${text.replaceAll("'", "''")}'`;

/** The engine writes a position that it does not have as the largest number, which JSON.parse rounds. */
const NO_POSITION = /("query_location(?:_length)?":)18446744073709551615/g;

const parseOf = (json: unknown): Parse =>
  ParseSchema.parse(JSON.parse(String(json).replace(NO_POSITION, '$10')));

const parsed = (sql: string): string => `json_serialize_sql(${quoteText(sql)})::VARCHAR`;
const written = (parse: Parse): string =>
  `json_deserialize_sql(${quoteText(JSON.stringify(parse))}::JSON)::VARCHAR`;

/** The value of each expression. */
async function valuesOf(
  canvas: CanvasInstance,
  expressions: readonly string[],
  signal: AbortSignal,
): Promise<string[]> {
  const columns = expressions.map((expression, index) => `${expression} AS value_${index}`);
  const { rows } = await canvas.query(`SELECT ${columns.join(', ')}`, { signal });
  return Object.values(rows[0] ?? {}).map(String);
}

/**
 * Checks SQL and returns what to run in its place, or null when it is not one SELECT, and the
 * framework says why.
 *
 * Rejects with `ValidationError`, reason `denied_function` or `query_too_large`.
 */
export async function checkSql(
  canvas: CanvasInstance,
  sql: string,
  signal: AbortSignal,
): Promise<CheckedSql | null> {
  // The engine would read no further.
  if (sql.includes('\0')) {
    throw validationError('The SQL holds a NUL character.', { reason: 'invalid_sql' });
  }
  const [json, emptyJson] = await valuesOf(canvas, [parsed(sql), parsed('SELECT 1')], signal);
  const parse = parseOf(json);
  const [statement, ...others] = parse.statements;
  if (parse.error || !statement || others.length > 0) return null;

  const tables = new Map<string, ReturnType<typeof tableColumns>>();
  for (const name of Object.keys(STAGED_TABLES) as StagedTableName[]) {
    const widths = await textWidths(canvas, name, signal);
    if (widths) tables.set(name, tableColumns(widths));
  }
  const collected = [...collectedIn(sql, statement.node as Node, tables)];
  if (collected.length === 0) return { collected: [], sql };

  const checks = collected.map(
    ([, { most }], index) =>
      `CASE WHEN strlen(value::VARCHAR) > ${most} THEN error('${COLLECTED_ERROR}${index}') ELSE value END`,
  );
  const [empty] = parseOf(emptyJson).statements;
  const alone = collected.map(([node]) => {
    const select = { ...(empty?.node as Node), select_list: [{ ...node, alias: '' }] };
    return written({ ...parse, statements: [{ node: select }] });
  });
  const [checksJson, ...selects] = await valuesOf(
    canvas,
    [parsed(`SELECT ${checks.join(', ')}`), ...alone],
    signal,
  );
  const [{ node: { select_list } = {} } = {}] = parseOf(checksJson).statements as {
    node?: { select_list?: Node[] };
  }[];
  const names = selects.map((select) => select.slice('SELECT '.length));
  collected.forEach(([node, { isColumn }], index) => {
    // The engine names a column by its expression, as it writes that.
    limitLength(node, select_list?.[index] ?? {}, isColumn ? (names[index] ?? '') : '');
  });
  const [limited = sql] = await valuesOf(canvas, [written(parse)], signal);
  return {
    collected: collected.map(([, { most }], index) => ({ most, sql: names[index] ?? '' })),
    sql: limited,
  };
}

/** What the statement collects that has to be kept to a length. Throws when that does not help. */
function collectedIn(
  sql: string,
  query: Node,
  tables: ConstructorParameters<typeof StatementSize>[1],
): StatementSize['collected'] {
  let refusal: unknown;
  for (const most of COLLECTED_LIMITS) {
    const size = new StatementSize(sql, tables, most);
    try {
      size.measure(query);
      return size.collected;
    } catch (error) {
      refusal = error;
    }
  }
  throw refusal;
}

/** The error to give for one of the engine's, when it is that of a collected value. */
export function collectedError(
  message: string,
  collected: CheckedSql['collected'],
): McpError | undefined {
  const [, index] = message.split(COLLECTED_ERROR);
  const value = collected[Number(index)];
  return value && collectedTooLong(value.sql, value.most);
}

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

/** Turns a collected value into the check of its length, under the name that its column has. */
function limitLength(node: Node, check: Node, name: string): void {
  const value = { ...node, alias: '' };
  // The check names the value twice.
  const fill = (part: Node): void => {
    for (const [key, child] of Object.entries(part)) {
      if (typeof child !== 'object' || child === null) continue;
      if ((child as Node).class === 'COLUMN_REF') part[key] = value;
      else fill(child as Node);
    }
  };
  fill(check);
  Object.assign(node, check, { alias: node.alias || name });
}
