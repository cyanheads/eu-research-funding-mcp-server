/**
 * @fileoverview The temporary table that holds a cohort's projects while they are read.
 * @module services/cohort/cohort-table
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import type { CompiledCohort } from './types.js';

const COHORT_DDL = 'CREATE TEMP TABLE IF NOT EXISTS coh (project_pk INTEGER PRIMARY KEY) STRICT';

/** Puts the cohort's projects in the table `coh(project_pk)`, which has to be empty. */
export function fillCohort(
  db: SqliteHandle,
  { projectParams, projectWhere }: Pick<CompiledCohort, 'projectParams' | 'projectWhere'>,
): void {
  db.exec(COHORT_DDL);
  db.prepare(`INSERT INTO coh (project_pk) SELECT p.pk FROM project p WHERE ${projectWhere}`).run(
    ...projectParams,
  );
}

export function emptyCohort(db: SqliteHandle): void {
  db.exec('DELETE FROM coh');
}

/**
 * The participations `x` of the cohort's projects `c`, to be used with {@link countedOnly}. They are
 * always found by the project. SQLite would else search an index on the organization or the country
 * anew for every project.
 */
export const COHORT_PARTICIPATIONS = `coh c
  CROSS JOIN participation x INDEXED BY participation_project ON x.project_pk = c.project_pk`;

/** The condition on a participation `x` to count. Its placeholders take `participantParams`. */
export function countedOnly({
  participantWhere,
}: Pick<CompiledCohort, 'participantWhere'>): string {
  return participantWhere === null ? '1' : `(${participantWhere})`;
}
