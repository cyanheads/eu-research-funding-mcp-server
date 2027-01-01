/**
 * @fileoverview Reads the portal's calls for third parties. The Search API's callccm2Id is a
 * call number, while ccm2Id identifies a page which often lists more than one call.
 * @module services/calls/project-calls
 */

import { z } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import type { LiveRequest, LoadResult } from '@/services/mirror/types.js';
import { brusselsDate, isCalendarDate } from '@/services/text/dates.js';
import { callIndexWriter } from './call-index.js';
import { summarize } from './call-text.js';
import { htmlToMarkdown } from './html-to-markdown.js';
import { callStatus, Line, programmeCode } from './portal-fields.js';
import { type PortalHit, portalFacets, searchPortal } from './portal-search.js';

const Id = z.tuple([z.string().regex(/^\d+$/)]);
const Field = z.tuple([Line.pipe(z.string().min(1))]);
const Body = z
  .array(z.string())
  .max(1)
  .transform(([html]) => htmlToMarkdown(html ?? '') || null)
  .optional();
const OptionalLine = z.array(Line).max(1).optional();
const DateField = z
  .string()
  .refine(
    (value) =>
      isCalendarDate(value.slice(0, 10)) &&
      /(?:Z|[+-]\d\d:?\d\d)$/.test(value) &&
      Number.isFinite(Date.parse(value)),
  )
  .transform((value) => brusselsDate(Date.parse(value)));
const Metadata = z.object({
  type: z.tuple([z.literal('8')]),
  callccm2Id: Id,
  ccm2Id: Id,
  projectId: Id,
  projectAcronym: Field,
  identifier: OptionalLine,
  callTitle: Field,
  status: Id,
  frameworkProgramme: Id,
  budget: z
    .array(
      z
        .string()
        .regex(/^\d+(?:\.\d+)?$/)
        .transform(Number)
        .pipe(z.number()),
    )
    .max(1)
    .optional(),
  startDate: z.array(DateField).max(1).optional(),
  deadlineDate: z.array(DateField).optional(),
  deadlineModel: OptionalLine,
  duration: OptionalLine,
  description: Body,
  beneficiaryAdministration: Body,
  furtherInformation: Body,
});

function invalid(field: string) {
  return serviceUnavailable(`The portal returned an invalid project call field: ${field}.`, {
    reason: 'unexpected_format',
  });
}

type Facets = Awaited<ReturnType<typeof portalFacets>>;

function parseCall(hit: PortalHit, facets: Facets) {
  const parsed = Metadata.safeParse(hit.metadata);
  if (!parsed.success)
    throw invalid(parsed.error.issues.map((issue) => issue.path.join('.')).join(', '));
  const row = parsed.data;
  const topic = row.callccm2Id[0];
  const statusName = facets.get('status')?.get(row.status[0]);
  const status = statusName === 'Open for submission' ? 'open' : callStatus(statusName ?? '');
  const name = facets.get('frameworkProgramme')?.get(row.frameworkProgramme[0]);
  // The final parentheses hold the code and sometimes a funding period (H2020 - 2014-2020).
  const code = name?.match(/\(([A-Z0-9+_-]+)(?: - \d{4}-\d{4})?\)$/)?.[1];
  if (!status) throw invalid('status');
  if (!code || !name) throw invalid('frameworkProgramme');
  if (hit.reference !== `${topic}COMPETITIVE_CALLen`) throw invalid('reference');
  return {
    topic,
    title: row.callTitle[0],
    page: row.ccm2Id[0],
    projectId: row.projectId[0],
    acronym: row.projectAcronym[0],
    identifier: row.identifier?.[0] || null,
    status,
    programme: programmeCode(code),
    name,
    opens: row.startDate?.[0] ?? null,
    deadlines: [...new Set(row.deadlineDate)].sort(),
    model: row.deadlineModel?.[0] || null,
    budget: row.budget?.[0] ?? null,
    duration: row.duration?.[0] || null,
    description: row.description ?? null,
    administration: row.beneficiaryAdministration ?? null,
    information: row.furtherInformation ?? null,
  };
}

/** Validate all pages and identifiers before the writer opens a transaction. */
export async function readProjectCalls(request: LiveRequest) {
  const facets = await portalFacets('project_calls', request);
  const hits = await searchPortal({ kind: 'project_calls' }, request);
  // The index includes the entire closed archive. An empty archive is not a daily change.
  if (hits.length === 0)
    throw serviceUnavailable('The portal returned an empty project call archive.', {
      reason: 'portal_search_unavailable',
    });
  return hits.map((hit) => {
    request.signal.throwIfAborted();
    // Each validated reference is the call number plus a fixed suffix. searchPortal checks uniqueness.
    return parseCall(hit, facets);
  });
}

/** Replace only project calls, inside the transaction that records their dataset revision. */
export function loadProjectCalls(
  db: SqliteHandle,
  calls: Awaited<ReturnType<typeof readProjectCalls>>,
): LoadResult {
  const fetched = new Date().toISOString();
  const today = brusselsDate();
  db.exec(`
    DELETE FROM call_detail WHERE pk IN (SELECT pk FROM call_topic WHERE run_by='projects');
    DELETE FROM call_topic WHERE run_by='projects';
    INSERT INTO project_call_fts (project_call_fts) VALUES ('delete-all');
  `);
  const insert = db.prepare<{ pk: number }>(`
    INSERT INTO call_topic (run_by,topic,topic_key,title,call_code,call_title,project_page,project_id,project_acronym,project_topic,
      status,programme,programme_name,opens,deadlines,next_deadline,deadline_model,budget_eur,duration,
      beneficiary_administration,further_information,summary,detail_loaded)
    VALUES ('projects',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1) RETURNING pk`);
  const detail = db.prepare('INSERT INTO call_detail (pk,description,fetched_at) VALUES (?,?,?)');
  const index = callIndexWriter(db, 'project_call_fts');
  for (const row of calls) {
    const { topic, title, deadlines, description, administration, information } = row;
    const stored = insert.get(
      topic,
      topic,
      title,
      topic,
      title,
      row.page,
      row.projectId,
      row.acronym,
      row.identifier,
      row.status,
      row.programme,
      row.name,
      row.opens,
      JSON.stringify(deadlines),
      deadlines.find((day) => day >= today) ?? null,
      row.model,
      row.budget,
      row.duration,
      administration,
      information,
      summarize(description),
    );
    if (!stored) throw new Error('Project call was not stored.');
    detail.run(stored.pk, description, fetched);
    index({
      pk: stored.pk,
      title,
      call_title: title,
      tags: [],
      keywords: [],
      description: [description, administration, information].filter(Boolean).join('\n'),
    });
  }
  return { rows: calls.length };
}
