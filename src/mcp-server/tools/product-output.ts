/**
 * @fileoverview A publication, dataset, software, or other product of OpenAIRE as
 * `euresearch_search_outputs` returns it: its schema, its mapping, and its rendering.
 * @module mcp-server/tools/product-output
 */

import { z } from '@cyanheads/mcp-ts-core';
import { escapeMarkdownInline, markdownLink } from '@cyanheads/mcp-ts-core/utils';
import {
  CITATION_CLASSES,
  ORCID_SCHEMES,
  PRODUCT_TYPES,
  type Product,
  type ProductType,
} from '@/services/openaire/types.js';
import { countOf, formatCount } from './money.js';
import { toPlainLine, toPlainText } from './plain-text.js';
import { formatFlag, formatText } from './project-output.js';
import { quotePlainText } from './text-blocks.js';

/** Parts of an output that are only returned on request. */
export const OUTPUT_PARTS = ['abstract', 'authors', 'organizations'] as const;
type OutputPart = (typeof OUTPUT_PARTS)[number];

/** Names returned when the authors are not asked for. */
const FIRST_AUTHORS = 10;

/** Most names in a record of OpenAIRE. */
const MAX_LISTED_AUTHORS = 200;

/** What the sum of citations is, wherever a tool returns it. */
export const TOTAL_CITATIONS =
  "OpenAIRE's own count of the citations of all of these outputs, which can differ from the sum of their citation_count. Null when OpenAIRE gives none.";

export const CountsByTypeSchema = z.object({
  publication: z
    .number()
    .describe('Articles, books, theses, reports, project deliverables, and other texts.'),
  dataset: z.number().describe('Datasets.'),
  software: z.number().describe('Software.'),
  other: z.number().describe('Everything else, such as slides and videos.'),
});

export const OutputSchema = z
  .object({
    openaire_id: z.string().describe('Identifier of the record in OpenAIRE.'),
    type: z.enum(PRODUCT_TYPES).describe('Type of output.'),
    resource_types: z
      .array(z.string())
      .describe(
        'Distinct OpenAIRE instance types of all copies, including those beyond a resource_type match. Empty when none is published.',
      ),
    title: z.string().describe('Title, as plain text.'),
    version: z.string().nullable().describe('Version label as published, or null when absent.'),
    embargo_end_date: z
      .string()
      .nullable()
      .describe(
        'Embargo end date recorded by OpenAIRE, even on open outputs. Use access_right for current access.',
      ),
    doi: z.string().nullable().describe('DOI. Not in pids when only a repository reports it.'),
    pids: z
      .array(
        z
          .object({
            scheme: z.string().describe('Kind of identifier, such as doi, pmid, or handle.'),
            value: z.string().describe('The identifier.'),
          })
          .describe('One identifier.'),
      )
      .describe('Persistent identifiers of the output.'),
    published: z
      .string()
      .nullable()
      .describe('Date of publication. 1 January can mean that only the year is known.'),
    venue: z
      .string()
      .nullable()
      .describe('Journal or conference, else the publisher or repository.'),
    access_right: z
      .string()
      .nullable()
      .describe(
        'Access to the most open copy: Open Access, Open Source, Embargo, Restricted, Closed Access, or Unknown.',
      ),
    licences: z
      .array(z.string())
      .describe(
        'Distinct licence labels and URLs across all copies, empty when none is stated. Copies can differ and links may describe text-mining terms. This list establishes neither the licence of the linked copy nor permission to reuse it.',
      ),
    open_access_colour: z
      .string()
      .nullable()
      .describe(
        'How the publisher makes it open: gold, hybrid, or bronze. Null when it does not, also when a repository has an open copy.',
      ),
    peer_reviewed: z
      .boolean()
      .nullable()
      .describe('Whether it was peer reviewed. Null when no source says.'),
    citation_count: z
      .number()
      .nullable()
      .describe('Citations that OpenAIRE knows of. Other indexes count differently.'),
    citation_class: z
      .enum(CITATION_CLASSES)
      .nullable()
      .describe(
        'Citation rank on the record (top 0.01%, 0.1%, 1%, 10%, or the rest), which can differ from the index class used for filtering and totals. Null when unknown.',
      ),
    authors: z
      .array(z.string())
      .describe('The first 10 names in the order published, or all when included.'),
    author_count: z
      .number()
      .describe('Authors in the record. OpenAIRE lists 200 at most, so 200 means 200 or more.'),
    author_orcids: z
      .array(
        z
          .object({
            position: z.number().int().describe('Position in authors, starting at 1.'),
            name: z.string().describe('Name at that position.'),
            orcid: z.string().describe('ORCID iD for author_orcid.'),
            scheme: z
              .enum(ORCID_SCHEMES)
              .describe('orcid_pending means OpenAIRE has not verified the link to this author.'),
          })
          .describe('One author association.'),
      )
      .describe('ORCID iDs for the displayed authors in order. Empty when none is available.'),
    projects: z
      .array(
        z
          .object({
            id: z.string().describe('Grant number.'),
            acronym: z.string().nullable().describe('Acronym.'),
          })
          .describe('One project.'),
      )
      .describe(
        'Every EU project the output is linked to, which can be more than those asked for.',
      ),
    url: z.string().nullable().describe('Address of the most open copy.'),
    abstract: z
      .string()
      .nullable()
      .optional()
      .describe('Only when included. Abstract as plain text, null when none is published.'),
    organizations: z
      .array(
        z
          .object({
            name: z.string().describe('Name.'),
            ror: z.string().nullable().describe('ROR ID. Null when it has none, or several.'),
          })
          .describe('One institution.'),
      )
      .optional()
      .describe('Only when included. Institutions the authors belong to.'),
  })
  .describe('One output.');

export type Output = z.infer<typeof OutputSchema>;

/** What some repositories store in place of an abstract. */
const NO_ABSTRACT = /^(?:no (?:abstract|description)(?: (?:available|provided))?|n\/?a)\.?$/i;

function toAbstract(published: string | null): string | null {
  const text = published === null ? '' : toPlainText(published);
  return text === '' || NO_ABSTRACT.test(text) ? null : text;
}

/** A record as the tool returns it. `include` names the parts asked for. */
export function toOutput(product: Product, include: ReadonlySet<OutputPart>): Output {
  const { abstract, author_orcids, authors, organizations, title, venue, ...facts } = product;
  const names = (include.has('authors') ? authors : authors.slice(0, FIRST_AUTHORS)).map(
    toPlainLine,
  );
  return {
    ...facts,
    title: toPlainLine(title),
    venue: venue === null ? null : toPlainLine(venue),
    authors: names,
    author_orcids: author_orcids.flatMap((entry) => {
      const name = names[entry.position - 1];
      return name ? [{ ...entry, name }] : [];
    }),
    author_count: authors.length,
    ...(include.has('abstract') && { abstract: toAbstract(abstract) }),
    ...(include.has('organizations') && {
      organizations: organizations.map(({ name, ror }) => ({ name, ror })),
    }),
  };
}

const TYPE_NAMES = {
  publication: ['publication', 'publications'],
  dataset: ['dataset', 'datasets'],
  software: ['software', 'software'],
  other: ['other', 'other'],
} as const satisfies Record<ProductType, readonly [one: string, many: string]>;

/** `79 publications, 4 datasets, 0 software, 0 other` */
export function formatCountsByType(counts: Record<ProductType, number>): string {
  return PRODUCT_TYPES.map((type) => {
    const [one, many] = TYPE_NAMES[type];
    return countOf(counts[type], one, many);
  }).join(', ');
}

/** The sum of citations as a sentence. */
export function formatTotalCitations(total: number | null): string {
  if (total === null) return 'OpenAIRE does not state how often all of them are cited.';
  const difference = total > 0 ? ', which can differ from the sum of citation_count' : '';
  return `OpenAIRE counts ${countOf(total, 'citation', 'citations')} of all of them${difference}.`;
}

/** `value (note)`, with source text escaped. */
function withNote(value: string, note: string | null): string {
  return note === null ? escapeMarkdownInline(value) : escapeMarkdownInline(`${value} (${note})`);
}

function listOrNone(entries: readonly string[], separator: string): string {
  return entries.join(separator) || 'none published';
}

function formatAuthors({ author_count, author_orcids, authors }: Output): string {
  const count = `${formatCount(author_count)}${author_count >= MAX_LISTED_AUTHORS ? ' or more' : ''}`;
  const displayed = authors.map(escapeMarkdownInline);
  for (const { position, name, orcid, scheme } of author_orcids) {
    const linked = `${escapeMarkdownInline(name)} (${position}, ${scheme}: ${orcid})`;
    if (authors[position - 1] === name) displayed[position - 1] = linked;
    else displayed.push(linked);
  }
  const names = listOrNone(displayed, '; ');
  const cut = authors.length < author_count ? `, the first ${authors.length}` : '';
  return `- Authors (${count}${cut}): ${names}`;
}

function formatDoi({ doi, pids }: Output): string {
  const isListed = pids.some(({ value }) => value === doi);
  return doi === null || isListed ? formatText(doi) : `${formatText(doi)} (from a repository)`;
}

/** `; doi: 10.1/b; handle: 1/2, 1/3`, for every identifier but the DOI. */
function formatOtherPids({ doi, pids }: Output): string {
  const others = pids.filter(({ value }) => value !== doi);
  return [...Map.groupBy(others, ({ scheme }) => scheme)]
    .map(
      ([scheme, entries]) =>
        `; ${escapeMarkdownInline(scheme)}: ${entries.map(({ value }) => escapeMarkdownInline(value)).join(', ')}`,
    )
    .join('');
}

/** One output under a heading that links to it. */
export function formatOutput(output: Output): string {
  const { abstract, citation_class, citation_count, organizations, projects, title, url } = output;
  const cited = citation_count === null ? 'not stated' : formatCount(citation_count);
  return [
    `### ${url === null ? escapeMarkdownInline(title) : markdownLink(title, url)}`,
    `- ${output.type}, published ${output.published ?? 'on an unknown date'}; venue: ${formatText(output.venue)}; resource types: ${listOrNone(output.resource_types.map(escapeMarkdownInline), ', ')}`,
    `- Citations: ${cited}; class: ${citation_class ?? 'not stated'}; peer reviewed: ${formatFlag(output.peer_reviewed)}`,
    `- Access: ${formatText(output.access_right)}; colour at the publisher: ${output.open_access_colour === null ? 'none' : escapeMarkdownInline(output.open_access_colour)}`,
    `- Version: ${formatText(output.version)}; recorded embargo end: ${formatText(output.embargo_end_date)}`,
    `- Licences: ${output.licences.map((value) => (/^https?:\/\/\S+$/i.test(value) ? markdownLink(value, value) : escapeMarkdownInline(value))).join('; ') || 'not published'}`,
    formatAuthors(output),
    `- EU projects: ${listOrNone(
      projects.map(({ acronym, id }) => withNote(id, acronym)),
      ', ',
    )}`,
    `- DOI: ${formatDoi(output)}${formatOtherPids(output)}; OpenAIRE: ${escapeMarkdownInline(output.openaire_id)}`,
    ...(url === null ? ['- Address: none published'] : []),
    ...(organizations === undefined
      ? []
      : [
          `- Institutions: ${listOrNone(
            organizations.map(({ name, ror }) => withNote(name, ror)),
            '; ',
          )}`,
        ]),
    ...(abstract === undefined
      ? []
      : abstract === null
        ? ['- Abstract: none published']
        : ['', quotePlainText(abstract)]),
  ].join('\n');
}
