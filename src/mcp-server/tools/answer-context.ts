/**
 * @fileoverview What tools say about an answer beside the answer itself: its sources, its dates, what
 * the filters became, and a notice. One schema and one rendering for each, for every tool's
 * `enrichment` and `enrichmentTrailer`.
 * @module mcp-server/tools/answer-context
 */

import { z } from '@cyanheads/mcp-ts-core';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import type { AppliedFilters } from '@/services/cohort/types.js';
import { quotePlainText } from './text-blocks.js';

const SOURCES = ['portal', 'cordis_mirror', 'cordis_live', 'openaire', 'static'] as const;

export type Source = (typeof SOURCES)[number];

/** Fields for `enrichment`. A tool takes those it can fill. */
export const CONTEXT_FIELDS = {
  notice: z
    .string()
    .optional()
    .describe('What this answer leaves out or assumes, and what to do about it.'),
  source: z
    .array(z.enum(SOURCES))
    .describe(
      'Where the answer comes from. portal: EU Funding & Tenders Portal. cordis_mirror: local copy of CORDIS. cordis_live: individual CORDIS records (project records may be reused for ten minutes). openaire: OpenAIRE Graph. static: lists in this server.',
    ),
  applied_filters: z
    .record(z.string(), z.union([z.string(), z.array(z.string())]))
    .describe('What each filter became, defaults included, by input name.'),
  mirror_as_of: z
    .record(z.string(), z.string())
    .describe(
      'Date of the source file behind each dataset used, or the day it was loaded where there is no single file.',
    ),
  programmes_covered: z
    .array(z.string())
    .describe('Framework programmes that are counted. Others are not in this answer.'),
};

const CODE = /^[\w.:-]+$/;

function renderFilter([input, value]: [string, string | string[]]): string {
  if (typeof value === 'string') return `- ${input}: ${escapeMarkdownInline(value)}`;
  // Entries that are more than a code can hold commas themselves, so each has its own line.
  return value.every((entry) => CODE.test(entry))
    ? `- ${input}: ${value.join(', ') || 'none'}`
    : [`- ${input}:`, ...value.map((entry) => `  - ${escapeMarkdownInline(entry)}`)].join('\n');
}

function renderFilters(filters: AppliedFilters): string {
  const entries = Object.entries(filters);
  if (entries.length === 0) return '**Filters applied:** none';
  // Typed text can have line breaks. The blank line at the end keeps what follows out of the list.
  return ['**Filters applied:**', ...entries.map(renderFilter), ''].join('\n');
}

/** Renderers for `enrichmentTrailer`, one for each of {@link CONTEXT_FIELDS}. */
export const CONTEXT_TRAILER = {
  notice: {
    render: (notice: string | undefined) => (notice ? quotePlainText(notice) : ''),
  },
  source: { render: (sources: Source[]) => `**Source:** ${sources.join(', ')}` },
  applied_filters: { render: renderFilters },
  mirror_as_of: {
    render: (dates: Record<string, string>) =>
      `**Data as of:** ${
        Object.entries(dates)
          .map(([dataset, date]) => `${dataset} ${date}`)
          .join(', ') || 'no local copy used'
      }`,
  },
  programmes_covered: {
    render: (programmes: string[]) => `**Programmes covered:** ${programmes.join(', ') || 'none'}`,
  },
};
