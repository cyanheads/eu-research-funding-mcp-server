/**
 * @fileoverview A project in full as `euresearch_get_projects` returns it: the shared facts, every
 * participant, and the parts asked for, with their schemas, their mapping, and their Markdown.
 * @module mcp-server/tools/project-detail
 */

import { z } from '@cyanheads/mcp-ts-core';
import { escapeMarkdownInline, markdown, markdownLink } from '@cyanheads/mcp-ts-core/utils';
import type { CodeTitle, ProjectParticipant, ProjectReport } from '@/services/cordis/types.js';
import { portalTopicUrl } from '@/services/mirror/programmes.js';
import { PRODUCT_TYPES, type Product } from '@/services/openaire/types.js';
import { centsToEuros } from '@/services/text/amounts.js';
import { CordisResultsSchema, formatCordisResults, toCordisResults } from './cordis-results.js';
import { nextOffset } from './count-limit.js';
import { type Column, markdownTable } from './markdown-table.js';
import { countOf, formatCount, formatEurosCell } from './money.js';
import { toPlainLine } from './plain-text.js';
import {
  CountsByTypeSchema,
  formatCountsByType,
  formatTotalCitations,
  TOTAL_CITATIONS,
} from './product-output.js';
import type { FoundProject } from './project-lookup.js';
import {
  ACTIVITY_TYPE_MEANINGS,
  CodeTitleSchema,
  formatCodeTitle,
  formatFlag,
  formatProjectFacts,
  formatProjectHeading,
  formatText,
  ProjectFactsSchema,
  ROLE_MEANINGS,
  toProjectFacts,
} from './project-output.js';
import {
  PART_STATUSES,
  type PartStatus,
  type ProjectPart,
  type ProjectParts,
} from './project-parts.js';
import { quotePlainText } from './text-blocks.js';

/** Which participants a project is returned with. */
export const PARTICIPANT_CHOICES = ['all', 'coordinator'] as const;
type ParticipantChoice = (typeof PARTICIPANT_CHOICES)[number];

// --- Schemas ---

const ParticipantSchema = z
  .object({
    pic: z
      .string()
      .nullable()
      .describe(
        'PIC, which euresearch_get_organization takes. Null for nearly all participants before FP7.',
      ),
    name: z.string().describe('Legal name as published.'),
    short_name: z.string().nullable().describe('Short name.'),
    country: z
      .string()
      .nullable()
      .describe('EU country code: EL is Greece, UK the United Kingdom.'),
    city: z.string().nullable().describe('City.'),
    nuts: z.string().nullable().describe('NUTS code of the region.'),
    role: z.string().describe(ROLE_MEANINGS),
    activity_type: z.string().nullable().describe(ACTIVITY_TYPE_MEANINGS),
    sme: z.boolean().nullable().describe('Whether it is a small or medium-sized enterprise.'),
    website: z.string().nullable().describe('Website.'),
    net_eu_contribution_eur: z
      .number()
      .nullable()
      .describe("The organization's own share of the grant in euros. H2020 and HORIZON only."),
    gross_eu_contribution_eur: z
      .number()
      .nullable()
      .describe(
        'What the grant books to it in euros, money for its linked third parties included. From FP7 on, and for a few FP6 projects. Usually 0 for a linked third party itself. Another view of the same money as the net amount: never add the two.',
      ),
    total_cost_eur: z
      .number()
      .nullable()
      .describe('Its total cost in euros. Null when published as 0 or blank.'),
    participation_ended: z
      .boolean()
      .nullable()
      .describe('Whether it left before the project ended.'),
  })
  .describe('An organization taking part.');

type Participant = z.infer<typeof ParticipantSchema>;

const PartStatusSchema = z
  .enum(PART_STATUSES)
  .describe(
    'ok: the content is here. none_published: the source was read and has none. loading: the local copy of it is still being built. not_covered: the source has nothing for this programme. unavailable: the source could not be read.',
  );

const DeliverablesSchema = z.object({
  status: PartStatusSchema,
  items: z
    .array(
      z
        .object({
          title: z
            .string()
            .nullable()
            .describe('Title. Null for all when CORDIS could not be read for them.'),
          type: z.string().nullable().describe('Type of deliverable.'),
          description: z.string().describe("The project's own description."),
          url: z.string().describe('The file.'),
        })
        .describe('A deliverable.'),
    )
    .describe('Every deliverable, in the order of CORDIS.'),
});

const REPORT_SECTIONS = ['summary', 'work_performed', 'final_results'] as const;

/** Selecting no section requests the outline alone. */
export const ReportWindowSchema = z.object({
  section: z
    .enum(REPORT_SECTIONS)
    .optional()
    .describe('Section to read. Omit for an outline only.'),
  offset: z
    .number()
    .int()
    .nonnegative()
    .default(0)
    .describe('Unicode code points to skip in the selected section.'),
  limit: z
    .number()
    .int()
    .positive()
    .default(20_000)
    .describe('Unicode code points to return per project.'),
});

const ReportSchema = z.object({
  sections: z
    .array(
      z
        .object({
          name: z.enum(REPORT_SECTIONS).describe('Report section.'),
          length: z.number().nullable().describe('Unicode code points, null when unpublished.'),
        })
        .describe('One report section.'),
    )
    .optional()
    .describe('Outline when report_window is set.'),
  window: z
    .object({
      section: z.enum(REPORT_SECTIONS).describe('Section read.'),
      offset: z.number().describe('Starting index in Unicode code points.'),
      text: z.string().describe('Literal fragment, empty at or beyond the end.'),
      next_offset: z
        .number()
        .optional()
        .describe('Pass as report_window.offset for the next part.'),
    })
    .optional()
    .describe('Requested slice of a published section.'),
  status: PartStatusSchema,
  content: z
    .object({
      title: z.string().describe('Title.'),
      period_from: z.string().nullable().describe('First day it covers. H2020 and HORIZON only.'),
      period_to: z.string().nullable().describe('Last day it covers. H2020 and HORIZON only.'),
      summary: z
        .string()
        .nullable()
        .describe('Context and aims. For FP6 and FP7, the whole report.'),
      work_performed: z.string().nullable().describe('Work done and main results.'),
      final_results: z
        .string()
        .nullable()
        .describe('Progress beyond the state of the art, and expected impact.'),
      url: z.string().describe('The report on CORDIS.'),
    })
    .nullable()
    .describe(
      'Latest report. With report_window, the three text fields are null and sections gives their lengths.',
    ),
});

const ArticlesSchema = z.object({
  status: PartStatusSchema,
  items: z
    .array(
      z
        .object({
          title: z.string().describe('Title of the article.'),
          teaser: z.string().nullable().describe('Short summary published with the article.'),
          url: z
            .string()
            .nullable()
            .describe(
              'Article page on CORDIS. Null for projectDescription entries, which have no standalone page.',
            ),
          kind: z
            .string()
            .nullable()
            .describe(
              'CORDIS article collection, such as brief, projectDescription, news, or resultsPack (which covers several projects).',
            ),
        })
        .describe('An editorial article published by CORDIS about the project.'),
    )
    .describe('Editorial articles listed on the CORDIS project page, in the order of CORDIS.'),
});

const OutputsSchema = z.object({
  status: PartStatusSchema,
  total: z.number().nullable().describe('Outputs that OpenAIRE links to the project.'),
  counts_by_type: CountsByTypeSchema.nullable().describe('The same outputs by type.'),
  project_deliverables: z
    .number()
    .int()
    .nonnegative()
    .nullable()
    .describe(
      'Publications with a copy typed "Project deliverable", included in counts_by_type.publication. Null when outputs are not covered or unavailable, or when the deliverable count could not be read.',
    ),
  total_citations: z.number().nullable().describe(TOTAL_CITATIONS),
  most_cited: z
    .array(
      z
        .object({
          title: z.string().describe('Title.'),
          type: z.enum(PRODUCT_TYPES).describe('Type of output.'),
          resource_types: z
            .array(z.string())
            .describe(
              'Distinct OpenAIRE instance types of the copies, such as Article or Project deliverable. Empty when none is published.',
            ),
          published: z
            .string()
            .nullable()
            .describe('Date of publication. 1 January can mean that only the year is known.'),
          venue: z.string().nullable().describe('Journal, or where else it appeared.'),
          citation_count: z.number().nullable().describe('Citations.'),
          doi: z.string().nullable().describe('DOI.'),
          url: z.string().nullable().describe('Address.'),
        })
        .describe('An output.'),
    )
    .describe(
      'Up to five outputs by returned citation_count among readable records in the first ten OpenAIRE hits. Use euresearch_search_outputs to compare more.',
    ),
});

const LinksSchema = z.object({
  cordis_url: z.string().describe('Project page on CORDIS.'),
  grant_doi_url: z.string().nullable().describe('The grant DOI as a link.'),
  call_url: z
    .string()
    .nullable()
    .describe(
      'Page of the call topic on the portal, for H2020 and HORIZON. A grant that was awarded without an open call may have no page there.',
    ),
});

/** What a project that was found has beside its outcome. */
export const PROJECT_DETAIL_FIELDS = {
  source: z
    .enum(['cordis_mirror', 'cordis_live'])
    .describe(
      'cordis_mirror: from the local copy. cordis_live: from the CORDIS project record, cached for up to ten minutes.',
    ),
  ...ProjectFactsSchema.shape,
  objective: z.string().nullable().describe('Objective, as the project wrote it.'),
  keywords: z.string().nullable().describe('Keywords as published, in one text.'),
  programme_parts: z
    .array(
      z
        .object({
          ...CodeTitleSchema.shape,
          is_main: z.boolean().describe('Whether it is the part in programme_part.'),
        })
        .describe('A part of the programme.'),
    )
    .describe('Every part of the programme it is filed under.'),
  topics: z
    .array(z.object(CodeTitleSchema.shape).describe('A call topic.'))
    .describe('Every call topic it is filed under.'),
  policy_priorities: z
    .array(
      z
        .object({
          priority: z.string().describe('ai, biodiversity, clean_air, climate, or digital_agenda.'),
          weight: z
            .number()
            .describe('How far it serves the priority: 0 not, 40 in part, 100 as a main aim.'),
        })
        .describe('A policy priority.'),
    )
    .describe('EU policy priorities. HORIZON only.'),
  participants_listed: z
    .enum(PARTICIPANT_CHOICES)
    .describe('all: participants has everyone. coordinator: it has only the coordinator.'),
  participants: z
    .array(ParticipantSchema)
    .describe(
      'Participants in the order of CORDIS, which mostly starts with the coordinator. An organization with two roles has two entries, so there can be more than participant_count.',
    ),
  available: z
    .object({
      deliverables: z.boolean().nullable().describe('Whether it has deliverables.'),
      report: z.boolean().nullable().describe('Whether it has a report.'),
    })
    .describe(
      'True when either source consulted lists the document, false for known absence, null when neither source can tell.',
    ),
  deliverables: DeliverablesSchema.optional().describe('Only when included.'),
  report: ReportSchema.optional().describe('Only when included.'),
  cordis_results: CordisResultsSchema.optional().describe(
    'Publication and intellectual property associations recorded by CORDIS, without implying funding or ownership.',
  ),
  articles: ArticlesSchema.optional().describe(
    'Only when included. Editorial articles from CORDIS.',
  ),
  outputs: OutputsSchema.optional().describe('Only when included. From OpenAIRE.'),
  links: LinksSchema.optional().describe('Only when included.'),
};

const ProjectDetailSchema = z.object(PROJECT_DETAIL_FIELDS);
type ProjectDetail = z.infer<typeof ProjectDetailSchema>;

// --- Mapping ---

function toParticipant(row: ProjectParticipant): Participant {
  const { cost_cents, ended, gross_cents, net_cents, ...published } = row;
  return {
    ...published,
    net_eu_contribution_eur: centsToEuros(net_cents),
    gross_eu_contribution_eur: centsToEuros(gross_cents),
    total_cost_eur: centsToEuros(cost_cents),
    participation_ended: ended,
  };
}

type CitedOutput = z.infer<typeof OutputsSchema>['most_cited'][number];

function toCitedOutput(product: Product): CitedOutput {
  const { citation_count, doi, published, resource_types, title, type, url, venue } = product;
  return {
    title: toPlainLine(title),
    type,
    resource_types,
    published,
    venue: venue === null ? null : toPlainLine(venue),
    citation_count,
    doi,
    url,
  };
}

function toOutputs({
  page,
  project_deliverables,
  status,
}: NonNullable<ProjectParts['outputs']>): ProjectDetail['outputs'] {
  return {
    status,
    total: page?.total ?? null,
    counts_by_type: page?.counts_by_type ?? null,
    project_deliverables,
    total_citations: page?.total_citations ?? null,
    most_cited: page?.products.slice(0, 5).map(toCitedOutput) ?? [],
  };
}

function toLinks({ project }: FoundProject, cordisUrl: string): ProjectDetail['links'] {
  const { grant_doi, programme, topic } = project;
  const isOnPortal = programme === 'H2020' || programme === 'HORIZON';
  return {
    cordis_url: cordisUrl,
    grant_doi_url: grant_doi === null ? null : `https://doi.org/${grant_doi}`,
    call_url: isOnPortal && topic ? portalTopicUrl(topic.code) : null,
  };
}

/** What a call asks to see of each project. */
interface DetailOptions {
  include: ReadonlySet<ProjectPart>;
  page: { limit: number; offset: number } | null;
  participants: ParticipantChoice;
  reportWindow: z.infer<typeof ReportWindowSchema> | undefined;
  /** The day in Brussels. */
  today: string;
}

/** A project that was found, with the parts read for it. */
export function toProjectDetail(
  found: FoundProject,
  parts: ProjectParts,
  { include, participants: listed, today, page, reportWindow }: DetailOptions,
): ProjectDetail {
  const { live, project } = found;
  const { articles, deliverables, outputs, report } = parts;
  const facts = toProjectFacts(project, today);
  return {
    source: live ? 'cordis_live' : 'cordis_mirror',
    ...facts,
    objective: project.objective,
    keywords: project.keywords,
    programme_parts: project.programme_parts,
    topics: project.topics,
    policy_priorities: project.policy_priorities,
    participants_listed: listed,
    participants: project.participants
      .filter(({ role }) => listed === 'all' || role === 'coordinator')
      .map(toParticipant),
    available: parts.available,
    ...(deliverables && {
      deliverables: { status: deliverables.status, items: deliverables.items },
    }),
    ...(report && { report: toReport(report, reportWindow) }),
    ...(articles && { articles: { status: articles.status, items: articles.items } }),
    ...(page && { cordis_results: toCordisResults(parts.results, page) }),
    ...(outputs && { outputs: toOutputs(outputs) }),
    ...(include.has('links') && { links: toLinks(found, facts.cordis_url) }),
  };
}

// --- Markdown ---

const PARTICIPANT_COLUMNS: readonly Column<Participant>[] = [
  {
    header: 'Organization',
    cell: ({ name, short_name, website }) => {
      const label = website === null ? escapeMarkdownInline(name) : markdownLink(name, website);
      return short_name === null || short_name === name
        ? label
        : `${label} (${escapeMarkdownInline(short_name)})`;
    },
  },
  { header: 'PIC', cell: ({ pic }) => pic && escapeMarkdownInline(pic) },
  { header: 'Role', cell: ({ role }) => escapeMarkdownInline(role) },
  { header: 'Country', cell: ({ country }) => country && escapeMarkdownInline(country) },
  { header: 'City', cell: ({ city }) => city && escapeMarkdownInline(city) },
  { header: 'NUTS', cell: ({ nuts }) => nuts && escapeMarkdownInline(nuts) },
  { header: 'Type', cell: ({ activity_type: type }) => type && escapeMarkdownInline(type) },
  { header: 'SME', cell: ({ sme }) => (sme === null ? null : formatFlag(sme)) },
  {
    header: 'Net EU money',
    align: 'right',
    cell: ({ net_eu_contribution_eur }) => formatEurosCell(net_eu_contribution_eur),
  },
  {
    header: 'Gross EU money',
    align: 'right',
    cell: ({ gross_eu_contribution_eur }) => formatEurosCell(gross_eu_contribution_eur),
  },
  {
    header: 'Total cost',
    align: 'right',
    cell: ({ total_cost_eur }) => formatEurosCell(total_cost_eur),
  },
  {
    header: 'Participation ended',
    cell: ({ participation_ended: ended }) => (ended === null ? null : formatFlag(ended)),
  },
];

function formatParticipants(project: ProjectDetail): string[] {
  const { participant_count, participants, participants_listed: listed } = project;
  const organizations = countOf(participant_count, 'organization', 'organizations');
  const count =
    participants.length === participant_count
      ? formatCount(participant_count)
      : `${formatCount(participants.length)} entries for ${organizations}`;
  const isAll = listed === 'all';
  const hasBoth = participants.some(
    (row) => row.net_eu_contribution_eur !== null && row.gross_eu_contribution_eur !== null,
  );
  const hasUnfunded = participants.some(({ role }) => role === 'associatedPartner');
  return [
    `### Participants (${isAll ? count : `only the coordinator, of ${organizations}`})`,
    participants.length > 0
      ? markdownTable(PARTICIPANT_COLUMNS, participants)
      : `None is published${isAll ? '' : ' as the coordinator'}.`,
    ...(hasBoth
      ? [
          "Net is an organization's own share. Gross is what the grant books to it, money for its linked third parties included, and usually 0 for a linked third party itself. They are two views of the same money and are never added.",
        ]
      : []),
    ...(hasUnfunded
      ? [
          'An associatedPartner takes part without EU money of its own, so an amount of 0 there is not a missing one.',
        ]
      : []),
  ];
}

/** A part without content: its status, and what that means. `coverage` is what its source has. */
function formatMissing(title: string, status: PartStatus, coverage: string): string[] {
  const meaning = {
    ok: '',
    none_published: 'the source has none for this project.',
    loading: 'the local copy of it is still being built.',
    not_covered: coverage,
    unavailable: 'it could not be read.',
  }[status];
  return [`### ${title}`, `${status}: ${meaning}`];
}

function formatDeliverables(deliverables: ProjectDetail['deliverables']): string[] {
  if (!deliverables) return [];
  const { items, status } = deliverables;
  if (items.length === 0) {
    return formatMissing('Deliverables', status, 'CORDIS publishes deliverables from H2020 on.');
  }
  return [
    `### Deliverables (${formatCount(items.length)}), status ${status}`,
    items
      .map(
        ({ description, title, type, url }) =>
          `- ${title === null ? 'No title' : escapeMarkdownInline(title)} (${type === null ? 'no type' : escapeMarkdownInline(type)}): ${escapeMarkdownInline(description)} ${markdownLink('File', url)}`,
      )
      .join('\n'),
  ];
}

function toReport(
  { status, content }: NonNullable<ProjectParts['report']>,
  request: DetailOptions['reportWindow'],
): z.infer<typeof ReportSchema> {
  if (!request || !content) return { status, content };
  const { section, offset, limit } = request;
  const result: z.infer<typeof ReportSchema> = {
    status,
    content: { ...content, summary: null, work_performed: null, final_results: null },
  };
  result.sections = REPORT_SECTIONS.map((name) => {
    const text = content[name];
    if (text === null) return { name, length: null };
    const points = Array.from(text);
    if (section === name) {
      const slice = points.slice(offset, offset + limit);
      result.window = {
        section,
        offset,
        text: slice.join(''),
        next_offset: nextOffset(offset, slice.length, points.length),
      };
    }
    return { name, length: points.length };
  });
  return result;
}

const REPORT_TEXTS = [
  ['Summary', 'summary'],
  ['Work performed', 'work_performed'],
  ['Final results', 'final_results'],
] as const satisfies readonly (readonly [string, keyof ProjectReport])[];

function formatReport(report: ProjectDetail['report']): string[] {
  if (!report) return [];
  const { content, status } = report;
  if (!content) return formatMissing('Report', status, 'CORDIS publishes reports from FP6 on.');
  const { period_from, period_to, title, url } = content;
  const { sections, window } = report;
  const missing = sections ? [] : REPORT_TEXTS.filter(([, field]) => content[field] === null);
  return [
    `### Report, status ${status}`,
    [
      `- Title: ${escapeMarkdownInline(title)}`,
      `- Period: ${formatText(period_from)} to ${formatText(period_to)}`,
      `- ${markdownLink('Report on CORDIS', url)}`,
      ...(sections ?? []).map(
        ({ name, length }) =>
          `- ${name}: ${length === null ? 'not published' : `${length} Unicode code points`}`,
      ),
      ...(missing.length > 0
        ? [`- Not published: ${missing.map(([heading]) => heading.toLowerCase()).join(', ')}`]
        : []),
    ].join('\n'),
    ...(window
      ? [
          `#### ${window.section}, offset ${window.offset}${window.next_offset === undefined ? '' : `, next_offset ${window.next_offset}`}`,
          markdown().codeBlock(window.text).build(),
        ]
      : []),
    ...REPORT_TEXTS.flatMap(([heading, field]) => {
      const text = content[field];
      return text === null ? [] : [`#### ${heading}`, quotePlainText(text)];
    }),
  ];
}

function formatArticles(articles: ProjectDetail['articles']): string[] {
  if (!articles) return [];
  const { items, status } = articles;
  if (items.length === 0) {
    return formatMissing('Articles', status, 'CORDIS lists articles on the live project page.');
  }
  return [
    `### Articles (${formatCount(items.length)}), status ${status}`,
    items
      .map(({ kind, teaser, title, url }) => {
        const label = url === null ? escapeMarkdownInline(title) : markdownLink(title, url);
        const tag = kind === null ? '' : ` (${escapeMarkdownInline(kind)})`;
        const summary = teaser === null ? '' : `: ${escapeMarkdownInline(teaser)}`;
        return `- ${label}${tag}${summary}`;
      })
      .join('\n'),
  ];
}

function formatCitedOutput(output: CitedOutput): string {
  const { citation_count, doi, published, resource_types, title, type, url, venue } = output;
  const label = url === null ? escapeMarkdownInline(title) : markdownLink(title, url);
  const cited = citation_count === null ? 'not stated' : formatCount(citation_count);
  const kinds =
    resource_types.length > 0
      ? resource_types.map(escapeMarkdownInline).join(', ')
      : 'none published';
  return `- ${label}: ${type} (${kinds}), ${formatText(published)}, venue ${formatText(venue)}, citations ${cited}, DOI ${formatText(doi)}`;
}

function formatOutputs(outputs: ProjectDetail['outputs']): string[] {
  if (!outputs) return [];
  const {
    counts_by_type: counts,
    most_cited,
    project_deliverables,
    status,
    total,
    total_citations,
  } = outputs;
  if (!total || !counts) {
    return formatMissing('Outputs', status, 'OpenAIRE covers FP7, H2020, and HORIZON.');
  }
  const deliverables =
    project_deliverables === null
      ? 'Project deliverables could not be counted.'
      : `${countOf(project_deliverables, 'project deliverable', 'project deliverables')} included in publications.`;
  return [
    `### Outputs in OpenAIRE (${formatCount(total)}), status ${status}`,
    `${formatCountsByType(counts)}. ${deliverables} ${formatTotalCitations(total_citations)} ${most_cited.length > 0 ? 'Most cited among the readable OpenAIRE candidates:' : 'None of the OpenAIRE candidates has a readable record.'}`,
    ...(most_cited.length > 0 ? [most_cited.map(formatCitedOutput).join('\n')] : []),
  ];
}

function formatLinks(links: ProjectDetail['links']): string[] {
  if (!links) return [];
  const { call_url, cordis_url, grant_doi_url } = links;
  return [
    '### Links',
    [
      `- ${markdownLink('CORDIS', cordis_url)}`,
      `- ${grant_doi_url === null ? 'Grant DOI: not published' : markdownLink('Grant DOI', grant_doi_url)}`,
      `- ${call_url === null ? 'Call page: none on the portal' : markdownLink('Call page', call_url)}`,
    ].join('\n'),
  ];
}

/** Codes beyond the main one, which the shared facts already show. */
function formatOthers(
  label: string,
  codes: readonly CodeTitle[],
  main: CodeTitle | null,
): string[] {
  const others = codes.filter(({ code }) => code !== main?.code);
  return others.length > 0 ? [`- ${label}: ${others.map(formatCodeTitle).join('; ')}`] : [];
}

const AVAILABILITY = new Map<boolean | null, string>([
  [true, 'published'],
  [false, 'none on CORDIS'],
  [null, 'not loaded yet, so unknown'],
]);

/** The project as blocks of Markdown, its heading first. */
export function formatProjectDetail(project: ProjectDetail, requested: string): string[] {
  const { available, objective, policy_priorities: priorities } = project;
  const priorityList = priorities
    .map(({ priority, weight }) => `${escapeMarkdownInline(priority)} ${weight}`)
    .join(', ');
  return [
    `## ${formatProjectHeading(project)}`,
    [
      ...formatProjectFacts(project),
      ...formatOthers(
        'Programme parts besides the main one',
        project.programme_parts,
        project.programme_part,
      ),
      ...formatOthers('Other topics', project.topics, project.topic),
      `- Keywords: ${formatText(project.keywords)}`,
      ...(priorities.length > 0 ? [`- Policy priorities, 0 to 100: ${priorityList}`] : []),
      `- Deliverables: ${AVAILABILITY.get(available.deliverables)}; report: ${AVAILABILITY.get(available.report)}`,
      `- Asked for as ${escapeMarkdownInline(requested)}; found in ${project.source}`,
    ].join('\n'),
    '### Objective',
    objective === null ? 'Not published.' : quotePlainText(objective),
    ...formatParticipants(project),
    ...formatDeliverables(project.deliverables),
    ...formatReport(project.report),
    ...formatArticles(project.articles),
    ...formatCordisResults(project.cordis_results),
    ...formatOutputs(project.outputs),
    ...formatLinks(project.links),
  ];
}
