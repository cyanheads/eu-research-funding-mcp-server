/**
 * @fileoverview Runs callers' SELECTs over staged tables: a few at a time, each for a limited time,
 * and up to a size of the result.
 * @module services/canvas/sql-query
 */

import { randomUUID } from 'node:crypto';
import type { Context } from '@cyanheads/mcp-ts-core';
import type { CanvasInstance, QueryResult } from '@cyanheads/mcp-ts-core/canvas';
import { McpError } from '@cyanheads/mcp-ts-core/errors';
import { createPacer } from '@cyanheads/mcp-ts-core/utils';
import { leaveHintToTool } from './canvas-accessor.js';
import { useCanvas } from './canvas-room.js';
import { checkSql, collectedError, quoteText } from './sql-guard.js';
import { curlyQuotes, queryOutOfRoom, queryTimeout, resultTooLarge } from './sql-refusals.js';

/** From the call to its answer, the wait for a turn included. */
const TIME_LIMIT_SECONDS = 20;

/**
 * The most that the rows can take, written out as text with their column names. The 1,000 longest
 * rows of a join of both tables with every column take 1.1 MB.
 */
const MAX_RESULT_MB = 2;

/** The engine's error for a result that is larger. */
const RESULT_ERROR = 'The result is too large.';

/** What to do when a query had no turn. */
const REPEAT = 'Send the same query again in a few seconds.';

/** Statements of all callers run two at a time. */
const turns = createPacer({ name: 'staged-sql', maxConcurrent: 2, maxQueueDepth: 100 });

type Rows = Pick<QueryResult, 'columns' | 'rowCount' | 'rows' | 'truncated'>;

/**
 * Runs one SELECT on a canvas and returns up to `limit` of its rows, in the order of the SQL.
 *
 * Rejects with:
 * - `NotFound`, reason `canvas_not_found` or `missing_table`.
 * - `ValidationError`, reason `denied_function`, `query_too_large`, or `result_too_large`.
 * - `Timeout`, reason `query_timeout`, 20 seconds after the call.
 * - the errors of the framework's own checks of the SQL.
 */
export async function querySql(
  { canvas_id, limit, sql }: { canvas_id: string; limit: number; sql: string },
  context: Context,
): Promise<Rows> {
  const timeout = AbortSignal.timeout(TIME_LIMIT_SECONDS * 1_000);
  const signal = AbortSignal.any([context.signal, timeout]);
  let hasStarted = false;
  const run = (canvas: CanvasInstance) =>
    turns.run(
      () => {
        hasStarted = true;
        // The tables have each accent in one character with its letter.
        return readRows(canvas, sql.normalize('NFC'), limit, signal);
      },
      { signal },
    );
  try {
    // The caller has an answer when the time is up. The statement keeps its turn until it has ended.
    return await orAborted(useCanvas(canvas_id, context, signal, run), signal);
  } catch (error) {
    context.signal.throwIfAborted();
    if (timeout.aborted) {
      throw hasStarted
        ? queryTimeout(
            `The query was stopped after ${TIME_LIMIT_SECONDS} seconds without a result.`,
          )
        : queryTimeout(
            `Other queries were still running after ${TIME_LIMIT_SECONDS} seconds, so this one was not run.`,
            REPEAT,
          );
    }
    if (error instanceof McpError && error.data?.reason === 'pacer_shed') {
      throw queryTimeout('Too many other queries are waiting, so this one was not run.', REPEAT);
    }
    if (error instanceof McpError && error.data?.reason === 'invalid_sql' && /[‘’“”]/.test(sql)) {
      throw curlyQuotes(error);
    }
    return leaveHintToTool(error);
  }
}

async function readRows(
  canvas: CanvasInstance,
  sql: string,
  limit: number,
  signal: AbortSignal,
): Promise<Rows> {
  const options = { denySystemCatalogs: true, rowLimit: limit, signal };
  const checked = await checkSql(canvas, sql, signal);
  // Not one SELECT, which the framework refuses.
  if (checked === null) return await canvas.query(sql, options);
  try {
    const result = await canvas.query(withSizeCheck(checked.sql, limit), options);
    // Some characters and types are longer as JSON than in the text that the engine measured.
    if (Buffer.byteLength(JSON.stringify(result.rows)) > MAX_RESULT_MB * 1_000_000) {
      throw resultTooLarge(MAX_RESULT_MB);
    }
    return result;
  } catch (error) {
    if (!(error instanceof McpError) || error.data?.reason === 'result_too_large') throw error;
    const { data, message } = error;
    if (message.endsWith(RESULT_ERROR)) throw resultTooLarge(MAX_RESULT_MB);
    const tooLong = collectedError(message, checked.collected);
    if (tooLong) throw tooLong;
    if (/^(?:Canvas query failed to prepare: )?Out of Memory Error\b/.test(message)) {
      throw queryOutOfRoom(error);
    }
    // The same error, but pointing at the SQL as it was sent.
    if (data?.reason === 'invalid_sql') await canvas.query(sql, { ...options, rowLimit: 1 });
    const [cause = message] = message.split('\n\nLINE ');
    throw new McpError(error.code, cause, data, { cause: error });
  }
}

/**
 * The SQL inside one that ends in an error once the rows so far are larger than a result can be. The
 * engine adds them up while it makes them, so the rows after that are never made, and their order
 * stays as it is. One row more than `limit` is read, to know whether there is one.
 */
function withSizeCheck(sql: string, limit: number): string {
  // No column of the SQL can have this name, which would then stand for the column.
  const row = `row_${randomUUID().replaceAll('-', '')}`;
  const size = `sum(strlen(${row}::VARCHAR)) OVER (ROWS UNBOUNDED PRECEDING)`;
  return `SELECT * FROM query(${quoteText(sql)}) AS ${row} QUALIFY CASE WHEN row_number() OVER () > ${limit + 1} OR ${size} <= ${MAX_RESULT_MB * 1_000_000} THEN true ELSE error('${RESULT_ERROR}') END LIMIT ${limit + 1}`;
}

/** What the work gives, or the reason of the signal as soon as it aborts. */
async function orAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  const { promise: aborted, reject } = Promise.withResolvers<never>();
  const onAbort = () => reject(signal.reason);
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    return await Promise.race([work, aborted]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}
