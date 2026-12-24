/**
 * @fileoverview Turns a caller's query into an FTS5 expression. Words are all required, `"..."` is
 * a phrase, `OR` in capitals separates alternatives, `NOT` in capitals excludes what follows it, and
 * parentheses group. Every term reaches FTS5 as a quoted string, so none of its other syntax can be
 * used.
 * @module services/text/fts-query
 */

import { validationError } from '@cyanheads/mcp-ts-core/errors';
import { cityWords } from './city-names.js';
import { organizationKeys, searchForm, straightenQuotes, withoutDigraphs } from './normalize.js';

/** Longest query, in characters. */
const MAX_QUERY_CHARS = 500;

/** Most terms in a query. A phrase is one term. */
export const MAX_QUERY_TERMS = 32;

/** A query as read. A term is a word or the text of a phrase, in the caller's spelling. */
export type QueryNode =
  | { kind: 'term'; text: string }
  /** `required` is never empty, since FTS5 cannot search for the absence of a word alone. */
  | { excluded: QueryNode[]; kind: 'all'; required: QueryNode[] }
  | { kind: 'any'; options: QueryNode[] };

/** What a parenthesis holds that only excludes, as in `battery (NOT recycling)`. */
interface Exclusion {
  excluded: QueryNode[];
  kind: 'none';
}

type Token = { kind: 'close' | 'not' | 'open' | 'or' } | { kind: 'term'; text: string };

/** A token as typed. A small word is only a term when the query has no other. */
type TypedToken = Token | { kind: 'small'; text: string };

/**
 * English words that say nothing of a subject, so that a text on it often lacks them. With a capital
 * they count too, as at the start of a sentence, but not `A`, a type, and `As`, `At`, and `In`, which
 * are elements. `or` and `not` are not among them, since a query with one asks for something else
 * than its other words.
 */
const SMALL_WORDS: ReadonlySet<string> = new Set(
  'a an and as at by for from in into of on the to with An And By For From Into Of On The To With'.split(
    ' ',
  ),
);

const SEARCHABLE = /[\p{L}\p{N}]/u;

/** What a message calls the text, so that a caller with several inputs knows which one to change. */
type Subject = 'call' | 'The name' | 'The query';

function emptyQuery(subject: Subject): Error {
  return validationError(`${subject} has no letters or digits.`, { reason: 'empty_query' });
}

function assertLength(text: string, subject: Subject): void {
  if (text.length > MAX_QUERY_CHARS) {
    throw validationError(
      `${subject} has ${text.length} characters. The limit is ${MAX_QUERY_CHARS}.`,
      { reason: 'query_too_long' },
    );
  }
}

function assertTermCount(count: number, subject: Subject): void {
  if (count > MAX_QUERY_TERMS) {
    throw validationError(`${subject} has ${count} terms. The limit is ${MAX_QUERY_TERMS}.`, {
      reason: 'query_too_long',
    });
  }
}

/**
 * Splits a word from the parentheses around it. Those that belong to it stay, as in `Pb(II)`. The
 * one after an operator opens a group, as in `NOT(a OR b)`.
 */
function tokensOfWord(word: string): TypedToken[] {
  const opening = /^\(*/.exec(word)?.[0].length ?? 0;
  let text = word.slice(opening);
  const tokens: TypedToken[] = Array.from({ length: opening }, () => ({ kind: 'open' }));
  const operator = /^(?:AND|OR|NOT)(?=\()/.exec(text)?.[0];
  if (operator) {
    return [...tokens, ...tokensOfWord(operator), ...tokensOfWord(text.slice(operator.length))];
  }
  let closing = 0;
  while (text.endsWith(')') && text.split(')').length > text.split('(').length) {
    text = text.slice(0, -1);
    closing += 1;
  }
  if (text === 'OR') tokens.push({ kind: 'or' });
  else if (text === 'NOT') tokens.push({ kind: 'not' });
  else if (SMALL_WORDS.has(text)) tokens.push({ kind: 'small', text });
  else if (text !== 'AND' && SEARCHABLE.test(text)) tokens.push({ kind: 'term', text });
  for (let index = 0; index < closing; index += 1) tokens.push({ kind: 'close' });
  return tokens;
}

/** The tokens of a text. Small words outside quotes are left out, unless it has no other word. */
function tokenize(text: string): Token[] {
  const typed: TypedToken[] = [];
  for (const [token, phrase] of text.matchAll(/"([^"]*)"|[^\s"]+/gu)) {
    if (phrase === undefined) typed.push(...tokensOfWord(token));
    else if (SEARCHABLE.test(phrase)) typed.push({ kind: 'term', text: phrase });
  }
  const hasTerm = typed.some(({ kind }) => kind === 'term');
  return typed.flatMap((token): Token[] => {
    if (token.kind !== 'small') return [token];
    return hasTerm ? [] : [{ kind: 'term', text: token.text }];
  });
}

/** Reads alternatives up to the end or to the parenthesis that closes them. Null when nothing is in them. */
function readAny(
  tokens: Iterator<Token, undefined>,
  nested: boolean,
  subject: Subject,
): QueryNode | Exclusion | null {
  const options: QueryNode[] = [];
  let required: QueryNode[] = [];
  let excluded: QueryNode[] = [];
  let negated = false;

  const endAlternative = () => {
    const [first] = required;
    if (!first && excluded.length > 0) {
      throw validationError(`${subject} only excludes words. It needs at least one word to find.`, {
        reason: 'empty_query',
      });
    }
    if (first) {
      const alone = required.length === 1 && excluded.length === 0;
      options.push(alone ? first : { kind: 'all', required, excluded });
    }
    required = [];
    excluded = [];
    negated = false;
  };

  for (let next = tokens.next(); !next.done; next = tokens.next()) {
    const token = next.value;
    if (token.kind === 'not') negated = true;
    else if (token.kind === 'or') endAlternative();
    else if (token.kind === 'close') {
      if (nested) break;
    } else {
      const node = token.kind === 'term' ? token : readAny(tokens, true, subject);
      if (node?.kind === 'none') {
        // Excluding a group that only excludes asks for what it excludes.
        if (negated) required.push({ kind: 'any', options: node.excluded });
        else excluded.push(...node.excluded);
      } else if (node) (negated ? excluded : required).push(node);
      negated = false;
    }
  }
  if (nested && options.length === 0 && required.length === 0 && excluded.length > 0) {
    return { kind: 'none', excluded };
  }
  endAlternative();
  return options.length > 1 ? { kind: 'any', options } : (options[0] ?? null);
}

/**
 * Reads a query. `OR` binds loosest: `battery recycling OR reuse` is both of the first two words, or
 * the third, and `battery (recycling OR reuse)` is the first with either of the others. `NOT`
 * excludes the word, phrase, or group after it.
 *
 * An operator or a parenthesis without its other half is ignored, and so is `AND`, since words are
 * already all required. A quotation mark without a partner is ignored. Terms without a letter or
 * digit are dropped.
 *
 * Throws `ValidationError` with reason `empty_query` when no term is left or an alternative only
 * excludes, or `query_too_long` above {@link MAX_QUERY_CHARS} or {@link MAX_QUERY_TERMS}.
 */
export function parseQuery(query: string, subject: Subject = 'The query'): QueryNode {
  // SQLite reads an expression up to the first NUL, so control characters count as spaces.
  const text = straightenQuotes(query.normalize('NFC'))
    .replace(/\p{Cc}/gu, ' ')
    .trim();
  assertLength(text, subject);
  const tokens = tokenize(text);
  assertTermCount(tokens.filter((token) => token.kind === 'term').length, subject);
  const node = readAny(tokens.values(), false, subject);
  if (!node || node.kind === 'none') throw emptyQuery(subject);
  return node;
}

/** The terms that make a text match, in the order given. Excluded ones are left out. */
export function searchedTerms(node: QueryNode): string[] {
  if (node.kind === 'term') return [node.text];
  return (node.kind === 'all' ? node.required : node.options).flatMap(searchedTerms);
}

function quote(term: string): string {
  return `"${searchForm(term).replaceAll('"', '""')}"`;
}

function join(nodes: readonly QueryNode[], operator: 'AND' | 'OR'): string {
  const parts = nodes.map((node) =>
    node.kind === 'term' ? quote(node.text) : `(${toExpression(node)})`,
  );
  return parts.join(` ${operator} `);
}

function toExpression(node: QueryNode): string {
  if (node.kind === 'term') return quote(node.text);
  if (node.kind === 'any') return join(node.options, 'OR');
  const required = join(node.required, 'AND');
  return node.excluded.length === 0 ? required : `(${required}) NOT (${join(node.excluded, 'OR')})`;
}

/**
 * The FTS5 expression for a query over project, document, or call text, whose indexes hold the
 * {@link searchForm} of the texts. A word with a dash or an
 * apostrophe inside it matches as a phrase, so `lithium-ion` finds `lithium ion`. Bind the result as
 * a parameter of `MATCH`; to search some columns only, wrap it as `{title keywords} : (<result>)`.
 * An excluded term is then excluded from those columns only.
 *
 * Throws as {@link parseQuery} does.
 */
export function toFtsQuery(query: string, subject?: Subject): string {
  return toExpression(parseQuery(query, subject));
}

/**
 * The `org_fts` expression for words of an organization name: every word is required, in any order,
 * under one of the spellings of `organizationKeys`, or with `ae oe ue aa` as `a o u a`, since a name
 * typed as `Universitaet` can be stored as `UNIVERSITAT`. The name of a city also stands for its
 * names in other languages, so `LMU Munich` finds what has `LMU` and `MUENCHEN`. Quotes and operators have no meaning in a
 * name, and `and` is not required beside other words, since a name can hold `et` or `und` there.
 *
 * Throws `ValidationError` with reason `empty_query` or `query_too_long`, under the same limits as
 * {@link parseQuery}.
 */
export function toNameFtsQuery(name: string): string {
  const text = name.trim();
  assertLength(text, 'The name');
  const variants = organizationKeys(text);
  const contracted = variants.slice(0, 1).map(withoutDigraphs);
  const spellings = [...new Set([...variants, ...contracted])].map((key) => key.split(' '));
  const [words] = spellings;
  if (!words) throw emptyQuery('The name');
  assertTermCount(words.length, 'The name');
  const options = spellings.map((terms): QueryNode => {
    const telling = terms.filter((term) => term !== 'and');
    const required = telling.length > 0 ? telling : terms;
    return {
      kind: 'all',
      required: required.map((term) => ({
        kind: 'any',
        options: cityWords(term).map((text) => ({ kind: 'term', text })),
      })),
      excluded: [],
    };
  });
  return toExpression({ kind: 'any', options });
}
