/**
 * @fileoverview Searches what projects reported: descriptions of deliverables, and report summaries.
 * @module mcp-server/tools/definitions/search-reports.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline, markdownLink } from '@cyanheads/mcp-ts-core/utils';
import { type AppliedFilters, blankAsUnset } from '@/services/cohort/types.js';
import type { DocumentSearchArgs } from '@/services/cordis/types.js';
import { DATASETS } from '@/services/mirror/programmes.js';
import {
  type CallScope,
  type DatasetId,
  DOC_KINDS,
  type DocKind,
  PROGRAMME_CODES,
} from '@/services/mirror/types.js';
import { resolveProgrammes } from '@/services/reference/aliases.js';
import { getServices, startCall } from '@/services/services.js';
import { parseQuery } from '@/services/text/fts-query.js';
import {
  LinkText,
  MAX_LISTED_VALUES,
  MAX_NAMED_RECORDS,
  ShortText,
} from '@/services/text/input-limits.js';
import { assertSearchable, grantNumberForms } from '@/services/text/normalize.js';
import { CONTEXT_FIELDS, CONTEXT_TRAILER } from '../answer-context.js';
import { applyCountLimit, applyListLimit, applyOffset, nextOffset } from '../count-limit.js';
import {
  type DocumentScope,
  ensureDocuments,
  narrowsProgrammes,
  programmesWithoutDocuments,
} from '../document-scope.js';
import { countOf } from '../money.js';
import { joinNotices, listInWords, mirrorAsOf, offsetPastEndNotice } from '../notices.js';
import { formatPage, PAGE_FIELDS } from '../page-output.js';
import { formatText } from '../project-output.js';
import { quotePlainText } from '../text-blocks.js';

const MAX_REPORTS = 200;
const MAX_PROJECTS = 50;

/** Hits to read types from when a type finds nothing. */
const TYPE_SAMPLE = 200;

const WRITTEN_BY_PROJECTS =
  'Written by the projects and not independently checked. In euresearch_get_projects, add report to include for the full text or use report_window for an outline or section.';

const ReportSchema = z
  .object({
    kind: z
      .enum(DOC_KINDS)
      .describe('deliverable: one planned result. report: the summary of what a project did.'),
    project_id: z.string().describe('Grant number, which euresearch_get_projects takes.'),
    project_acronym: z
      .string()
      .nullable()
      .describe('Acronym. Null when none is published or its programme is not loaded yet.'),
    programme: z.string().describe('Framework programme: FP6, FP7, H2020, or HORIZON.'),
    type: z.string().nullable().describe('Type of deliverable. Null for a report.'),
    title: z
      .string()
      .describe(
        "Title of the report. For a deliverable, the project's own description, which can state a plan rather than a result.",
      ),
    snippet: z
      .string()
      .nullable()
      .describe(
        'Passage of the report around the first match, 300 characters at most. Null for a deliverable, whose title is its whole text, and when only the title matches.',
      ),
    period_from: z
      .string()
      .nullable()
      .describe('First day a report covers. H2020 and HORIZON only.'),
    period_to: z.string().nullable().describe('Last day a report covers. H2020 and HORIZON only.'),
    url: z.string().describe('File of a deliverable, or page of a report on CORDIS.'),
  })
  .describe('One deliverable or report.');

type Report = z.infer<typeof ReportSchema>;

const KIND_NAMES = {
  deliverable: 'deliverables',
  report: 'reports',
} as const satisfies Record<DocKind, string>;

// --- Notices ---

/** `reports of FP7 and H2020`, for datasets that are still to come. */
function pendingNotice(pending: readonly DatasetId[]): string | null {
  if (pending.length === 0) return null;
  const byKind = DOC_KINDS.flatMap((kind) => {
    const programmes = PROGRAMME_CODES.filter((programme) =>
      DATASETS.some(
        (entry) =>
          entry.programme === programme &&
          entry.kind === KIND_NAMES[kind] &&
          pending.includes(entry.id),
      ),
    );
    return programmes.length > 0 ? [`${KIND_NAMES[kind]} of ${listInWords(programmes)}`] : [];
  });
  return `Not loaded yet, and not in these results: ${byKind.join('; ')}. Repeat this call later to include them.`;
}

/** Says that programmes have nothing to search, those named or those of `uncovered` projects. */
function uncoveredNotice(scope: DocumentScope, uncovered: readonly string[]): string | null {
  const without = programmesWithoutDocuments(scope);
  if (scope.kinds.length === 0 || without.length + uncovered.length === 0) return null;
  const published =
    scope.kinds.length > 1
      ? 'reports from FP6 on and deliverables from H2020 on'
      : scope.kinds[0] === 'report'
        ? 'reports from FP6 on'
        : 'deliverables from H2020 on';
  if (uncovered.length === 0) {
    return `CORDIS publishes ${published}, so ${listInWords(without)} ${without.length === 1 ? 'is' : 'are'} left out.`;
  }
  const from =
    uncovered.length === 1 ? 'is from an earlier programme' : 'are from earlier programmes';
  return `CORDIS publishes ${published}, and ${listInWords(uncovered)} ${from}.`;
}

/** Names the values that cannot be grant numbers. They match nothing. */
function notNumbersNotice(projects: readonly string[]): string | null {
  const others = projects.filter((value) => grantNumberForms(value).length === 0);
  if (others.length === 0) return null;
  return `Not a grant number: ${others.join(', ')}. euresearch_get_projects finds the number of an acronym.`;
}

/** What leaves documents out of a search, so that it can be named when nothing is found. */
interface LeftOut {
  /** Inputs that leave some documents out. */
  narrowing: readonly string[];
  /** Projects from before CORDIS published any, which have a notice of their own. */
  uncovered: readonly string[];
}

/** Names the projects of a list without a document, since the page cannot show that they were read. */
async function withoutDocumentsNotice(
  args: DocumentSearchArgs,
  { narrowing, uncovered }: LeftOut,
  { signal }: CallScope,
): Promise<string | null> {
  const { reader } = getServices();
  const numbers = (args.project_ids ?? []).filter(
    (value) => grantNumberForms(value).length > 0 && !uncovered.includes(value),
  );
  const counts = await Promise.all(
    numbers.map((number) =>
      reader.read(
        'cordis.searchDocuments',
        { ...args, project_ids: [number], limit: 1, offset: 0 },
        signal,
      ),
    ),
  );
  const empty = numbers.filter((_, index) => counts[index]?.total === 0);
  if (empty.length === 0) return null;
  const nothing = `Nothing was found for ${listInWords(empty)}`;
  return narrowing.length > 0
    ? `${nothing} with the given ${listInWords(narrowing)}. Leave out ${listInWords(narrowing)} to list everything that ${empty.length === 1 ? 'this project' : 'these projects'} published.`
    : `${nothing}. A project can have published nothing yet; check the number with euresearch_get_projects.`;
}

/** What to try after a search without results. */
async function zeroHitNotice(
  args: DocumentSearchArgs,
  scope: DocumentScope,
  { narrowing }: LeftOut,
  { signal }: CallScope,
): Promise<string | null> {
  if (scope.kinds.length === 0) {
    return 'Only deliverables have a type, so deliverable_type with kind report finds nothing. Leave one of them out.';
  }
  const { deliverable_type, query } = args;
  if (deliverable_type !== null) {
    const { reader } = getServices();
    const untyped = await reader.read(
      'cordis.searchDocuments',
      { ...args, deliverable_type: null, limit: TYPE_SAMPLE, offset: 0 },
      signal,
    );
    const types = [...new Set(untyped.documents.flatMap(({ type }) => type ?? []))];
    if (types.length > 0) {
      return `No match has the type ${deliverable_type}. ${countOf(untyped.total, 'deliverable matches', 'deliverables match')} without deliverable_type, with types such as: ${types.join('; ')}.`;
    }
  }
  if (query === null) return null;
  const widened =
    narrowing.length > 0 ? ` Without ${listInWords(narrowing)}, more of them are searched.` : '';
  return `No deliverable or report matches.${widened} Every word of a query is required, so send fewer words, or put OR between alternatives. To search what projects set out to do, use euresearch_search_projects with match set to any.`;
}

// --- Text ---

function formatReport(report: Report): string {
  const { kind, period_from, period_to, programme, project_id, snippet, type } = report;
  const acronym =
    report.project_acronym === null ? '' : ` ${escapeMarkdownInline(report.project_acronym)}`;
  const hasPeriod = period_from !== null || period_to !== null;
  return [
    `### ${kind === 'report' ? 'Report' : 'Deliverable'} of ${escapeMarkdownInline(project_id)}${acronym} (${programme})`,
    `- ${kind === 'report' ? 'Title' : 'Description'}: ${escapeMarkdownInline(report.title)}`,
    ...(kind === 'deliverable' || type !== null ? [`- Type: ${formatText(type)}`] : []),
    ...(hasPeriod ? [`- Period: ${formatText(period_from)} to ${formatText(period_to)}`] : []),
    `- ${markdownLink(kind === 'report' ? 'Report on CORDIS' : 'Open the deliverable', report.url)}`,
    ...(snippet === null ? [] : ['', quotePlainText(snippet)]),
  ].join('\n');
}

export const searchReports = tool('euresearch_search_reports', {
  title: 'Search EU project deliverables and reports',
  description:
    "Search what EU-funded projects reported on CORDIS: descriptions of their deliverables (H2020, Horizon Europe) and the text of their report summaries (FP6 to Horizon Europe). Use it for results, methods, demonstrations, and data that may never have become a paper, or, with projects and no query, to list a project's deliverables and report. Returns a link for each, and for a report a passage around the match. The texts are the projects' own words, not independently checked. In euresearch_get_projects, use include report for the full text or report_window to read a section in slices. For publications, datasets, and software use euresearch_search_outputs, and to find projects by their objective use euresearch_search_projects.",
  annotations: { readOnlyHint: true, openWorldHint: false },
  input: z.object({
    query: z
      .string()
      .optional()
      .describe(
        'Words to find, such as hydrogen refuelling. All are required, except small words such as "of" or "the"; "..." is a phrase, OR separates alternatives, NOT excludes. Needed unless projects is given.',
      ),
    projects: z
      .array(LinkText)
      .max(MAX_NAMED_RECORDS)
      .optional()
      .describe(
        'Grant numbers to search within, such as 815012. The first 50 are used and the rest come back in deferred. Without query, lists everything these projects published.',
      ),
    kind: blankAsUnset(z.enum(DOC_KINDS).optional()).describe(
      'deliverable: H2020 and Horizon Europe, searched by description only, not the text of the file. report: FP6 to Horizon Europe, searched in full. Both when left out.',
    ),
    programmes: z
      .array(ShortText)
      .max(MAX_LISTED_VALUES)
      .optional()
      .describe('FP6, FP7, H2020, or HORIZON. All four when left out.'),
    deliverable_type: ShortText.optional().describe(
      'Exact type of deliverable with at least one letter or digit, which leaves reports out: "Documents, reports", "Demonstrators, pilots, prototypes", "Websites, patent fillings, videos etc.", "Data Management Plan", "Open Research Data Pilot", "Data sets, microdata, etc", "Ethics Requirements", or "Other".',
    ),
    limit: z
      .number()
      .min(1)
      .default(20)
      .describe('Deliverables and reports to return. Default 20, at most 200 per call.'),
    offset: z
      .number()
      .min(0)
      .default(0)
      .describe('Deliverables and reports to skip, from next_offset.'),
  }),
  output: z.object({
    ...PAGE_FIELDS,
    deferred: z
      .array(z.string())
      .describe('Entries of projects past the first 50, to send in another call.'),
    reports: z
      .array(ReportSchema)
      .describe('Best match first with a query, else by project, deliverables before the report.'),
  }),
  enrichment: {
    notice: CONTEXT_FIELDS.notice,
    source: CONTEXT_FIELDS.source,
    applied_filters: CONTEXT_FIELDS.applied_filters,
    mirror_as_of: CONTEXT_FIELDS.mirror_as_of,
  },
  enrichmentTrailer: {
    notice: CONTEXT_TRAILER.notice,
    source: CONTEXT_TRAILER.source,
    applied_filters: CONTEXT_TRAILER.applied_filters,
    mirror_as_of: CONTEXT_TRAILER.mirror_as_of,
  },
  errors: [
    {
      reason: 'missing_scope',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Neither query nor projects is given.',
      retryable: false,
      recovery: 'Give query or projects, or both of them.',
    },
    {
      reason: 'mirror_building',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'A needed dataset is still loading after the wait. loaded and loading name the datasets.',
      retryable: true,
      thrownBy: 'service',
      recovery:
        'Repeat this call in 30 seconds. Progress is in euresearch_list_reference with topic coverage.',
    },
    {
      reason: 'mirror_failed',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The last build of a needed dataset failed and no earlier copy exists.',
      retryable: true,
      thrownBy: 'service',
      recovery:
        'See euresearch_list_reference with topic coverage for the cause and the next attempt.',
    },
    {
      reason: 'mirror_unavailable',
      code: JsonRpcErrorCode.ConfigurationError,
      when: 'This server cannot keep a local copy.',
      retryable: false,
      thrownBy: 'service',
      recovery:
        'This server has no local copy, and only its operator can fix that. Use euresearch_get_projects with a grant number, euresearch_get_calls with a topic code, or euresearch_search_outputs.',
    },
    {
      reason: 'unknown_code',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A code or vocabulary value is not recognized. suggestions lists accepted values.',
      retryable: false,
      thrownBy: 'service',
      recovery:
        'Look up accepted values with euresearch_list_reference and the topic named in this message.',
    },
    {
      reason: 'empty_query',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The query or deliverable_type has no letters or digits, or the query only excludes words.',
      retryable: false,
      thrownBy: 'service',
      recovery: 'Send at least one word to find, or leave query out and give projects.',
    },
    {
      reason: 'query_too_long',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The query is over 500 characters or 32 terms.',
      retryable: false,
      thrownBy: 'service',
      recovery:
        'Shorten the text that this message names to its most distinctive words, 32 at most.',
    },
    {
      reason: 'limit_above_cap',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A count is above its cap, on a server set to refuse it rather than lower it.',
      retryable: false,
      thrownBy: 'service',
      recovery: 'Lower the value to the cap named in this message.',
    },
  ],

  async handler(input, ctx) {
    const call = startCall(ctx);
    const query = input.query?.trim() || null;
    const given = [...new Set(input.projects?.map((value) => value.trim()))].filter(Boolean);
    if (query === null && given.length === 0) {
      throw ctx.fail('missing_scope', 'Neither query nor projects is given.');
    }
    // A query that cannot be searched for fails here, before anything is waited for.
    if (query !== null) parseQuery(query);
    const { limit, notice: limitNotice } = applyCountLimit(input.limit, MAX_REPORTS);
    const { deferred, notice: listNotice, read } = applyListLimit(given, MAX_PROJECTS, 'projects');
    const type = input.deliverable_type?.trim() || null;
    if (type !== null)
      assertSearchable(
        type,
        'deliverable_type',
        'Send a published type such as "Documents, reports", or leave deliverable_type out.',
      );
    const scope: DocumentScope = {
      kinds: DOC_KINDS.filter(
        (kind) =>
          (input.kind === undefined || kind === input.kind) &&
          (type === null || kind === 'deliverable'),
      ),
      named: resolveProgrammes(input.programmes ?? []),
      projects: read.length > 0 ? read : null,
    };

    const { loaded, pending, uncovered } = await ensureDocuments(scope, call);
    const searched = new Set(loaded.map(({ dataset }) => dataset));
    const programmes = PROGRAMME_CODES.filter((programme) =>
      DATASETS.some((entry) => entry.programme === programme && searched.has(entry.id)),
    );
    const args: DocumentSearchArgs = {
      deliverable_type: type,
      kinds: [...scope.kinds],
      limit,
      offset: applyOffset(input.offset),
      programmes,
      project_ids: scope.projects && [...scope.projects],
      query,
    };
    const { documents, total } =
      programmes.length > 0
        ? await getServices().reader.read('cordis.searchDocuments', args, call.signal)
        : { documents: [], total: 0 };

    const applied: AppliedFilters = {
      ...(query !== null && { query }),
      ...(read.length > 0 && { projects: read }),
      ...(scope.kinds.length > 0 && { kind: [...scope.kinds] }),
      programmes,
      ...(type !== null && { deliverable_type: type }),
    };
    const isListing = query === null && programmes.length > 0;
    const leftOut: LeftOut = {
      narrowing: [
        ...(input.kind === undefined ? [] : ['kind']),
        ...(narrowsProgrammes(scope) ? ['programmes'] : []),
        ...(type === null ? [] : ['deliverable_type']),
      ],
      uncovered,
    };
    ctx.enrich({
      notice: joinNotices({
        scope: pendingNotice(pending),
        limits: [limitNotice, listNotice, offsetPastEndNotice(args.offset, total)],
        filters: [
          uncoveredNotice(scope, uncovered),
          notNumbersNotice(read),
          isListing ? await withoutDocumentsNotice(args, leftOut, call) : null,
          documents.length > 0 ? WRITTEN_BY_PROJECTS : null,
        ],
        zeroHits:
          total === 0 && (programmes.length > 0 || scope.kinds.length === 0)
            ? await zeroHitNotice(args, scope, leftOut, call)
            : null,
      }),
      source: [loaded.length + uncovered.length > 0 ? 'cordis_mirror' : 'static'],
      applied_filters: applied,
      mirror_as_of: mirrorAsOf(loaded),
    });
    ctx.log.info('Searched deliverables and reports.', {
      projects: read.length,
      returned: documents.length,
      total,
    });
    return {
      total,
      offset: args.offset,
      next_offset: nextOffset(args.offset, documents.length, total),
      deferred,
      reports: documents,
    };
  },

  format: (result) => [
    {
      type: 'text',
      text: [
        formatPage(result, result.reports.length, [
          'deliverable or report',
          'deliverables and reports',
        ]),
        ...(result.deferred.length > 0
          ? [`**Deferred projects:** ${result.deferred.map(escapeMarkdownInline).join(', ')}`]
          : []),
        ...result.reports.map(formatReport),
      ].join('\n\n'),
    },
  ],
});
