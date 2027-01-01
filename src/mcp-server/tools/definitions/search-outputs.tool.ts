/**
 * @fileoverview Lists the publications, datasets, and software that OpenAIRE links to EU projects, by
 * project, institution, author, or words.
 * @module mcp-server/tools/definitions/search-outputs.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { type AppliedFilters, blankAsUnset } from '@/services/cohort/types.js';
import {
  foldWordDashes,
  productIdentifier,
  resolveProductQuery,
} from '@/services/openaire/openaire-params.js';
import { resolveResourceType } from '@/services/openaire/resource-type.js';
import {
  CITATION_CLASSES,
  MAX_PRODUCTS_PER_PAGE,
  MAX_PROJECTS_PER_QUERY,
  OPENAIRE_PROGRAMMES,
  PRODUCT_SORTS,
  PRODUCT_TYPES,
  type ProductQuery,
} from '@/services/openaire/types.js';
import { assertOrganizationInput } from '@/services/organizations/organization-input.js';
import { resolveProgrammes } from '@/services/reference/aliases.js';
import { getServices, startCall } from '@/services/services.js';
import { parseDateRange } from '@/services/text/dates.js';
import { parseQuery } from '@/services/text/fts-query.js';
import {
  LinkText,
  MAX_LISTED_VALUES,
  MAX_NAMED_RECORDS,
  ShortText,
} from '@/services/text/input-limits.js';
import { parseOrcid } from '@/services/text/orcid.js';
import { CONTEXT_FIELDS, CONTEXT_TRAILER, type Source } from '../answer-context.js';
import { applyCountLimit, applyListLimit } from '../count-limit.js';
import { countOf } from '../money.js';
import { joinNotices, mirrorAsOf, SHARED_OUTPUT_NOTICE } from '../notices.js';
import { type Affiliation, resolveAffiliation } from '../product-affiliation.js';
import {
  affiliationNotice,
  citationClassNotice,
  citationOrderNotice,
  otherProgrammesNotice,
  pageNotices,
  projectsWithoutNotice,
  unconfirmedNotice,
  uncoveredNotice,
  undatedOutputsNotice,
  zeroHitNotice,
} from '../product-notices.js';
import {
  CountsByTypeSchema,
  formatCountsByType,
  formatOutput,
  formatTotalCitations,
  OUTPUT_PARTS,
  OutputSchema,
  TOTAL_CITATIONS,
  toOutput,
} from '../product-output.js';
import {
  type AskedProject,
  describeProject,
  findProjects,
  isCovered,
} from '../product-projects.js';

function appliedFilters(
  query: ProductQuery,
  projects: readonly AskedProject[],
  affiliation: Affiliation | null,
): AppliedFilters {
  const {
    citation_class,
    open_access,
    peer_reviewed,
    project_deliverables,
    published_from,
    published_to,
  } = query;
  return {
    ...(projects.length > 0 && { projects: projects.map(describeProject) }),
    ...(affiliation && { organization: affiliation.names }),
    ...(query.author_orcid !== null && { author_orcid: query.author_orcid }),
    ...(query.query !== null && { query: query.query }),
    ...(query.type !== null && { type: query.type }),
    ...(query.resource_type !== null && { resource_type: query.resource_type }),
    ...(project_deliverables !== null && {
      project_deliverables: String(project_deliverables),
    }),
    programmes: query.programmes,
    ...(published_from !== null && { published_from }),
    ...(published_to !== null && { published_to }),
    ...(open_access !== null && { open_access: String(open_access) }),
    ...(peer_reviewed !== null && { peer_reviewed: String(peer_reviewed) }),
    ...(citation_class !== null && { citation_class }),
    ...(query.sdg !== null && { sdg: String(query.sdg) }),
    sort: query.sort,
  };
}

export const searchOutputs = tool('euresearch_search_outputs', {
  title: 'Search outputs of EU projects',
  description:
    'List the publications (which include project deliverables; use project_deliverables to keep or exclude them), datasets, software, and other outputs that OpenAIRE links to EU projects of FP7, Horizon 2020, and Horizon Europe, with citations, open access, and counts by type over the whole search. Search by projects, by organization (where an author works, which need not be the organization that got the grant), by author_orcid, or by words in query; at least one is needed, and together they all have to match. To find projects linked to a paper, send its DOI or PMID in query and check doi and pids on each hit. Only outputs linked to an EU project are found, not everything a person or institution published. For what projects reported themselves, including deliverables that never became a paper, use euresearch_search_reports. To find projects by subject or participant, use euresearch_search_projects.',
  annotations: { readOnlyHint: true, openWorldHint: true },
  input: z.object({
    projects: z
      .array(LinkText)
      .max(MAX_NAMED_RECORDS)
      .optional()
      .describe(
        'Grant numbers, such as 955768. An output of any of them counts once. The first 5 are used and the rest come back in deferred.',
      ),
    organization: ShortText.optional().describe(
      "Institution that an author works at, by legal name, PIC, or ROR ID. A name needs a letter or digit. It need not have taken part in the project: for the outputs of an organization's projects, find those with euresearch_search_projects and send their numbers in projects.",
    ),
    author_orcid: LinkText.optional().describe(
      'ORCID iD of an author, such as 0000-0002-1825-0097, or its URL. Both schemes in author_orcids are searchable.',
    ),
    query: z
      .string()
      .optional()
      .describe(
        'Words to find in the record of an output, such as its title, abstract, or authors. All are required, except small words such as "of" or "the"; "..." is a phrase, OR separates alternatives, NOT excludes. To find linked projects, send a DOI (bare, doi: or doi.org URL) or PMID (digits or pmid:) alone. This is a text search. Check doi and pids because other records can match and a miss does not rule out a project link. PMC IDs are unreliable.',
      ),
    type: blankAsUnset(z.enum(PRODUCT_TYPES).optional()).describe(
      'Type of output. All when left out unless resource_type selects publications.',
    ),
    resource_type: ShortText.optional().describe(
      'One OpenAIRE copy label, such as Article, Conference object or Data Management Plan. Selects publications with any matching copy. Combine with project_deliverables to require or exclude a deliverable copy.',
    ),
    project_deliverables: z
      .boolean()
      .optional()
      .describe(
        'true: only outputs with a copy typed "Project deliverable". false: everything else (datasets, software, and other types stay intact). An output counts as a deliverable when any copy is typed "Project deliverable", even if another copy is typed "Article".',
      ),
    programmes: z
      .array(ShortText)
      .max(MAX_LISTED_VALUES)
      .optional()
      .describe(
        'FP7, H2020, or HORIZON: programmes of the linked projects. All three when left out.',
      ),
    published_from: ShortText.optional().describe(
      'Earliest date of publication, as YYYY-MM-DD, YYYY-MM, or YYYY. An output known by year only counts as 1 January. Outputs without a publication date never match.',
    ),
    published_to: ShortText.optional().describe(
      'Latest date of publication, as YYYY-MM-DD, YYYY-MM, or YYYY. Outputs without a publication date never match.',
    ),
    open_access: z
      .boolean()
      .optional()
      .describe(
        'true: a copy is open access or open source. false: none is, or OpenAIRE does not know.',
      ),
    peer_reviewed: z
      .boolean()
      .optional()
      .describe('true: peer reviewed. false: not peer reviewed, or no source says.'),
    citation_class: blankAsUnset(z.enum(CITATION_CLASSES).optional()).describe(
      'Exact class in the OpenAIRE index: top_0_01 is the top 0.01%, top_10 the top 10%, average the rest. Totals count index matches. Individual records can report a different class or none.',
    ),
    sdg: z
      .number()
      .int()
      .min(1)
      .max(17)
      .optional()
      .describe(
        'UN Sustainable Development Goal that OpenAIRE assigned, such as 7 for clean energy. Many outputs have none.',
      ),
    sort: blankAsUnset(z.enum(PRODUCT_SORTS).optional()).describe(
      'citations: most cited first, the default without query. relevance: best match first, the default with query, which it needs. newest: latest date first, forthcoming ones included.',
    ),
    limit: z
      .number()
      .min(1)
      .default(10)
      .describe('Outputs to return. Default 10, at most 100 per call.'),
    cursor: ShortText.optional().describe(
      'next_cursor of the page before. Send it with the same filters and sort.',
    ),
    include: z
      .array(z.enum(OUTPUT_PARTS))
      .max(MAX_LISTED_VALUES)
      .optional()
      .describe(
        'Parts to add to each output. abstract: the abstract. authors: every name instead of the first 10. organizations: the institutions of the authors, which can be hundreds for one output of a large collaboration.',
      ),
  }),
  output: z.object({
    coverage: z
      .enum(['covered', 'not_covered'])
      .describe(
        'not_covered: all projects or programmes asked for are from before FP7, so nothing was searched and the counts are null.',
      ),
    total: z.number().nullable().describe('Outputs that match, on all pages together.'),
    counts_by_type: CountsByTypeSchema.nullable().describe('The same outputs by type.'),
    total_citations: z.number().nullable().describe(TOTAL_CITATIONS),
    next_cursor: z
      .string()
      .optional()
      .describe('cursor of the next page. Left out when there is none.'),
    deferred: z
      .array(z.string())
      .describe(
        'Entries of projects past the first 5, to send in another call. Counts of two calls do not add up, since an output can belong to projects in both.',
      ),
    outputs: z.array(OutputSchema).describe('Outputs of this page, in the order of sort.'),
  }),
  enrichment: {
    notice: CONTEXT_FIELDS.notice,
    source: CONTEXT_FIELDS.source,
    mirror_as_of: CONTEXT_FIELDS.mirror_as_of,
    applied_filters: CONTEXT_FIELDS.applied_filters,
  },
  enrichmentTrailer: {
    notice: CONTEXT_TRAILER.notice,
    source: CONTEXT_TRAILER.source,
    mirror_as_of: CONTEXT_TRAILER.mirror_as_of,
    applied_filters: CONTEXT_TRAILER.applied_filters,
  },
  errors: [
    {
      reason: 'missing_scope',
      code: JsonRpcErrorCode.ValidationError,
      when: 'None of projects, organization, author_orcid, and query is given.',
      retryable: false,
      recovery: 'Give at least one of projects, organization, author_orcid, or query.',
    },
    {
      reason: 'unknown_project',
      code: JsonRpcErrorCode.NotFound,
      when: 'A value of projects is not the grant number of a project.',
      retryable: false,
      thrownBy: 'service',
      recovery: 'Check the grant number with euresearch_search_projects.',
    },
    {
      reason: 'unknown_resource_type',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The value of resource_type is not an OpenAIRE instance label.',
      retryable: false,
      thrownBy: 'service',
      recovery: 'Choose a suggested resource_type label or leave it out.',
    },
    {
      reason: 'conflicting_output_type',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A resource_type was given with a type other than publication.',
      retryable: false,
      recovery: 'Leave out resource_type or set type to publication.',
    },
    {
      reason: 'invalid_orcid',
      code: JsonRpcErrorCode.ValidationError,
      when: 'author_orcid has the wrong length or a wrong check digit.',
      retryable: false,
      recovery:
        'Send a 16-character ORCID iD with a valid check digit, such as 0000-0001-2345-6789.',
    },
    {
      reason: 'invalid_cursor',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The cursor is damaged or belongs to a search with other filters.',
      retryable: false,
      thrownBy: 'service',
      recovery: 'Repeat euresearch_search_outputs without a cursor.',
    },
    {
      reason: 'ambiguous_organization',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A name matches several organizations. candidates lists them, as does the message.',
      retryable: false,
      thrownBy: 'service',
      recovery: 'Repeat the call with the select value of the organization you mean.',
    },
    {
      reason: 'unknown_organization',
      code: JsonRpcErrorCode.NotFound,
      when: 'Nothing matches a name or identifier, or OpenAIRE has no record of the organization.',
      retryable: false,
      thrownBy: 'service',
      recovery: 'Search with euresearch_search_organizations and name set to one distinctive word.',
    },
    {
      reason: 'unknown_code',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A value of programmes is not a framework programme. suggestions lists them.',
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
      reason: 'empty_query',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The query or organization name has no letters or digits, or the query only excludes words.',
      retryable: false,
      thrownBy: 'service',
      recovery: 'Send at least one word, or leave query out to use the filters alone.',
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
      reason: 'openaire_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'OpenAIRE failed, and the call cannot be answered without it.',
      retryable: true,
      thrownBy: 'service',
      recovery:
        'Try again in a minute. Project and funding facts are still available from euresearch_get_projects.',
    },
    {
      reason: 'rate_limited',
      code: JsonRpcErrorCode.RateLimited,
      when: 'The request quota of OpenAIRE is used up. Carries retryAfter in seconds.',
      retryable: true,
      thrownBy: 'service',
      recovery: 'Wait for the time given in retryAfter, then repeat the same call.',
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
    // Everything that needs no source is checked before one is asked.
    const values = [...new Set(input.projects?.map((value) => value.trim()))].filter(Boolean);
    const organization = input.organization?.trim() || null;
    if (organization !== null) assertOrganizationInput(organization, 'organization');
    const orcidText = input.author_orcid?.trim() || null;
    const written = input.query?.trim() || null;
    if (values.length === 0 && !organization && !orcidText && !written) {
      throw ctx.fail('missing_scope', 'Nothing says whose outputs, or outputs on what.');
    }
    const orcid = orcidText === null ? null : parseOrcid(orcidText);
    if (orcidText !== null && orcid === null) {
      throw ctx.fail('invalid_orcid', 'The value of author_orcid is not an ORCID iD.');
    }
    if (written !== null) parseQuery(written);
    const text = written && !productIdentifier(written) ? foldWordDashes(written) : written;
    const resourceType = resolveResourceType(input.resource_type);
    if (resourceType && input.type && input.type !== 'publication') {
      throw ctx.fail(
        'conflicting_output_type',
        'Only publications can be filtered by resource_type.',
      );
    }
    const { from, to } = parseDateRange(
      { field: 'published_from', value: input.published_from },
      { field: 'published_to', value: input.published_to },
    );
    const { limit, notice: limitNotice } = applyCountLimit(input.limit, MAX_PRODUCTS_PER_PAGE);
    const {
      deferred,
      notice: listNotice,
      read,
    } = applyListLimit(values, MAX_PROJECTS_PER_QUERY, 'projects');
    const named = resolveProgrammes(input.programmes ?? []);
    const covered = OPENAIRE_PROGRAMMES.filter((code) => named.includes(code));

    const found = await findProjects(read, call);
    const projects = found.projects.filter(({ programme }) => isCovered(programme));
    const uncovered = [
      ...found.projects.filter((project) => !projects.includes(project)).map(describeProject),
      ...named.filter((programme) => !isCovered(programme)),
    ];
    const isSearched =
      (found.projects.length === 0 || projects.length > 0) &&
      (named.length === 0 || covered.length > 0);
    if (!isSearched) {
      ctx.enrich({
        notice: joinNotices({
          limits: [limitNotice, listNotice],
          filters: uncoveredNotice(uncovered, false),
        }),
        source: found.sources.length > 0 ? found.sources : ['static'],
        mirror_as_of: mirrorAsOf(found.datasets),
        applied_filters: {
          ...(found.projects.length > 0 && { projects: found.projects.map(describeProject) }),
          ...(named.length > 0 && { programmes: named }),
        },
      });
      return {
        coverage: 'not_covered' as const,
        total: null,
        counts_by_type: null,
        total_citations: null,
        deferred,
        outputs: [],
      };
    }

    const affiliation = organization === null ? null : await resolveAffiliation(organization, call);
    const cursor = input.cursor?.trim() || null;
    const query = resolveProductQuery({
      author_orcid: orcid,
      citation_class: input.citation_class ?? null,
      cursor,
      limit,
      open_access: input.open_access ?? null,
      organization: affiliation && { openaire_ids: affiliation.openaire_ids },
      peer_reviewed: input.peer_reviewed ?? null,
      programmes: covered.length > 0 ? covered : [...OPENAIRE_PROGRAMMES],
      project_deliverables: input.project_deliverables ?? null,
      project_ids: projects.map(({ id }) => id),
      published_from: from,
      published_to: to,
      query: text,
      resource_type: resourceType,
      sdg: input.sdg ?? null,
      // Without words there is nothing to be relevant to.
      sort: text === null && input.sort !== 'newest' ? 'citations' : (input.sort ?? 'relevance'),
      type: resourceType ? 'publication' : (input.type ?? null),
    });
    const page = await getServices().openaire.searchProducts(query, call);
    const { counts_by_type, next_cursor, products, total, total_citations } = page;

    ctx.enrich({
      notice: joinNotices({
        limits: [limitNotice, listNotice, ...pageNotices(page, limit)],
        filters: [
          uncoveredNotice(uncovered, true),
          unconfirmedNotice(page, projects),
          otherProgrammesNotice(projects, query.programmes),
          undatedOutputsNotice(query),
          affiliation && affiliationNotice(affiliation),
          projectsWithoutNotice(page, projects, cursor),
          citationOrderNotice(page, query),
          citationClassNotice(page, query),
          total > 0 && (projects.length > 0 || affiliation) ? SHARED_OUTPUT_NOTICE : null,
        ],
        zeroHits: total === 0 ? await zeroHitNotice(query, projects, affiliation, call) : null,
      }),
      source: [
        'openaire',
        ...new Set<Source>([
          ...found.sources,
          ...(affiliation?.datasets.length ? (['cordis_mirror'] as const) : []),
        ]),
      ],
      mirror_as_of: mirrorAsOf([...found.datasets, ...(affiliation?.datasets ?? [])]),
      applied_filters: appliedFilters(query, projects, affiliation),
    });
    ctx.log.info('Searched outputs.', {
      projects: projects.length,
      returned: products.length,
      total,
    });
    const include = new Set(input.include);
    return {
      coverage: 'covered' as const,
      total,
      counts_by_type,
      total_citations,
      ...(next_cursor !== null && { next_cursor }),
      deferred,
      outputs: products.map((product) => toOutput(product, include)),
    };
  },

  format: ({
    counts_by_type,
    coverage,
    deferred,
    next_cursor,
    outputs,
    total,
    total_citations,
  }) => {
    const head =
      total === null || counts_by_type === null
        ? `**Not searched.** Coverage: ${coverage}. The counts are null, not zero.`
        : `**${countOf(total, 'output', 'outputs')}** (${coverage}): ${formatCountsByType(counts_by_type)}. ${formatTotalCitations(total_citations)} Shown: ${outputs.length}.`;
    return [
      {
        type: 'text',
        text: [
          head,
          ...(next_cursor === undefined ? [] : [`**Next page:** cursor \`${next_cursor}\``]),
          ...(deferred.length > 0
            ? [`**Deferred projects:** ${deferred.map(escapeMarkdownInline).join(', ')}`]
            : []),
          ...outputs.map(formatOutput),
        ].join('\n\n'),
      },
    ];
  },
});
