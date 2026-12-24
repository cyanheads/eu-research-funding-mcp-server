/**
 * @fileoverview The error for a code or name that stands for nothing, and the accepted values that
 * come closest to it.
 * @module services/reference/suggestions
 */

import { type McpError, validationError } from '@cyanheads/mcp-ts-core/errors';
import { nameKey } from '@/services/text/normalize.js';

/** Most values that an error suggests. */
const MAX_SUGGESTIONS = 10;

/** Least share of letter pairs that a misspelled value has in common with the right one. */
const MIN_SIMILARITY = 0.6;

/** Shortest word that says something about a name. Leaves out `and`, `for`, `of`, and `the`. */
const MIN_WORD_LENGTH = 4;

/** An accepted value and the texts a caller can have meant it by. */
export interface Suggestion {
  /** Codes and names to compare with what was typed. */
  readonly texts: readonly string[];
  /** What to pass back. It is accepted as it stands. */
  readonly value: string;
}

/** The words of a text that say something, and its letter pairs, the space between words included. */
interface Features {
  pairs: ReadonlySet<string>;
  words: ReadonlySet<string>;
}

function featuresOf(text: string): Features {
  const key = nameKey(text);
  const pairs = Array.from({ length: Math.max(0, key.length - 1) }, (_, at) =>
    key.slice(at, at + 2),
  );
  const words = key.split(' ').filter((word) => word.length >= MIN_WORD_LENGTH);
  return { pairs: new Set(pairs), words: new Set(words) };
}

/** Share of the entries of two sets that are in both, from 0 to 1. */
function overlap(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  return a.size + b.size === 0 ? 0 : (2 * a.intersection(b).size) / (a.size + b.size);
}

/**
 * The accepted values closest to a text: first those that share a word with it, then those spelled
 * alike. When none is close, the `usual` ones.
 */
export function closestValues(
  text: string,
  suggestions: readonly Suggestion[],
  usual: readonly string[] = [],
): string[] {
  const typed = featuresOf(text);
  const scored = suggestions.map(({ texts, value }) => {
    const scores = texts.map((candidate) => {
      const { pairs, words } = featuresOf(candidate);
      const shared = overlap(typed.words, words);
      const similarity = overlap(typed.pairs, pairs);
      return shared > 0 ? 1 + shared + similarity : similarity;
    });
    return { score: Math.max(0, ...scores), value };
  });
  const closest = scored
    .filter(({ score }) => score >= MIN_SIMILARITY)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_SUGGESTIONS)
    .map(({ value }) => value);
  return closest.length > 0 ? closest : [...usual];
}

/**
 * `ValidationError`, reason `unknown_code`, for a value of `parameter`. The message has to name the
 * topic of `euresearch_list_reference` that lists the accepted values. What the caller typed stays
 * out of it.
 */
export function unknownCode(
  parameter: string,
  message: string,
  suggestions: readonly string[],
): McpError {
  const known =
    suggestions.length === 0 ? '' : ` Accepted values include: ${suggestions.join('; ')}.`;
  return validationError(
    `${message}${known}`,
    { parameter, reason: 'unknown_code', suggestions: [...suggestions] },
    { literals: suggestions },
  );
}
