/**
 * @fileoverview Finds funded projects by the filters that rankings and totals take as well.
 * @module mcp-server/tools/definitions/search-projects.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import {
  blankAsUnset,
  CohortFiltersSchema,
  PROJECT_SORTS,
  PROJECT_TEXT_FIELDS,
  type ProjectHit,
  type ProjectSort,
  type ResolvedCohort,
} from '@/services/cohort/types.js';
import { shareBasis } from '@/services/mirror/programmes.js';
import { startCall } from '@/services/services.js';
import { centsToEuros } from '@/services/text/amounts.js';
import { brusselsDate } from '@/services/text/dates.js';
import { CONTEXT_FIELDS, CONTEXT_TRAILER } from '../answer-context.js';
import {
  answerFromCohort,
  cohortContext,
  noProjectsNotice,
  objectiveOnlyNotice,
  readCohort,
} from '../cohort-answer.js';
import { applyCountLimit, applyOffset, nextOffset } from '../count-limit.js';
import { formatEuros, MoneyBasisSchema } from '../money.js';
import { offsetPastEndNotice } from '../notices.js';
import { formatPage, PAGE_FIELDS } from '../page-output.js';
import {
  formatProjectFacts,
  formatProjectHeading,
  ProjectFactsSchema,
  toProjectFacts,
} from '../project-output.js';

const MAX_PROJECTS = 200;

const ParticipantSchema = z.object({
  pic: z
    .string()
    .nullable()
    .describe('PIC, which organizations takes. Null for most participants before FP7.'),
  name: z.string().describe('Legal name.'),
  country: z.string().nullable().describe('EU country code.'),
  eu_contribution_eur: z
    .number()
    .nullable()
    .describe("The participant's own amount in euros, on the money_basis of the project."),
});

const ProjectRowSchema = ProjectFactsSchema.extend({
  coordinator: ParticipantSchema.nullable().describe('Coordinator. Null when none is published.'),
  matched_participants: z
    .array(
      ParticipantSchema.extend({ role: z.string().describe('Role in the project.') }).describe(
        'One participant.',
      ),
    )
    .optional()
    .describe('The participants that meet the participant filters. Only with such a filter.'),
  money_basis: MoneyBasisSchema.extract(['net', 'gross', 'not_published']).describe(
    "What eu_contribution_eur counts in this project. net: the participant's own share (H2020, HORIZON). gross: what the grant books to it, including money for linked third parties (FP6, FP7). not_published: null for each of them. max_eu_contribution_eur is always the whole grant.",
  ),
  matched_in: z
    .array(z.enum(PROJECT_TEXT_FIELDS))
    .optional()
    .describe(
      'Fields that hold the whole query or, when none does, any of its words. Only with query.',
    ),
}).describe('One project.');

type ProjectRow = z.infer<typeof ProjectRowSchema>;
type Participant = z.infer<typeof ParticipantSchema>;

/** Without a query no project is more relevant than another, so the newest come first. */
function appliedSort(sort: ProjectSort | undefined, query: string | undefined): ProjectSort {
  if (query !== undefined) return sort ?? 'relevance';
  return sort === 'eu_contribution' ? sort : 'start_date';
}

function toRow(hit: ProjectHit, cohort: ResolvedCohort, today: string): ProjectRow {
  const { coordinator, matched_participants: matched, programme } = hit;
  const shares = [coordinator, ...matched].map((participant) => participant?.share_cents ?? null);
  return {
    ...toProjectFacts(hit, today),
    coordinator: coordinator && {
      pic: coordinator.pic,
      name: coordinator.name,
      country: coordinator.country,
      eu_contribution_eur: centsToEuros(coordinator.share_cents),
    },
    ...(cohort.participant && {
      matched_participants: matched.map(({ country, name, pic, role, share_cents }) => ({
        pic,
        name,
        country,
        role,
        eu_contribution_eur: centsToEuros(share_cents),
      })),
    }),
    money_basis: shareBasis(programme, shares.find((share) => share !== null) ?? null),
    ...(cohort.query && { matched_in: hit.matched_in }),
  };
}

// --- Text ---

function formatParticipant({ country, eu_contribution_eur, name, pic }: Participant, role = '') {
  const identity = [pic === null ? 'no PIC' : `PIC ${pic}`, country ?? 'no country', role]
    .filter(Boolean)
    .join(', ');
  return `${escapeMarkdownInline(name)} (${escapeMarkdownInline(identity)}): ${formatEuros(eu_contribution_eur)}`;
}

function formatProject(project: ProjectRow): string {
  const { coordinator, matched_in, matched_participants, money_basis } = project;
  return [
    `### ${formatProjectHeading(project)}`,
    ...(matched_participants
      ? [
          `- Matched participants (money_basis: ${money_basis}):`,
          ...matched_participants.map(
            (participant) => `  - ${formatParticipant(participant, participant.role)}`,
          ),
        ]
      : []),
    `- Coordinator: ${coordinator ? `${formatParticipant(coordinator)} (money_basis: ${money_basis})` : `not published (money_basis: ${money_basis})`}`,
    ...formatProjectFacts(project),
    ...(matched_in ? [`- Query found in: ${matched_in.join(', ')}`] : []),
  ].join('\n');
}

export const searchProjects = tool('euresearch_search_projects', {
  title: 'Search EU-funded projects',
  description:
    'Find research projects that the EU has funded, from FP1 to Horizon Europe, by subject, programme, call, scheme, country, organization, date, or grant size. Returns for each its dates, status, whole grant, coordinator, and countries, and with a participant filter also who matched and the EU contribution to each. The same filters in euresearch_search_organizations rank the organizations of these projects, and in euresearch_analyze_funding give their totals, so keep the arguments and never add up rows. Read a project in full, with its objective and all participants, using euresearch_get_projects. For calls to apply to use euresearch_search_calls.',
  annotations: { readOnlyHint: true, openWorldHint: true },
  input: CohortFiltersSchema.extend({
    sort: blankAsUnset(z.enum(PROJECT_SORTS).optional()).describe(
      'relevance: best match for query first, the default with query. start_date: newest first, the default without. eu_contribution: largest whole grant first, projects without a published one last.',
    ),
    limit: z
      .number()
      .min(1)
      .default(20)
      .describe('Projects to return. Default 20, at most 200 per call.'),
    offset: z.number().min(0).default(0).describe('Projects to skip, from next_offset.'),
  }),
  output: z.object({
    ...PAGE_FIELDS,
    projects: z.array(ProjectRowSchema).describe('One entry per project, in the order of sort.'),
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
      recovery: 'Search with euresearch_search_organizations and name set to one distinctive word.',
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
  ],

  async handler(input, ctx) {
    const call = startCall(ctx);
    const { limit, notice: limitNotice } = applyCountLimit(input.limit, MAX_PROJECTS);
    const offset = applyOffset(input.offset);
    const sort = appliedSort(input.sort, input.query);
    const { answer, cohort } = await answerFromCohort(input, call, (resolved) =>
      readCohort('cordis.searchProjects', { cohort: resolved, limit, offset, sort }, call),
    );
    const { joined_projects, objective_only, total, undated_projects } = answer;
    ctx.enrich(
      cohortContext(cohort, {
        applied: { sort },
        joined_projects,
        undated_projects,
        notices: {
          limits: [limitNotice, offsetPastEndNotice(offset, total)],
          filters: total > 0 ? objectiveOnlyNotice(objective_only) : null,
          zeroHits: total === 0 ? noProjectsNotice(cohort, answer) : null,
        },
      }),
    );
    ctx.log.info('Searched projects.', {
      programmes: cohort.programmes,
      returned: answer.projects.length,
      total,
    });
    const today = brusselsDate();
    return {
      total,
      offset,
      next_offset: nextOffset(offset, answer.projects.length, total),
      projects: answer.projects.map((hit) => toRow(hit, cohort, today)),
    };
  },

  format: (result) => [
    {
      type: 'text',
      text: [
        formatPage(result, result.projects.length, ['project', 'projects']),
        ...result.projects.map(formatProject),
      ].join('\n\n'),
    },
  ],
});
