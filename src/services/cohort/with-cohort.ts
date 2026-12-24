/**
 * @fileoverview Materializes a cohort in a temporary table for as long as it takes to read from it.
 * @module services/cohort/with-cohort
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { createCohortQueries } from './cohort-queries.js';
import { emptyCohort, fillCohort } from './cohort-table.js';
import type { CohortQueries, CompiledCohort } from './types.js';

/**
 * Selects the cohort's projects into the temporary table `coh(project_pk)`, runs `read`, and empties
 * the table again, all in one read transaction. When `read` throws, the transaction is rolled back,
 * which empties the table too.
 *
 * `read` has to be synchronous, so two cohorts never share the table, and what it returns must not
 * hold on to the queries. Returns what `read` returns.
 */
export function withCohort<T>(
  db: SqliteHandle,
  compiled: CompiledCohort,
  read: (queries: CohortQueries) => T,
): T {
  return db.transaction(() => {
    fillCohort(db, compiled);
    const value = read(createCohortQueries(db, compiled));
    emptyCohort(db);
    return value;
  });
}
