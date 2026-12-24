/**
 * @fileoverview Ranks the organizations that take part in a cohort's projects. The records with one
 * `identity_id` are one organization, and a project in which several of them take part counts once.
 * @module services/cohort/organization-ranking
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { sumPublished } from '@/services/cordis/share-sums.js';
import { organizationSelect } from '@/services/organizations/types.js';
import { participationReader, readIdentities } from './cohort-rows.js';
import { countedOnly } from './cohort-table.js';
import { PROJECT_FACTS, type ProjectFacts, SHARE_FACTS, type ShareFacts, Tally } from './tally.js';
import type {
  CompiledCohort,
  NameFilter,
  OrganizationHit,
  OrganizationPage,
  OrganizationSort,
  Page,
} from './types.js';

/** Most projects that are named for one organization. */
const PROJECT_IDS_LISTED = 5;

// --- Ranking ---

/** What an organization is ranked by. */
interface Standing {
  coordinated: number;
  /** Key of the last project counted in `coordinated`. */
  lastCoordinated: number;
  /** Key of the last project counted in `projects`. */
  lastProject: number;
  org_id: number;
  projects: number;
  share_cents: number | null;
}

/** Counts the projects and adds up the shares of every organization in the cohort. */
function readStandings(db: SqliteHandle, compiled: CompiledCohort): Standing[] {
  const identityOf = readIdentities(db);
  const read = participationReader<{ coordinates: number; share_cents: number | null }>(
    db,
    compiled,
    ["x.role = 'coordinator' AS coordinates", 'x.share_cents'],
  );
  const standings = new Map<number, Standing>();
  for (const programme of compiled.programmes) {
    const rows = read(programme);
    for (let row = rows.take(); row; row = rows.take()) {
      const { coordinates, project_pk, share_cents } = row;
      const org_id = identityOf(row.org_id);
      let standing = standings.get(org_id);
      if (!standing) {
        standing = {
          org_id,
          projects: 0,
          lastProject: 0,
          coordinated: 0,
          lastCoordinated: 0,
          share_cents: null,
        };
        standings.set(org_id, standing);
      }
      if (standing.lastProject !== project_pk) {
        standing.lastProject = project_pk;
        standing.projects += 1;
      }
      if (coordinates === 1 && standing.lastCoordinated !== project_pk) {
        standing.lastCoordinated = project_pk;
        standing.coordinated += 1;
      }
      if (share_cents !== null) standing.share_cents = (standing.share_cents ?? 0) + share_cents;
    }
  }
  return [...standings.values()];
}

/** What each sort compares. An organization without a published amount comes after those with 0. */
const SORT_VALUES: Readonly<Record<OrganizationSort, (standing: Standing) => number>> = {
  projects: ({ projects }) => projects,
  // With `partner_of` every project counted is one that the two share.
  shared_projects: ({ projects }) => projects,
  coordinated: ({ coordinated }) => coordinated,
  eu_contribution: ({ share_cents }) => share_cents ?? -1,
};

/** Organizations, by `org_id`, of which a record has one of these as its whole legal or short name. */
function findNamesakes(db: SqliteHandle, { keys }: NameFilter): Set<number> {
  const list = JSON.stringify(keys);
  const rows = db
    .prepare<{ identity_id: number }>(
      `SELECT DISTINCT identity_id FROM org
       WHERE name_key IN (SELECT value FROM json_each(?)) OR short_key IN (SELECT value FROM json_each(?))`,
    )
    .all(list, list);
  return new Set(rows.map(({ identity_id }) => identity_id));
}

function readNames(db: SqliteHandle, orgIds: readonly number[]): Map<number, string> {
  const rows = db
    .prepare<{ name: string; org_id: number }>(
      'SELECT org_id, name FROM org WHERE org_id IN (SELECT value FROM json_each(?))',
    )
    .all(JSON.stringify(orgIds));
  return new Map(rows.map(({ name, org_id }) => [org_id, name]));
}

// --- Page ---

interface OrganizationRow {
  activity_type: string | null;
  country: string | null;
  name: string;
  name_key: string;
  org_id: number;
  pic: string | null;
  short_name: string | null;
}

interface CountedRow extends ProjectFacts, ShareFacts {
  coordinates: number;
  id: string;
  project_pk: number;
  start_date: string | null;
}

/** Newest first, and those without a start date last. */
function byStart(a: CountedRow, b: CountedRow): number {
  const [first, second] = [a.start_date ?? '', b.start_date ?? ''];
  if (first !== second) return first < second ? 1 : -1;
  return a.project_pk - b.project_pk;
}

function toHit(organization: OrganizationRow, rows: readonly CountedRow[]): OrganizationHit {
  const { activity_type, country, name, name_key, org_id, pic, short_name } = organization;
  const tally = new Tally('share');
  const projects: CountedRow[] = [];
  for (const row of rows) {
    if (projects.at(-1)?.project_pk !== row.project_pk) projects.push(row);
    tally.addParticipation(projects.at(-1) ?? row, org_id, row);
  }
  const coordinating = new Set(
    rows.filter(({ coordinates }) => coordinates === 1).map(({ project_pk }) => project_pk),
  );
  const coordinated = projects.filter(({ project_pk }) => coordinating.has(project_pk));
  return {
    select: name_key === '' ? null : organizationSelect(organization),
    pic,
    name,
    short_name,
    country,
    activity_type,
    project_count: projects.length,
    coordinated_count: coordinated.length,
    coordinated_grants_cents: sumPublished(coordinated.map(({ grant_cents }) => grant_cents)),
    funding: tally.shares,
    terminated: tally.total().terminated,
    shared_projects: null,
    project_ids: projects
      .toSorted(byStart)
      .slice(0, PROJECT_IDS_LISTED)
      .map(({ id }) => id),
  };
}

function readHits(
  db: SqliteHandle,
  compiled: CompiledCohort,
  orgIds: readonly number[],
): OrganizationHit[] {
  const readOrganization = db.prepare<OrganizationRow>(
    'SELECT org_id, pic, name, name_key, short_name, country, activity_type FROM org WHERE org_id = ?',
  );
  // The plus sign keeps SQLite from looking up every project of the cohort for each record.
  const readRows = db.prepare<CountedRow>(
    `SELECT x.project_pk, x.role = 'coordinator' AS coordinates, p.id, p.start_date,
       ${PROJECT_FACTS}, ${SHARE_FACTS}
     FROM participation x INDEXED BY participation_org CROSS JOIN project p ON p.pk = x.project_pk
     WHERE x.org_id IN (SELECT org_id FROM org WHERE identity_id = ?)
       AND +x.project_pk IN (SELECT project_pk FROM coh) AND ${countedOnly(compiled)}
     ORDER BY x.project_pk`,
  );
  return orgIds.flatMap((orgId) => {
    const organization = readOrganization.get(orgId);
    return organization
      ? [toHit(organization, readRows.all(orgId, ...compiled.participantParams))]
      : [];
  });
}

/**
 * One page of the organizations in the cohort, descending by `sort`, with ties by name. The cohort
 * already has only organizations with the name, from `compileNamedOrganizations()`; here it puts
 * those first of which it is the whole name.
 */
export function rankCohortOrganizations(
  db: SqliteHandle,
  compiled: CompiledCohort,
  sort: OrganizationSort,
  { limit, offset }: Page,
  name?: NameFilter,
): OrganizationPage {
  const namesakes = name && findNamesakes(db, name);
  const standings = readStandings(db, compiled);
  const names = readNames(
    db,
    standings.map(({ org_id }) => org_id),
  );
  const ranked = standings
    .map((standing) => ({
      org_id: standing.org_id,
      isExact: Number(namesakes?.has(standing.org_id) ?? false),
      value: SORT_VALUES[sort](standing),
      name: names.get(standing.org_id) ?? '',
    }))
    .sort((a, b) => {
      if (a.isExact !== b.isExact) return b.isExact - a.isExact;
      if (a.value !== b.value) return b.value - a.value;
      if (a.name !== b.name) return a.name < b.name ? -1 : 1;
      return a.org_id - b.org_id;
    });
  const page = ranked.slice(offset, offset + limit).map(({ org_id }) => org_id);
  return { organizations: readHits(db, compiled, page), total: ranked.length };
}
