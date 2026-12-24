/**
 * @fileoverview The FTS5 expressions that a search over call or document text needs. Ranking by
 * `bm25` alone puts a record that is asked for by its own title below longer ones that repeat the
 * words, so a search also looks for the rows with exactly that title, and lists them first.
 * @module services/mirror/text-match
 */

import {
  parseQuery,
  type QueryNode,
  searchedTerms,
  toFtsQuery,
} from '@/services/text/fts-query.js';
import { nameKey } from '@/services/text/normalize.js';

/** A caller's query over an index with a column `title`. */
export interface TextMatch {
  /** Matches a text that holds any of the words or phrases searched for. */
  anyTerm: string;
  /** Matches what the query asks for, and every row that {@link titled} matches. */
  expression: string;
  /** Whether a title is the text of the query, ignoring case, accents, and punctuation. */
  isTitle(title: string): boolean;
  /** Matches rows whose title starts with the text of the query, so also those it is the title of. */
  titled: string;
}

/** An FTS5 phrase of the words in a text. In lower case none of them can be an operator. */
function toPhrase(text: string): string {
  return text
    .toLowerCase()
    .replace(/["“”„«»]/gu, ' ')
    .split(/[\s\p{Cc}]+/u)
    .filter((word) => /[\p{L}\p{N}]/u.test(word))
    .map((word) => toFtsQuery(word))
    .join(' + ');
}

/** Whether a query only lists what has to match, so that a title with its text has all of it. */
function isList(node: QueryNode): boolean {
  if (node.kind === 'term') return true;
  return (
    node.kind === 'all' &&
    node.excluded.length === 0 &&
    node.required.every((part) => part.kind === 'term')
  );
}

/** Reads a query. Throws `ValidationError`, reason `empty_query` or `query_too_long`, as `parseQuery` does. */
export function matchText(query: string): TextMatch {
  const node = parseQuery(query);
  const matching = toFtsQuery(query);
  const titled = `{title} : ^ ${toPhrase(query)}`;
  const key = nameKey(query);
  return {
    anyTerm: searchedTerms(node).map(toPhrase).join(' OR '),
    // `NOT`, `OR`, and parentheses can also be words of a title.
    expression: isList(node) ? matching : `(${matching}) OR (${titled})`,
    isTitle: (title) => nameKey(title) === key,
    titled,
  };
}
