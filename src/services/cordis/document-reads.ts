/**
 * @fileoverview Reads deliverables and reports from `cordis.sqlite`: those of given projects, and a
 * search over all of them.
 * @module services/cordis/document-reads
 */

import type { SqliteHandle, SqlValue } from '@cyanheads/mcp-ts-core/mirror';
import { documentKeyRange, documentsDataset, type KeyRange } from '@/services/mirror/programmes.js';
import { matchText, type TextMatch } from '@/services/mirror/text-match.js';
import type { DocKind, ProgrammeCode } from '@/services/mirror/types.js';
import { grantNumberForms } from '@/services/text/normalize.js';
import { cutSnippet } from '@/services/text/snippet.js';
import type {
  Deliverable,
  DocumentHit,
  DocumentSearchArgs,
  DocumentSearchValue,
  ProjectDocuments,
  ProjectReport,
} from './types.js';

// --- Documents of a project ---

/** Answers `CordisStore.documents` for one grant number as stored. */
export function readDocuments(
  db: SqliteHandle,
  projectId: string,
  kinds: readonly DocKind[],
): ProjectDocuments {
  return {
    project_id: projectId,
    deliverables: kinds.includes('deliverable') ? readDeliverables(db, projectId) : [],
    report: kinds.includes('report') ? readReport(db, projectId) : null,
  };
}

function readDeliverables(db: SqliteHandle, projectId: string): Deliverable[] {
  return db
    .prepare<Deliverable>(
      `SELECT NULL AS title, title AS description, type, url FROM doc
       WHERE project_id = ? AND kind = 'deliverable' ORDER BY pk`,
    )
    .all(projectId);
}

function readReport(db: SqliteHandle, projectId: string): ProjectReport | null {
  const report = db
    .prepare<ProjectReport>(
      `SELECT d.title, d.period_from, d.period_to, w.summary, w.work_performed, w.final_results, d.url
       FROM doc d LEFT JOIN doc_text w ON w.pk = d.pk
       WHERE d.project_id = ? AND d.kind = 'report' ORDER BY d.period_to DESC, d.pk DESC LIMIT 1`,
    )
    .get(projectId);
  return report ?? null;
}

// --- Search ---

/** The keys of one programme's documents of one kind. */
interface Block extends KeyRange {
  programme: ProgrammeCode;
}

/** Which documents a search covers. */
interface Scope {
  blocks: Block[];
  /** Whether only documents of one type are wanted, which the key does not tell. */
  hasType: boolean;
  params: SqlValue[];
  /**
   * The condition over a column that holds document keys. With a type it also needs `doc` as `d`.
   * `member` is the column again, as it is compared with the documents of the projects asked for.
   */
  sql(key: string, member?: string): string;
}

/** The blocks of keys that a search covers. Only deliverables have a type. */
function blocksOf({ deliverable_type, kinds, programmes }: DocumentSearchArgs): Block[] {
  return kinds
    .filter((kind) => kind === 'deliverable' || deliverable_type === null)
    .flatMap((kind) =>
      programmes
        .filter((programme) => documentsDataset(kind, programme) !== null)
        .map((programme) => ({ programme, ...documentKeyRange(programme, kind) })),
    );
}

/**
 * The spelling under which the documents of a project are stored, or null when the number has none.
 * The project decides which spelling is meant. Without it, since its programme may not be loaded, the
 * documents do.
 */
function storedNumber(db: SqliteHandle, value: string): string | null {
  const forms = grantNumberForms(value);
  const isProject = db.prepare('SELECT 1 FROM project WHERE id = ?');
  const hasDocuments = db.prepare('SELECT 1 FROM doc WHERE project_id = ? LIMIT 1');
  return (
    forms.find((form) => isProject.get(form)) ??
    forms.find((form) => hasDocuments.get(form)) ??
    null
  );
}

function scopeOf(db: SqliteHandle, args: DocumentSearchArgs): Scope {
  const { deliverable_type, project_ids } = args;
  const blocks = blocksOf(args);
  const params: SqlValue[] = blocks.flatMap(({ first, last }) => [first, last]);
  if (project_ids !== null) {
    params.push(JSON.stringify(project_ids.flatMap((id) => storedNumber(db, id) ?? [])));
  }
  if (deliverable_type !== null) params.push(deliverable_type.trim());
  return {
    blocks,
    params,
    hasType: deliverable_type !== null,
    sql: (key, member = key) => {
      const ranges = blocks.map(() => `${key} BETWEEN ? AND ?`).join(' OR ');
      const conditions = [`(${ranges || '0'})`];
      if (project_ids !== null) {
        conditions.push(
          `${member} IN (SELECT pk FROM doc WHERE project_id IN (SELECT value FROM json_each(?)))`,
        );
      }
      if (deliverable_type !== null) conditions.push('d.type = ? COLLATE NOCASE');
      return conditions.join(' AND ');
    },
  };
}

interface KeyPage {
  pks: number[];
  total: number;
}

type Page = Pick<DocumentSearchArgs, 'limit' | 'offset'>;

function countOf(db: SqliteHandle, sql: string, params: readonly SqlValue[]): number {
  return db.prepare<{ total: number }>(sql).get(...params)?.total ?? 0;
}

/** Documents in scope, by project and in the order of the source file. */
function listKeys(db: SqliteHandle, scope: Scope, { limit, offset }: Page): KeyPage {
  const from = `FROM doc d WHERE ${scope.sql('d.pk')}`;
  return {
    total: countOf(db, `SELECT COUNT(*) AS total ${from}`, scope.params),
    pks: db
      .prepare<{ pk: number }>(
        `SELECT d.pk ${from} ORDER BY d.project_id, d.kind, d.pk LIMIT ? OFFSET ?`,
      )
      .all(...scope.params, limit, offset)
      .map(({ pk }) => pk),
  };
}

/** Documents in scope that match, those whose title the query is first, then best match first. */
function rankKeys(
  db: SqliteHandle,
  scope: Scope,
  text: TextMatch,
  { limit, offset }: Page,
): KeyPage {
  const joined = 'doc_fts f JOIN doc d ON d.pk = f.rowid';
  // The plus sign keeps SQLite from running the whole match again for every document of the projects.
  const where = `WHERE doc_fts MATCH ? AND ${scope.sql('f.rowid', '+f.rowid')}`;
  const titled = db
    .prepare<{ pk: number; title: string }>(`SELECT d.pk, d.title FROM ${joined} ${where}`)
    .all(text.titled, ...scope.params)
    .filter(({ title }) => text.isTitle(title))
    .map(({ pk }) => pk);
  const from = `FROM ${scope.hasType ? joined : 'doc_fts f'} ${where}`;
  return {
    total: countOf(db, `SELECT COUNT(*) AS total ${from}`, [text.expression, ...scope.params]),
    pks: db
      .prepare<{ pk: number }>(
        `SELECT f.rowid AS pk ${from}
         ORDER BY f.rowid IN (SELECT value FROM json_each(?)) DESC, bm25(doc_fts, 3, 1), f.rowid
         LIMIT ? OFFSET ?`,
      )
      .all(text.expression, ...scope.params, JSON.stringify(titled), limit, offset)
      .map(({ pk }) => pk),
  };
}

interface HitRow extends Omit<DocumentHit, 'programme' | 'snippet'> {
  final_results: string | null;
  pk: number;
  summary: string | null;
  work_performed: string | null;
}

/** The passage around the first match in a report. Each of its texts is one a passage does not leave. */
function snippetOf(row: HitRow, query: string): string | null {
  for (const text of [row.summary, row.work_performed, row.final_results]) {
    const snippet = text === null ? null : cutSnippet(text, query);
    if (snippet !== null) return snippet;
  }
  return null;
}

function readHits(
  db: SqliteHandle,
  { blocks }: Scope,
  pks: readonly number[],
  query: string | null,
): DocumentHit[] {
  const rows = db
    .prepare<HitRow>(
      `SELECT d.pk, d.kind, d.project_id, p.acronym AS project_acronym, d.type, d.title,
         d.period_from, d.period_to, d.url, w.summary, w.work_performed, w.final_results
       FROM doc d
         LEFT JOIN doc_text w ON w.pk = d.pk
         LEFT JOIN project p ON p.id = d.project_id
       WHERE d.pk IN (SELECT value FROM json_each(?))`,
    )
    .all(JSON.stringify(pks));
  const byPk = new Map(rows.map((row) => [row.pk, row]));
  return pks.flatMap((pk) => {
    const row = byPk.get(pk);
    const block = blocks.find(({ first, last }) => pk >= first && pk <= last);
    if (!row || !block) return [];
    return [
      {
        kind: row.kind,
        project_id: row.project_id,
        project_acronym: row.project_acronym,
        programme: block.programme,
        type: row.type,
        title: row.title,
        snippet: query === null ? null : snippetOf(row, query),
        period_from: row.period_from,
        period_to: row.period_to,
        url: row.url,
      },
    ];
  });
}

/** Answers `CordisStore.searchDocuments`. */
export function searchDocuments(db: SqliteHandle, args: DocumentSearchArgs): DocumentSearchValue {
  const text = args.query === null ? null : matchText(args.query);
  const scope = scopeOf(db, args);
  const { pks, total } = text ? rankKeys(db, scope, text, args) : listKeys(db, scope, args);
  return { documents: readHits(db, scope, pks, args.query), total };
}
