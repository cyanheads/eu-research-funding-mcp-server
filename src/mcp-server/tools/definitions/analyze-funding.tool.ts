/**
 * @fileoverview Totals the EU contributions of a set of projects, whole and in groups.
 * @module mcp-server/tools/definitions/analyze-funding.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { CanvasIdSchema } from '@cyanheads/mcp-ts-core/canvas';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { stageCohort } from '@/services/canvas/stage-cohort.js';
import { isOverlappingKey, isParticipantKey, isYearKey } from '@/services/cohort/group-keys.js';
import {
  blankAsUnset,
  CohortFiltersSchema,
  type CohortTotal,
  type FundingAnalysisValue,
  type FundingGroup,
  type GroupKey,
  PARTICIPANT_GROUP_KEYS,
  PROJECT_GROUP_KEYS,
  type ResolvedCohort,
} from '@/services/cohort/types.js';
import { PUBLISHED_VALUES, programmesWithout } from '@/services/mirror/programmes.js';
import { startCall } from '@/services/services.js';
import { centsToEuros } from '@/services/text/amounts.js';
import { CONTEXT_FIELDS, CONTEXT_TRAILER } from '../answer-context.js';
import {
  answerFromCohort,
  cohortContext,
  noProjectsNotice,
  readKeptCohort,
} from '../cohort-answer.js';
import {
  formatTerminated,
  moneyNotices,
  readCause,
  TerminatedSchema,
  toTerminated,
} from '../cohort-figures.js';
import { applyCountLimit, applyOffset, nextOffset } from '../count-limit.js';
import { fundingColumns } from '../funding-table.js';
import { type Column, markdownTable } from '../markdown-table.js';
import {
  countOf,
  FundingSchema,
  formatCount,
  formatEuros,
  formatFunding,
  toFunding,
} from '../money.js';
import {
  COVERAGE_THRESHOLD,
  FILTERED_PARTICIPATIONS_NOTICE,
  incompleteYearsNotice,
  listInWords,
  offsetPastEndNotice,
} from '../notices.js';
import { formatPage, PAGE_FIELDS } from '../page-output.js';
import { inCode } from '../text-blocks.js';

const MAX_GROUPS = 500;

/** Significant digits kept of a share. */
const SHARE_DIGITS = 4;

// --- Output ---

const FiguresSchema = z.object({
  projects: z.number().describe('Projects, each counted once.'),
  participations: z
    .number()
    .describe('Participations counted: those that meet the participant filters, or all.'),
  organizations: z.number().describe('Organizations behind these participations.'),
  funding: FundingSchema.describe('EU contribution, as whole grants or as shares.'),
  total_cost: z
    .object({
      total_cost_eur: z
        .number()
        .nullable()
        .describe('EU money and other costs of the projects in euros.'),
      projects_with_cost: z.number().describe('Projects with a published cost, which it adds up.'),
      projects: z.number().describe('Projects it would add up if all were published.'),
    })
    .nullable()
    .describe('Cost of whole projects. Null when money is split into shares of participants.'),
  terminated: TerminatedSchema,
});

const GroupSchema = FiguresSchema.extend({
  key: z
    .array(
      z
        .object({
          field: z.string().describe('The entry of group_by.'),
          code: z
            .string()
            .nullable()
            .describe(
              'Code or year as published, null when there is none. To filter by it, use programmes for programme, call for topic, and a date filter for a year.',
            ),
          label: z.string().describe('Title or name of the code.'),
        })
        .describe('One value.'),
    )
    .describe('What the group stands for, one entry per entry of group_by.'),
  share_of_total: z
    .number()
    .nullable()
    .describe('EU contribution of the group as a part of the total, 0 to 1.'),
}).describe('One group.');

type Figures = z.infer<typeof FiguresSchema>;
type Group = z.infer<typeof GroupSchema>;

function toFigures(total: CohortTotal): Figures {
  const { funding, organizations, participations, projects, terminated, total_cost } = total;
  return {
    projects,
    participations,
    organizations,
    funding: toFunding(funding),
    total_cost: total_cost && {
      total_cost_eur: centsToEuros(total_cost.cost_cents),
      projects_with_cost: total_cost.projects_with_cost,
      projects: total_cost.projects,
    },
    terminated: toTerminated(terminated),
  };
}

function toGroup(group: FundingGroup, total: Figures): Group {
  const figures = toFigures(group);
  const [part, whole] = [figures.funding, total.funding].map((sum) => sum.eu_contribution_eur);
  return {
    key: group.key,
    share_of_total:
      part == null || !whole ? null : Number((part / whole).toPrecision(SHARE_DIGITS)),
    ...figures,
  };
}

// --- Staging ---

/** Every field of these is optional, so that code reads `undefined` where they are left out. */
const STAGING_INPUT = {
  stage: z
    .boolean()
    .optional()
    .describe(
      'Also copy the projects and participations counted into tables for SQL, for example for a cross-tab or a partner network. False when left out.',
    ),
  canvas_id: blankAsUnset(CanvasIdSchema.optional()).describe(
    'canvas_id of an earlier staged result, whose tables are replaced. Only with stage. A new one is made without it.',
  ),
};

const STAGING_OUTPUT = {
  staged: z
    .object({
      canvas_id: z.string().describe('Names the staged tables for the dataframe tools.'),
      expires_at: z
        .string()
        .describe(
          'They are kept until then, and every use moves it back. They go earlier when newer tables need the room and these are unused for longest.',
        ),
      tables: z
        .array(
          z
            .object({
              name: z.string().describe('Table name in SQL.'),
              row_count: z.number().describe('Rows.'),
            })
            .describe('One table.'),
        )
        .describe('projects and participations.'),
      next_step: z.string().describe('How to query them.'),
    })
    .optional()
    .describe('Tables made for SQL. Only with stage.'),
};

function ifStaging<Shape extends object>(staging: boolean, shape: Shape): Shape {
  return staging ? shape : ({} as Shape);
}

/** What a caller can miss about the tables, or about there being none. */
function stagingNotice(
  { canvas_id, stage }: { canvas_id?: string | undefined; stage?: boolean | undefined },
  cohort: ResolvedCohort,
  projects: number,
): string | null {
  if (!stage) {
    return canvas_id === undefined
      ? null
      : 'Nothing was staged. canvas_id has an effect only with stage set to true.';
  }
  if (projects === 0) return 'Nothing was staged, since no project is counted.';
  return cohort.participant === null ? null : FILTERED_PARTICIPATIONS_NOTICE;
}

// --- Notices ---

/** Why the groups do not add up to the total. */
function overlapNotice(
  groupBy: readonly GroupKey[],
  { groups_overlap, groups_total }: FundingAnalysisValue,
): string | null {
  if (groups_total < 2) return null;
  if (groups_overlap) {
    const keys = listInWords(groupBy.filter(isOverlappingKey));
    return `A project with several values of ${keys} counts in full under each, so the groups do not add up to the total.`;
  }
  const keys = groupBy.filter(isParticipantKey);
  if (keys.length === 0) return null;
  return `With ${listInWords(keys)}, a project counts in every group it has a participant in, so the project counts do not add up to the total. Money and participations do.`;
}

/** Says that a part that is a group does not include its sub-parts, as the filter does. */
function subPartsNotice({ groups_with_sub_parts: codes }: FundingAnalysisValue): string | null {
  if (codes.length === 0) return null;
  const [first, ...rest] = codes;
  const others = rest.length > 0 ? ` and ${countOf(rest.length, 'other part', 'others')}` : '';
  return `${first}${others} ${rest.length > 0 ? 'count' : 'counts'} only projects filed directly under that code, since the sub-parts are groups of their own. For a part with its sub-parts, set programme_part to its code.`;
}

/** Says which programmes a grouping cannot tell apart. */
function unpublishedKeyNotices(
  groupBy: readonly GroupKey[],
  { programmes }: ResolvedCohort,
): string[] {
  return groupBy.flatMap((key) => {
    const [value, published] =
      Object.entries(PUBLISHED_VALUES).find(([, { inputs }]) =>
        (inputs as readonly string[]).includes(key),
      ) ?? [];
    if (!value || !published) return [];
    const without = programmesWithout(value as keyof typeof PUBLISHED_VALUES, programmes);
    if (without.length === 0) return [];
    return `${key} is published from ${published.from} on, so nearly all of ${listInWords(without)} is in the group Not published.`;
  });
}

/** Says that the cost is that of some projects only. The money beside it is that of nearly all. */
function costNotice({ total_cost }: Figures): string | null {
  if (!total_cost) return null;
  const { projects, projects_with_cost } = total_cost;
  if (projects_with_cost >= projects * COVERAGE_THRESHOLD) return null;
  return `Total cost is published for ${formatCount(projects_with_cost)} of ${countOf(projects, 'project', 'projects')}, so it leaves out the others and cannot be set against the EU contribution.`;
}

/** Says that groups lack money when the total, taken as a whole, does not. */
function thinGroupsNotice(groups: readonly Group[]): string | null {
  const thin = groups.filter(
    ({ funding }) => funding.amounts_published < funding.amounts_in_scope * COVERAGE_THRESHOLD,
  );
  if (thin.length === 0) return null;
  return `${countOf(thin.length, 'group shown has', 'groups shown have')} under 90% of the amounts published, so money is missing there. amounts_published has the count of each.`;
}

/** The years that the groups shown stand for. */
function yearsOf({ groups }: FundingAnalysisValue): string[] {
  return groups.flatMap(({ key }) =>
    key.flatMap(({ code, field }) => (isYearKey(field) && code !== null ? [code] : [])),
  );
}

// --- Text ---

/** Every digit that `share_of_total` has. */
const PERCENT = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 12 });

function formatKey({ code, label }: Group['key'][number]): string {
  const name = escapeMarkdownInline(label);
  return code === null || code === label ? name : `${name} (${escapeMarkdownInline(code)})`;
}

function formatTotal(total: Figures): string {
  const { funding, organizations, participations, projects, terminated, total_cost } = total;
  if (projects === 0) {
    return '### Total\n\nNothing to add up: 0 projects, 0 participations, 0 organizations.';
  }
  return [
    '### Total',
    `- EU contribution: ${formatFunding(funding)}`,
    `- ${countOf(projects, 'project', 'projects')}, ${countOf(participations, 'participation', 'participations')}, ${countOf(organizations, 'organization', 'organizations')}`,
    ...(total_cost
      ? [
          `- Total cost: ${formatEuros(total_cost.total_cost_eur)}, from ${formatCount(total_cost.projects_with_cost)} of ${countOf(total_cost.projects, 'project', 'projects')}`,
        ]
      : []),
    `- Terminated, included above: ${formatTerminated(terminated)}`,
  ].join('\n');
}

function keyColumns(groups: readonly Group[]): Column<Group>[] {
  return (groups[0]?.key ?? []).map(({ field }, place) => ({
    header: field,
    cell: ({ key }) => {
      const value = key[place];
      return value ? formatKey(value) : null;
    },
  }));
}

function countColumn(header: string, count: (group: Group) => number): Column<Group> {
  return { header, align: 'right', cell: (group) => formatCount(count(group)) };
}

function formatGroups(groups: readonly Group[]): string {
  const stopped = groups.filter(({ terminated }) => terminated.projects > 0);
  const hasCost = groups.some(({ total_cost }) => total_cost !== null);
  const table = markdownTable<Group>(
    [
      ...keyColumns(groups),
      countColumn('Projects', ({ projects }) => projects),
      {
        header: 'Share of total',
        align: 'right',
        cell: ({ share_of_total }) =>
          share_of_total === null ? null : PERCENT.format(share_of_total),
      },
      ...fundingColumns(groups, ({ funding }) => funding),
      countColumn('Participations', ({ participations }) => participations),
      countColumn('Organizations', ({ organizations }) => organizations),
      ...(hasCost
        ? [
            {
              header: 'Total cost',
              align: 'right',
              cell: ({ total_cost }: Group) =>
                total_cost?.total_cost_eur == null ? null : formatEuros(total_cost.total_cost_eur),
            } as const,
            {
              header: 'Projects with cost',
              align: 'right',
              cell: ({ total_cost }: Group) =>
                total_cost &&
                `${formatCount(total_cost.projects_with_cost)} of ${formatCount(total_cost.projects)}`,
            } as const,
          ]
        : []),
    ],
    groups,
  );
  if (stopped.length === 0) return `${table}\n\nNo group shown has terminated projects.`;
  return [
    table,
    'Terminated projects, included above. Groups that are not listed have none.',
    markdownTable<Group>(
      [
        ...keyColumns(stopped),
        countColumn('Terminated', ({ terminated }) => terminated.projects),
        countColumn('Never started', ({ terminated }) => terminated.never_started),
        ...fundingColumns(stopped, ({ terminated }) => terminated.funding),
      ],
      stopped,
    ),
  ].join('\n\n');
}

/**
 * Creates the tool. With `staging` off it has neither the inputs, the output, nor the errors of
 * staging, and no text of it mentions them.
 */
export const analyzeFunding = ({ staging }: { staging: boolean }) =>
  tool('euresearch_analyze_funding', {
    title: 'Total EU research funding',
    description: `Add up what the EU committed to a set of funded projects: one total and, with group_by, a breakdown by programme, call, topic, scheme, field, status, year, country, role, or type of participant. Answers how much a country, an organization, or a subject was awarded, and how that changed over time. Money is whole grants, and the shares of the participants themselves once a participant filter (organizations, country, place, activity_type, role, sme) or a grouping by country, activity_type, role, or sme is set; money_basis says which. Amounts are commitments, not payments. Takes the same filters as euresearch_search_projects, which lists the projects, and euresearch_search_organizations, which ranks the organizations by money or projects. Use this instead of adding up their rows.${staging ? ' With stage, the rows behind the total can also be queried in SQL.' : ''}`,
    annotations: { readOnlyHint: true, openWorldHint: true },
    input: CohortFiltersSchema.extend({
      group_by: z
        .array(z.enum([...PROJECT_GROUP_KEYS, ...PARTICIPANT_GROUP_KEYS]))
        .max(2)
        .optional()
        .describe(
          'One or two groupings, for example ["country", "programme"]. Only the total is returned without it. country, activity_type, role, and sme are those of the participant and split the money between participants. programme_part groups by exact code, without sub-parts. Sorted by EU contribution, or by year with start_year or signature_year.',
        ),
      limit: z
        .number()
        .min(1)
        .default(50)
        .describe('Groups to return. Default 50, at most 500 per call.'),
      offset: z.number().min(0).default(0).describe('Groups to skip, from next_offset.'),
      ...ifStaging(staging, STAGING_INPUT),
    }),
    output: z.object({
      total: FiguresSchema.describe('Everything the filters select, whatever the page of groups.'),
      groups_total: z.number().describe('Groups on all pages together. 0 without group_by.'),
      offset: z.number().describe('Groups skipped before this page.'),
      next_offset: PAGE_FIELDS.next_offset,
      groups_overlap: z
        .boolean()
        .describe(
          'Whether the money of one project can count in several groups, which then add up to more than the total.',
        ),
      groups: z.array(GroupSchema).describe('One entry per group. Empty without group_by.'),
      ...ifStaging(staging, STAGING_OUTPUT),
    }),
    enrichment: CONTEXT_FIELDS,
    enrichmentTrailer: CONTEXT_TRAILER,
    errors: [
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
        reason: 'ambiguous_organization',
        code: JsonRpcErrorCode.ValidationError,
        when: 'A name matches several organizations. candidates lists them, as does the message.',
        retryable: false,
        thrownBy: 'service',
        recovery:
          'Repeat the call with the select value of the organization you mean. Several can be passed in organizations.',
      },
      {
        reason: 'unknown_organization',
        code: JsonRpcErrorCode.NotFound,
        when: 'Nothing matches a name or identifier.',
        retryable: false,
        thrownBy: 'service',
        recovery:
          'Search with euresearch_search_organizations and name set to one distinctive word.',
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
        reason: 'invalid_date',
        code: JsonRpcErrorCode.ValidationError,
        when: 'A date does not exist or a range is reversed.',
        retryable: false,
        thrownBy: 'service',
        recovery: 'Send dates as YYYY-MM-DD, with the start on or before the end.',
      },
      {
        reason: 'invalid_range',
        code: JsonRpcErrorCode.ValidationError,
        when: 'The least amount of a range is above the most.',
        retryable: false,
        thrownBy: 'service',
        recovery:
          'Send the smaller amount in the input that starts with min and the larger one in that with max.',
      },
      {
        reason: 'empty_query',
        code: JsonRpcErrorCode.ValidationError,
        when: 'The query, call, topic, place, or a name in organizations or with_organizations has no letters or digits, or the query only excludes words.',
        retryable: false,
        thrownBy: 'service',
        recovery:
          'Send at least one word, or leave the input named in this message out and use the other filters alone.',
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
      {
        reason: 'openaire_unavailable',
        code: JsonRpcErrorCode.ServiceUnavailable,
        when: 'A ROR ID was given and OpenAIRE, which resolves it, cannot be read.',
        retryable: true,
        thrownBy: 'service',
        recovery: 'Name the organization by its legal name or PIC instead of the ROR ID.',
      },
      ...(staging
        ? [
            {
              reason: 'cohort_too_large_to_stage',
              code: JsonRpcErrorCode.ValidationError,
              when: 'stage is set and more than 65,000 projects or 350,000 participations are counted.',
              retryable: false,
              thrownBy: 'service',
              recovery:
                'Narrow the filters, for example to one programme, and call again with stage set to true.',
            } as const,
            {
              reason: 'staging_unavailable',
              code: JsonRpcErrorCode.ConfigurationError,
              when: 'The SQL engine cannot load.',
              retryable: false,
              thrownBy: 'service',
              recovery: 'Repeat the call without stage and use group_by instead.',
            } as const,
            {
              reason: 'canvas_not_found',
              code: JsonRpcErrorCode.NotFound,
              when: 'The canvas_id does not exist or has expired.',
              retryable: false,
              thrownBy: 'service',
              recovery: 'Repeat the call with stage set to true and without canvas_id.',
            } as const,
            {
              reason: 'canvas_capacity_exhausted',
              code: JsonRpcErrorCode.RateLimited,
              when: 'Every canvas that there can be is in use at this moment.',
              retryable: true,
              thrownBy: 'service',
              recovery:
                'Repeat the call in a few seconds, or pass the canvas_id of an earlier staged result.',
            } as const,
          ]
        : []),
    ],

    async handler(input, ctx) {
      const call = startCall(ctx);
      const { limit, notice: limitNotice } = applyCountLimit(input.limit, MAX_GROUPS);
      const offset = applyOffset(input.offset);
      const groupBy = [...new Set(input.group_by)];
      const { answer, cohort } = await answerFromCohort(input, call, async (resolved) => {
        const args = { cohort: resolved, group_by: groupBy, limit, offset };
        const analysis = await readKeptCohort('cordis.analyzeFunding', args, call);
        const { participations, projects } = analysis.total;
        const isEmpty = projects === 0;
        return {
          analysis,
          cause: isEmpty ? await readCause(resolved, call) : null,
          staged:
            input.stage && !isEmpty
              ? await stageCohort(
                  {
                    canvas_id: input.canvas_id ?? null,
                    cohort: resolved,
                    counts: { participations, projects },
                  },
                  call,
                )
              : null,
        };
      });
      const { analysis, cause, staged } = answer;
      const { groups_overlap, groups_total } = analysis;
      const total = toFigures(analysis.total);
      const groups = analysis.groups.map((group) => toGroup(group, total));
      const [coverageNotice, mixedNotice] = moneyNotices(
        analysis.total.funding.kind,
        analysis.coverage,
        [total, ...groups].map(({ funding }) => funding),
      );
      ctx.enrich(
        cohortContext(cohort, {
          applied: groupBy.length > 0 ? { group_by: groupBy } : {},
          joined_projects: analysis.joined_projects,
          undated_projects: analysis.undated_projects,
          notices: {
            limits:
              groupBy.length > 0 ? [limitNotice, offsetPastEndNotice(offset, groups_total)] : null,
            money: [coverageNotice ?? thinGroupsNotice(groups), mixedNotice, costNotice(total)],
            filters: [
              overlapNotice(groupBy, analysis),
              subPartsNotice(analysis),
              ...(cause ? [] : unpublishedKeyNotices(groupBy, cohort)),
              incompleteYearsNotice(yearsOf(analysis), cohort.loaded),
              stagingNotice(input, cohort, total.projects),
            ],
            zeroHits: cause && noProjectsNotice(cohort, cause),
          },
        }),
      );
      ctx.log.info('Totalled funding.', {
        programmes: cohort.programmes,
        projects: total.projects,
        group_by: groupBy,
        groups: groups_total,
        staged: staged !== null,
      });
      return {
        total,
        groups_total,
        offset,
        next_offset: nextOffset(offset, groups.length, groups_total),
        groups_overlap,
        groups,
        ...(staged && { staged }),
      };
    },

    format: (result) => {
      const { groups, groups_overlap, groups_total, next_offset, offset, staged, total } = result;
      const page = { next_offset, offset, total: groups_total };
      return [
        {
          type: 'text',
          text: [
            formatTotal(total),
            ...(groups_total > 0
              ? [
                  '### Groups',
                  `${formatPage(page, groups.length, ['group', 'groups'])} Groups overlap: ${groups_overlap ? 'yes' : 'no'}.`,
                  ...(groups.length > 0 ? [formatGroups(groups)] : []),
                ]
              : []),
            ...(staged
              ? [
                  '### Tables for SQL',
                  [
                    `- canvas_id: ${inCode(staged.canvas_id)}, kept until ${staged.expires_at}, later with every use, and earlier when newer tables need the room`,
                    ...staged.tables.map(
                      ({ name, row_count }) =>
                        `- ${inCode(name)}: ${countOf(row_count, 'row', 'rows')}`,
                    ),
                    `- ${escapeMarkdownInline(staged.next_step)}`,
                  ].join('\n'),
                ]
              : []),
          ].join('\n\n'),
        },
      ];
    },
  });
