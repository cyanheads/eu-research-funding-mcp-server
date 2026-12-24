/**
 * @fileoverview Sets source text apart in a tool's Markdown: long texts as block quotes, so a reader
 * sees where the source's words start and end, and values to pass back as inline code.
 * @module mcp-server/tools/text-blocks
 */

import { escapeMarkdownInline, markdown } from '@cyanheads/mcp-ts-core/utils';

/**
 * Text that is already Markdown as a block quote, with its own formatting kept. Every line ending of
 * Markdown starts a new line of the quote: `\n`, `\r`, and the two together.
 */
export function quoteMarkdown(text: string): string {
  return text
    .split(/\r\n?|\n/)
    .map((line) => (line === '' ? '>' : `> ${line}`))
    .join('\n');
}

/** Plain text as a block quote that reads back as the same text, line breaks included. */
export function quotePlainText(text: string): string {
  return quoteMarkdown(escapeMarkdownInline(text));
}

/** Text as an inline code span. */
export function inCode(text: string): string {
  return markdown().inlineCode(text).build();
}
