/**
 * @fileoverview Schema and rendering of optional live questions and partner announcements.
 * @module mcp-server/tools/topic-sections
 */

import { z } from '@cyanheads/mcp-ts-core';
import { escapeMarkdownInline, markdownLink } from '@cyanheads/mcp-ts-core/utils';
import { formatCount } from './money.js';
import { formatText } from './project-output.js';
import { quoteMarkdown, quotePlainText } from './text-blocks.js';

const Status = z
  .enum(['ok', 'none_published', 'unavailable'])
  .describe(
    'ok for matches, none_published for a completed search with no matches, unavailable when the search could not be completed.',
  );
const Published = z.string().nullable().describe('Publication day, if known.');

/** Only EU topics have these sections, and only when requested. */
export const TopicSectionsSchema = z.object({
  questions: z
    .object({
      status: Status,
      total: z
        .number()
        .nullable()
        .describe('Questions on the topic, including archived answers. Null when unavailable.'),
      items: z
        .array(
          z
            .object({
              question: z.string().describe('Question as published.'),
              answer: z.string().describe('Commission answer in Markdown.'),
              published: Published,
              archived: z.boolean().describe('Whether the portal marks the answer as archived.'),
              url: z.string().describe('Portal page of the answer.'),
            })
            .describe('One question and its answer.'),
        )
        .describe('All answers, newest first.'),
    })
    .optional()
    .describe('Commission answers specific to the EU topic.'),
  partner_search: z
    .object({
      status: Status,
      total: z
        .number()
        .nullable()
        .describe(
          'Organization announcements before paging, including multiple posts from the same organization. Null when unavailable.',
        ),
      next_offset: z
        .number()
        .optional()
        .describe('Send as partner_offset to read the next page of this topic.'),
      announcements: z
        .array(
          z
            .object({
              kind: z
                .enum(['offer', 'request'])
                .describe('Whether the organization offers or seeks expertise.'),
              organization: z.string().describe('Organization that posted the announcement.'),
              pic: z
                .string()
                .describe(
                  'Participant identification code. Use in euresearch_get_organization where CORDIS has a project.',
                ),
              country: z.string().nullable().describe('Country named by the portal, when known.'),
              text: z
                .string()
                .describe(
                  'Unverified text published by the organization, including any contact details in it.',
                ),
              published: Published,
              url: z.string().describe('Organization profile on the portal.'),
            })
            .describe('One organization announcement.'),
        )
        .describe('Requests before offers, newest first within each kind.'),
    })
    .optional()
    .describe('Organizations looking for partners on the topic. Excludes individuals.'),
});

export type TopicSections = z.infer<typeof TopicSectionsSchema>;

/** Quote both the Commission's Markdown and organizations' unverified plain text. */
export function formatTopicSections({
  questions,
  partner_search: partners,
}: TopicSections): string[] {
  const lines: string[] = [];
  if (questions) {
    lines.push(
      '',
      `### Questions (${questions.status}, total ${questions.total === null ? 'unknown' : formatCount(questions.total)})`,
    );
    for (const item of questions.items)
      lines.push(
        '',
        `${markdownLink('Commission answer', item.url)} · ${item.published ?? 'No date'} · ${item.archived ? 'archived' : 'not archived'}`,
        '',
        quotePlainText(item.question),
        '',
        quoteMarkdown(item.answer),
      );
  }
  if (partners) {
    lines.push(
      '',
      `### Partner search (${partners.status}, total ${partners.total === null ? 'unknown' : formatCount(partners.total)})`,
    );
    for (const item of partners.announcements)
      lines.push(
        '',
        `**${item.kind}** · ${markdownLink(item.organization, item.url)} · PIC ${escapeMarkdownInline(item.pic)} · ${formatText(item.country)} · ${item.published ?? 'No date'} · unverified`,
        '',
        quotePlainText(item.text),
      );
    if (partners.next_offset !== undefined)
      lines.push('', `Next page: partner_offset ${partners.next_offset}.`);
  }
  return lines;
}
