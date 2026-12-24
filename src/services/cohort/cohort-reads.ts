/**
 * @fileoverview The reads over a cohort that reader workers run. Each compiles the resolved filters,
 * materializes the cohort, and answers one tool's question. All are synchronous.
 * @module services/cohort/cohort-reads
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import type { StagedParticipationRow, StagedProjectRow } from '@/services/canvas/types.js';
import { countJoinedProjects, countObjectiveOnly, findFilterToRelax } from './cohort-advice.js';
import { compileCohort, compileNamedOrganizations } from './compile-cohort.js';
import { PARTICIPATION_TABLE, PROJECT_TABLE, readInBatches } from './staged-rows.js';
import type {
  FundingAnalysisArgs,
  FundingAnalysisValue,
  OrganizationRankingArgs,
  OrganizationRankingValue,
  ProjectSearchArgs,
  ProjectSearchValue,
  ResolvedCohort,
} from './types.js';
import { withCohort } from './with-cohort.js';

/** A grouping under which money is always shares, as it is in a ranking of organizations. */
const BY_PARTICIPANT = ['country'] as const;

/** One page of the cohort's projects, with what a caller can change when there are none. */
export function searchProjects(
  db: SqliteHandle,
  { cohort, sort, ...page }: ProjectSearchArgs,
): ProjectSearchValue {
  const compiled = compileCohort(cohort);
  return withCohort(db, compiled, (queries) => {
    const { projects, total } = queries.projects(sort, page);
    return {
      projects,
      total,
      joined_projects: countJoinedProjects(db, cohort, compiled),
      objective_only: countObjectiveOnly(db, cohort),
      relax: total === 0 ? findFilterToRelax(db, cohort) : null,
    };
  });
}

/** One page of the organizations that take part in the cohort's projects. */
export function rankOrganizations(
  db: SqliteHandle,
  { cohort, name, sort, ...page }: OrganizationRankingArgs,
): OrganizationRankingValue {
  // With a name, only what the ranking lists counts, so that the coverage is that of the ranking.
  const compiled = name ? compileNamedOrganizations(cohort, name) : compileCohort(cohort);
  return withCohort(db, compiled, (queries) => {
    const { organizations, total } = queries.organizations(sort, page, name ?? undefined);
    return {
      organizations: cohort.partner_of_org_ids
        ? // Every project counted is one of the partner's.
          organizations.map((hit) => ({ ...hit, shared_projects: hit.project_count }))
        : organizations,
      total,
      coverage: queries.coverage(BY_PARTICIPANT),
      joined_projects: countJoinedProjects(db, cohort, compiled),
    };
  });
}

/** The cohort's total and one page of its groups. */
export function analyzeFunding(
  db: SqliteHandle,
  { cohort, group_by, ...page }: FundingAnalysisArgs,
): FundingAnalysisValue {
  const compiled = compileCohort(cohort);
  return withCohort(db, compiled, (queries) => ({
    ...queries.groups(group_by, page),
    total: queries.total(group_by),
    coverage: queries.coverage(group_by),
    joined_projects: countJoinedProjects(db, cohort, compiled),
  }));
}

/**
 * Yields the projects counted, by key, in batches of `STAGING_BATCH_ROWS`. The first batch throws
 * `Conflict`, reason `mirror_changed`, when the file's revision is not the cohort's. The generator
 * keeps its transaction and temporary table until it is exhausted or returned from early.
 */
export function projectRows(
  db: SqliteHandle,
  { cohort }: { cohort: ResolvedCohort },
): Generator<StagedProjectRow[]> {
  return readInBatches(db, cohort, PROJECT_TABLE);
}

/**
 * Yields the participations counted, by project key and then participation key, as
 * {@link projectRows} yields projects. With a participant filter these are the matching rows only.
 */
export function participationRows(
  db: SqliteHandle,
  { cohort }: { cohort: ResolvedCohort },
): Generator<StagedParticipationRow[]> {
  return readInBatches(db, cohort, PARTICIPATION_TABLE);
}
