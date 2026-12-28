/**
 * @fileoverview Finds projects by what a caller calls them, and reads their full records from
 * `cordis.sqlite`.
 * @module services/cordis/project-records
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { readLoadedDatasets } from '@/services/mirror/loaded-datasets.js';
import { documentsDataset } from '@/services/mirror/programmes.js';
import type { DatasetId, DocKind, ProgrammeCode } from '@/services/mirror/types.js';
import { acronymKeys, codeKey, grantNumberForms, nameKey } from '@/services/text/normalize.js';
import { sortedUnique } from './source-text.js';
import {
  type CodeTitle,
  type CordisStore,
  POLICY_PRIORITIES,
  type PolicyPriority,
  type ProjectCandidate,
  type ProjectIdentity,
  type ProjectLookup,
  type ProjectParticipant,
  type ProjectRecord,
} from './types.js';

/** Most projects that are offered for an acronym that several have. */
const MAX_CANDIDATES = 20;

/** Order in which CORDIS lists participants. Those numbered below 1 mostly left, and come last. */
export const PARTICIPANT_ORDER = 'COALESCE(x.ord, 0) < 1, x.ord, x.pk';

/** A stored flag, which is 0, 1, or null when nothing is published. */
export function toFlag(value: number | null): boolean | null {
  return value === null ? null : value === 1;
}

// --- Finding ---

interface IdentityRow {
  acronym: string | null;
  id: string;
  pk: number;
  prog: ProgrammeCode;
}

/** The project with a grant number, in the first of its spellings that exists. */
function findByNumber(db: SqliteHandle, value: string): IdentityRow | undefined {
  const find = db.prepare<IdentityRow>('SELECT pk, id, acronym, prog FROM project WHERE id = ?');
  for (const form of grantNumberForms(value)) {
    const project = find.get(form);
    if (project) return project;
  }
  return;
}

/** A project whose grant number has no digit, such as `PROLIB-HARMONICA`. */
function findByWord(db: SqliteHandle, value: string): IdentityRow | undefined {
  return db
    .prepare<IdentityRow>('SELECT pk, id, acronym, prog FROM project WHERE id = ?')
    .get(codeKey(value));
}

/** Answers `CordisStore.identifyProjects` for one value. */
export function identifyProject(db: SqliteHandle, requested: string): ProjectIdentity | null {
  const project = findByNumber(db, requested) ?? findByWord(db, requested);
  return project ? { id: project.id, acronym: project.acronym, programme: project.prog } : null;
}

type AcronymRow = ProjectCandidate & { acronym: string; pk: number };

/**
 * The first projects with an acronym, latest first: those that have it as typed, or else those that
 * write it with other accents, dashes, or quotes, or else those that split it into other words.
 */
function findByAcronym(db: SqliteHandle, acronym: string): AcronymRow[] {
  const keys = acronymKeys(acronym);
  const alike = db
    .prepare<AcronymRow>(
      `SELECT pk, id, acronym, title, prog AS programme, start_year FROM project
       WHERE acronym_key IN (${keys.map(() => '?').join()}) ORDER BY start_date DESC, pk DESC`,
    )
    .all(...keys);
  const sharing = (spell: (text: string) => string) =>
    alike.filter((project) => spell(project.acronym) === spell(acronym));
  const best = [sharing((text) => text.toLowerCase()), sharing(nameKey), alike];
  return best.find((projects) => projects.length > 0)?.slice(0, MAX_CANDIDATES) ?? [];
}

function loadedIds(db: SqliteHandle): Set<DatasetId> {
  return new Set(readLoadedDatasets(db).map(({ dataset }) => dataset));
}

/** Answers `CordisStore.getProjects`. */
export function lookUpProjects(
  db: SqliteHandle,
  values: readonly string[],
): ReturnType<CordisStore['getProjects']> {
  const datasets = readLoadedDatasets(db);
  const loaded = new Set(datasets.map(({ dataset }) => dataset));
  const lookups = values.map((requested): ProjectLookup => {
    const numbered = findByNumber(db, requested);
    const named = numbered ? [] : findByAcronym(db, requested.trim().normalize('NFC'));
    if (named.length > 1) {
      const candidates = named.map(({ pk: _pk, ...candidate }) => candidate);
      return { outcome: 'ambiguous', requested, candidates };
    }
    const project = numbered ?? named[0] ?? findByWord(db, requested);
    return project
      ? { outcome: 'found', requested, project: readProject(db, project.pk, loaded) }
      : { outcome: 'not_found', requested };
  });
  return { lookups, datasets };
}

// --- Reading ---

interface ProjectRow {
  acronym: string | null;
  coordinator: string | null;
  coordinator_country: string | null;
  coordinator_pic: string | null;
  coordinator_share_cents: number | null;
  cost_cents: number | null;
  end_date: string | null;
  grant_cents: number | null;
  grant_doi: string | null;
  id: string;
  keywords: string | null;
  main_part: string | null;
  main_part_title: string | null;
  master_call: string | null;
  n_org: number;
  never_started: number;
  objective: string | null;
  prog: ProgrammeCode;
  scheme: string | null;
  signed_date: string | null;
  start_date: string | null;
  status: string | null;
  sub_call: string | null;
  termination_date: string | null;
  title: string;
  topic: string | null;
}

function readProjectRow(db: SqliteHandle, pk: number): ProjectRow {
  const row = db
    .prepare<ProjectRow>(
      `SELECT p.id, p.prog, p.acronym, p.title, p.status, p.start_date, p.end_date,
         p.termination_date, p.signed_date, p.grant_cents, p.cost_cents, p.scheme, p.topic,
         p.master_call, p.sub_call, p.main_part, p.never_started, p.grant_doi, p.n_org,
         m.title AS main_part_title, w.keywords, w.objective, o.name AS coordinator,
         o.pic AS coordinator_pic, x.country AS coordinator_country,
         x.share_cents AS coordinator_share_cents
       FROM project p
         LEFT JOIN project_text w ON w.pk = p.pk
         LEFT JOIN part m ON m.code = p.main_part
         LEFT JOIN participation x ON x.pk = p.coord_pk
         LEFT JOIN org o ON o.org_id = x.org_id
       WHERE p.pk = ?`,
    )
    .get(pk);
  if (!row) throw new Error(`Project key ${pk} has no row.`);
  return row;
}

/** The topics of a project, the first one CORDIS lists in front and the others by code. */
function readTopics(db: SqliteHandle, pk: number, { prog, topic }: ProjectRow): CodeTitle[] {
  const firstKey = topic === null ? '' : codeKey(topic);
  return db
    .prepare<CodeTitle>(
      `SELECT t.code, COALESCE(l.title, t.title) AS title
       FROM project_topic l JOIN topic t ON t.code_key = l.code_key AND t.prog = ?
       WHERE l.project_pk = ? ORDER BY l.code_key <> ?, l.code_key`,
    )
    .all(prog, pk, firstKey);
}

function readParticipants(db: SqliteHandle, pk: number): ProjectParticipant[] {
  return db
    .prepare<
      Omit<ProjectParticipant, 'ended' | 'sme'> & { ended: number | null; sme: number | null }
    >(
      `SELECT o.pic, o.name, o.short_name, x.country, x.city, x.nuts, x.role, x.activity_type,
         x.sme, o.website, x.net_cents, x.gross_cents, x.cost_cents, x.ended
       FROM participation x JOIN org o ON o.org_id = x.org_id
       WHERE x.project_pk = ? ORDER BY ${PARTICIPANT_ORDER}`,
    )
    .all(pk)
    .map((row) => ({ ...row, ended: toFlag(row.ended), sme: toFlag(row.sme) }));
}

/** Whether a project has documents of a kind. Null when the dataset that would hold them is not loaded. */
function hasDocuments(
  db: SqliteHandle,
  { id, prog }: ProjectRow,
  kind: DocKind,
  loaded: ReadonlySet<DatasetId>,
): boolean | null {
  const dataset = documentsDataset(kind, prog);
  if (!dataset) return false;
  if (!loaded.has(dataset)) return null;
  const found = db
    .prepare('SELECT 1 FROM doc WHERE project_id = ? AND kind = ? LIMIT 1')
    .get(id, kind);
  return found !== undefined;
}

function readProject(db: SqliteHandle, pk: number, loaded: ReadonlySet<DatasetId>): ProjectRecord {
  const row = readProjectRow(db, pk);
  const participants = readParticipants(db, pk);
  const topics = readTopics(db, pk, row);
  const parts = db
    .prepare<CodeTitle & { is_main: number }>(
      `SELECT s.code, m.title, s.is_main FROM project_part s LEFT JOIN part m ON m.code = s.code
       WHERE s.project_pk = ? ORDER BY s.is_main DESC, s.code`,
    )
    .all(pk);
  const fields = db
    .prepare<{ title: string }>(
      `SELECT f.title FROM project_field l JOIN field f ON f.field_id = l.field_id
       WHERE l.project_pk = ?`,
    )
    .all(pk);
  const weights = new Map(
    db
      .prepare<{ priority: PolicyPriority; weight: number }>(
        'SELECT priority, weight FROM project_priority WHERE project_pk = ?',
      )
      .all(pk)
      .map(({ priority, weight }) => [priority, weight]),
  );
  return {
    id: row.id,
    acronym: row.acronym,
    title: row.title,
    programme: row.prog,
    programme_part:
      row.main_part === null ? null : { code: row.main_part, title: row.main_part_title },
    programme_parts: parts.map((part) => ({ ...part, is_main: part.is_main === 1 })),
    topic: topics[0] ?? null,
    topics,
    call: row.sub_call ?? row.master_call,
    funding_scheme: row.scheme,
    status: row.status,
    start_date: row.start_date,
    end_date: row.end_date,
    termination_date: row.termination_date,
    signed_date: row.signed_date,
    never_started: row.never_started === 1,
    grant_cents: row.grant_cents,
    cost_cents: row.cost_cents,
    grant_doi: row.grant_doi,
    coordinator:
      row.coordinator === null
        ? null
        : {
            country: row.coordinator_country,
            name: row.coordinator,
            pic: row.coordinator_pic,
            share_cents: row.coordinator_share_cents,
          },
    participant_count: row.n_org,
    participants,
    countries: sortedUnique(participants.map(({ country }) => country)),
    fields_of_science: sortedUnique(fields.map(({ title }) => title)),
    policy_priorities: POLICY_PRIORITIES.flatMap((priority) => {
      const weight = weights.get(priority);
      return weight === undefined ? [] : [{ priority, weight }];
    }),
    keywords: row.keywords,
    objective: row.objective,
    available: {
      deliverables: hasDocuments(db, row, 'deliverable', loaded),
      report: hasDocuments(db, row, 'report', loaded),
    },
  };
}

/** The records of projects by key, in the order of the keys. Throws for a key that has no project. */
export function readProjects(
  db: SqliteHandle,
  pks: readonly number[],
): [pk: number, project: ProjectRecord][] {
  const loaded = loadedIds(db);
  return pks.map((pk) => [pk, readProject(db, pk, loaded)]);
}
