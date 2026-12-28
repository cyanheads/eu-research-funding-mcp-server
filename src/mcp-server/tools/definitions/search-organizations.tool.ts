/**
 * @fileoverview Ranks the organizations in a set of projects, or the partners of one organization.
 * @module mcp-server/tools/definitions/search-organizations.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import {
  blankAsUnset,
  CohortFiltersSchema,
  ORGANIZATION_SORTS,
  type OrganizationHit,
  type OrganizationSort,
  type ProjectSearchValue,
  type ResolvedCohort,
} from '@/services/cohort/types.js';
import type { CallScope, ProgrammeCode } from '@/services/mirror/types.js';
import { parseOrganizationInput } from '@/services/organizations/organization-input.js';
import { startCall } from '@/services/services.js';
import { centsToEuros } from '@/services/text/amounts.js';
import { toNameFtsQuery } from '@/services/text/fts-query.js';
import { ShortText } from '@/services/text/input-limits.js';
import { organizationKeys } from '@/services/text/normalize.js';
import { CONTEXT_FIELDS, CONTEXT_TRAILER } from '../answer-context.js';
import {
  answerFromCohort,
  cohortContext,
  noProjectsNotice,
  readKeptCohort,
  relaxNotice,
} from '../cohort-answer.js';
import {
  formatTerminated,
  moneyNotices,
  readCause,
  TerminatedSchema,
  toTerminated,
} from '../cohort-figures.js';
import { applyCountLimit, applyOffset, nextOffset } from '../count-limit.js';
import {
  countOf,
  FundingSchema,
  formatCount,
  formatEuros,
  formatFunding,
  toFunding,
} from '../money.js';
import { listInWords, offsetPastEndNotice } from '../notices.js';
import { formatPage, PAGE_FIELDS } from '../page-output.js';
import { inCode } from '../text-blocks.js';

const MAX_ORGANIZATIONS = 200;

/** Earlier programmes publish no identifiers, so their participants are only names. */
const DEFAULT_PROGRAMMES: readonly ProgrammeCode[] = ['FP7', 'H2020', 'HORIZON'];

const OrganizationSchema = z
  .object({
    select: z
      .string()
      .nullable()
      .describe(
        'Names exactly this organization in any organization input: its PIC, or NAME [CC] without one. Null for a participant that CORDIS does not name, such as "Not available".',
      ),
    pic: z.string().nullable().describe('PIC. Null for most participants before FP7.'),
    name: z.string().describe('Legal name as registered, often in its own language.'),
    short_name: z.string().nullable().describe('Short name.'),
    country: z
      .string()
      .nullable()
      .describe('EU country code: EL is Greece, UK the United Kingdom.'),
    activity_type: z.string().nullable().describe('HES, REC, PRC, PUB, or OTH.'),
    project_count: z.number().describe('Projects it takes part in, within the filters.'),
    coordinated_count: z.number().describe('Those of them that it coordinates.'),
    shared_projects: z
      .number()
      .optional()
      .describe('Projects it shares with the organization of partner_of. Only with partner_of.'),
    project_ids: z
      .array(z.string())
      .describe(
        'Grant numbers of its newest five projects. When project_count is higher, euresearch_search_projects lists all, with the same filters and select in organizations.',
      ),
    funding: FundingSchema.describe(
      'EU contribution to this organization alone, over these projects.',
    ),
    coordinated_grants_total_eur: z
      .number()
      .nullable()
      .describe(
        'Whole grants of the projects it coordinates, most of which goes to all partners together. Not money of its own.',
      ),
    terminated: TerminatedSchema,
  })
  .describe('One organization.');

type Organization = z.infer<typeof OrganizationSchema>;

function toOrganization(hit: OrganizationHit): Organization {
  return {
    select: hit.select,
    pic: hit.pic,
    name: hit.name,
    short_name: hit.short_name,
    country: hit.country,
    activity_type: hit.activity_type,
    project_count: hit.project_count,
    coordinated_count: hit.coordinated_count,
    ...(hit.shared_projects !== null && { shared_projects: hit.shared_projects }),
    project_ids: hit.project_ids,
    funding: toFunding(hit.funding),
    coordinated_grants_total_eur: centsToEuros(hit.coordinated_grants_cents),
    terminated: toTerminated(hit.terminated),
  };
}

// --- Input ---

/** Without a partner no project is shared, and `shared_projects` counts what `projects` counts. */
function appliedSort(
  sort: OrganizationSort | undefined,
  partnerOf: string | undefined,
): OrganizationSort {
  if (partnerOf !== undefined) return sort ?? 'shared_projects';
  return sort === undefined || sort === 'shared_projects' ? 'projects' : sort;
}

/** Whether the text is a PIC, a ROR ID, or a number of some register, which no name holds. */
function isIdentifier(name: string): boolean {
  const typed = parseOrganizationInput(name);
  return typed.kind !== 'name' || typed.isNumber;
}

// --- Notices ---

interface Question {
  cohort: ResolvedCohort;
  name: string | undefined;
  partnerOf: string | undefined;
}

/** Why nothing is counted: the projects that meet the filters, and with `partner_of` those of it alone. */
interface Cause {
  projects: ProjectSearchValue;
  /** Projects of the organization of `partner_of` when no filter on the partner is set, else 0. */
  withoutPartner: number;
}

async function readCauses(cohort: ResolvedCohort, call: CallScope): Promise<Cause> {
  const { participant, partner_of_org_ids: own, with_org_ids } = cohort;
  const projects = await readCause(cohort, call);
  if (projects.total > 0 || !own || participant) {
    return { projects, withoutPartner: 0 };
  }
  const alone = { ...cohort, partner_of_org_ids: null, with_org_ids: [...with_org_ids, own] };
  return { projects, withoutPartner: (await readCause(alone, call)).total };
}

/** Why no organization is counted. */
function noOrganizationsNotice(
  { cohort, name }: Question,
  { projects, withoutPartner }: Cause,
): string {
  const { relax, total } = projects;
  if (withoutPartner > 0) {
    const alone = `${countOf(withoutPartner, 'project meets', 'projects meet')} the filters, but the organization of partner_of has no partner in ${withoutPartner === 1 ? 'it' : 'them'}.`;
    return relax === null ? alone : `${alone} ${relaxNotice(relax, cohort)}`;
  }
  if (total === 0) return noProjectsNotice(cohort, projects);
  if (name === undefined) {
    return `${countOf(total, 'project meets', 'projects meet')} the filters, but no participant is published in ${total === 1 ? 'it' : 'them'}.`;
  }
  if (isIdentifier(name)) {
    return 'name takes words of a name. Send a PIC, VAT number, or ROR ID in organizations.';
  }
  return `${countOf(total, 'project meets', 'projects meet')} the other filters, but no participant counted in ${total === 1 ? 'it' : 'them'} has every word of name in its legal or short name. Only whole words match, and names are as registered, often in the organization's own language, so send one distinctive word. euresearch_get_organization also knows many names in other languages.`;
}

/** What to know about the rows of a ranking. */
function rankingNotices({ cohort, name, partnerOf }: Question, total: number): (string | null)[] {
  const isAboutOne = cohort.applied_filters.organizations?.length === 1;
  return [
    isAboutOne && partnerOf === undefined && total > 0
      ? 'To rank the partners of this organization, send it in partner_of instead of organizations.'
      : null,
    name !== undefined && total > 1
      ? 'Exact matches of name come first, whatever the sort. Faculties and institutes can hold their own PIC.'
      : null,
  ];
}

// --- Text ---

function formatProjects({
  coordinated_count,
  project_count,
  project_ids,
  shared_projects,
}: Organization): string {
  const more = project_count - project_ids.length;
  const ids = `${project_ids.map(escapeMarkdownInline).join(', ')}${more > 0 ? `, and ${formatCount(more)} more` : ''}`;
  return [
    `- Projects: ${formatCount(project_count)} (${ids})`,
    `coordinator of ${formatCount(coordinated_count)}`,
    ...(shared_projects === undefined
      ? []
      : [`shared with partner_of: ${formatCount(shared_projects)}`]),
  ].join('; ');
}

/** What to pass back to name the organization. */
function formatSelect({ pic, select }: Organization): string {
  if (select === null) return 'select: none, since CORDIS does not name this participant';
  const what =
    pic === null ? 'no PIC' : pic === select ? 'its PIC' : `PIC ${escapeMarkdownInline(pic)}`;
  return `select: ${inCode(select)} (${what})`;
}

function formatOrganization(organization: Organization, rank: number): string {
  const { activity_type, coordinated_count, country, name, short_name } = organization;
  const short = short_name === null ? '' : ` (${escapeMarkdownInline(short_name)})`;
  const traits = [country ?? 'No country published', activity_type ?? 'activity type not published']
    .map(escapeMarkdownInline)
    .join('; ');
  return [
    `### ${rank}. ${escapeMarkdownInline(name)}${short}`,
    `- ${traits}; ${formatSelect(organization)}`,
    formatProjects(organization),
    `- EU contribution: ${formatFunding(organization.funding)}`,
    ...(coordinated_count > 0
      ? [
          `- Whole grants of the projects it coordinates: ${formatEuros(organization.coordinated_grants_total_eur)}`,
        ]
      : []),
    `- Terminated, included above: ${formatTerminated(organization.terminated)}`,
  ].join('\n');
}

export const searchOrganizations = tool('euresearch_search_organizations', {
  title: 'Rank organizations in EU-funded projects',
  description:
    'Rank the organizations that take part in a set of EU-funded projects: who works on a subject, who wins a call, who an organization works with (partner_of), or who several named projects have in common (send projects alone). Also finds the PIC of an organization by words of its name. Returns for each its projects, how many it coordinates, and the EU contribution to it alone, counted only within the filters. Takes the same filters as euresearch_search_projects, which lists the projects, and euresearch_analyze_funding, which gives totals, so keep the arguments. Without programmes or projects this covers FP7, H2020, and HORIZON, while those two start at FP1. For one organization across all programmes use euresearch_get_organization.',
  annotations: { readOnlyHint: true, openWorldHint: true },
  input: CohortFiltersSchema.extend({
    name: blankAsUnset(ShortText.optional()).describe(
      'Words of an organization name, such as "universiteit delft". Many names are in the language of the country. Keeps organizations with all of them in the legal name or short name, a former short name included, in any order.',
    ),
    partner_of: blankAsUnset(ShortText.optional()).describe(
      'One organization, by PIC, name, VAT number, or ROR ID. A name needs a letter or digit. Ranks those that share projects with it and leaves it out. country, role, and the other participant filters then describe the partner.',
    ),
    sort: blankAsUnset(z.enum(ORGANIZATION_SORTS).optional()).describe(
      'Highest first. projects: projects it takes part in, the default. coordinated: projects it coordinates. eu_contribution: EU contribution to it. shared_projects: projects shared with partner_of, the default with it.',
    ),
    limit: z
      .number()
      .min(1)
      .default(20)
      .describe('Organizations to return. Default 20, at most 200 per call.'),
    offset: z.number().min(0).default(0).describe('Organizations to skip, from next_offset.'),
  }),
  output: z.object({
    ...PAGE_FIELDS,
    organizations: z
      .array(OrganizationSchema)
      .describe('One entry per organization, in the order of sort, and by name where equal.'),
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
      when: 'A name in organizations, with_organizations, or partner_of matches several organizations. candidates lists them, as does the message.',
      retryable: false,
      thrownBy: 'service',
      recovery:
        'Repeat the call with the select value of the organization you mean. Several can be passed in organizations.',
    },
    {
      reason: 'unknown_organization',
      code: JsonRpcErrorCode.NotFound,
      when: 'Nothing matches a name or identifier in organizations, with_organizations, or partner_of.',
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
      when: 'The query, name, partner_of, call, topic, place, or a name in organizations or with_organizations has no letters or digits, or the query only excludes words.',
      retryable: false,
      recovery:
        'Send at least one word, or leave the input named in this message out and use the other filters alone.',
    },
    {
      reason: 'query_too_long',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The query is over 500 characters, or the query or name over 32 terms.',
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
    const { partner_of: partnerOf } = input;
    const name = input.name?.trim();
    const { limit, notice: limitNotice } = applyCountLimit(input.limit, MAX_ORGANIZATIONS);
    const offset = applyOffset(input.offset);
    const sort = appliedSort(input.sort, partnerOf);
    const keys = name === undefined ? [] : organizationKeys(name);
    if (name !== undefined && keys.length === 0) {
      throw ctx.fail('empty_query', 'name has no letters or digits.');
    }
    const nameFilter = name === undefined ? null : { keys, match: toNameFtsQuery(name) };
    const { answer, cohort } = await answerFromCohort(
      input,
      call,
      async (resolved) => {
        const args = { cohort: resolved, limit, name: nameFilter, offset, sort };
        const ranking = await readKeptCohort('cordis.rankOrganizations', args, call);
        return { ranking, cause: ranking.total === 0 ? await readCauses(resolved, call) : null };
      },
      { defaultProgrammes: DEFAULT_PROGRAMMES, ...(partnerOf !== undefined && { partnerOf }) },
    );
    const { coverage, joined_projects, total, undated_projects } = answer.ranking;
    const organizations = answer.ranking.organizations.map(toOrganization);
    const isScopeNamed =
      input.projects !== undefined || input.programmes?.some((code) => code.trim() !== '');
    const question = { cohort, name, partnerOf };
    ctx.enrich(
      cohortContext(cohort, {
        applied: {
          ...(name !== undefined && { name: isIdentifier(name) ? 'an identifier' : name }),
          sort,
        },
        joined_projects,
        undated_projects,
        notices: {
          scope: isScopeNamed
            ? null
            : `Covers ${listInWords(cohort.programmes)}. FP1 to FP6 count only when programmes names them.`,
          limits: [limitNotice, offsetPastEndNotice(offset, total)],
          money: moneyNotices(
            'share',
            coverage,
            organizations.map(({ funding }) => funding),
          ),
          filters: rankingNotices(question, total),
          zeroHits: answer.cause && noOrganizationsNotice(question, answer.cause),
        },
      }),
    );
    ctx.log.info('Ranked organizations.', {
      programmes: cohort.programmes,
      returned: organizations.length,
      total,
    });
    return {
      total,
      offset,
      next_offset: nextOffset(offset, organizations.length, total),
      organizations,
    };
  },

  format: (result) => [
    {
      type: 'text',
      text: [
        formatPage(result, result.organizations.length, ['organization', 'organizations']),
        ...result.organizations.map((organization, index) =>
          formatOrganization(organization, result.offset + index + 1),
        ),
      ].join('\n\n'),
    },
  ],
});
