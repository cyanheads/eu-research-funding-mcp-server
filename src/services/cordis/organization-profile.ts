/**
 * @fileoverview Reads an organization's profile over every loaded programme from `cordis.sqlite`. An
 * organization can be several records of the `org` table, and a project that lists more than one of
 * them counts once.
 * @module services/cordis/organization-profile
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { PROGRAMME_CODES, type ProgrammeCode } from '@/services/mirror/types.js';
import type { OrganizationPartner } from '@/services/organizations/types.js';
import { PARTICIPANT_ORDER, toFlag } from './project-records.js';
import { addShares, SHARE_SUM_COLUMNS, type ShareSumRow, sumPublished } from './share-sums.js';
import type { OrganizationProfile, OrganizationProfileArgs } from './types.js';

/** Participations of some records, with the alias `x`. The parameter is a JSON list of the records. */
const OWN_ROWS = 'x.org_id IN (SELECT value FROM json_each(?))';

interface OrganizationRow {
  activity_type: string | null;
  city: string | null;
  country: string | null;
  name: string;
  nuts: string | null;
  pic: string | null;
  short_name: string | null;
  sme: number | null;
  website: string | null;
}

/** The record that speaks for the organization: the one with a PIC, else the newest. */
function readOrganization(db: SqliteHandle, orgIds: string): OrganizationRow {
  const row = db
    .prepare<OrganizationRow>(
      `SELECT pic, name, short_name, country, city, nuts, activity_type, sme, website FROM org
       WHERE org_id IN (SELECT value FROM json_each(?))
       ORDER BY pic IS NULL, updated DESC, org_id LIMIT 1`,
    )
    .get(orgIds);
  if (!row) throw new Error('None of the organization keys has a row.');
  return row;
}

interface ProgrammeRow extends ShareSumRow {
  coordinated: number;
  projects: number;
}

/** The participations by programme, oldest first. */
function readByProgramme(db: SqliteHandle, orgIds: string): ProgrammeRow[] {
  const rows = db
    .prepare<ProgrammeRow>(
      `SELECT p.prog, COUNT(DISTINCT x.project_pk) AS projects,
         COUNT(DISTINCT CASE WHEN x.role = 'coordinator' THEN x.project_pk END) AS coordinated,
         ${SHARE_SUM_COLUMNS}
       FROM participation x JOIN project p ON p.pk = x.project_pk
       WHERE ${OWN_ROWS} GROUP BY p.prog`,
    )
    .all(orgIds);
  return rows.sort((a, b) => PROGRAMME_CODES.indexOf(a.prog) - PROGRAMME_CODES.indexOf(b.prog));
}

/** The participations by role, most projects first. */
function readByRole(db: SqliteHandle, orgIds: string): OrganizationProfile['by_role'] {
  const rows = db
    .prepare<ProgrammeRow & { role: string }>(
      `SELECT x.role, p.prog, COUNT(DISTINCT x.project_pk) AS projects,
         COUNT(DISTINCT CASE WHEN c.project_pk IS NOT NULL THEN x.project_pk END) AS coordinated,
         ${SHARE_SUM_COLUMNS}
       FROM participation x JOIN project p ON p.pk = x.project_pk
         LEFT JOIN (
           SELECT DISTINCT x.project_pk FROM participation x
           WHERE ${OWN_ROWS} AND x.role = 'coordinator'
         ) c ON c.project_pk = x.project_pk
       WHERE ${OWN_ROWS} GROUP BY x.role, p.prog`,
    )
    .all(orgIds, orgIds);
  // A project belongs to one programme, so the counts of a role's programmes add up.
  return Array.from(
    Map.groupBy(rows, ({ role }) => role),
    ([role, ofRole]) => ({
      role,
      projects: ofRole.reduce((sum, row) => sum + row.projects, 0),
      coordinated: ofRole.reduce((sum, row) => sum + row.coordinated, 0),
      funding: addShares(ofRole),
    }),
  ).sort((a, b) => b.projects - a.projects || (a.role < b.role ? -1 : 1));
}

/** The projects that started last, with the organization's leading role and its shares added up. */
function readLatestProjects(
  db: SqliteHandle,
  orgIds: string,
  limit: number,
): OrganizationProfile['latest_projects'] {
  const projects = db
    .prepare<{
      acronym: string | null;
      id: string;
      pk: number;
      programme: ProgrammeCode;
      start_date: string | null;
      title: string;
    }>(
      `SELECT p.pk, p.id, p.acronym, p.title, p.prog AS programme, p.start_date FROM project p
       WHERE p.pk IN (SELECT x.project_pk FROM participation x WHERE ${OWN_ROWS})
       ORDER BY p.start_date DESC, p.pk DESC LIMIT ?`,
    )
    .all(orgIds, limit);
  const readRows = db.prepare<{ role: string; share_cents: number | null }>(
    `SELECT x.role, x.share_cents FROM participation x WHERE x.project_pk = ? AND ${OWN_ROWS}
     ORDER BY x.role <> 'coordinator', ${PARTICIPANT_ORDER}`,
  );
  return projects.flatMap(({ pk, ...project }) => {
    const rows = readRows.all(pk, orgIds);
    const [leading] = rows;
    if (!leading) return [];
    const shares = rows.map(({ share_cents }) => share_cents);
    return [{ ...project, role: leading.role, share_cents: sumPublished(shares) }];
  });
}

/** Projects that would be missing from the profile without the records joined by name. */
function countJoinedProjects(
  db: SqliteHandle,
  { joined_org_ids, org_ids }: Pick<OrganizationProfileArgs, 'joined_org_ids' | 'org_ids'>,
): number {
  if (joined_org_ids.length === 0) return 0;
  const others = org_ids.filter((id) => !joined_org_ids.includes(id));
  const row = db
    .prepare<{ projects: number }>(
      `SELECT COUNT(DISTINCT x.project_pk) AS projects FROM participation x
       WHERE ${OWN_ROWS}
         AND x.project_pk NOT IN (SELECT x.project_pk FROM participation x WHERE ${OWN_ROWS})`,
    )
    .get(JSON.stringify(joined_org_ids), JSON.stringify(others));
  return row?.projects ?? 0;
}

/**
 * The organizations that share most projects with this one. Records that were joined count as one,
 * so an institution is not listed twice. Those whose name says that nobody is named are left out.
 */
function readPartners(db: SqliteHandle, orgIds: string, limit: number): OrganizationPartner[] {
  return db
    .prepare<OrganizationPartner>(
      `WITH shared AS MATERIALIZED (
         SELECT DISTINCT x.org_id, x.project_pk FROM participation x
         WHERE x.project_pk IN (SELECT x.project_pk FROM participation x WHERE ${OWN_ROWS})
           AND NOT ${OWN_ROWS}
       ),
       ranked AS (
         SELECT m.identity_id, COUNT(DISTINCT s.project_pk) AS shared_projects
         FROM shared s JOIN org m ON m.org_id = s.org_id WHERE m.name_key <> ''
         GROUP BY m.identity_id
       )
       SELECT o.country, o.name, o.pic, r.shared_projects FROM ranked r
         JOIN org o ON o.org_id = r.identity_id
       ORDER BY r.shared_projects DESC, o.name, o.org_id LIMIT ?`,
    )
    .all(orgIds, orgIds, limit);
}

/** Answers `CordisStore.organizationProfile`. */
export function readOrganizationProfile(
  db: SqliteHandle,
  { joined_org_ids, latest, org_ids, partners }: OrganizationProfileArgs,
): OrganizationProfile {
  const orgIds = JSON.stringify(org_ids);
  const organization = readOrganization(db, orgIds);
  const programmes = readByProgramme(db, orgIds);
  return {
    ...organization,
    sme: toFlag(organization.sme),
    project_count: programmes.reduce((sum, { projects }) => sum + projects, 0),
    coordinated_count: programmes.reduce((sum, { coordinated }) => sum + coordinated, 0),
    funding: addShares(programmes),
    coverage: programmes.map(({ in_scope, prog, published }) => ({
      programme: prog,
      in_scope,
      published,
    })),
    by_programme: programmes.map((row) => ({
      programme: row.prog,
      projects: row.projects,
      coordinated: row.coordinated,
      funding: addShares([row]),
    })),
    by_role: readByRole(db, orgIds),
    joined_projects: countJoinedProjects(db, { joined_org_ids, org_ids }),
    latest_projects: readLatestProjects(db, orgIds, latest),
    top_partners: readPartners(db, orgIds, partners),
  };
}
