/**
 * @fileoverview Runs bounded pages of SELECTs over staged tables with a shared queue and deadline.
 * @module services/canvas/sql-query
 */

import type { Context } from '@cyanheads/mcp-ts-core';
import {
  type CanvasInstance,
  DUCKDB_ERROR_REASONS,
  type QueryResult,
} from '@cyanheads/mcp-ts-core/canvas';
import { McpError } from '@cyanheads/mcp-ts-core/errors';
import { createPacer } from '@cyanheads/mcp-ts-core/utils';
import { useCanvas } from './canvas-room.js';
import { checkSql, collectedError, quoteText } from './sql-guard.js';
import { curlyQuotes, queryOutOfRoom, queryTimeout } from './sql-refusals.js';

/** From the call to its answer, the wait for a turn included. */
const TIME_LIMIT_SECONDS = 20;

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
 * - `ValidationError`, reason `denied_function` or `query_too_large`.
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
    if (error instanceof McpError && error.data?.reason === DUCKDB_ERROR_REASONS.queryOutOfMemory) {
      throw queryOutOfRoom(error);
    }
    throw error;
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
    /**
     * The outer SELECT gives duplicate columns stable names (a, a_1). Limit what DuckDB hands
     * to the driver, including the one extra row the canvas uses to detect a continuation.
     */
    return await canvas.query(
      `SELECT * FROM query(${quoteText(checked.sql)}) LIMIT ${limit + 1}`,
      options,
    );
  } catch (error) {
    if (!(error instanceof McpError)) throw error;
    const { data, message } = error;
    const tooLong = collectedError(message, checked.collected);
    if (tooLong) throw tooLong;
    // The same error, but pointing at the SQL as it was sent.
    if (data?.reason === 'invalid_sql') await canvas.query(sql, { ...options, rowLimit: 1 });
    const [cause = message] = message.split('\n\nLINE ');
    throw new McpError(error.code, cause, data, { cause: error });
  }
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
