/**
 * @fileoverview Property tests for the query grammar and the passages around matches, against a real
 * full-text table.
 * @module tests/fuzz/text-search.fuzz.test
 */

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { productParams } from '@/services/openaire/openaire-params.js';
import { toFtsQuery, toNameFtsQuery } from '@/services/text/fts-query.js';
import {
  nameKey,
  organizationKey,
  organizationKeys,
  searchForm,
} from '@/services/text/normalize.js';
import { porterStem } from '@/services/text/porter-stem.js';
import { cutSnippet, SNIPPET_CHARS } from '@/services/text/snippet.js';
import { productQuery } from '../fixtures/openaire.js';
import { useFullText } from '../helpers/full-text.js';

const WORDS = ['ant', 'bee', 'cat', 'dog', 'elk'];
/** Every set of the five words, one text each. */
const TEXTS = Array.from({ length: 32 }, (_, bits) =>
  ['zero', ...WORDS.filter((_word, index) => bits & (1 << index))].join(' '),
);

const index = useFullText('doc_fts', TEXTS);

type Test = (text: string) => boolean;
interface Case {
  matches: Test;
  query: string;
}

/** Queries with what they mean, built side by side so that the meaning is not read off the parser. */
const { query: queries } = fc.letrec<{ all: Case; atom: Case; query: Case }>((tie) => ({
  atom: fc.oneof(
    { maxDepth: 3, withCrossShrink: true },
    fc.constantFrom(...WORDS).map((word) => ({
      query: word,
      matches: (text: string) => text.split(' ').includes(word),
    })),
    tie('query').map(({ matches, query }) => ({ matches, query: `(${query})` })),
  ),
  all: fc
    .record({
      glue: fc.constantFrom(' ', ' AND ', '  '),
      not: fc.constantFrom(' NOT ', ' AND NOT '),
      required: fc.array(tie('atom'), { minLength: 1, maxLength: 2 }),
      excluded: fc.array(tie('atom'), { maxLength: 2 }),
    })
    .map(({ excluded, glue, not, required }) => ({
      query: [required.map((it) => it.query).join(glue), ...excluded.map((it) => it.query)].join(
        not,
      ),
      matches: (text: string) =>
        required.every((it) => it.matches(text)) && !excluded.some((it) => it.matches(text)),
    })),
  query: fc.array(tie('all'), { minLength: 1, maxLength: 2 }).map((options) => ({
    query: options.map((it) => it.query).join(' OR '),
    matches: (text: string) => options.some((it) => it.matches(text)),
  })),
}));

const isInLimits = ({ query }: Case) =>
  query.length <= 500 && (query.match(/[a-z]+/g)?.length ?? 0) <= 32;

/**
 * Whether a text matches a search in OpenAIRE's syntax. Reads it strictly, and throws for what its
 * parser refuses: a missing half, or alternatives beside other words outside parentheses.
 */
function openAireMatches(search: string, text: string): boolean {
  const tokens = search.match(/"[^"]*"|[()]|[^\s()"]+/g) ?? [];
  const next = () => tokens.shift() ?? 'END';
  const atom = (): boolean => {
    const token = next();
    if (/^(?:END|OR|NOT|AND|\))$/.test(token)) throw new Error(`Unexpected ${token}: ${search}`);
    if (token !== '(') return text.split(' ').includes(token.replaceAll('"', ''));
    const value = expression();
    if (next() !== ')') throw new Error(`A parenthesis stays open: ${search}`);
    return value;
  };
  const expression = (): boolean => {
    let value = atom();
    if (tokens[0] === 'OR') {
      while (tokens[0] === 'OR') {
        next();
        value = atom() || value;
      }
    } else {
      while (tokens[0] !== undefined && !/^(?:OR|NOT|\))$/.test(tokens[0])) value = atom() && value;
      if (tokens[0] === 'NOT') {
        next();
        value = !atom() && value;
      }
    }
    return value;
  };
  const value = expression();
  if (tokens.length > 0) throw new Error(`Left over ${tokens.join(' ')}: ${search}`);
  return value;
}

describe('a query', () => {
  it('finds the rows that its words, OR, NOT, and groups mean', async () => {
    await fc.assert(
      fc.property(queries.filter(isInLimits), ({ matches, query }) => {
        expect(index.find(toFtsQuery(query))).toEqual(TEXTS.filter(matches));
      }),
      { numRuns: 1500 },
    );
  });

  it('means the same in the syntax of OpenAIRE', async () => {
    await fc.assert(
      fc.property(queries.filter(isInLimits), ({ matches, query }) => {
        const { search = '' } = productParams(productQuery({ query }));
        expect(TEXTS.filter((text) => openAireMatches(search, text))).toEqual(
          TEXTS.filter(matches),
        );
      }),
      { numRuns: 1500 },
    );
  });

  it('runs whatever is typed, or is refused with a reason', async () => {
    const typed = fc.oneof(
      fc.string({ unit: 'binary', maxLength: 60 }),
      fc
        .array(
          fc.constantFrom(
            ...['ant', 'bee', '"', '“', '”', '(', ')', 'OR', 'NOT', 'AND', 'NEAR(', 'title:', '*'],
            ...['^', '-', '+', '{title}', ':', ',', "'", '\\', ' ', '\u0000', '\u0301', '\ud83d'],
          ),
          { maxLength: 25 },
        )
        .map((parts) => parts.join('')),
    );
    await fc.assert(
      fc.property(typed, (text) => {
        for (const build of [toFtsQuery, toNameFtsQuery]) {
          let expression: string;
          try {
            expression = build(text);
          } catch (error) {
            expect(error).toMatchObject({
              data: { reason: expect.stringMatching(/^(?:empty_query|query_too_long)$/) },
            });
            continue;
          }
          expect(() => index.find(expression)).not.toThrow();
        }
      }),
      { numRuns: 2000 },
    );
  });
});

/** Letters of the languages of the source texts, in both Unicode forms. */
const word = fc
  .array(fc.constantFrom(...'aabcdeeeghiiilmnnoprrssstttuvyzäéöüßøłñç'), {
    minLength: 1,
    maxLength: 12,
  })
  .map((letters) => letters.join(''));
const ending = fc.constantFrom('', 's', 'es', 'ed', 'ing', 'ies', 'ation', 'ness', 'ability', 'ly');
const token = fc.tuple(word, ending).map((parts) => parts.join(''));

describe('the stemmer', () => {
  it('gives every word the form that the index holds', async () => {
    await fc.assert(
      fc.property(token, (text) => {
        const folded = searchForm(text).toLowerCase();
        expect(porterStem(folded)).toBe(index.indexed(text)[0]);
      }),
      { numRuns: 1500 },
    );
  });
});

describe('a snippet', () => {
  it('is a piece of the text, not too long, for every text that the search finds', async () => {
    const separator = fc.constantFrom(' ', ' ', ', ', '-', '\n', ' (', ' 🔋 ');
    const long = fc
      .array(fc.tuple(token, separator), { minLength: 1, maxLength: 90 })
      .map((parts) => parts.flat().join(''));
    await fc.assert(
      fc.property(long, fc.nat(), fc.constantFrom('NFC', 'NFD'), (text, position, form) => {
        const words = text.match(/\p{L}+/gu) ?? [];
        const query = (words[position % words.length] ?? '').toUpperCase().normalize(form);
        index.load([text]);
        if (index.find(toFtsQuery(query)).length === 0) return;
        const snippet = cutSnippet(text, query) ?? '';
        expect(snippet).not.toBe('');
        expect(text).toContain(snippet);
        expect(snippet.length).toBeLessThanOrEqual(SNIPPET_CHARS);
        expect(snippet.isWellFormed()).toBe(true);
        expect(index.indexed(snippet)).toContain(index.indexed(query)[0]);
      }),
      { numRuns: 500 },
    );
    index.load(TEXTS);
  });
});

describe('a name', () => {
  it('has one key in either Unicode form and letter case, and that key is stable', async () => {
    await fc.assert(
      fc.property(fc.array(word, { minLength: 1, maxLength: 5 }), (words) => {
        const name = words.join(' ').replaceAll('ß', 'ss');
        for (const keyOf of [nameKey, organizationKey]) {
          const key = keyOf(name);
          expect(keyOf(name.normalize('NFD'))).toBe(key);
          expect(keyOf(` ${name.toUpperCase().replaceAll(' ', ' - ')}. `)).toBe(key);
          expect(keyOf(key)).toBe(key);
        }
        expect(organizationKeys(name)[0]).toBe(organizationKey(name));
      }),
    );
  });
});
