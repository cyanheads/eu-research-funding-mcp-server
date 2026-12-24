/**
 * @fileoverview Loads a programme's projects, participations, organizations, and codes into
 * `cordis.sqlite`.
 * @module services/cordis/load-projects
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { programmeKey, programmeKeyRange } from '@/services/mirror/programmes.js';
import type { LoadResult, ProgrammeCode } from '@/services/mirror/types.js';
import { acronymKey, codeKey, searchForm } from '@/services/text/normalize.js';
import { unexpectedFormat } from './load-errors.js';
import { loadParticipations } from './load-participations.js';
import { joinOrganizations } from './organization-identities.js';
import { projectParts, readProgrammeParts } from './programme-parts.js';
import { PARTICIPANT_ORDER } from './project-records.js';
import { readCallTopics } from './project-topics.js';
import { loadScienceFields } from './science-fields.js';
import { hasTable, readTable } from './source-table.js';
import type { PolicyPriority } from './types.js';
import { openZip, type ZipArchive } from './zip-reader.js';

const PROJECT_TABLE = 'project.csv';

const PROJECT_COLUMNS = [
  'id',
  'acronym',
  'status',
  'title',
  'startDate',
  'endDate',
  'terminationDate',
  'totalCost',
  'ecMaxContribution',
  'ecSignatureDate',
  'masterCall',
  'subCall',
  'fundingScheme',
  'objective',
  'contentUpdateDate',
  'grantDoi',
  'keywords',
] as const;

const PRIORITY_TABLE = 'policyPriorities.csv';

/** Column of each policy priority. */
const PRIORITY_COLUMNS = {
  ai: 'ai',
  biodiversity: 'biodiversity',
  clean_air: 'cleanAir',
  climate: 'climate',
  digital_agenda: 'digitalAgenda',
} as const satisfies Record<PolicyPriority, string>;

/**
 * Loads the bundle `cordis-<programme>projects-csv.zip` in place of every row of the programme, and
 * deletes organizations that no participation refers to any more. Which records are one organization
 * is worked out again over all loaded programmes. `rows` counts projects.
 *
 * Follows the rules for loaders on {@link LoadResult}. `unexpected_format` covers a `project`,
 * `organization`, or `legalBasis` table that is missing or empty, a record with the wrong number of
 * columns, and a participation whose project is missing. Any other missing table counts as empty.
 */
export function loadProjects(
  db: SqliteHandle,
  filePath: string,
  programme: ProgrammeCode,
): LoadResult {
  const zip = openZip(filePath);
  try {
    deleteProgramme(db, programme);
    const projectPks = insertProjects(db, zip, programme);
    insertPriorities(db, zip, projectPks);
    loadParticipations(db, zip, programme, projectPks);
    completeProjects(db, programme);
    joinOrganizations(db);
    return { rows: projectPks.size };
  } finally {
    zip.close();
  }
}

/** Deletes the programme's rows, then the organizations and fields that nothing else refers to. */
function deleteProgramme(db: SqliteHandle, programme: ProgrammeCode): void {
  const { first, last } = programmeKeyRange(programme);
  const keyColumns = {
    project: 'pk',
    project_text: 'pk',
    project_fts: 'rowid',
    project_code: 'project_pk',
    project_topic: 'project_pk',
    project_part: 'project_pk',
    project_field: 'project_pk',
    project_priority: 'project_pk',
    participation: 'pk',
  };
  for (const [table, key] of Object.entries(keyColumns)) {
    db.prepare(`DELETE FROM ${table} WHERE ${key} BETWEEN ? AND ?`).run(first, last);
  }
  db.prepare('DELETE FROM topic WHERE prog = ?').run(programme);
  db.prepare('DELETE FROM part WHERE prog = ?').run(programme);
  db.exec(`
    DELETE FROM org_fts WHERE rowid IN (
      SELECT org_id FROM org
      WHERE NOT EXISTS (SELECT 1 FROM participation x WHERE x.org_id = org.org_id)
    );
    DELETE FROM org
    WHERE NOT EXISTS (SELECT 1 FROM participation x WHERE x.org_id = org.org_id);
    DELETE FROM field
    WHERE NOT EXISTS (SELECT 1 FROM project_field x WHERE x.field_id = field.field_id)
      AND NOT EXISTS (
        SELECT 1 FROM field below JOIN project_field x ON x.field_id = below.field_id
        WHERE below.code > field.code || '/' AND below.code < field.code || '0'
      );
  `);
}

/** Inserts the projects with their texts and codes. Returns the key of each by grant number. */
function insertProjects(
  db: SqliteHandle,
  zip: ZipArchive,
  programme: ProgrammeCode,
): Map<string, number> {
  const parts = readProgrammeParts(zip);
  const topics = readCallTopics(zip);
  const fields = loadScienceFields(db, zip);

  // The table has one row per code. No two programmes share one, and the first would keep it.
  const insertPart = db.prepare('INSERT OR IGNORE INTO part (code, title, prog) VALUES (?, ?, ?)');
  for (const [code, title] of parts.titles) insertPart.run(code, title, programme);
  const insertTopic = db.prepare(
    'INSERT INTO topic (code_key, prog, code, title) VALUES (?, ?, ?, ?)',
  );
  for (const { key, code, title } of topics.topics) insertTopic.run(key, programme, code, title);

  const insertProject = db.prepare(
    `INSERT INTO project (
       pk, prog, id, acronym, title, status, start_date, end_date, termination_date, signed_date,
       start_year, signed_year, grant_cents, cost_cents, scheme, topic, master_call, sub_call,
       main_part, never_started, grant_doi, updated, acronym_key
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertText = db.prepare(
    'INSERT INTO project_text (pk, keywords, objective) VALUES (?, ?, ?)',
  );
  const insertSearchText = db.prepare(
    `INSERT INTO project_fts (rowid, acronym, title, keywords, topic, field, objective)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertCode = db.prepare(
    'INSERT OR IGNORE INTO project_code (code_key, project_pk, kind) VALUES (?, ?, ?)',
  );
  const insertProjectTopic = db.prepare(
    'INSERT OR IGNORE INTO project_topic (project_pk, code_key, title) VALUES (?, ?, ?)',
  );
  const insertProjectPart = db.prepare(
    'INSERT INTO project_part (project_pk, code, is_main, counted) VALUES (?, ?, ?, ?)',
  );
  const insertProjectField = db.prepare(
    'INSERT OR IGNORE INTO project_field (project_pk, field_id) VALUES (?, ?)',
  );

  const projectPks = new Map<string, number>();
  for (const row of readTable(zip, PROJECT_TABLE, PROJECT_COLUMNS)) {
    const id = row.required('id');
    if (projectPks.has(id)) throw row.unexpected('id', `repeats project ${id}`);
    const pk = programmeKey(programme, projectPks.size);
    projectPks.set(id, pk);

    const projectTopics = topics.byProject.take(id);
    const projectFields = fields.take(id);
    const ownParts = projectParts(parts.byProject.take(id));
    const acronym = row.text('acronym');
    const title = row.required('title');
    const keywords = row.text('keywords');
    const objective = row.prose('objective');
    const startDate = row.date('startDate');
    const terminationDate = row.date('terminationDate');
    const signedDate = row.date('ecSignatureDate');
    const masterCall = row.text('masterCall');
    const subCall = row.text('subCall');
    const neverStarted = startDate && terminationDate && terminationDate <= startDate;

    insertProject.run(
      pk,
      programme,
      id,
      acronym,
      title,
      row.text('status'),
      startDate,
      row.date('endDate'),
      terminationDate,
      signedDate,
      yearOf(startDate),
      yearOf(signedDate),
      row.centsAboveZero('ecMaxContribution'),
      row.centsAboveZero('totalCost'),
      row.text('fundingScheme'),
      projectTopics[0]?.code ?? null,
      masterCall,
      subCall,
      ownParts.find((part) => part.isMain)?.code ?? null,
      neverStarted ? 1 : 0,
      row.text('grantDoi'),
      row.date('contentUpdateDate'),
      acronym && (acronymKey(acronym) || null),
    );
    insertText.run(pk, keywords, objective);
    const searched = [
      acronym,
      title,
      keywords,
      distinctLines(projectTopics.map((topic) => topic.title)),
      distinctLines(projectFields.map((field) => field.title)),
      objective,
    ];
    insertSearchText.run(pk, ...searched.map((text) => text && searchForm(text)));
    for (const topic of projectTopics) {
      insertCode.run(topic.key, pk, 'topic');
      insertProjectTopic.run(pk, topic.key, topic.title);
    }
    for (const call of [masterCall, subCall]) if (call) insertCode.run(codeKey(call), pk, 'call');
    for (const part of ownParts) {
      insertProjectPart.run(pk, part.code, part.isMain ? 1 : 0, part.counted ? 1 : 0);
    }
    for (const field of projectFields) insertProjectField.run(pk, field.id);
  }
  if (projectPks.size === 0) throw unexpectedFormat(`${PROJECT_TABLE} has no projects.`);
  parts.byProject.assertAllTaken();
  topics.byProject.assertAllTaken();
  fields.assertAllTaken();
  return projectPks;
}

function yearOf(date: string | null): number | null {
  return date === null ? null : Number(date.slice(0, 4));
}

/** The texts on one line each, without repeats. Null when there are none. */
function distinctLines(texts: readonly (string | null)[]): string | null {
  return [...new Set(texts)].filter((text) => text !== null).join('\n') || null;
}

/** Inserts policy priorities. A record holds the weight of one priority and blanks for the others. */
function insertPriorities(
  db: SqliteHandle,
  zip: ZipArchive,
  projectPks: ReadonlyMap<string, number>,
): void {
  if (!hasTable(zip, PRIORITY_TABLE)) return;
  const insert = db.prepare(
    'INSERT INTO project_priority (project_pk, priority, weight) VALUES (?, ?, ?)',
  );
  const columns = ['projectID', ...Object.values(PRIORITY_COLUMNS)] as const;
  for (const row of readTable(zip, PRIORITY_TABLE, columns)) {
    const id = row.required('projectID');
    const pk = projectPks.get(id);
    if (pk === undefined) {
      throw row.unexpected('projectID', `is ${id}, which ${PROJECT_TABLE} does not have`);
    }
    for (const [priority, column] of Object.entries(PRIORITY_COLUMNS)) {
      const weight = row.integer(column);
      if (weight !== null) insert.run(pk, priority, weight);
    }
  }
}

/** Fills the columns that depend on the participations of each project. */
function completeProjects(db: SqliteHandle, programme: ProgrammeCode): void {
  const { first, last } = programmeKeyRange(programme);
  // Zero shares under a grant above zero mean that the shares are not published.
  db.prepare(
    `UPDATE participation SET share_cents = NULL WHERE project_pk IN (
       SELECT p.pk FROM project p JOIN participation x ON x.project_pk = p.pk
       WHERE p.pk BETWEEN ? AND ? AND p.grant_cents > 0
       GROUP BY p.pk HAVING MAX(x.share_cents) = 0
     )`,
  ).run(first, last);
  db.prepare(
    `UPDATE project SET
       n_part = (SELECT COUNT(*) FROM participation x WHERE x.project_pk = project.pk),
       n_org = (SELECT COUNT(DISTINCT x.org_id) FROM participation x WHERE x.project_pk = project.pk),
       coord_pk = (
         SELECT x.pk FROM participation x
         WHERE x.project_pk = project.pk AND x.role = 'coordinator'
         ORDER BY ${PARTICIPANT_ORDER} LIMIT 1
       )
     WHERE pk BETWEEN ? AND ?`,
  ).run(first, last);
}
