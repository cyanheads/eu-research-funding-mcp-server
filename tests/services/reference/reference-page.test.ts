/**
 * @fileoverview Tests for filtering and paging a reference list.
 * @module tests/services/reference/reference-page.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import { pageOfEntries } from '@/services/reference/reference-page.js';
import type { ReferenceEntry } from '@/services/reference/types.js';

const ENTRIES = [
  ['HORIZON.2.1', 'Health'],
  ['HORIZON.2.10', 'Culture, Creativity and Inclusive Society'],
  ['H2020-EU.3.3.', 'Secure, clean and efficient energy'],
  ['FP4-ÉNERGIE 1C', "Économies d'énergie"],
  ['/23/53', 'chemical sciences'],
  ['CSA-SA(POC)', 'Proof of concept [a+b]*'],
].map(
  ([code = '', label = '']): ReferenceEntry => ({
    code,
    label,
    count: 1,
    meaning: 'health',
    parent: 'HORIZON',
  }),
);
const CODES = ENTRIES.map(({ code }) => code);

function codes(filter: string | null, limit = 50, offset = 0): string[] {
  const { entries, total } = pageOfEntries(ENTRIES, { filter, limit, offset });
  if (offset === 0 && limit === 50) expect(total).toBe(entries.length);
  return entries.map(({ code }) => code);
}

describe('a filter', () => {
  it.each([
    ['a code', 'HORIZON.2.10', ['HORIZON.2.10']],
    ['the start of codes', 'horizon.2.1', ['HORIZON.2.1', 'HORIZON.2.10']],
    ['a code with its final dot', 'h2020-eu.3.3.', ['H2020-EU.3.3.']],
    ['a code typed with an en dash', 'H2020–EU', ['H2020-EU.3.3.']],
    ['a code with slashes', '/23', ['/23/53']],
    ['a part of a word in a label', 'cultur', ['HORIZON.2.10']],
    ['two words in any order', 'society CULTURE', ['HORIZON.2.10']],
    ['one word in the code and one in the label', 'horizon health', ['HORIZON.2.1']],
    ['two words that no row has both of', 'health culture', []],
    ['a word with its accents', 'énergie', ['FP4-ÉNERGIE 1C']],
    ['a word without them', 'economies', ['FP4-ÉNERGIE 1C']],
    ['a word with accents as separate marks', 'économies'.normalize('NFD'), ['FP4-ÉNERGIE 1C']],
    ['a word with a curly apostrophe', 'd’énergie', ['FP4-ÉNERGIE 1C']],
    ['words in curly quotes', '“clean and efficient”', ['H2020-EU.3.3.']],
    ['the characters of a regular expression', 'SA(POC)', ['CSA-SA(POC)']],
    ['those characters in a label', '[a+b]*', ['CSA-SA(POC)']],
    ['a pattern, which is no pattern here', 'H.*N', []],
    ['another pattern', '^HORIZON$', []],
    ['a word that only a meaning or a parent has', 'health sciences', []],
  ])('finds %s', (_, filter, found) => {
    expect(codes(filter)).toEqual(found);
  });

  it.each([null, '', '  '])('passes all when null or blank: %j', (filter) => {
    expect(codes(filter)).toEqual(CODES);
  });

  it.each(['.*', '“”', '( - )', '???', '---', '&'])(
    'throws empty_query when non-blank without a letter or digit: %j',
    (filter) => {
      expect(() => pageOfEntries(ENTRIES, { filter, limit: 50, offset: 0 })).toThrow(
        expect.objectContaining({
          code: JsonRpcErrorCode.ValidationError,
          data: { reason: 'empty_query' },
        }),
      );
    },
  );

  it('leaves out a word without one beside others', () => {
    expect(codes('culture & society')).toEqual(['HORIZON.2.10']);
    expect(codes('??? culture')).toEqual(['HORIZON.2.10']);
  });
});

describe('a page', () => {
  it.each([
    [2, 0, CODES.slice(0, 2)],
    [2, 2, CODES.slice(2, 4)],
    [2, 4, CODES.slice(4)],
    [4, 4, CODES.slice(4)],
    [200, 5, CODES.slice(5)],
    [2, 6, []],
    [2, 5000, []],
  ])('of %i from %i on', (limit, offset, expected) => {
    expect(codes(null, limit, offset)).toEqual(expected);
    expect(pageOfEntries(ENTRIES, { filter: null, limit, offset }).total).toBe(6);
  });

  it('counts the rows that pass the filter, not those it shows', () => {
    const page = pageOfEntries(ENTRIES, { filter: 'horizon', limit: 1, offset: 1 });
    expect(page).toEqual({ entries: [ENTRIES[1]], total: 2 });
  });
});
