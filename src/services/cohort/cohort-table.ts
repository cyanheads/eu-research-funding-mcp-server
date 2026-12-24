/**
 * @fileoverview The temporary tables that hold a cohort's projects, and the organizations with a
 * name, while they are read.
 * @module services/cohort/cohort-table
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import type { CompiledCohort } from './types.js';

const COHORT_DDL = `
CREATE TEMP TABLE IF NOT EXISTS coh (project_pk INTEGER PRIMARY KEY) STRICT;
CREATE TEMP TABLE IF NOT EXISTS named_org (org_id INTEGER PRIMARY KEY) STRICT;
`;

/** Every record of the organizations of which one record has all words of a name. */
const NAMED_RECORDS = `
  SELECT o.org_id FROM org_fts f JOIN org m ON m.org_id = f.rowid
    JOIN org o ON o.identity_id = m.identity_id
  WHERE org_fts MATCH ?`;

/**
 * The condition that a record is in `named_org`. A search for the words in its place would run anew
 * in every statement that has the condition, and a ranking has one for each organization it lists.
 */
export const IS_NAMED = 'x.org_id IN (SELECT org_id FROM named_org)';

/**
 * Puts the cohort's projects in the table `coh(project_pk)`, and before that the organizations with
 * its name, if it has one, in `named_org(org_id)`. Both tables have to be empty.
 */
export function fillCohort(
  db: SqliteHandle,
  {
    nameMatch,
    projectParams,
    projectWhere,
  }: Pick<CompiledCohort, 'nameMatch' | 'projectParams' | 'projectWhere'>,
): void {
  db.exec(COHORT_DDL);
  if (nameMatch !== null) {
    db.prepare(`INSERT OR IGNORE INTO named_org (org_id) ${NAMED_RECORDS}`).run(nameMatch);
  }
  db.prepare(`INSERT INTO coh (project_pk) SELECT p.pk FROM project p WHERE ${projectWhere}`).run(
    ...projectParams,
  );
}

export function emptyCohort(db: SqliteHandle): void {
  db.exec('DELETE FROM coh; DELETE FROM named_org');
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
