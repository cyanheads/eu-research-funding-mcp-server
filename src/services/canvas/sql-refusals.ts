/**
 * @fileoverview Errors for SQL that is refused before it runs, or stopped. Each has a reason that
 * `euresearch_dataframe_query` declares, and says what to write instead.
 * @module services/canvas/sql-refusals
 */

import { type McpError, timeout, validationError } from '@cyanheads/mcp-ts-core/errors';

/** What to do when a query needs too much working space. */
const SMALLER =
  'Aggregate or filter in a first common table expression, use long expressions fewer times, or split the work over several queries.';

/** What a statement can have too much of, and what to write in its place. */
const EXCESS = {
  expressions: [
    'has more than # expressions',
    'An alias counts as its whole expression wherever the same SELECT uses it, a star as all its columns, and each way of grouping that CUBE and ROLLUP give as 30. Compute a repeated expression in a common table expression, name the columns you need, or group by fewer columns.',
  ],
  joined: [
    'joins more than # tables and subqueries',
    "Aggregate once with FILTER, as in sum(eu_contribution_eur) FILTER (country = 'DE'), in place of a join for each value, or split the work over several queries.",
  ],
  levels: [
    'has too many expressions inside each other',
    'Use concat for many texts and IN for many values, or split the work over several queries.',
  ],
  row: [
    'can give rows of more than # characters',
    'Select fewer columns, or cut long texts, as in left(title, 100).',
  ],
  tables: [
    'has more than # tables and subqueries',
    "Aggregate once with FILTER, as in sum(eu_contribution_eur) FILTER (country = 'DE'), in place of a subquery for each value, or split the work over several queries.",
  ],
  texts: [
    'makes more than # characters of text from one row',
    'Cut the texts that go into it, as in left(title, 100), or select them as columns of their own.',
  ],
} as const satisfies Record<string, readonly [excess: string, hint: string]>;

export type Excess = keyof typeof EXCESS;

const refusal = (reason: string, message: string, hint: string): McpError =>
  validationError(message, { reason, recovery: { hint } });

/** `subject` is a function or another part of SQL, such as `The function repeat`. */
export const notAvailable = (subject: string, hint: string): McpError =>
  refusal('denied_function', `${subject} is not available here.`, hint);

/** The start of some SQL, on one line. */
function startOf(sql: string): string {
  const line = sql.replaceAll(/\s+/g, ' ');
  return line.length > 80 ? `${line.slice(0, 80).toWellFormed()}…` : line;
}

/** `part` is the SQL where it goes above the limit. */
export function queryTooLarge(excess: Excess, most: number, part?: string): McpError {
  const [phrase, hint] = EXCESS[excess];
  const sentence = `Written out in full, the query ${phrase.replaceAll('#', most.toLocaleString('en'))}.`;
  return refusal(
    'query_too_large',
    part ? `${sentence} It goes above that in: ${startOf(part)}` : sentence,
    hint,
  );
}

/** The engine had no more room for the query. */
export const queryOutOfRoom = (cause: unknown): McpError =>
  validationError(
    'The query needs more working space than one query has here.',
    { reason: 'query_too_large', recovery: { hint: SMALLER } },
    { cause },
  );

/** `sql` collects values, and what the query does with them sets the most characters it can make. */
export const collectedTooLong = (sql: string, most: number): McpError =>
  refusal(
    'query_too_large',
    `${startOf(sql)} made more than ${most.toLocaleString('en')} characters, the most for how this query uses it.`,
    "Cut it where it is made, as in left(string_agg(organization, '; '), 500), collect fewer rows in each group, or make it a column of its own in the outermost SELECT, with a name that nothing else in the query uses.",
  );

export const resultTooLarge = (megabytes: number): McpError =>
  refusal(
    'result_too_large',
    `The rows take more than ${megabytes} MB, the most that one call returns.`,
    'Select fewer columns, cut long texts, as in left(title, 100), or set a lower limit and page with ORDER BY and OFFSET.',
  );

/** The same error, for SQL whose quotes are not those of SQL. */
export const curlyQuotes = (error: McpError): McpError =>
  validationError(
    error.message,
    {
      ...error.data,
      recovery: { hint: "Put texts between straight quotes, as in country = 'DE'." },
    },
    { cause: error },
  );

export const queryTimeout = (message: string, hint?: string): McpError =>
  timeout(message, { reason: 'query_timeout', ...(hint && { recovery: { hint } }) });
