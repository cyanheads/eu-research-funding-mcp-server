/**
 * @fileoverview Cuts short passages out of long texts. A passage is always a piece of the text as
 * published, with nothing added or changed.
 * @module services/text/snippet
 */

import { parseQuery, searchedTerms } from './fts-query.js';
import { searchForm } from './normalize.js';
import { porterStem } from './porter-stem.js';

/** Longest snippet, in characters. */
export const SNIPPET_CHARS = 300;

/** Share of a snippet that goes before the match, so the reader sees what leads up to it. */
const LEAD_SHARE = 0.3;

interface Span {
  end: number;
  start: number;
}

/** Position to end a cut at so that it does not split a surrogate pair. */
function wholeCharacterEnd(text: string, end: number): number {
  const code = text.charCodeAt(end - 1);
  return code >= 0xd800 && code <= 0xdbff ? end - 1 : end;
}

/** Last position up to `limit` that ends a word and is above `floor`, or a cut inside a longer word. */
function wordEnd(text: string, floor: number, limit: number): number {
  if (limit >= text.length) return text.length;
  for (let end = limit; end > floor; end -= 1) {
    if (/\s/u.test(text.charAt(end))) return end;
  }
  return wholeCharacterEnd(text, limit);
}

/** First position from `from` that starts a word, or `ceiling` when none comes before it. */
function wordStart(text: string, from: number, ceiling: number): number {
  if (from <= 0) return 0;
  for (let start = from; start < ceiling; start += 1) {
    if (/\s/u.test(text.charAt(start - 1))) return start;
  }
  return ceiling;
}

/**
 * The start of a text, at most `maxChars` characters, ending at a word. A first word longer than
 * that is cut. White space around the text is left out, and blank text gives an empty string.
 */
export function cutAtWord(text: string, maxChars: number): string {
  const trimmed = text.trim();
  return trimmed.slice(0, wordEnd(trimmed, 0, maxChars)).trimEnd();
}

/** A word as the full-text index holds it: folded by {@link searchForm}, lower case, stemmed. */
function indexForm(word: string): string {
  return porterStem(searchForm(word).toLowerCase());
}

function words(text: string): RegExpStringIterator<RegExpExecArray> {
  return text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}\p{Cf}]*/gu);
}

/** The first place where any term of the query matches, or null. */
function firstMatch(text: string, query: string): Span | null {
  const phrases = searchedTerms(parseQuery(query)).map((term) =>
    Array.from(words(term), ([word]) => indexForm(word)),
  );
  const stems: string[] = [];
  const spans: Span[] = [];
  for (const match of words(text)) {
    stems.push(indexForm(match[0]));
    spans.push({ start: match.index, end: match.index + match[0].length });
    for (const phrase of phrases) {
      const from = stems.length - phrase.length;
      const first = spans[from];
      if (first && phrase.every((stem, offset) => stem === stems[from + offset])) {
        return { start: first.start, end: match.index + match[0].length };
      }
    }
  }
  return null;
}

/**
 * The passage around the first match of a query, at most `maxChars` characters, starting and
 * ending at a word. Words match as they do in the full-text index: accents ignored, English endings
 * ignored, a phrase as consecutive words.
 *
 * Null when no term of the query is in the text, for example because the row matched on its title.
 * Throws as `parseQuery` does for a query that is empty or too long.
 */
export function cutSnippet(text: string, query: string, maxChars = SNIPPET_CHARS): string | null {
  const match = firstMatch(text, query);
  if (!match) return null;
  const lead = Math.floor(Math.max(0, maxChars - (match.end - match.start)) * LEAD_SHARE);
  const earliest = Math.min(match.start - lead, text.length - maxChars);
  const start = wordStart(text, earliest, match.start);
  return text.slice(start, wordEnd(text, match.start, start + maxChars)).trim();
}
