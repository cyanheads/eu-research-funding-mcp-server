/**
 * @fileoverview Joins the records of one organization in `cordis.sqlite`. FP1 to FP6 publish almost no
 * PIC, so an institution's early participations are under a record without one.
 * @module services/cordis/organization-identities
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';

/**
 * A record without a PIC is not joined to one with a PIC that has fewer than one project for this
 * many of its own. Such a PIC is a leftover registration of a large institution, whose main record
 * has a differently spelled name.
 */
const MOST_PROJECTS_PER_TWIN_PROJECT = 10;

/**
 * Fills `org.project_count` and `org.identity_id` from the participations of every loaded programme,
 * and corrects `project.n_org`, which the load of a programme sets to its number of records.
 *
 * A record without a PIC is joined to the record with a PIC of the same name and country, also when
 * one of them has `ue` where the other has `u`. Of several, it is the one with most projects, and
 * none when two are level. Records that both have a PIC are never joined, and a record without a name
 * joins nothing.
 */
export function joinOrganizations(db: SqliteHandle): void {
  db.exec(`
    UPDATE org SET identity_id = org_id, project_count = (
      SELECT COUNT(DISTINCT x.project_pk) FROM participation x WHERE x.org_id = org.org_id
    )
  `);
  db.prepare(
    `UPDATE org SET identity_id = twin.main_id FROM (
       SELECT org_id, MIN(main_id) AS main_id FROM (
         SELECT a.org_id, b.org_id AS main_id, a.project_count, b.project_count AS main_count,
           RANK() OVER (PARTITION BY a.org_id ORDER BY b.project_count DESC) AS place
         FROM org a JOIN org b ON b.identity_key = a.identity_key AND b.country IS a.country
         WHERE a.pic IS NULL AND a.identity_key <> '' AND b.pic IS NOT NULL
       )
       WHERE place = 1 AND project_count <= ? * main_count
       GROUP BY org_id HAVING COUNT(*) = 1
     ) AS twin
     WHERE org.org_id = twin.org_id`,
  ).run(MOST_PROJECTS_PER_TWIN_PROJECT);
  // Only a project with two records of one name can have two of one organization, or have had them.
  // `CROSS JOIN` keeps the order: pairs of records first, then the projects they share.
  db.exec(`
    UPDATE project SET n_org = (
      SELECT COUNT(DISTINCT o.identity_id)
      FROM participation x JOIN org o ON o.org_id = x.org_id WHERE x.project_pk = project.pk
    )
    WHERE pk IN (
      SELECT x.project_pk FROM org a
      CROSS JOIN org b
        ON b.identity_key = a.identity_key AND b.country IS a.country AND b.org_id <> a.org_id
      CROSS JOIN participation x ON x.org_id = a.org_id
      CROSS JOIN participation y ON y.org_id = b.org_id AND y.project_pk = x.project_pk
      WHERE a.pic IS NULL AND a.identity_key <> ''
    )
  `);
}
