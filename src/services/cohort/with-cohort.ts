/**
 * @fileoverview Materializes a cohort in temporary tables for as long as it takes to read from it.
 * @module services/cohort/with-cohort
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { createCohortQueries } from './cohort-queries.js';
import { emptyCohort, fillCohort } from './cohort-table.js';
import type { CohortQueries, CompiledCohort } from './types.js';

/**
 * Selects the cohort's projects into the temporary table `coh(project_pk)`, and the organizations
 * with its name into `named_org(org_id)`, runs `read`, and empties the tables again, all in one read
 * transaction. When `read` throws, the transaction is rolled back, which empties them too.
 *
 * `read` has to be synchronous, so two cohorts never share the tables, and what it returns must not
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
