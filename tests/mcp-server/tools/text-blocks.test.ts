/**
 * @fileoverview Tests for setting source text apart in Markdown: no line of a text stands outside of
 * its quote.
 * @module tests/mcp-server/tools/text-blocks.test
 */

import { describe, expect, it } from 'vitest';
import { quoteMarkdown, quotePlainText } from '@/mcp-server/tools/text-blocks.js';

describe('quoteMarkdown', () => {
  it.each([
    ['one\n\n# two', '> one\n>\n> # two'],
    ['one\r# two', '> one\n> # two'],
    ['one\r\r# two', '> one\n>\n> # two'],
    ['one\r\n- two\r\n', '> one\n> - two\n>'],
    ['one\u2028two', '> one\u2028two'],
    ['', '>'],
  ])('quotes every line of %j', (text, quote) => {
    expect(quoteMarkdown(text)).toBe(quote);
  });
});

it.each(['one\r# two', 'one\n# two', 'one\r\n# two'])(
  'quotePlainText leaves no line of %j outside of the quote',
  (text) => {
    for (const line of quotePlainText(text).split(/\r\n?|\n/)) expect(line).toMatch(/^>/);
  },
);
