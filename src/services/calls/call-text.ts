/**
 * @fileoverview The plain words of a converted call text, for summaries and the full-text index.
 * @module services/calls/call-text
 */

import { cutAtWord } from '@/services/text/snippet.js';
import { EMBEDDED_IMAGE } from './html-to-markdown.js';

/** Longest summary, in characters. */
const SUMMARY_CHARS = 400;

/**
 * The words of a Markdown text that `htmlToMarkdown` wrote: link addresses, stand-ins for images,
 * and every mark that only formats are left out, and each block ends its line.
 */
export function markdownToText(markdown: string): string {
  return markdown
    .replaceAll(EMBEDDED_IMAGE, ' ')
    .replace(/(?<!\\)\]\([a-z]+:[^()\s]*\)/gi, '')
    .replace(/^\|(?: --- \|)+$/gm, '')
    .replace(/^ *\|.*\|$/gm, (row) => row.replace(/(?<!\\)\|/g, ' '))
    .replace(/^ *(?:#{1,6}|-|\d+\.|>) /gm, '')
    .replace(/^ *---$/gm, '')
    .replace(/(?<!\\)(?:\*|!?\[|~~)/g, '')
    .replace(/\\([^\p{L}\p{N}\s])/gu, '$1')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n\s*/g, '\n')
    .trim();
}

/** Start of a call's text on one line, without markup. Null for a text without words. */
export function summarize(markdown: string | null): string | null {
  if (markdown === null) return null;
  return cutAtWord(markdownToText(markdown).replaceAll('\n', ' '), SUMMARY_CHARS) || null;
}
