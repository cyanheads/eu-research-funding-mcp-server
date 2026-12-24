/**
 * @fileoverview Tests for the passages cut out of long texts.
 * @module tests/services/text/snippet.test
 */

import { describe, expect, it } from 'vitest';
import { cutAtWord, cutSnippet, SNIPPET_CHARS } from '@/services/text/snippet.js';

/** `count` different words that no query below matches. */
const filler = (count: number, prefix = 'w') =>
  Array.from({ length: count }, (_, index) => `${prefix}${index}`).join(' ');

describe('cutSnippet', () => {
  it('gives a whole short text', () => {
    expect(cutSnippet('  Batteries for buses. ', 'battery')).toBe('Batteries for buses.');
  });

  it.each([
    ['another ending of a word', 'recycled', 'We recycle cells'],
    ['a word without its accent', 'zurich', 'Made in Zürich'],
    ['an accent as a separate mark', 'zu\u0308rich', 'Made in Zürich'],
    ['another letter case', 'WIND', 'Offshore wind'],
    ['a phrase over a dash', '"lithium ion"', 'Lithium-ion cells'],
    ['one of several words', 'hydrogen wind', 'Offshore wind'],
    ['the micro sign for a mu', '5 \u00b5m', 'Layers of 5 \u03bcm'],
    ['a plain digit for a lowered one', 'co2', 'Storing CO₂ here'],
    ['a plain letter for one with a stroke', 'lodz', 'Tests in Łódź'],
    ['a word with an invisible hyphen', 'harbour', 'The har\u00adbour'],
    ['a word in parentheses', 'Pb(II)', 'Removal of Pb(II) here'],
  ])('finds %s', (_, query, text) => {
    expect(cutSnippet(text, query)).toBe(text);
  });

  it.each([
    ['a word that is missing', 'hydrogen'],
    ['the start of a longer word', 'batt'],
    ['a phrase in another order', '"recycling battery"'],
    ['a word that is only excluded', 'hydrogen NOT battery'],
  ])('gives null for %s', (_, query) => {
    expect(cutSnippet('Battery recycling', query)).toBeNull();
  });

  it('shows a telling word of the query, not the first small one', () => {
    const text = `State of the art. ${filler(200, 'a')} hydrogen ${filler(200, 'b')}`;
    expect(cutSnippet(text, 'storage of hydrogen')).toContain('hydrogen');
  });

  it('shows the match inside a long text, with what leads up to it and what follows', () => {
    const text = `${filler(200, 'a')} fuel cell ${filler(200, 'b')}`;
    const snippet = cutSnippet(text, '"fuel cells"');
    expect(snippet).toMatch(/^a\d+ .* a199 fuel cell b0 .* b\d+$/);
    expect(text).toContain(snippet);
    expect(snippet?.length).toBeLessThanOrEqual(SNIPPET_CHARS);
    expect(snippet?.length).toBeGreaterThan(SNIPPET_CHARS - 20);
    const lead = snippet?.indexOf('fuel') ?? 0;
    expect(lead).toBeGreaterThan(50);
    expect(lead).toBeLessThan(100);
  });

  it('starts at the start of a text that begins with the match', () => {
    const snippet = cutSnippet(`Battery ${filler(200)}`, 'battery');
    expect(snippet).toMatch(/^Battery w0 w1 /);
    expect(snippet?.length).toBeGreaterThan(SNIPPET_CHARS - 20);
  });

  it('ends at the end of a text that ends with the match, and is no shorter for it', () => {
    const snippet = cutSnippet(`${filler(200)} batteries.`, 'battery');
    expect(snippet).toMatch(/ w198 w199 batteries\.$/);
    expect(snippet?.length).toBeGreaterThan(SNIPPET_CHARS - 20);
  });

  it('shows the first of several matches', () => {
    const text = `${filler(100)} battery one ${filler(100)} battery two`;
    expect(cutSnippet(text, 'two OR battery')).toContain('battery one');
  });

  it('shows a match longer than the snippet from its start', () => {
    const phrase = filler(60, 'p');
    const snippet = cutSnippet(`${filler(50)} ${phrase} end`, `"${phrase}"`, 40);
    expect(snippet).toBe('p0 p1 p2 p3 p4 p5 p6 p7 p8 p9 p10 p11');
  });

  it('cuts a match longer than the snippet, and never inside a character', () => {
    const word = `battery${'𝐀'.repeat(5)}`;
    expect(cutSnippet(`${word} and more`, `"${word}"`, 12)).toBe('battery𝐀𝐀');
  });

  it('keeps characters of two units whole at both ends', () => {
    const text = `${'🔋🔋 '.repeat(80)}battery ${'🔋🔋 '.repeat(80)}`;
    for (let maxChars = 20; maxChars < 40; maxChars += 1) {
      const snippet = cutSnippet(text, 'battery', maxChars) ?? '';
      expect(snippet).toContain('battery');
      expect(snippet.length).toBeLessThanOrEqual(maxChars);
      expect(snippet.isWellFormed()).toBe(true);
    }
  });

  it('refuses a query without a word, as the search does', () => {
    expect(() => cutSnippet('Battery', '?!')).toThrow(
      expect.objectContaining({ data: { reason: 'empty_query' } }),
    );
  });
});

describe('cutAtWord', () => {
  it.each([
    ['one two three', 13, 'one two three'],
    ['one two three', 12, 'one two'],
    ['one two three', 7, 'one two'],
    ['one two three', 6, 'one'],
    ['  one\ntwo\tthree ', 8, 'one\ntwo'],
    ['one   two', 6, 'one'],
    ['extraordinary', 5, 'extra'],
    ['', 5, ''],
    [' \n ', 5, ''],
    ['ab🔋cd', 3, 'ab'],
    ['ab🔋cd', 4, 'ab🔋'],
  ])('cuts %j at %i to %j', (text, maxChars, cut) => {
    expect(cutAtWord(text, maxChars)).toBe(cut);
  });
});
