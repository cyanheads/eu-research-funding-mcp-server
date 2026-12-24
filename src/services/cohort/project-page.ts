/**
 * @fileoverview Lists a cohort's projects: the order, the facts of one page, and why each project
 * is in it.
 * @module services/cohort/project-page
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { PARTICIPANT_ORDER, readProjects } from '@/services/cordis/project-records.js';
import type { ProjectRecord, ProjectSummary } from '@/services/cordis/types.js';
import { matchText, type TextMatch } from '@/services/mirror/text-match.js';
import {
  type CompiledCohort,
  type MatchedParticipant,
  type Page,
  PROJECT_TEXT_FIELDS,
  type ProjectPage,
  type ProjectSort,
  type ProjectTextField,
} from './types.js';

/** Weights of the columns of `project_fts`, in their order: a match in the acronym says most. */
const RELEVANCE = 'bm25(project_fts, 10, 8, 4, 4, 2, 1)';

/** Rows of `project_fts` that are in the cohort. The plus sign has the match run once, not for each project. */
const IN_COHORT = '+f.rowid IN (SELECT project_pk FROM coh)';

// --- Order ---

/** Projects whose acronym or title is the query itself, ignoring case, accents, and punctuation. */
function findNamesakes(db: SqliteHandle, text: TextMatch): number[] {
  const find = (column: 'acronym' | 'title', expression: string) =>
    db
      .prepare<{ name: string; pk: number }>(
        `SELECT p.pk, p.${column} AS name FROM project_fts f CROSS JOIN project p ON p.pk = f.rowid
         WHERE project_fts MATCH ? AND ${IN_COHORT} AND p.${column} IS NOT NULL`,
      )
      .all(expression)
      .filter(({ name }) => text.isTitle(name))
      .map(({ pk }) => pk);
  return [...find('title', text.titled), ...find('acronym', `{acronym} : (${text.expression})`)];
}

/** Namesakes of the query first, then the best match. */
function relevantKeys(
  db: SqliteHandle,
  match: string,
  text: TextMatch,
  { limit, offset }: Page,
): number[] {
  return db
    .prepare<{ pk: number }>(
      `SELECT p.pk FROM project_fts f CROSS JOIN project p ON p.pk = f.rowid
       WHERE project_fts MATCH ? AND ${IN_COHORT}
       ORDER BY p.pk IN (SELECT value FROM json_each(?)) DESC, ${RELEVANCE}, p.start_date DESC, p.pk
       LIMIT ? OFFSET ?`,
    )
    .all(match, JSON.stringify(findNamesakes(db, text)), limit, offset)
    .map(({ pk }) => pk);
}

function sortedKeys(
  db: SqliteHandle,
  sort: 'eu_contribution' | 'start_date',
  { limit, offset }: Page,
): number[] {
  const order = sort === 'eu_contribution' ? 'p.grant_cents DESC, ' : '';
  return db
    .prepare<{ pk: number }>(
      `SELECT p.pk FROM coh c CROSS JOIN project p ON p.pk = c.project_pk
       ORDER BY ${order}p.start_date DESC, p.pk LIMIT ? OFFSET ?`,
    )
    .all(limit, offset)
    .map(({ pk }) => pk);
}

// --- Why a project is in the page ---

/** The fields of each project in which an expression matches as a whole. */
function fieldsHolding(
  db: SqliteHandle,
  expression: string,
  pks: readonly number[],
): Map<number, ProjectTextField[]> {
  const fields = new Map<number, ProjectTextField[]>(pks.map((pk) => [pk, []]));
  const search = db.prepare<{ pk: number }>(
    `SELECT f.rowid AS pk FROM project_fts f
     WHERE project_fts MATCH ? AND +f.rowid IN (SELECT value FROM json_each(?))`,
  );
  const list = JSON.stringify(pks);
  for (const field of PROJECT_TEXT_FIELDS) {
    for (const { pk } of search.all(`{${field}} : (${expression})`, list)) {
      fields.get(pk)?.push(field);
    }
  }
  return fields;
}

/**
 * The fields of each project that hold everything the query asks for or, where no single field does,
 * those that hold any of its words.
 */
function matchedFields(
  db: SqliteHandle,
  { anyTerm, expression }: TextMatch,
  pks: readonly number[],
): Map<number, ProjectTextField[]> {
  const inFull = fieldsHolding(db, expression, pks);
  const spread = pks.filter((pk) => inFull.get(pk)?.length === 0);
  return spread.length === 0 ? inFull : new Map([...inFull, ...fieldsHolding(db, anyTerm, spread)]);
}

/**
 * The participations that meet the participant filter, for each of these projects. The country is the
 * one published for the project. Name and identifier are those of the organization, also where the project has it under a record
 * without an identifier.
 */
export function readMatchedParticipants(
  db: SqliteHandle,
  { participantParams, participantWhere }: CompiledCohort,
  projectPks: readonly number[],
): Map<number, MatchedParticipant[]> {
  if (participantWhere === null) return new Map();
  const rows = db
    .prepare<MatchedParticipant & { project_pk: number }>(
      `SELECT x.project_pk, x.country, x.role, x.share_cents, i.name, i.pic
       FROM participation x INDEXED BY participation_project
         JOIN org o ON o.org_id = x.org_id JOIN org i ON i.org_id = o.identity_id
       WHERE x.project_pk IN (SELECT value FROM json_each(?)) AND (${participantWhere})
       ORDER BY x.project_pk, ${PARTICIPANT_ORDER}`,
    )
    .all(JSON.stringify(projectPks), ...participantParams);
  const byProject = Map.groupBy(rows, ({ project_pk }) => project_pk);
  return new Map(
    Array.from(byProject, ([pk, ofProject]) => [
      pk,
      ofProject.map(({ project_pk: _project_pk, ...participant }) => participant),
    ]),
  );
}

// --- Page ---

/** A project without what a list leaves out. */
function toSummary({
  available: _available,
  keywords: _keywords,
  objective: _objective,
  participants: _participants,
  policy_priorities: _policyPriorities,
  programme_parts: _programmeParts,
  topics: _topics,
  ...summary
}: ProjectRecord): ProjectSummary {
  return summary;
}

/**
 * One page of the projects in `coh`. `relevance` without a query sorts as `start_date`, newest first.
 * Ties are by start date, then key.
 */
export function listProjects(
  db: SqliteHandle,
  compiled: CompiledCohort,
  sort: ProjectSort,
  page: Page,
): ProjectPage {
  const { match, query } = compiled;
  const text = query === null ? null : matchText(query);
  const pks =
    sort === 'relevance' && match !== null && text
      ? relevantKeys(db, match, text, page)
      : sortedKeys(db, sort === 'eu_contribution' ? sort : 'start_date', page);
  const fields = text ? matchedFields(db, text, pks) : null;
  const participants = readMatchedParticipants(db, compiled, pks);
  const count = db.prepare<{ total: number }>('SELECT COUNT(*) AS total FROM coh').get();
  return {
    projects: readProjects(db, pks).map(([pk, project]) => ({
      ...toSummary(project),
      matched_in: fields?.get(pk) ?? [],
      matched_participants: participants.get(pk) ?? [],
    })),
    total: count?.total ?? 0,
  };
}
