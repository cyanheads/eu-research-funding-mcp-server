/**
 * @fileoverview Reads projects in full: objective, money, participants, and on request their
 * deliverables, report, articles, outputs, and links.
 * @module mcp-server/tools/definitions/get-projects.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { cordisProjectUrl, cordisResultsUrl } from '@/services/mirror/programmes.js';
import { PROGRAMME_CODES } from '@/services/mirror/types.js';
import { startCall } from '@/services/services.js';
import { brusselsDate } from '@/services/text/dates.js';
import { LinkText, MAX_LISTED_VALUES, MAX_NAMED_RECORDS } from '@/services/text/input-limits.js';
import { grantNumberForms } from '@/services/text/normalize.js';
import { CONTEXT_FIELDS, CONTEXT_TRAILER, type Source } from '../answer-context.js';
import { applyCountLimit, applyListLimit, applyOffset } from '../count-limit.js';
import {
  joinNotices,
  listInWords,
  mirrorAsOf,
  type NoticeParts,
  SHARED_OUTPUT_NOTICE,
} from '../notices.js';
import {
  formatProjectDetail,
  PARTICIPANT_CHOICES,
  PROJECT_DETAIL_FIELDS,
  ReportWindowSchema,
  toProjectDetail,
} from '../project-detail.js';
import { type FoundProject, lookUpProjects, type ProjectAnswer } from '../project-lookup.js';
import {
  type PartStatus,
  PROJECT_PARTS,
  type ProjectParts,
  readDeliverableCounts,
  readProjectParts,
} from '../project-parts.js';

const MAX_PROJECTS = 10;

// --- Output ---

const requested = z.string().describe('The entry of projects that this answers.');
const guidance = z.string().describe('What to do next.');

const CandidateSchema = z
  .object({
    id: z.string().describe('Grant number to send instead of the acronym.'),
    acronym: z.string().nullable().describe('Acronym.'),
    title: z.string().describe('Title.'),
    programme: z.string().describe('Framework programme.'),
    start_year: z.number().nullable().describe('Year it started.'),
  })
  .describe('A project with this acronym.');

const ResultSchema = z
  .discriminatedUnion('outcome', [
    z
      .object({
        requested,
        outcome: z.literal('found').describe('The project is here.'),
        ...PROJECT_DETAIL_FIELDS,
      })
      .describe('A project in full.'),
    z
      .object({
        requested,
        outcome: z.literal('ambiguous').describe('Several projects have this acronym.'),
        guidance,
        candidates: z.array(CandidateSchema).describe('The projects, latest first, 20 at most.'),
      })
      .describe('An acronym that several projects have.'),
    z
      .object({
        requested,
        outcome: z.literal('not_found').describe('No project has this number or acronym.'),
        guidance,
      })
      .describe('A value that stands for no project.'),
    z
      .object({
        requested,
        outcome: z
          .literal('loading')
          .describe('An acronym that is not found yet, while programmes are still loading.'),
        guidance,
      })
      .describe('A value that a later call can answer.'),
    z
      .object({
        requested,
        outcome: z
          .literal('unavailable')
          .describe('The source could not be read, so the project may well exist.'),
        guidance,
      })
      .describe('A value that could not be looked up.'),
  ])
  .describe('One entry of projects with its outcome.');

type Result = z.infer<typeof ResultSchema>;

/** A looked-up value, with the parts read for it when it is a project. */
type Entry =
  | { answer: FoundProject; parts: ProjectParts }
  | { answer: Exclude<ProjectAnswer, FoundProject>; parts?: never };

// --- Notices ---

/** `sentence` over the grant numbers of the projects that `test` picks, or null when it picks none. */
function sayOf(
  entries: readonly Entry[],
  test: (parts: ProjectParts, answer: FoundProject) => boolean,
  sentence: (numbers: string, isOne: boolean) => string,
): string | null {
  const numbers = entries.flatMap(({ answer, parts }) =>
    parts && test(parts, answer) ? [answer.project.id] : [],
  );
  return numbers.length > 0 ? sentence(listInWords(numbers), numbers.length === 1) : null;
}

/** Entries by the project they stand for. One that was not found stands for itself. */
function groupByProject(entries: readonly Entry[]): Entry[][] {
  const groups = Map.groupBy(entries, (entry) => (entry.parts ? entry.answer.project.id : entry));
  return [...groups.values()];
}

/** Names the entries that stand for one project. */
function sameProjectNotice(groups: readonly Entry[][]): string | null {
  const sentences = groups
    .filter((group) => group.length > 1)
    .map((group) => {
      const requested = group.map(({ answer }) => answer.requested.trim());
      return `${listInWords(requested)} are one project, which is here once.`;
    });
  return sentences.length > 0 ? sentences.join(' ') : null;
}

/** Says that an acronym was looked up while some programmes were not loaded. */
function pendingNotice(entries: readonly Entry[]): string | null {
  const unsure = entries.filter(({ answer }) => answer.pending.length > 0);
  if (unsure.length === 0) return null;
  const pending = PROGRAMME_CODES.filter((programme) =>
    unsure.some(({ answer }) => answer.pending.includes(programme)),
  );
  const acronyms = unsure.map(({ answer }) => answer.requested).join(' or ');
  return `Not loaded yet: ${pending.join(', ')}. Projects there with the acronym ${acronyms} would be missing here.`;
}

/** Names the documents with a status, and where on CORDIS to read them instead. */
function documentsNotice(
  entries: readonly Entry[],
  status: PartStatus,
  sentence: (documents: string, pages: string) => string,
): string | null {
  const missing = entries.flatMap(({ answer, parts }) => {
    if (!parts) return [];
    const { id } = answer.project;
    return [
      ...(parts.deliverables?.status === status ? [[`deliverables of ${id}`, id, 'results']] : []),
      ...(parts.report?.status === status ? [[`report of ${id}`, id, 'reporting']] : []),
    ] as [name: string, id: string, page: string][];
  });
  if (missing.length === 0) return null;
  return sentence(
    listInWords(missing.map(([name]) => name)),
    missing.map(([, id, page]) => `${cordisProjectUrl(id)}/${page}`).join(' '),
  );
}

function hasOnlyZeroAmounts({ project }: FoundProject): boolean {
  const amounts = project.participants
    .flatMap(({ gross_cents, net_cents }) => [gross_cents, net_cents])
    .filter((cents) => cents !== null);
  return Boolean(project.grant_cents) && amounts.length > 0 && amounts.every((it) => it === 0);
}

/** `scope` holds what was said about the entries before those for one project were joined. */
function noticeOf(
  entries: readonly Entry[],
  scope: readonly (string | null)[],
  limits: NoticeParts['limits'],
): string | undefined {
  const withOutputs = entries.filter(({ parts }) => parts?.outputs?.status === 'ok');
  return joinNotices({
    scope: [
      ...scope,
      ...withOutputs.flatMap(({ parts, answer }) => {
        if (!parts?.outputs?.page) return [];
        const { total, unreadable, products } = parts.outputs.page;
        if (products.length >= total && !unreadable) return [];
        const { id } = answer.project;
        const skipped = unreadable ? ` (${unreadable} unreadable)` : '';
        return [
          `For ${id}, the citation ranking compared ${products.length} of ${total} outputs${skipped}. Compare more with euresearch_search_outputs using grant ${id}.`,
        ];
      }),
      ...entries.flatMap(({ parts }) => parts?.conflicts ?? []),
      ...entries.flatMap(({ parts, answer }) =>
        parts && parts.results === null
          ? [
              `Could not read the CORDIS results of ${answer.project.id}. See ${cordisResultsUrl(answer.project.id)}`,
            ]
          : [],
      ),
      sayOf(
        entries,
        (_, { isMissingFromCopy }) => isMissingFromCopy,
        (numbers, isOne) =>
          `${numbers} ${isOne ? 'was' : 'were'} read from CORDIS and ${isOne ? 'is' : 'are'} not in the local copy yet, so searches and totals leave ${isOne ? 'it' : 'them'} out.`,
      ),
      sayOf(
        entries,
        ({ deliverables, hasLiveRecord }) =>
          deliverables?.status === 'ok' && !deliverables.isLive && !hasLiveRecord,
        (numbers) =>
          `The deliverables of ${numbers} are from the local copy, which has no titles, since CORDIS could not be read.`,
      ),
      documentsNotice(
        entries,
        'loading',
        (documents, pages) =>
          `Not loaded yet: ${documents}. Repeat this call in 30 seconds, or look on CORDIS: ${pages}`,
      ),
      documentsNotice(
        entries,
        'unavailable',
        (documents, pages) => `Could not be read: ${documents}. Look on CORDIS instead: ${pages}`,
      ),
      sayOf(
        entries,
        ({ articles }) => articles?.status === 'unavailable',
        (numbers) =>
          `CORDIS could not be read, so the articles of ${numbers} are missing. Repeat this call in a minute.`,
      ),
      sayOf(
        entries,
        ({ outputs }) => outputs?.status === 'unavailable',
        (numbers) =>
          `OpenAIRE could not be read, so the outputs of ${numbers} are missing. Repeat this call in a minute.`,
      ),
      sayOf(
        entries,
        ({ outputs }) => outputs?.status === 'ok' && outputs.project_deliverables === null,
        (numbers, isOne) =>
          `OpenAIRE could not be read for the deliverable ${isOne ? 'count' : 'counts'} of ${numbers}, so project_deliverables is null. Repeat this call in a minute.`,
      ),
    ],
    limits,
    money: sayOf(
      entries,
      (_, answer) => hasOnlyZeroAmounts(answer),
      (numbers) =>
        `CORDIS gives every participant of ${numbers} an amount of 0 although the grant is above 0, so the shares are in effect not published.`,
    ),
    filters: [
      sayOf(
        entries,
        ({ report }) => report?.status === 'ok',
        () => 'Reports are written by the projects and not independently checked.',
      ),
      withOutputs.length > 1 ? SHARED_OUTPUT_NOTICE : null,
    ],
  });
}

function sourcesOf(entries: readonly Entry[]): Source[] {
  const isCopied = ({ answer, parts }: Entry) =>
    answer.datasets.length > 0 || (parts?.datasets.length ?? 0) > 0;
  const isLive = ({ answer, parts }: Entry) =>
    answer.isLive ||
    parts?.hasLiveRecord ||
    parts?.deliverables?.isLive === true ||
    parts?.report?.isLive === true ||
    parts?.articles?.isLive === true;
  const isLinked = ({ parts }: Entry) => Boolean(parts?.outputs?.page);
  const sources: Source[] = [
    ...(entries.some(isCopied) ? (['cordis_mirror'] as const) : []),
    ...(entries.some(isLive) ? (['cordis_live'] as const) : []),
    ...(entries.some(isLinked) ? (['openaire'] as const) : []),
  ];
  // Nothing is read for values that cannot name a project.
  return sources.length > 0 ? sources : ['static'];
}

// --- Text ---

function formatResult(result: Result): string {
  if (result.outcome === 'found') {
    return formatProjectDetail(result, result.requested).join('\n\n');
  }
  const candidates = result.outcome === 'ambiguous' ? result.candidates : [];
  return [
    `## ${escapeMarkdownInline(result.requested)}: ${result.outcome}`,
    escapeMarkdownInline(result.guidance),
    ...(candidates.length > 0
      ? [
          candidates
            .map(({ acronym, id, programme, start_year, title }) => {
              const name = acronym === null ? '' : ` ${escapeMarkdownInline(acronym)}`;
              return `- ${escapeMarkdownInline(id)}${name}: ${escapeMarkdownInline(title)} (${programme}, started ${start_year ?? 'in an unpublished year'})`;
            })
            .join('\n'),
        ]
      : []),
  ].join('\n\n');
}

/** Entries that are one grant number or acronym in different spellings share a key. */
function keyOf(value: string): string {
  const typed = value.trim().toLowerCase();
  return grantNumberForms(typed).toSorted().join(' ') || typed;
}

export const getProjects = tool('euresearch_get_projects', {
  title: 'Read EU-funded projects',
  description:
    'Read EU-funded research projects from FP1 to Horizon Europe by grant number, grant DOI, CORDIS link or acronym. Returns objectives, status, dates, grant amounts and participants with roles, countries and EU money. Set include for deliverables with files, full reports, editorial articles, CORDIS publications and intellectual property (cordis_results), OpenAIRE output summaries or links. Use report_window for an outline or one section in slices. Grant numbers work even for projects too new for searches. Acronyms may have to wait for the local copy. Find projects by subject, participant or call with euresearch_search_projects and list linked outputs with euresearch_search_outputs.',
  annotations: { readOnlyHint: true, openWorldHint: true },
  input: z.object({
    projects: z
      .array(LinkText)
      .min(1)
      .max(MAX_NAMED_RECORDS)
      .describe(
        'Grant numbers such as 101084323, grant DOIs, cordis.europa.eu/project/id links, or whole acronyms such as HYFLEET:CUTE. The first 10 are read and the rest come back in deferred.',
      ),
    include: z
      .array(z.enum(PROJECT_PARTS))
      .max(MAX_LISTED_VALUES)
      .default([])
      .describe(
        'Parts to add. deliverables: titles, descriptions and files (H2020, HORIZON). report: latest project report (FP6 onward), read live when absent locally, sometimes over 200,000 characters. articles: CORDIS editorial summaries, news and Results Packs (FP1 through Horizon Europe). cordis_results: publications and intellectual property recorded by CORDIS. outputs: OpenAIRE counts, citations and up to five outputs ranked by returned citations among readable records from its first ten hits. Both result sources cover FP7 onward. links: CORDIS, grant DOI and call page.',
      ),
    results_limit: z
      .number()
      .min(1)
      .default(20)
      .describe('With cordis_results, return this many records per project, at most 200.'),
    results_offset: z
      .number()
      .min(0)
      .default(0)
      .describe(
        'With cordis_results, skip this many records per project. Use next_offset to continue.',
      ),
    report_window: ReportWindowSchema.optional().describe(
      'Adds report for each project. Use {} for the outline or select a section to read in slices. Omit for the full report when included.',
    ),
    participants: z
      .enum(PARTICIPANT_CHOICES)
      .default('all')
      .describe(
        'Which participants to list. coordinator keeps the answer short for a project with many. participant_count and countries cover all either way.',
      ),
  }),
  output: z.object({
    has_more: z
      .literal(true)
      .optional()
      .describe(
        'At least one grant has another page. Pass cordis_results.next_offset as results_offset or report.window.next_offset as report_window.offset for that grant. Independent of deferred projects.',
      ),
    results: z
      .array(ResultSchema)
      .describe(
        'One result per entry read, in the order asked. Entries for one project share one.',
      ),
    deferred: z
      .array(z.string())
      .describe('Entries of projects that were not read. Send them in another call.'),
  }),
  enrichment: {
    notice: CONTEXT_FIELDS.notice,
    source: CONTEXT_FIELDS.source,
    mirror_as_of: CONTEXT_FIELDS.mirror_as_of,
  },
  enrichmentTrailer: {
    notice: CONTEXT_TRAILER.notice,
    source: CONTEXT_TRAILER.source,
    mirror_as_of: CONTEXT_TRAILER.mirror_as_of,
  },
  errors: [
    {
      reason: 'cordis_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'CORDIS could not be read, and no entry could be answered without it.',
      retryable: true,
      thrownBy: 'service',
      recovery: 'Try again in a minute, or search the local copy with euresearch_search_projects.',
    },
    {
      reason: 'mirror_building',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'Only acronyms were sent, none is known yet, and programmes are still loading after the wait. loaded and loading name the datasets.',
      retryable: true,
      thrownBy: 'service',
      recovery:
        'Repeat this call in 30 seconds, or send the grant number, which needs no local copy. Progress is in euresearch_list_reference with topic coverage.',
    },
    {
      reason: 'mirror_failed',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'Only acronyms were sent, and the last build of a programme they may be in failed.',
      retryable: true,
      thrownBy: 'service',
      recovery:
        'Send the grant number instead, which needs no local copy. The cause and the next attempt are in euresearch_list_reference with topic coverage.',
    },
    {
      reason: 'mirror_unavailable',
      code: JsonRpcErrorCode.ConfigurationError,
      when: 'Only acronyms were sent, and this server cannot keep a local copy to look them up in.',
      retryable: false,
      thrownBy: 'service',
      recovery:
        'This server has no local copy to look acronyms up in, and only its operator can fix that. Send the grant number instead.',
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
    const values = [...Map.groupBy(input.projects, keyOf).values()].flatMap(
      ([first]) => first ?? [],
    );
    const { deferred, notice, read } = applyListLimit(values, MAX_PROJECTS, 'projects');
    const include = new Set(input.include);
    const reportWindow = input.report_window;
    if (reportWindow) include.add('report');
    const limit = include.has('cordis_results')
      ? applyCountLimit(input.results_limit, 200, 'results_limit')
      : null;
    const page = limit && { limit: limit.limit, offset: applyOffset(input.results_offset) };
    const { participants } = input;

    const partsById = new Map<string, Promise<ProjectParts>>();
    const readParts = (answer: FoundProject): Promise<ProjectParts> => {
      const { id } = answer.project;
      const parts = partsById.get(id) ?? readProjectParts(answer, include, call);
      partsById.set(id, parts);
      return parts;
    };
    const asked = await Promise.all(
      lookUpProjects(read, call).map(async (lookup): Promise<Entry> => {
        const answer = await lookup;
        return answer.outcome === 'found' ? { answer, parts: await readParts(answer) } : { answer };
      }),
    );
    const groups = groupByProject(asked);
    const entries = groups.flatMap(([first]) => first ?? []);
    const errors = entries.flatMap(({ answer }) => ('error' in answer ? [answer.error] : []));
    if (errors.length === entries.length) throw errors[0];

    await readDeliverableCounts(
      entries.flatMap(({ answer, parts }) =>
        parts?.outputs?.needsDeliverableCount
          ? [{ outputs: parts.outputs, project: answer.project }]
          : [],
      ),
      call,
    );

    const today = brusselsDate();
    const datasets = entries.flatMap(({ answer, parts }) => [
      ...answer.datasets,
      ...(parts?.datasets ?? []),
    ]);
    const section = reportWindow?.section;
    const missingSection =
      section &&
      sayOf(
        entries,
        ({ report }) => report?.content?.[section] === null,
        (numbers) => `The report section ${section} is not published for ${numbers}.`,
      );
    ctx.enrich({
      notice: noticeOf(
        entries,
        [sameProjectNotice(groups), pendingNotice(asked), missingSection ?? null],
        [
          notice,
          limit?.notice &&
            `Requested ${input.results_limit} CORDIS results, returned at most ${limit.limit} per project.`,
        ],
      ),
      source: sourcesOf(entries),
      mirror_as_of: mirrorAsOf(datasets),
    });
    ctx.log.info('Read projects.', {
      asked: read.length,
      found: entries.filter(({ parts }) => parts).length,
      live: entries.filter(({ answer }) => answer.isLive).length,
    });
    const results = entries.map(({ answer, parts }): Result => {
      const { requested } = answer;
      if (parts) {
        const detail = toProjectDetail(answer, parts, {
          include,
          participants,
          today,
          page,
          reportWindow,
        });
        return { requested, outcome: 'found', ...detail };
      }
      const { guidance, outcome } = answer;
      return outcome === 'ambiguous'
        ? { requested, outcome, guidance, candidates: answer.candidates }
        : { requested, outcome, guidance };
    });
    const more = results.some(
      (entry) =>
        entry.outcome === 'found' &&
        (entry.cordis_results?.next_offset !== undefined ||
          entry.report?.window?.next_offset !== undefined),
    );
    return {
      deferred,
      results,
      ...(more && { has_more: true as const }),
    };
  },

  format: ({ deferred, results, has_more }) => [
    {
      type: 'text',
      text: [
        ...results.map(formatResult),
        ...(has_more ? ['**has_more: true** — Continue each grant with its next_offset.'] : []),
        ...(deferred.length > 0
          ? [`**Not read yet, in deferred:** ${deferred.map(escapeMarkdownInline).join(', ')}`]
          : []),
      ].join('\n\n'),
    },
  ],
});
