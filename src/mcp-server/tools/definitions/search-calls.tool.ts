/**
 * @fileoverview Finds calls for proposals in the local copy of the portal's list.
 * @module mcp-server/tools/definitions/search-calls.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import {
  CALL_OPERATORS,
  CALL_SORTS,
  CALL_STATUSES,
  CALL_TEXT_FIELDS,
  type CallSearchArgs,
  type CallSearchValue,
  type CallSort,
  type CallStatus,
} from '@/services/calls/types.js';
import { type AppliedFilters, blankAsUnset } from '@/services/cohort/types.js';
import { getServices, startCall } from '@/services/services.js';
import { assertAmountRange } from '@/services/text/amounts.js';
import { brusselsDate, parseDateRange } from '@/services/text/dates.js';
import { parseQuery } from '@/services/text/fts-query.js';
import { LinkText, MAX_LISTED_VALUES, ShortText } from '@/services/text/input-limits.js';
import { assertSearchable } from '@/services/text/normalize.js';
import { projectPage, readCodeStart } from '@/services/text/topic-code.js';
import { CONTEXT_FIELDS, CONTEXT_TRAILER } from '../answer-context.js';
import {
  CallFactsSchema,
  DEADLINE_NOTICE,
  formatCallFacts,
  formatCallHeading,
  leftOpenNotice,
  toCallFacts,
} from '../call-output.js';
import { applyCountLimit, applyOffset, nextOffset } from '../count-limit.js';
import { readFundedTopics } from '../funded-topics.js';
import { countOf, formatCount } from '../money.js';
import { joinNotices, mirrorAsOf, offsetPastEndNotice } from '../notices.js';
import { formatPage, PAGE_FIELDS } from '../page-output.js';
import { quotePlainText } from '../text-blocks.js';

const MAX_CALLS = 200;

const STILL_TO_APPLY: readonly CallStatus[] = ['open', 'upcoming'];

const CallSchema = CallFactsSchema.extend({
  summary: z
    .string()
    .nullable()
    .describe(
      "Start of the call's own text, 400 characters at most. Null for most closed calls and for one without a text.",
    ),
  matched_in: z
    .array(z.enum(CALL_TEXT_FIELDS))
    .describe(
      'Fields the query matches in. call: title or code of the call. description also covers administration and further information for project calls. Empty without query.',
    ),
  funded_projects: z
    .number()
    .nullable()
    .describe(
      'CORDIS projects funded under this topic so far. Null for project calls, programmes outside CORDIS or projects not loaded.',
    ),
});

type Sort = Pick<CallSearchArgs, 'query' | 'statuses'>;

/** Closed calls have no deadline to come, so by deadline they would only be in order of their codes. */
function defaultSort({ query, statuses }: Sort): CallSort {
  if (query !== null) return 'relevance';
  return statuses.every((status) => status === 'closed') ? 'newest' : 'deadline';
}

/** What each filter became. Filters that were not given are left out. */
function describeFilters(
  args: CallSearchArgs,
  { action_types, programmes }: CallSearchValue['applied'],
): AppliedFilters {
  const euros = (amount: number | null) => (amount === null ? null : String(amount));
  const applied = {
    run_by: args.run_by ?? null,
    query: args.query,
    status: args.statuses,
    programmes,
    action_type: action_types,
    deadline_from: args.deadline_from,
    deadline_to: args.deadline_to,
    min_grant_eur: euros(args.min_grant_eur),
    max_grant_eur: euros(args.max_grant_eur),
    call: args.project_page
      ? `project calls on page ${args.project_page}`
      : args.call === null
        ? null
        : `codes that start with ${args.call}`,
    sort: args.sort,
  };
  return Object.fromEntries(
    Object.entries(applied).filter(
      (entry): entry is [string, string | string[]] => entry[1] !== null,
    ),
  );
}

type Relaxable = NonNullable<NonNullable<CallSearchValue['zero_hits']>['relax']>;

/** The inputs behind a filter that a search without results can do without. */
function inputsOf(filter: Relaxable, args: CallSearchArgs): string {
  const inputs = {
    action_type: ['action_type'],
    deadline: ['deadline_from', 'deadline_to'],
    grant_size: ['min_grant_eur', 'max_grant_eur'],
    programmes: ['programmes'],
  } as const satisfies Record<Relaxable, readonly (keyof CallSearchArgs)[]>;
  return inputs[filter].filter((input) => args[input] !== null).join(' and ');
}

/** What to change about a search that found nothing. */
function zeroHitNotice(
  { closed_matches, relax }: NonNullable<CallSearchValue['zero_hits']>,
  expired: number,
  args: CallSearchArgs,
  projectMatches: number,
): string {
  const { call, query, statuses } = args;
  const without = relax && inputsOf(relax, args);
  const advice = () => {
    if (closed_matches > 0) {
      const closed = countOf(closed_matches, 'closed call does', 'closed calls do');
      return `${closed}; many calls return each year. Repeat with status closed${without ? `, or drop ${without}` : ''}.`;
    }
    if (without) return `Drop ${without} to get results.`;
    if (expired > 0) return '';
    if (args.project_page && projectMatches) return '';
    if (query !== null) {
      return 'Calls are written in English and every word of a query is required, so send fewer words, or put OR between alternatives.';
    }
    return call === null
      ? 'No single filter causes this, so drop several.'
      : 'Send a shorter start of the code in call, or search by subject with query.';
  };
  const skipped = STILL_TO_APPLY.filter((status) => !statuses.includes(status));
  return [
    projectMatches > 0
      ? `No EU topic matches with status ${searchedStatuses(args)}.`
      : `No ${expired > 0 ? 'other ' : ''}${searchedStatuses(args)} call matches.`,
    advice(),
    args.offset > 0 && !projectMatches ? 'Start the new search at offset 0.' : '',
    skipped.length === 0
      ? ''
      : statuses.includes('closed')
        ? `Calls with status ${skipped.join(' or ')} were searched only if all their deadlines had passed.`
        : `Calls with status ${skipped.join(' or ')} were not searched.`,
  ]
    .filter(Boolean)
    .join(' ');
}

/** Says what a search misses while details are still being loaded. Null once every call has them. */
function detailsNotice({ loaded, of }: CallSearchValue['details_loaded']): string | null {
  if (loaded === of) return null;
  return `Details of ${formatCount(loaded)} of ${formatCount(of)} open and upcoming calls are loaded so far. The others show no budget, grant size, or summary, and query does not read their text yet.`;
}

/** The statuses that were searched: `open or upcoming`. */
function searchedStatuses({ statuses }: CallSearchArgs): string {
  return CALL_STATUSES.filter((status) => statuses.includes(status)).join(' or ');
}

function expiredNotice(count: number, args: CallSearchArgs): string {
  const searched = searchedStatuses(args);
  const [calls, them] =
    count === 1
      ? [`1 ${searched} call that fits otherwise is`, 'it']
      : [`${formatCount(count)} ${searched} calls that fit otherwise are`, 'them'];
  return `${calls} left out, since every deadline that the portal gives is past. Add closed to status to see ${them}.`;
}

function noGrantSizeNotice(count: number): string {
  return count === 1
    ? '1 call that fits otherwise is left out, since no grant size is known for it.'
    : `${formatCount(count)} calls that fit otherwise are left out, since no grant size is known for them.`;
}

const CLOSED_DETAILS_NOTICE =
  'The local copy has no budget, grant size, or text of most closed calls. euresearch_get_calls reads them from the portal.';

export const searchCalls = tool('euresearch_search_calls', {
  title: 'Search EU calls for proposals',
  description:
    'Find EU calls for proposals to apply to, by subject, programme, deadline, type of action, or grant size. Covers every grant programme on the EU Funding & Tenders Portal. Set run_by to ["projects"] for cascade funding offered by EU-funded projects. Excludes procurement tenders and national funders. Searches open and upcoming calls unless status says otherwise, and returns the deadlines, budget, grant size, and start of the text of each. Read one in full, with its conditions, using euresearch_get_calls. For projects that already have a grant use euresearch_search_projects.',
  annotations: { readOnlyHint: true, openWorldHint: false },
  input: z.object({
    run_by: z
      .array(z.enum(CALL_OPERATORS))
      .min(1)
      .max(MAX_LISTED_VALUES)
      .optional()
      .describe(
        'Who runs the call. eu (default) for EU topics, projects for third-party funding, or both. Project calls publish a whole budget without grant sizes or action types.',
      ),
    query: z
      .string()
      .optional()
      .describe(
        'Subject in words, such as battery recycling, or an exact topic or call code. Searches titles, tags, keywords and any saved description, even after closure. All words are required, except small ones such as "of" or "the"; "..." is a phrase, OR separates alternatives, NOT excludes.',
      ),
    status: z
      .array(z.enum(CALL_STATUSES))
      .max(MAX_LISTED_VALUES)
      .default([...STILL_TO_APPLY])
      .describe(
        'open takes proposals now, upcoming is announced and not open yet, closed is over. Add closed to see earlier calls on a subject. Without closed, calls whose every deadline is past are left out too.',
      ),
    programmes: z
      .array(ShortText)
      .max(MAX_LISTED_VALUES)
      .optional()
      .describe(
        'Portal codes or names of EU programmes, such as HORIZON, Erasmus+, or LIFE. counts_by_programme in the answer lists codes.',
      ),
    action_type: ShortText.optional().describe(
      'Type of action or grant agreement: RIA, IA, CSA, COFUND, ERC, MSCA, EIC, lump sum, or a full code such as HORIZON-RIA.',
    ),
    deadline_from: ShortText.optional().describe(
      'Earliest deadline, as YYYY-MM-DD, YYYY-MM, or YYYY. A call matches when any of its deadlines is in the range; for open and upcoming calls only those still to come count.',
    ),
    deadline_to: ShortText.optional().describe('Latest deadline, as YYYY-MM-DD, YYYY-MM, or YYYY.'),
    min_grant_eur: z
      .number()
      .min(0)
      .optional()
      .describe(
        'Least EU contribution per grant, in euros. A call matches when the range it states overlaps yours. Calls without a known grant size are left out, as most closed ones are.',
      ),
    max_grant_eur: z
      .number()
      .min(0)
      .optional()
      .describe('Most EU contribution per grant, in euros. Works as min_grant_eur does.'),
    call: LinkText.optional().describe(
      'Start of a topic or call code with at least one letter or digit, such as HORIZON-CL5-2027, or the link to a call on the portal.',
    ),
    sort: blankAsUnset(z.enum(CALL_SORTS).optional()).describe(
      'deadline: soonest first, those without a coming one last. relevance: best match for query first. newest: latest opening day first. Defaults to relevance with query. Without a query, relevance and the default both mean newest when status is closed alone, else deadline.',
    ),
    limit: z
      .number()
      .min(1)
      .default(20)
      .describe('Calls to return. Default 20, at most 200 per call.'),
    offset: z.number().min(0).default(0).describe('Calls to skip, from next_offset.'),
  }),
  output: z.object({
    ...PAGE_FIELDS,
    counts_by_programme: z
      .array(
        z
          .object({
            programme: z.string().describe('Portal code, as programmes takes it.'),
            name: z.string().describe('Name of the programme.'),
            count: z.number().describe('Matching calls.'),
          })
          .describe('One programme.'),
      )
      .describe('All matches by programme, most first, not only those on this page.'),
    calls: z
      .array(CallSchema.describe('A call topic.'))
      .describe('One entry per topic, in the order of sort.'),
  }),
  enrichment: {
    notice: CONTEXT_FIELDS.notice,
    source: CONTEXT_FIELDS.source,
    applied_filters: CONTEXT_FIELDS.applied_filters,
    details_loaded: z
      .object({
        loaded: z.number().describe('Those whose text and budget are loaded.'),
        of: z.number().describe('All open and upcoming calls.'),
      })
      .describe(
        'How many open and upcoming calls have their text and budget in the local copy. Until all do, a search can miss some.',
      ),
    mirror_as_of: CONTEXT_FIELDS.mirror_as_of,
  },
  enrichmentTrailer: {
    notice: CONTEXT_TRAILER.notice,
    source: CONTEXT_TRAILER.source,
    applied_filters: CONTEXT_TRAILER.applied_filters,
    details_loaded: {
      render: ({ loaded, of }) =>
        `**Details loaded:** ${formatCount(loaded)} of ${formatCount(of)} open and upcoming calls`,
    },
    mirror_as_of: CONTEXT_TRAILER.mirror_as_of,
  },
  errors: [
    {
      reason: 'mirror_building',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'A needed dataset is still loading after the wait. loaded and loading name the datasets.',
      retryable: true,
      recovery:
        'Repeat this call in 30 seconds. Progress is in euresearch_list_reference with topic coverage.',
    },
    {
      reason: 'mirror_failed',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The last build of a needed dataset failed and no earlier copy exists.',
      retryable: true,
      recovery:
        'See euresearch_list_reference with topic coverage for the cause and the next attempt.',
    },
    {
      reason: 'mirror_unavailable',
      code: JsonRpcErrorCode.ConfigurationError,
      when: 'This server cannot keep a local copy.',
      retryable: false,
      recovery:
        'This server has no local copy, and only its operator can fix that. Use euresearch_get_projects with a grant number, euresearch_get_calls with a topic code, or euresearch_search_outputs.',
    },
    {
      reason: 'unknown_code',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A code or vocabulary value is not recognized. suggestions lists accepted values.',
      retryable: false,
      recovery:
        'Send one of the accepted values that this message names, or look them up where it says.',
    },
    {
      reason: 'invalid_date',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A date does not exist or a range is reversed.',
      retryable: false,
      recovery: 'Send dates as YYYY-MM-DD, with the start on or before the end.',
    },
    {
      reason: 'invalid_range',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The least amount of a range is above the most.',
      retryable: false,
      recovery:
        'Send the smaller amount in the input that starts with min and the larger one in that with max.',
    },
    {
      reason: 'empty_query',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The query or call prefix has no letters or digits, or the query only excludes words.',
      retryable: false,
      recovery: 'Send at least one word, or leave query out to use the filters alone.',
    },
    {
      reason: 'query_too_long',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The query is over 500 characters or 32 terms.',
      retryable: false,
      recovery:
        'Shorten the text that this message names to its most distinctive words, 32 at most.',
    },
    {
      reason: 'limit_above_cap',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A count is above its cap, on a server set to refuse it rather than lower it.',
      retryable: false,
      recovery: 'Lower the value to the cap named in this message.',
    },
  ],

  async handler(input, ctx) {
    const call = startCall(ctx);
    const { limit, notice: limitNotice } = applyCountLimit(input.limit, MAX_CALLS);
    const deadline = parseDateRange(
      { field: 'deadline_from', value: input.deadline_from },
      { field: 'deadline_to', value: input.deadline_to },
    );
    assertAmountRange(
      { field: 'min_grant_eur', value: input.min_grant_eur },
      { field: 'max_grant_eur', value: input.max_grant_eur },
    );
    const query = input.query?.trim() || null;
    // A query that cannot be searched for fails here, before anything is waited for.
    if (query !== null) parseQuery(query);
    const page = input.call && projectPage(input.call);
    const prefix =
      !page && input.call?.trim() ? readCodeStart(input.call).replaceAll(' ', '-') : null;
    if (prefix !== null)
      assertSearchable(prefix, 'call', 'Send a code with letters or digits, or leave call out.');
    const programmes = input.programmes?.filter((programme) => programme.trim() !== '') ?? [];
    const statuses = input.status.length > 0 ? [...new Set(input.status)] : [...STILL_TO_APPLY];
    const runBy = [...new Set(input.run_by ?? (['eu'] as const))];
    const eu = runBy.includes('eu');
    const projects = runBy.includes('projects');
    const args: CallSearchArgs = {
      ...(input.run_by && { run_by: runBy }),
      ...(page && { project_page: page }),
      action_type: input.action_type?.trim() || null,
      // No code on the portal has a space in it.
      call: prefix,
      deadline_from: deadline.from,
      deadline_to: deadline.to,
      limit,
      max_grant_eur: input.max_grant_eur ?? null,
      min_grant_eur: input.min_grant_eur ?? null,
      offset: applyOffset(input.offset),
      programmes: programmes.length > 0 ? programmes : null,
      query,
      sort:
        input.sort && input.sort !== 'relevance' ? input.sort : defaultSort({ query, statuses }),
      statuses,
      today: brusselsDate(),
    };

    const { mirror, reader } = getServices();
    const { loaded, pending } = await mirror.ensure(
      {
        all: [
          ...(eu || args.action_type ? (['calls'] as const) : []),
          ...(projects ? (['project_calls'] as const) : []),
        ],
        also: [
          ...(eu ? (['call_details'] as const) : []),
          ...(!projects ? (['project_calls'] as const) : []),
        ],
      },
      call,
    );
    args.count_projects = !projects && !pending.includes('project_calls');
    const found = await reader.read('calls.search', args, call.signal);
    const funded = await readFundedTopics(
      found.calls.filter((hit) => hit.run_by !== 'projects'),
      0,
      call,
    );
    const other = found.project_matches;
    const projectNotice = projects
      ? null
      : !other
        ? 'The daily copy of project calls is unavailable, so matching calls from projects could not be counted.'
        : other.calls > 0
          ? `${countOf(other.calls, 'open or upcoming call', 'open or upcoming calls')} from ${countOf(other.projects, 'EU-funded project', 'EU-funded projects')} ${other.calls === 1 ? 'matches' : 'match'} the filters. Set run_by to ["projects"]${args.offset ? ' and offset to 0' : ''}.`
          : null;

    const { calls, details_loaded, total, zero_hits } = found;
    ctx.enrich({
      notice: joinNotices({
        scope: [
          projectNotice,
          pending.includes('call_details') ? detailsNotice(details_loaded) : null,
          calls.length > 0 ? funded.notice : null,
        ],
        limits: [limitNotice, offsetPastEndNotice(args.offset, total)],
        filters: [
          found.expired > 0 ? expiredNotice(found.expired, args) : null,
          leftOpenNotice(calls),
          found.no_grant_size > 0 ? noGrantSizeNotice(found.no_grant_size) : null,
          query !== null && statuses.includes('closed')
            ? 'Closed results can include expired open or upcoming calls. Search covers titles, tags, keywords, exact topic and call codes, and any description saved in the local copy.'
            : null,
          calls.some(
            ({ status, summary, run_by }) =>
              run_by !== 'projects' && status === 'closed' && summary === null,
          )
            ? CLOSED_DETAILS_NOTICE
            : null,
          calls.length > 0 ? DEADLINE_NOTICE : null,
        ],
        zeroHits: zero_hits && zeroHitNotice(zero_hits, found.expired, args, other?.calls ?? 0),
      }),
      source: funded.datasets.length > 0 ? ['portal', 'cordis_mirror'] : ['portal'],
      applied_filters: describeFilters(args, found.applied),
      details_loaded,
      mirror_as_of: mirrorAsOf([...loaded, ...funded.datasets]),
    });
    ctx.log.info('Searched calls.', { returned: calls.length, total });
    return {
      total,
      offset: args.offset,
      next_offset: nextOffset(args.offset, calls.length, total),
      counts_by_programme: found.counts_by_programme,
      calls: calls.map((hit) => ({
        ...toCallFacts(hit),
        summary: hit.summary,
        matched_in: hit.matched_in,
        funded_projects:
          hit.run_by === 'projects' ? null : (funded.topics.get(hit.topic)?.projects ?? null),
      })),
    };
  },

  format: (result) => {
    const programmes = result.counts_by_programme.map(
      ({ count, name, programme }) =>
        `${escapeMarkdownInline(programme)} ${formatCount(count)} (${escapeMarkdownInline(name)})`,
    );
    const calls = result.calls.map((call) => {
      const { funded_projects, matched_in, summary } = call;
      return [
        `### ${formatCallHeading(call)}`,
        ...formatCallFacts(call),
        `- Projects funded under it so far: ${funded_projects === null ? 'not counted' : formatCount(funded_projects)}`,
        ...(matched_in.length > 0 ? [`- Query found in: ${matched_in.join(', ')}`] : []),
        '',
        summary === null
          ? call.run_by === 'projects'
            ? 'No description. Read the other sections with euresearch_get_calls.'
            : 'No text in the local copy.'
          : quotePlainText(summary),
      ].join('\n');
    });
    return [
      {
        type: 'text',
        text: [
          formatPage(result, result.calls.length, ['call', 'calls']),
          ...(programmes.length > 0 ? [`**By programme:** ${programmes.join('; ')}`] : []),
          ...calls,
        ].join('\n\n'),
      },
    ];
  },
});
