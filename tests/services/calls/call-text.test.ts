/**
 * @fileoverview Tests for the plain words of a call text, which summaries and the index use.
 * @module tests/services/calls/call-text.test
 */

import { describe, expect, it } from 'vitest';
import { markdownToText, summarize } from '@/services/calls/call-text.js';
import { htmlToMarkdown } from '@/services/calls/html-to-markdown.js';

const wordsOf = (html: string) => markdownToText(htmlToMarkdown(html));

describe('markdownToText', () => {
  it.each([
    ['<p><strong>Scope:</strong>all <em>of</em> <s>it</s></p>', 'Scope:all of it'],
    ['<h2>Outcome</h2><p>One</p><p>Two</p>', 'Outcome\nOne\nTwo'],
    ['<ul><li>One<ul><li>Two</li></ul></li></ul><ol><li>Three</li></ol>', 'One\nTwo\nThree'],
    ['<p>See <a href="https://example.org/secret_(1)">the [draft]</a>.</p>', 'See the [draft].'],
    ['<p>A <img src="data:image/png;base64,AA"> B</p>', 'A B'],
    ['<p><img src="https://example.org/map.png" alt="A map"></p>', 'A map'],
    [
      '<p>5 * 3 | 2 - 1. [x](y) #5 snake_case C:\\dir</p>',
      '5 * 3 | 2 - 1. [x](y) #5 snake_case C:\\dir',
    ],
    ['<p>1. Not a list</p><p>- nor this</p>', '1. Not a list\n- nor this'],
    ['<hr><p>After</p>', 'After'],
  ])('of %s', (html, text) => {
    expect(wordsOf(html)).toBe(text);
  });

  it('of a table are its cells, a row on each line', () => {
    const html =
      '<table><tr><td>Topic</td><td>Budget</td></tr><tr><td>A|B</td><td>5</td></tr></table>';
    expect(wordsOf(html)).toBe('Topic Budget\nA|B 5');
  });

  it('keeps what only starts like the address of a link', () => {
    const text = '](a:'.repeat(100_000);
    expect(markdownToText(text)).toBe(text);
    expect(markdownToText(`[b${text}](https://example.org)`)).toBe(`b${text}`);
  });
});

describe('summarize', () => {
  it('gives the start on one line, cut at a word', () => {
    const text = `Expected outcome: ${'word '.repeat(100)}`;
    const summary = summarize(
      htmlToMarkdown(`<p><b>Expected outcome:</b></p><p>${'word '.repeat(100)}</p>`),
    );
    expect(summary?.length).toBeLessThanOrEqual(400);
    expect(summary?.length).toBeGreaterThan(390);
    expect(text.startsWith(`${summary} `)).toBe(true);
  });

  it('gives all of a short text, and null for one without words', () => {
    expect(summarize('**Scope:** short')).toBe('Scope: short');
    expect(summarize(null)).toBeNull();
    expect(summarize('[embedded image, see the portal page]')).toBeNull();
  });
});
