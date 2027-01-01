/**
 * @fileoverview A page of publication and intellectual property associations in CORDIS order.
 * @module mcp-server/tools/cordis-results
 */

import { z } from '@cyanheads/mcp-ts-core';
import type { CordisResult } from '@/services/cordis/types.js';
import { nextOffset } from './count-limit.js';
import { toPlainLine } from './plain-text.js';
import { formatText } from './project-output.js';

const common = {
  id: z.string().nullable().describe('CORDIS result identifier.'),
  type: z.string().nullable().describe('Publication or intellectual property category code.'),
  title: z.string().nullable().describe('Published title.'),
};

/** Exhausting the page leaves the known total and status intact. */
export const CordisResultsSchema = z.object({
  status: z
    .enum(['ok', 'none_published', 'not_covered', 'unavailable'])
    .describe(
      'ok for a nonempty collection, none_published for zero records, not_covered through FP7, unavailable on a read failure.',
    ),
  total: z.number().nullable().describe('Number of matching associations, null when unknown.'),
  offset: z.number().describe('Requested starting index, from zero.'),
  next_offset: z.number().optional().describe('Pass as results_offset to read the next page.'),
  items: z
    .array(
      z
        .discriminatedUnion('collection', [
          z
            .object({
              ...common,
              collection: z.literal('publication').describe('A publication.'),
              doi: z.string().nullable().describe('Publication DOI.'),
              authors: z
                .string()
                .nullable()
                .describe(
                  'Published authors without missing-name placeholders, null when no names remain.',
                ),
              venue: z.string().nullable().describe('Journal or other venue.'),
              year: z.string().nullable().describe('Publication year as given.'),
            })
            .describe('A CORDIS publication.'),
          z
            .object({
              ...common,
              collection: z.literal('ipr').describe('An intellectual property record.'),
              ipr_prefix: z.string().nullable().describe('Filing prefix.'),
              ipr_number: z.string().nullable().describe('Filing number.'),
              ipr_date: z.string().nullable().describe('Recorded date.'),
              ipr_awarded: z.string().nullable().describe('Award information as published.'),
            })
            .describe('An intellectual property filing.'),
        ])
        .describe('One recorded association.'),
    )
    .describe('Records on this page in source order.'),
});

type Page = z.infer<typeof CordisResultsSchema>;

/** CORDIS sometimes supplies a literal lowercase null for a missing name or given name. */
function publicationAuthors(value: string | null): string | null {
  if (!value) return null;
  const text = toPlainLine(value);
  if (!/(?:^|[,;] ?)null(?: |[,;]|$)/.test(text)) return text || null;
  const fields = text.split(/( ?[,;] ?)/);
  const kept: string[] = [];
  for (let index = 0; index < fields.length; index += 2) {
    const field = fields[index]?.trim();
    if (!field || field === 'null' || field === 'null null') continue;
    if (kept.length) kept.push(fields[index - 1] ?? '');
    kept.push(field.replace(/^null /, ''));
  }
  return kept.join('') || null;
}

/** Decode only the page being returned, including distinct filings with the same title. */
export function toCordisResults(
  records: CordisResult[] | null | undefined,
  { limit, offset }: { limit: number; offset: number },
): Page {
  if (!records) {
    return {
      status: records === null ? 'unavailable' : 'not_covered',
      total: null,
      offset,
      items: [],
    };
  }
  const items = records.slice(offset, offset + limit).map((item) => {
    const title = item.title === null ? null : toPlainLine(item.title);
    if (item.collection === 'ipr') return { ...item, title };
    return {
      ...item,
      title,
      authors: publicationAuthors(item.authors),
      venue: item.venue === null ? null : toPlainLine(item.venue) || null,
    };
  });
  const total = records.length;
  return {
    status: total === 0 ? 'none_published' : 'ok',
    total,
    offset,
    items,
    next_offset: nextOffset(offset, items.length, total),
  };
}

/** Keep every page coordinate and identifier visible even when the page has no rows. */
export function formatCordisResults(page: Page | undefined): string[] {
  if (!page) return [];
  const { status, total, offset, next_offset, items } = page;
  const next = next_offset === undefined ? '' : `, next_offset ${next_offset}`;
  const lines = items.map((item) => {
    const fields =
      item.collection === 'publication'
        ? `DOI ${formatText(item.doi)}, authors ${formatText(item.authors)}, venue ${formatText(item.venue)}, year ${formatText(item.year)}`
        : `prefix ${formatText(item.ipr_prefix)}, number ${formatText(item.ipr_number)}, date ${formatText(item.ipr_date)}, awarded ${formatText(item.ipr_awarded)}`;
    return `- ${item.collection} ${formatText(item.id)} (${formatText(item.type)}): ${formatText(item.title)}. ${fields}`;
  });
  return [
    `### CORDIS results, status ${status}`,
    `Total ${total ?? 'unknown'}, offset ${offset}${next}. A recorded association alone does not establish funding or ownership.`,
    ...lines,
  ];
}
