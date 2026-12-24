/**
 * @fileoverview A project in full as `euresearch_get_projects` returns it: the shared facts, every
 * participant, and the parts asked for, with their schemas, their mapping, and their Markdown.
 * @module mcp-server/tools/project-detail
 */

import { z } from '@cyanheads/mcp-ts-core';
import { escapeMarkdownInline, markdownLink } from '@cyanheads/mcp-ts-core/utils';
import type { CodeTitle, ProjectParticipant, ProjectReport } from '@/services/cordis/types.js';
import { portalTopicUrl } from '@/services/mirror/programmes.js';
import { PRODUCT_TYPES, type Product } from '@/services/openaire/types.js';
import { type Column, markdownTable } from './markdown-table.js';
import { centsToEuros, countOf, formatCount, formatEuros } from './money.js';
import { toPlainLine } from './plain-text.js';
import { formatTotalCitations, TOTAL_CITATIONS } from './product-output.js';
import type { FoundProject } from './project-lookup.js';
import {
  formatCodeTitle,
  formatFlag,
  formatProjectFacts,
  formatProjectHeading,
  formatText,
  ProjectFactsSchema,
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
export type ParticipantChoice = (typeof PARTICIPANT_CHOICES)[number];

// --- Schemas ---

const CodeTitleFields = {
  code: z.string().describe('Code as published.'),
  title: z.string().nullable().describe('Published title.'),
};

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
    country: z.string().nullable().describe('EU country code: EL is Greece, UK is Britain.'),
    city: z.string().nullable().describe('City.'),
    nuts: z.string().nullable().describe('NUTS code of the region.'),
    role: z
      .string()
      .describe(
        'coordinator, participant, thirdParty (linked to a participant), associatedPartner (takes part without EU money of its own), partner, or internationalPartner.',
      ),
    activity_type: z
      .string()
      .nullable()
      .describe(
        'HES: higher education. REC: research organization. PRC: private company. PUB: public body. OTH: other.',
      ),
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

const ReportSchema = z.object({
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
    .describe('The latest report in full, as the project wrote it.'),
});

const OutputsSchema = z.object({
  status: PartStatusSchema,
  total: z.number().nullable().describe('Outputs that OpenAIRE links to the project.'),
  counts_by_type: z
    .object({
      publication: z.number().describe('Publications.'),
      dataset: z.number().describe('Datasets.'),
      software: z.number().describe('Software.'),
      other: z.number().describe('Other outputs.'),
    })
    .nullable()
    .describe('The same outputs by type.'),
  total_citations: z.number().nullable().describe(TOTAL_CITATIONS),
  most_cited: z
    .array(
      z
        .object({
          title: z.string().describe('Title.'),
          type: z.enum(PRODUCT_TYPES).describe('Type of output.'),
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
    .describe('The 5 most cited. euresearch_search_outputs lists all.'),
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
    .describe('cordis_mirror: from the local copy. cordis_live: read from CORDIS just now.'),
  ...ProjectFactsSchema.shape,
  objective: z.string().nullable().describe('Objective, as the project wrote it.'),
  keywords: z.string().nullable().describe('Keywords as published, in one text.'),
  programme_parts: z
    .array(
      z
        .object({
          ...CodeTitleFields,
          is_main: z.boolean().describe('Whether it is the part in programme_part.'),
        })
        .describe('A part of the programme.'),
    )
    .describe('Every part of the programme it is filed under.'),
  topics: z
    .array(z.object(CodeTitleFields).describe('A call topic.'))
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
    .describe('What include can add. Null while the data that would tell is not loaded.'),
  deliverables: DeliverablesSchema.optional().describe('Only when included.'),
  report: ReportSchema.optional().describe('Only when included.'),
  outputs: OutputsSchema.optional().describe('Only when included. From OpenAIRE.'),
  links: LinksSchema.optional().describe('Only when included.'),
};

const ProjectDetailSchema = z.object(PROJECT_DETAIL_FIELDS);
export type ProjectDetail = z.infer<typeof ProjectDetailSchema>;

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
  const { citation_count, doi, published, title, type, url, venue } = product;
  return {
    title: toPlainLine(title),
    type,
    published,
    venue: venue === null ? null : toPlainLine(venue),
    citation_count,
    doi,
    url,
  };
}

function toOutputs({
  page,
  status,
}: NonNullable<ProjectParts['outputs']>): ProjectDetail['outputs'] {
  return {
    status,
    total: page?.total ?? null,
    counts_by_type: page?.counts_by_type ?? null,
    total_citations: page?.total_citations ?? null,
    most_cited: page?.products.map(toCitedOutput) ?? [],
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

/** Whether a kind of document exists: what was read of it says so first, then what the record says. */
function isAvailable(status: PartStatus | undefined, recorded: boolean | null): boolean | null {
  if (status === 'ok') return true;
  return status === 'none_published' ? false : recorded;
}

/** What a call asks to see of each project. */
interface DetailOptions {
  include: ReadonlySet<ProjectPart>;
  participants: ParticipantChoice;
  /** The day in Brussels. */
  today: string;
}

/** A project that was found, with the parts read for it. */
export function toProjectDetail(
  found: FoundProject,
  parts: ProjectParts,
  { include, participants: listed, today }: DetailOptions,
): ProjectDetail {
  const { live, project } = found;
  const { deliverables, outputs, report } = parts;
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
    available: {
      deliverables: isAvailable(deliverables?.status, project.available.deliverables),
      report: isAvailable(report?.status, project.available.report),
    },
    ...(deliverables && {
      deliverables: { status: deliverables.status, items: deliverables.items },
    }),
    ...(report && { report }),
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
    cell: ({ net_eu_contribution_eur: euros }) => (euros === null ? null : formatEuros(euros)),
  },
  {
    header: 'Gross EU money',
    align: 'right',
    cell: ({ gross_eu_contribution_eur: euros }) => (euros === null ? null : formatEuros(euros)),
  },
  {
    header: 'Total cost',
    align: 'right',
    cell: ({ total_cost_eur: euros }) => (euros === null ? null : formatEuros(euros)),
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
  const missing = REPORT_TEXTS.filter(([, field]) => content[field] === null);
  return [
    `### Report, status ${status}`,
    [
      `- Title: ${escapeMarkdownInline(title)}`,
      `- Period: ${formatText(period_from)} to ${formatText(period_to)}`,
      `- ${markdownLink('Report on CORDIS', url)}`,
      ...(missing.length > 0
        ? [`- Not published: ${missing.map(([heading]) => heading.toLowerCase()).join(', ')}`]
        : []),
    ].join('\n'),
    ...REPORT_TEXTS.flatMap(([heading, field]) => {
      const text = content[field];
      return text === null ? [] : [`#### ${heading}`, quotePlainText(text)];
    }),
  ];
}

function formatCitedOutput(output: CitedOutput): string {
  const { citation_count, doi, published, title, type, url, venue } = output;
  const label = url === null ? escapeMarkdownInline(title) : markdownLink(title, url);
  const cited = citation_count === null ? 'not stated' : formatCount(citation_count);
  return `- ${label}: ${type}, ${formatText(published)}, venue ${formatText(venue)}, citations ${cited}, DOI ${formatText(doi)}`;
}

function formatOutputs(outputs: ProjectDetail['outputs']): string[] {
  if (!outputs) return [];
  const { counts_by_type: counts, most_cited, status, total, total_citations } = outputs;
  if (!total || !counts) {
    return formatMissing('Outputs', status, 'OpenAIRE covers FP7, H2020, and HORIZON.');
  }
  return [
    `### Outputs in OpenAIRE (${formatCount(total)}), status ${status}`,
    `${countOf(counts.publication, 'publication', 'publications')}, ${countOf(counts.dataset, 'dataset', 'datasets')}, ${formatCount(counts.software)} software, ${formatCount(counts.other)} other. ${formatTotalCitations(total_citations)} ${most_cited.length > 0 ? 'Most cited:' : 'None of the most cited has a record that can be shown.'}`,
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
    ...formatOutputs(project.outputs),
    ...formatLinks(project.links),
  ];
}
