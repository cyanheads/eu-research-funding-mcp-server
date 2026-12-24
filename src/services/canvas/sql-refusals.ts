/**
 * @fileoverview Errors for SQL that is refused before it runs, or stopped. Each has a reason that
 * `euresearch_dataframe_query` declares, and says what to write instead.
 * @module services/canvas/sql-refusals
 */

import { type McpError, timeout, validationError } from '@cyanheads/mcp-ts-core/errors';

/** What to do when a query is too large, whether it is written that way or grows as it runs. */
const SMALLER =
  'Aggregate or filter in a first common table expression, use long expressions fewer times, or split the work over several queries.';

const refusal = (reason: string, message: string, hint: string): McpError =>
  validationError(message, { reason, recovery: { hint } });

/** `subject` is a function or another part of SQL, such as `The function repeat`. */
export const notAvailable = (subject: string, hint: string): McpError =>
  refusal('denied_function', `${subject} is not available here.`, hint);

/** `excess` completes the sentence "Written out in full, the query". */
export const queryTooLarge = (excess: string): McpError =>
  refusal('query_too_large', `Written out in full, the query ${excess}.`, SMALLER);

/** The engine had no more room for the query. */
export const queryOutOfRoom = (cause: unknown): McpError =>
  validationError(
    'The query needs more working space than one query has here.',
    { reason: 'query_too_large', recovery: { hint: SMALLER } },
    { cause },
  );

export const collectedTooLong = (characters: string): McpError =>
  refusal(
    'query_too_large',
    `string_agg, list, or another function that collects values made more than ${characters} characters, the most inside a subquery or another function.`,
    "Make it a column of its own in the outermost SELECT, with a name that nothing else in the query uses, collect fewer rows in each group, or cut it where it is made, as in left(string_agg(organization, '; '), 500).",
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
