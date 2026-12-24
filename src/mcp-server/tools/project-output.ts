/**
 * @fileoverview The facts of a project as `euresearch_search_projects` and `euresearch_get_projects`
 * both return them: one schema, one mapping from the stored facts, and one rendering.
 * @module mcp-server/tools/project-output
 */

import { z } from '@cyanheads/mcp-ts-core';
import { escapeMarkdownInline, markdownLink } from '@cyanheads/mcp-ts-core/utils';
import { type CodeTitle, isRunning, type ProjectSummary } from '@/services/cordis/types.js';
import { cordisProjectUrl } from '@/services/mirror/programmes.js';
import { centsToEuros } from '@/services/text/amounts.js';
import { countOf, formatEuros } from './money.js';

/** What the values of a participant's role stand for. */
export const ROLE_MEANINGS =
  'coordinator, participant, thirdParty (linked to a participant), associatedPartner (takes part without EU money of its own), partner, or internationalPartner.';

/** What the values of a participant's activity type stand for. */
export const ACTIVITY_TYPE_MEANINGS =
  'HES: higher education. REC: research organization. PRC: private company. PUB: public body. OTH: other.';

/** A code of a programme part or call topic, with its title. */
export const CodeTitleSchema = z.object({
  code: z.string().describe('Code as published.'),
  title: z.string().nullable().describe('Published title. Null where the programme gives none.'),
});

/** Fields that every project a tool returns has. A tool adds its own with `.extend()`. */
export const ProjectFactsSchema = z.object({
  id: z.string().describe('Grant number, which other tools take in projects.'),
  acronym: z.string().nullable().describe('Acronym.'),
  title: z.string().describe('Title.'),
  programme: z.string().describe('Framework programme: FP1 to FP7, H2020, or HORIZON.'),
  programme_part: CodeTitleSchema.nullable().describe('Main part of the programme.'),
  topic: CodeTitleSchema.nullable().describe('Call topic. The first one when there are several.'),
  call: z.string().nullable().describe('Call code.'),
  funding_scheme: z.string().nullable().describe('Funding scheme code.'),
  status: z
    .string()
    .nullable()
    .describe('SIGNED, CLOSED, or TERMINATED, as published. Null for most projects before FP7.'),
  is_running: z
    .boolean()
    .nullable()
    .describe('Whether today is between the start and the end or termination. Null without dates.'),
  start_date: z.string().nullable().describe('Start date.'),
  end_date: z.string().nullable().describe('Planned end date.'),
  termination_date: z.string().nullable().describe('Date the grant was terminated.'),
  signed_date: z.string().nullable().describe('Date the grant was signed. H2020 and HORIZON only.'),
  never_started: z.boolean().describe('Terminated on or before its start date.'),
  max_eu_contribution_eur: z
    .number()
    .nullable()
    .describe('The whole grant in euros: the most the EU committed to all participants together.'),
  total_cost_eur: z
    .number()
    .nullable()
    .describe('Total cost in euros: EU money and other costs. Null when published as 0 or blank.'),
  participant_count: z.number().describe('Organizations taking part.'),
  countries: z.array(z.string()).describe('EU country codes of the participants.'),
  fields_of_science: z.array(z.string()).describe('EuroSciVoc fields of science.'),
  grant_doi: z.string().nullable().describe('DOI of the grant.'),
  cordis_url: z.string().describe('Project page on CORDIS.'),
});

export type ProjectFacts = z.infer<typeof ProjectFactsSchema>;

/** The stored facts as tools return them. `today` is the day in Brussels. */
export function toProjectFacts(project: ProjectSummary, today: string): ProjectFacts {
  return {
    id: project.id,
    acronym: project.acronym,
    title: project.title,
    programme: project.programme,
    programme_part: project.programme_part,
    topic: project.topic,
    call: project.call,
    funding_scheme: project.funding_scheme,
    status: project.status,
    is_running: isRunning(project, today),
    start_date: project.start_date,
    end_date: project.end_date,
    termination_date: project.termination_date,
    signed_date: project.signed_date,
    never_started: project.never_started,
    max_eu_contribution_eur: centsToEuros(project.grant_cents),
    total_cost_eur: centsToEuros(project.cost_cents),
    participant_count: project.participant_count,
    countries: project.countries,
    fields_of_science: project.fields_of_science,
    grant_doi: project.grant_doi,
    cordis_url: cordisProjectUrl(project.id),
  };
}

/** A published string for text, or `not published`. */
export function formatText(value: string | null): string {
  return value === null ? 'not published' : escapeMarkdownInline(value);
}

/** A yes, a no, or `unknown` for null. */
export function formatFlag(value: boolean | null): string {
  if (value === null) return 'unknown';
  return value ? 'yes' : 'no';
}

/** A list for text, or `none` when it is empty. */
export function formatList(values: readonly string[], none = 'none published'): string {
  return values.length === 0 ? none : values.map(escapeMarkdownInline).join(', ');
}

/** `code (title)`, the code alone without a title, or `not published`. */
export function formatCodeTitle(value: CodeTitle | null): string {
  if (!value) return 'not published';
  const code = escapeMarkdownInline(value.code);
  return value.title === null ? code : `${code} (${escapeMarkdownInline(value.title)})`;
}

/** Heading text of a project: its grant number, acronym, and title. */
export function formatProjectHeading(project: ProjectFacts): string {
  const acronym = project.acronym === null ? '' : ` ${escapeMarkdownInline(project.acronym)}`;
  return `${escapeMarkdownInline(project.id)}${acronym}: ${escapeMarkdownInline(project.title)}`;
}

/** Every field that {@link formatProjectHeading} leaves out, as list items. */
export function formatProjectFacts(project: ProjectFacts): string[] {
  const ended =
    project.termination_date === null
      ? ''
      : `, terminated ${project.termination_date}${project.never_started ? ' (never started)' : ''}`;
  return [
    `- Programme: ${project.programme}; part: ${formatCodeTitle(project.programme_part)}`,
    `- Topic: ${formatCodeTitle(project.topic)}; call: ${formatText(project.call)}; scheme: ${formatText(project.funding_scheme)}`,
    `- Status: ${formatText(project.status)}; running: ${formatFlag(project.is_running)}; ${formatText(project.start_date)} to ${formatText(project.end_date)}${ended}; signed ${formatText(project.signed_date)}`,
    `- Whole grant: ${formatEuros(project.max_eu_contribution_eur)}; total cost: ${formatEuros(project.total_cost_eur)}`,
    `- Participants: ${countOf(project.participant_count, 'organization', 'organizations')}; countries: ${formatList(project.countries)}`,
    `- Fields of science: ${formatList(project.fields_of_science)}`,
    `- Grant DOI: ${formatText(project.grant_doi)}; ${markdownLink('CORDIS page', project.cordis_url)}`,
  ];
}
