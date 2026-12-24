/**
 * @fileoverview What an answer says about its own filters: projects matched by name alone, projects
 * that the query scope leaves out, and the filter that empties a result.
 * @module services/cohort/cohort-advice
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { readLoadedDatasets } from '@/services/mirror/loaded-datasets.js';
import { projectProgrammes } from '@/services/mirror/programmes.js';
import { countedOnly } from './cohort-table.js';
import { compileCohort } from './compile-cohort.js';
import {
  COHORT_FILTERS_TO_RELAX,
  type CompiledCohort,
  type ParticipantFilter,
  type ResolvedCohort,
} from './types.js';

type RelaxableFilter = (typeof COHORT_FILTERS_TO_RELAX)[number];

/**
 * Projects of the materialized cohort in which only records joined by name count, so that they would
 * be missing without the join.
 */
export function countJoinedProjects(
  db: SqliteHandle,
  { joined_org_ids }: ResolvedCohort,
  compiled: CompiledCohort,
): number {
  if (joined_org_ids.length === 0) return 0;
  const row = db
    .prepare<{ projects: number }>(
      `SELECT COUNT(*) AS projects FROM coh c WHERE NOT EXISTS (
         SELECT 1 FROM participation x INDEXED BY participation_project
         WHERE x.project_pk = c.project_pk AND ${countedOnly(compiled)}
           AND x.org_id NOT IN (SELECT value FROM json_each(?))
       )`,
    )
    .get(...compiled.participantParams, JSON.stringify(joined_org_ids));
  return row?.projects ?? 0;
}

/** Projects that `any` finds and the materialized cohort, which has `focus`, does not have. */
export function countObjectiveOnly(db: SqliteHandle, cohort: ResolvedCohort): number {
  if (cohort.query?.scope !== 'focus') return 0;
  const { projectParams, projectWhere } = compileCohort({
    ...cohort,
    query: { ...cohort.query, scope: 'any' },
  });
  const row = db
    .prepare<{ projects: number }>(
      `SELECT COUNT(*) AS projects FROM project p
       WHERE ${projectWhere} AND p.pk NOT IN (SELECT project_pk FROM coh)`,
    )
    .get(...projectParams);
  return row?.projects ?? 0;
}

/** The cohort without one of its filters, or null when that filter is not set. */
function without(
  db: SqliteHandle,
  cohort: ResolvedCohort,
  filter: RelaxableFilter,
): ResolvedCohort | null {
  switch (filter) {
    case 'with_countries':
      return cohort.with_countries.length > 0 ? { ...cohort, with_countries: [] } : null;
    case 'with_organizations':
      return cohort.with_org_ids.length > 0 ? { ...cohort, with_org_ids: [] } : null;
    case 'call':
      return cohort.call ? { ...cohort, call: null } : null;
    case 'programmes': {
      const loaded = projectProgrammes(readLoadedDatasets(db).map(({ dataset }) => dataset));
      return loaded.length > cohort.programmes.length ? { ...cohort, programmes: loaded } : null;
    }
    case 'place':
    case 'role':
    case 'activity_type':
    case 'country': {
      const { participant } = cohort;
      if (participant?.[filter] == null) return null;
      const others: ParticipantFilter = { ...participant, [filter]: null };
      const isEmpty = Object.values(others).every((value) => value === null);
      return { ...cohort, participant: isEmpty ? null : others };
    }
  }
}

/** The first filter without which the cohort has a project. Null when no single one keeps them out. */
export function findFilterToRelax(
  db: SqliteHandle,
  cohort: ResolvedCohort,
): RelaxableFilter | null {
  const isKeepingOut = (filter: RelaxableFilter) => {
    const relaxed = without(db, cohort, filter);
    if (!relaxed) return false;
    const { projectParams, projectWhere } = compileCohort(relaxed);
    const found = db.prepare(`SELECT 1 FROM project p WHERE ${projectWhere} LIMIT 1`);
    return found.get(...projectParams) !== undefined;
  };
  return COHORT_FILTERS_TO_RELAX.find(isKeepingOut) ?? null;
}
