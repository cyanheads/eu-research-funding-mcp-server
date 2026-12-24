/**
 * @fileoverview Tests for the query grammar. Each query runs on a real full-text table, and the rows
 * it finds are what counts, whatever the expression looks like.
 * @module tests/services/text/fts-query.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import {
  parseQuery,
  searchedTerms,
  toFtsQuery,
  toNameFtsQuery,
} from '@/services/text/fts-query.js';
import { useFullText } from '../../helpers/full-text.js';

const RECYCLING = 'Battery recycling in a small plant';
const REUSE = 'Reuse of old batteries';
const BUSES = 'Hydrogen buses with fuel cells';
const WIND = 'Wind power or hydrogen, not both';
const LITHIUM = 'Lithium-ion cell chemistry';
const LEAD = 'Removal of Pb(II) from water';
const EARTHQUAKE = 'Rebuilding L’Aquila after the earthquake';
const CAFE = 'Café culture in Zürich';
const STREET = 'Trees along the Lange Straße';
const SANDWICH = 'Shelf life of smørrebrød';
const GREEK = 'Ανακύκλωση μπαταριών λιθίου';
const RUSSIAN = 'Российский аккумулятор';

const TEXTS = [
  RECYCLING,
  REUSE,
  BUSES,
  WIND,
  LITHIUM,
  LEAD,
  EARTHQUAKE,
  CAFE,
  STREET,
  SANDWICH,
  GREEK,
  RUSSIAN,
];

const texts = useFullText('doc_fts', TEXTS);

const found = (query: string) => texts.find(toFtsQuery(query));

function refusal(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('The query was accepted.');
}

describe('toFtsQuery', () => {
  it.each([
    ['requires every word, in any order', 'recycling battery', [RECYCLING]],
    ['finds other English forms of a word', 'batteries', [RECYCLING, REUSE]],
    ['finds nothing when one word is missing', 'battery hydrogen', []],
    ['matches a phrase as consecutive words', '"battery recycling"', [RECYCLING]],
    ['matches a phrase in its order only', '"recycling battery"', []],
    ['reads OR as alternatives', 'recycling OR hydrogen', [RECYCLING, BUSES, WIND]],
    ['binds OR looser than words', 'battery recycling OR fuel cells', [RECYCLING, BUSES]],
    ['groups with parentheses', 'battery (recycling OR hydrogen)', [RECYCLING]],
    ['excludes a word after NOT', 'battery NOT recycling', [REUSE]],
    ['excludes a phrase after NOT', 'hydrogen NOT "fuel cells"', [WIND]],
    ['excludes a group after NOT', 'hydrogen NOT (fuel OR wind)', []],
    ['excludes several terms', 'hydrogen NOT diesel NOT fuel', [WIND]],
    ['excludes from a group', '(battery OR hydrogen) NOT (recycling OR wind)', [REUSE, BUSES]],
    [
      'reads groups inside groups',
      '((battery AND (recycling OR reuse)) NOT plant) OR "lithium ion"',
      [REUSE, LITHIUM],
    ],
    ['applies NOT to one alternative only', 'battery NOT recycling OR wind', [REUSE, WIND]],
    ['ignores a capital AND', 'battery AND recycling', [RECYCLING]],
  ])('%s: %s', (_, query, rows) => {
    expect(found(query)).toEqual(rows);
  });

  it.each([
    ['or', 'wind or hydrogen', [WIND]],
    ['or', 'battery or hydrogen', []],
    ['not', 'hydrogen not both', [WIND]],
    ['Or', 'Wind Or Hydrogen', [WIND]],
  ])('reads %s in lower case as a word: %s', (_, query, rows) => {
    expect(found(query)).toEqual(rows);
  });

  it.each([
    ['between words', 'recycling of batteries', [RECYCLING]],
    ['in front of the first word', 'the recycling plant', [RECYCLING]],
    ['that starts a sentence', 'The recycling plant', [RECYCLING]],
    ['written as in a title', 'Recycling Of Batteries', [RECYCLING]],
    ['in an alternative', 'recycling of batteries OR reuse of the batteries', [RECYCLING, REUSE]],
    ['alone in a group', 'battery (recycling OR of)', [RECYCLING]],
    ['after NOT, which goes on to the next word', 'battery NOT in plant', [REUSE]],
  ])('does not search for a small word %s: %s', (_, query, rows) => {
    expect(found(query)).toEqual(rows);
  });

  it('searches for a small word in quotes, in capitals, or without any other', () => {
    expect(found('"recycling of batteries"')).toEqual([]);
    expect(found('battery "of"')).toEqual([REUSE]);
    expect(found('battery OF')).toEqual([REUSE]);
    expect(found('of')).toEqual(TEXTS.filter((text) => /\bof\b/.test(text)));
  });

  it.each(['A', 'As', 'At', 'In'])('searches for %s, which can be a type or an element', (word) => {
    expect(searchedTerms(parseQuery(`${word} battery`))).toEqual([word, 'battery']);
  });

  it('reads a quoted operator as a word', () => {
    expect(found('"OR" hydrogen')).toEqual([WIND]);
    expect(found('"NOT" hydrogen')).toEqual([WIND]);
  });

  it.each([
    'battery recycling (',
    '(battery recycling',
    'battery) recycling',
    '((battery) recycling',
    ')battery( )recycling(',
    'battery recycling OR',
    'OR battery recycling',
    'battery OR OR recycling plant',
    'battery recycling NOT',
    'battery recycling NOT OR',
    'AND battery AND AND recycling AND',
    'battery () recycling',
    'battery recycling NOT ()',
    'battery "" recycling',
    'battery - recycling',
    'battery & recycling!',
    '"battery recycling',
    'battery recycling"',
  ])('ignores what has no other half and signs alone: %s', (query) => {
    expect(found(query)).toContain(RECYCLING);
    expect(found(query)).not.toContain(BUSES);
  });

  it.each([
    ['Pb(II)', [LEAD]],
    ['(Pb(II) OR lithium) water', [LEAD]],
    ['(wind OR Pb(II))', [WIND, LEAD]],
    ['Pb(II))', [LEAD]],
    ['((Pb(II)', [LEAD]],
  ])('keeps a parenthesis inside a word with the word: %s', (query, rows) => {
    expect(found(query)).toEqual(rows);
  });

  it.each([
    ['battery NOT(recycling OR plant)', [REUSE]],
    ['battery AND(recycling OR reuse)', [RECYCLING, REUSE]],
    ['wind OR(battery recycling)', [RECYCLING, WIND]],
    ['(battery NOT(recycling))', [REUSE]],
  ])('reads an operator that touches the group after it: %s', (query, rows) => {
    expect(found(query)).toEqual(rows);
  });

  it.each([
    ['battery (NOT recycling)', [REUSE]],
    ['battery AND (NOT (recycling OR plant))', [REUSE]],
    ['((NOT recycling)) battery', [REUSE]],
    ['wind OR (battery (NOT recycling))', [REUSE, WIND]],
    ['battery NOT (NOT recycling)', [RECYCLING]],
  ])('excludes what a group beside a word only excludes: %s', (query, rows) => {
    expect(found(query)).toEqual(rows);
  });

  it.each([
    ['a column filter', 'title:battery', []],
    ['a column filter in braces', '{title body}: battery', []],
    ['a negative column filter', '- title : battery', []],
    ['NEAR', 'NEAR(battery plant)', []],
    ['NEAR with a distance', 'NEAR("battery" "plant", 5)', []],
    ['a prefix', 'batter*', []],
    ['the start of a column', '^battery', [RECYCLING, REUSE]],
    ['a minus sign', 'hydrogen -fuel', [BUSES]],
    ['a plus sign', 'battery + recycling', [RECYCLING]],
    ['a quotation mark inside a word', 'bat"tery', []],
    ['a second statement', "battery'; DROP TABLE doc_fts; --", []],
  ])('gives no meaning to %s', (_, query, rows) => {
    expect(found(query)).toEqual(rows);
  });

  it.each([
    ['curly', '“battery recycling”', '“recycling battery”'],
    ['German', '„battery recycling“', '„recycling battery“'],
    ['angled', '«battery recycling»', '«recycling battery»'],
    ['reversed angled', '»battery recycling«', '»recycling battery«'],
    ['mixed', '“battery recycling"', '"recycling battery”'],
  ])('reads %s quotation marks as a phrase', (_, inOrder, reversed) => {
    expect(found(inOrder)).toEqual([RECYCLING]);
    expect(found(reversed)).toEqual([]);
  });

  it.each(["L'Aquila", 'L’Aquila', 'L‘Aquila', "l'aquila", 'Aquila’s'])(
    'finds a name with an apostrophe typed as %s',
    (query) => {
      expect(found(query)).toEqual(query === 'Aquila’s' ? [] : [EARTHQUAKE]);
    },
  );

  it.each(['lithium-ion', 'lithium\u2010ion', 'lithium–ion', 'lithium—ion', '"lithium ion"'])(
    'finds words joined by a dash as %s, and only next to each other',
    (query) => {
      expect(found(query)).toEqual([LITHIUM]);
      expect(found(query.replace(/lithium(.)ion/u, 'chemistry$1ion'))).toEqual([]);
    },
  );

  it.each([
    ['Zürich', CAFE],
    ['zurich', CAFE],
    ['ZÜRICH CAFÉ', CAFE],
    ['cafe', CAFE],
    ['Straße', STREET],
    ['straße', STREET],
    ['smørrebrød', SANDWICH],
    ['SMØRREBRØD', SANDWICH],
    ['Ανακύκλωση', GREEK],
    ['ανακύκλωση', GREEK],
    ['ΑΝΑΚΎΚΛΩΣΗ', GREEK],
    ['Российский', RUSSIAN],
    ['РОССИЙСКИЙ', RUSSIAN],
  ])('finds %s with its accents as one character or as separate marks', (query, text) => {
    expect(found(query.normalize('NFC'))).toEqual([text]);
    expect(found(query.normalize('NFD'))).toEqual([text]);
  });

  it.each([
    ['a line break', 'battery\nrecycling'],
    ['a tab', 'battery\trecycling'],
    ['a no-break space', 'battery\u00a0recycling'],
    ['a zero character', 'battery\u0000recycling'],
    ['a zero character in a phrase', '"battery\u0000recycling"'],
  ])('reads %s as a space', (_, query) => {
    expect(found(query)).toEqual([RECYCLING]);
  });

  it.each([
    '',
    '   ',
    '?!',
    '…',
    '""',
    '( )',
    '" "',
    '– — -',
    'OR',
    'AND NOT',
    '“”',
    '*',
    '\u0000',
  ])('refuses %j, which has no word', (query) => {
    expect(refusal(() => toFtsQuery(query))).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'empty_query' },
      message: 'The query has no letters or digits.',
    });
  });

  it.each(['NOT battery', 'NOT (battery OR wind)', 'hydrogen OR NOT battery', '(NOT "fuel cell")'])(
    'refuses %s, which only excludes',
    (query) => {
      expect(refusal(() => toFtsQuery(query))).toMatchObject({
        data: { reason: 'empty_query' },
        message: 'The query only excludes words. It needs at least one word to find.',
      });
    },
  );

  it('takes 500 characters and refuses 501, without counting white space around them', () => {
    const longest = `battery ${'x'.repeat(492)}`;
    expect(longest).toHaveLength(500);
    expect(found(`  ${longest}\n`)).toEqual([]);
    expect(refusal(() => toFtsQuery(`${longest}x`))).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'query_too_long' },
      message: 'The query has 501 characters. The limit is 500.',
    });
  });

  it('takes 32 terms and refuses 33, counting a phrase once and operators not at all', () => {
    const words = Array.from({ length: 30 }, () => 'battery').join(' ');
    expect(found(`${words} AND "battery recycling in a small plant" NOT hydrogen`)).toEqual([
      RECYCLING,
    ]);
    const many = Array.from({ length: 33 }, (_, index) => `w${index}`).join(' OR ');
    expect(refusal(() => toFtsQuery(many))).toMatchObject({
      data: { reason: 'query_too_long' },
      message: 'The query has 33 terms. The limit is 32.',
    });
  });

  it('runs a query with the deepest groups that 500 characters hold', () => {
    const nested = Array.from({ length: 31 }).reduce<string>(
      (inner, _, index) => `(${inner} ${index % 2 ? 'OR' : ''} battery)`,
      'wind',
    );
    expect(found(nested)).toEqual([RECYCLING, REUSE]);
    expect(found(`${'('.repeat(240)}battery${')'.repeat(240)}`)).toEqual([RECYCLING, REUSE]);
  });
});

describe('toFtsQuery over letters and digits with a plain spelling', () => {
  const CAPTURE = 'Storing CO₂ below Łódź';
  const HARBOUR = 'Eﬃcient harbour lights in København';
  const plain = useFullText('doc_fts', [CAPTURE, HARBOUR]);

  it.each([
    ['CO2', CAPTURE],
    ['co₂', CAPTURE],
    ['Lodz', CAPTURE],
    ['ŁÓDŹ', CAPTURE],
    ['"below Lodz"', CAPTURE],
    ['Kobenhavn', HARBOUR],
    ['københavn', HARBOUR],
    ['efficient', HARBOUR],
    ['har\u00adbour', HARBOUR],
  ])('finds the text for %j', (query, text) => {
    expect(plain.find(toFtsQuery(query))).toEqual([text]);
  });
});

describe('searchedTerms', () => {
  it('lists what a text can match on, in order, without excluded terms', () => {
    const query = 'battery (recycling OR "old cells") NOT (plant OR lead) OR wind';
    expect(searchedTerms(parseQuery(query))).toEqual(['battery', 'recycling', 'old cells', 'wind']);
  });
});

describe('toNameFtsQuery', () => {
  const NAMES = [
    'KØGEBÆK UNIVERSITET',
    'KOGEBAEK UNIVERSITET',
    'KOEGEBAEK UNIVERSITET',
    'POLITECHNIKA ŁĄKOWA',
    'POLITECHNIKA LAKOWA',
    'TECHNISCHE HOCHSCHULE MÜHLSTRÖM',
    'TECHNISCHE HOCHSCHULE MUEHLSTROEM',
    "QUEEN'S COLLEGE OF EXAMPLETON",
    'INSTITUT NATIONAL D’ÉTUDES INVENTÉES',
    'COLEGIO INVENTADO Nº 1',
    'Πανεπιστήμιο Παραδείγματος',
    'NOT FOR PROFIT OR LIKE FOUNDATION',
    'CENTRE FOR ECOLOGY & HYDROLOGY',
    'CENTRE FOR ROADS AND BRIDGES',
    'SOCIETA INVENTATA S.P.A.',
    'SOCIETA IMMAGINARIA SPA',
    'INVENTED WORKS LIMITED',
  ];
  const names = useFullText('org_fts', NAMES);

  const named = (name: string) => names.find(toNameFtsQuery(name));

  it.each([
    ['Køgebæk Universitet', NAMES.slice(0, 3)],
    ['Køgebæk Universitet'.normalize('NFD'), NAMES.slice(0, 3)],
    ['universitet køgebæk', NAMES.slice(0, 3)],
    ['Politechnika Łąkowa', NAMES.slice(3, 5)],
    ['Mühlström', NAMES.slice(5, 7)],
    ['Muhlstrom', ['TECHNISCHE HOCHSCHULE MÜHLSTRÖM']],
    ['Muehlstroem', NAMES.slice(5, 7)],
    ['Kogebaek', NAMES.slice(0, 2)],
    ['Politechnika Lakowa', NAMES.slice(3, 5)],
    ['Πανεπιστημιο', ['Πανεπιστήμιο Παραδείγματος']],
    ['Colegio No 1', ['COLEGIO INVENTADO Nº 1']],
    ['Queen’s College', ["QUEEN'S COLLEGE OF EXAMPLETON"]],
    ["Queen's College", ["QUEEN'S COLLEGE OF EXAMPLETON"]],
    ["Institut d'etudes inventees", ['INSTITUT NATIONAL D’ÉTUDES INVENTÉES']],
    ['“Institut National” – Études', ['INSTITUT NATIONAL D’ÉTUDES INVENTÉES']],
    ['Ecology and Hydrology', ['CENTRE FOR ECOLOGY & HYDROLOGY']],
    ['ecology&hydrology', ['CENTRE FOR ECOLOGY & HYDROLOGY']],
    ['Bridges & Roads', ['CENTRE FOR ROADS AND BRIDGES']],
    ['and', ['CENTRE FOR ECOLOGY & HYDROLOGY', 'CENTRE FOR ROADS AND BRIDGES']],
    ['Società Inventata SpA', ['SOCIETA INVENTATA S.P.A.']],
    ['Immaginaria s.p.a.', ['SOCIETA IMMAGINARIA SPA']],
    ['invented works ltd.', ['INVENTED WORKS LIMITED']],
  ])('finds %s in every spelling that CORDIS holds', (name, rows) => {
    expect(named(name)).toEqual(rows);
  });

  it.each([
    ['Kogebaek', 'KOGEBAEK UNIVERSITET'],
    ['politechnika lakowa', 'POLITECHNIKA LAKOWA'],
  ])('finds %s where it is stored in plain letters', (name, row) => {
    expect(named(name)).toContain(row);
  });

  it('gives no meaning to operators, quotes, and column names', () => {
    expect(named('NOT FOR PROFIT')).toEqual(['NOT FOR PROFIT OR LIKE FOUNDATION']);
    expect(named('Foundation OR Politechnika')).toEqual([]);
    expect(named('name:politechnika')).toEqual([]);
    expect(named('"Exampleton Queen"')).toEqual(["QUEEN'S COLLEGE OF EXAMPLETON"]);
  });

  it.each(NAMES)('finds %s as it is stored', (name) => {
    expect(named(name)).toContain(name);
  });

  it('refuses a name without letters, and one that is too long', () => {
    expect(refusal(() => toNameFtsQuery(' - '))).toMatchObject({ data: { reason: 'empty_query' } });
    expect(refusal(() => toNameFtsQuery('x'.repeat(501)))).toMatchObject({
      data: { reason: 'query_too_long' },
    });
    const words = Array.from({ length: 33 }, (_, index) => `w${index}`).join(' ');
    expect(refusal(() => toNameFtsQuery(words))).toMatchObject({
      data: { reason: 'query_too_long' },
    });
  });
});
