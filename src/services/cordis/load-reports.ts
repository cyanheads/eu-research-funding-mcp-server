/**
 * @fileoverview Loads a programme's report summaries into `cordis.sqlite`.
 * @module services/cordis/load-reports
 */

import { z } from '@cyanheads/mcp-ts-core';
import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { cordisProjectUrl, documentKey } from '@/services/mirror/programmes.js';
import type { LoadResult, ProgrammeCode } from '@/services/mirror/types.js';
import { decodeEntities } from '@/services/text/decode-entities.js';
import { oneLineText, searchForm } from '@/services/text/normalize.js';
import { deleteDocuments } from './delete-documents.js';
import { unexpectedFormat } from './load-errors.js';
import { publishedProse } from './source-text.js';
import { openZip } from './zip-reader.js';

/** What a report file holds that is loaded. FP6 and FP7 files have a summary and no other text. */
const ReportFileSchema = z.object({
  title: z.string().trim().min(1),
  summary: z.string().optional(),
  workPerformed: z.string().optional(),
  finalResults: z.string().optional(),
  periodFrom: z.iso.date().optional(),
  periodTo: z.iso.date().optional(),
  relations: z.object({
    associations: z.array(z.object({ contenttype: z.string(), id: z.string().optional() })),
  }),
});

interface Report {
  finalResults: string | null;
  periodFrom: string | null;
  periodTo: string | null;
  projectId: string;
  summary: string | null;
  title: string;
  workPerformed: string | null;
}

/** Reads one report file. Its project is the one association of that content type. */
function parseReport(bytes: Buffer, fileName: string): Report {
  let content: unknown;
  try {
    content = JSON.parse(bytes.toString('utf8'));
  } catch (cause) {
    throw unexpectedFormat(`${fileName} is not valid JSON.`, cause);
  }
  const parsed = ReportFileSchema.safeParse(content);
  if (!parsed.success) {
    throw unexpectedFormat(
      `${fileName} is not a report: ${z.prettifyError(parsed.error)}`,
      parsed.error,
    );
  }
  const report = parsed.data;
  const project = report.relations.associations.find((item) => item.contenttype === 'project');
  if (!project?.id) throw unexpectedFormat(`${fileName} names no project.`);
  return {
    projectId: project.id,
    title: oneLineText(decodeEntities(report.title)),
    summary: publishedProse(report.summary ?? ''),
    workPerformed: publishedProse(report.workPerformed ?? ''),
    finalResults: publishedProse(report.finalResults ?? ''),
    periodFrom: report.periodFrom ?? null,
    periodTo: report.periodTo ?? null,
  };
}

/**
 * Loads the bundle `cordis-<programme>reports-json.zip` in place of every report of the programme.
 * Its projects need not be loaded. `rows` counts reports.
 *
 * Follows the rules for loaders on {@link LoadResult}. `unexpected_format` covers a file that is not
 * valid JSON, and the message names it.
 */
export function loadReports(
  db: SqliteHandle,
  filePath: string,
  programme: ProgrammeCode,
): LoadResult {
  const zip = openZip(filePath);
  try {
    deleteDocuments(db, programme, 'report');
    const insertDoc = db.prepare(
      `INSERT INTO doc (pk, kind, project_id, title, period_from, period_to, url)
       VALUES (?, 'report', ?, ?, ?, ?, ?)`,
    );
    const insertText = db.prepare(
      'INSERT INTO doc_text (pk, summary, work_performed, final_results) VALUES (?, ?, ?, ?)',
    );
    const insertSearchText = db.prepare(
      'INSERT INTO doc_fts (rowid, title, body) VALUES (?, ?, ?)',
    );
    let rows = 0;
    for (const { name } of zip.entries) {
      if (!name.endsWith('.json')) continue;
      const report = parseReport(zip.read(name), name);
      const { projectId, title, summary, workPerformed, finalResults } = report;
      const pk = documentKey(programme, 'report', rows++);
      const url = `${cordisProjectUrl(projectId)}/reporting`;
      insertDoc.run(pk, projectId, title, report.periodFrom, report.periodTo, url);
      insertText.run(pk, summary, workPerformed, finalResults);
      const body = [summary, workPerformed, finalResults].filter((text) => text !== null);
      insertSearchText.run(pk, searchForm(title), searchForm(body.join('\n')));
    }
    if (rows === 0) throw unexpectedFormat('The bundle has no report files.');
    return { rows };
  } finally {
    zip.close();
  }
}
