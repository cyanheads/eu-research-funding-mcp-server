/**
 * @fileoverview The queries over a materialized cohort: totals, groups, and ranked lists.
 * @module services/cohort/cohort-queries
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { readCoverage, sumKindOf } from './amount-coverage.js';
import { type Analysis, analyseCohort, pageOfGroups } from './funding-groups.js';
import { rankCohortOrganizations } from './organization-ranking.js';
import { listProjects, readMatchedParticipants } from './project-page.js';
import type { CohortQueries, CompiledCohort, GroupKey } from './types.js';

/**
 * Creates the queries over the temporary table that `withCohort()` has set up on this handle.
 *
 * The total and the groups under the same keys come from one pass over the cohort.
 */
export function createCohortQueries(db: SqliteHandle, compiled: CompiledCohort): CohortQueries {
  const analyses = new Map<string, Analysis>();
  const analysis = (keys: readonly GroupKey[]) => {
    const id = keys.join(' ');
    const known = analyses.get(id);
    if (known) return known;
    const made = analyseCohort(db, compiled, keys);
    analyses.set(id, made);
    return made;
  };
  return {
    coverage: (keys) => readCoverage(db, compiled, sumKindOf(compiled, keys)),
    groups: (keys, page) => pageOfGroups(analysis(keys), keys, page),
    matchedParticipants: (projectPks) => readMatchedParticipants(db, compiled, projectPks),
    organizations: (sort, page, name) => rankCohortOrganizations(db, compiled, sort, page, name),
    projects: (sort, page) => listProjects(db, compiled, sort, page),
    total: (keys) => analysis(keys).total.total(),
  };
}
