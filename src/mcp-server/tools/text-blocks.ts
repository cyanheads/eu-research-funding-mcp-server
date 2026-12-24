/**
 * @fileoverview Places long source texts in a tool's Markdown as block quotes, so a reader sees where
 * the source's words start and end.
 * @module mcp-server/tools/text-blocks
 */

import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';

function quoteLines(markdown: string): string {
  return markdown
    .split('\n')
    .map((line) => (line === '' ? '>' : `> ${line}`))
    .join('\n');
}

/** Plain text as a block quote that reads back as the same text, line breaks included. */
export function quotePlainText(text: string): string {
  return quoteLines(escapeMarkdownInline(text));
}

/** Text that is already Markdown as a block quote, with its own formatting kept. */
export function quoteMarkdown(markdown: string): string {
  return quoteLines(markdown);
}
