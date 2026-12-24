/**
 * @fileoverview Tests for splitting CORDIS tables into rows: their two ways of quoting, characters
 * that other readers take for the end of a line or field, and tables that are not as known.
 * @module tests/services/cordis/cordis-rows.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import { readCordisRows } from '@/services/cordis/cordis-rows.js';
import { quotedTwice } from '../../helpers/cordis-bundle.js';

const UNEXPECTED = {
  code: JsonRpcErrorCode.SerializationError,
  data: { reason: 'unexpected_format' },
};

const bytes = (text: string) => new TextEncoder().encode(text);

function rowsOf(table: string) {
  return [...readCordisRows(bytes(table), 'project.csv')];
}

/** What the reader makes of a field, given what stands between its outer quotes. */
function textOf(field: string): string | undefined {
  const [row] = rowsOf(`"id";"title";"status"\n"1";"${field}";"SIGNED"\n`);
  expect(row).toMatchObject({ id: '1', status: 'SIGNED' });
  return row?.title;
}

function failure(table: string | Uint8Array): unknown {
  try {
    const input = typeof table === 'string' ? bytes(table) : table;
    for (const _ of readCordisRows(input, 'project.csv'));
  } catch (error) {
    return error;
  }
  throw new Error('The table was read without an error.');
}

describe('a field', () => {
  it.each([
    ['blank', '', ''],
    ['with a quotation', 'The "Ideas" programme', 'The "Ideas" programme'],
    ['with doubled quotes', 'The ""Ideas"" programme', 'The "Ideas" programme'],
    ['that starts with a quotation', '"SALT" as a store', '"SALT" as a store'],
    ['that ends with a quotation', 'A store called ""SALT""', 'A store called "SALT"'],
    ['that is one quotation', '"SALT"', 'SALT'],
    ['that is one quotation with doubled quotes', '""SALT""', '"SALT"'],
    ['of two quotations side by side', '"SALT" - "SUGAR"', '"SALT" - "SUGAR"'],
    [
      'of two quotations side by side with doubled quotes',
      '""SALT"" - ""SUGAR""',
      '"SALT" - "SUGAR"',
    ],
    ['with a run of four quotes', 'The """"Ideas"""" programme', 'The "Ideas" programme'],
    ['with a run of three quotes', 'known as """Ideas"""', 'known as "Ideas"'],
    ['with a semicolon', 'salt; sugar', 'salt; sugar'],
    ['with a semicolon after a quotation', 'the "salt"; sugar', 'the "salt"; sugar'],
    ['with a comma and an apostrophe', "salt, sugar, l'eau", "salt, sugar, l'eau"],
    ['with a single quote mark', 'a 5" pipe', 'a 5" pipe'],
    ['of one quote mark', '"', '"'],
  ])('%s keeps its text', (_, field, text) => {
    expect(textOf(field)).toBe(text);
  });

  it.each([
    'Plain text',
    'The "Ideas" programme',
    '"SALT" as a store',
    'A store called "SALT"',
    '"SALT"',
    '"SALT" - "SUGAR"',
    'a "b" c "d"',
  ])('that is quoted twice gives %s', (text) => {
    expect(textOf(quotedTwice(text))).toBe(text);
  });

  it.each([
    ['"the "Fit for 55" package"', 'the "Fit for 55" package'],
    ['"related to "Designated orphan products""', 'related to "Designated orphan products"'],
    ['"reactions ("click"-type) of donors"', 'reactions ("click"-type) of donors'],
  ])('that is quoted twice around single quotes gives its text: %s', (field, text) => {
    expect(textOf(field)).toBe(text);
  });

  it('keeps line separators that are not a line feed', () => {
    const text = 'one\u2028two\u2029three\u0085four\vfive\rsix';
    expect(textOf(text)).toBe(text);
  });

  it('can be the first or the last of its line and hold a quotation', () => {
    expect(rowsOf('"a";"b"\n""x" y";"z "w""\n')).toEqual([{ a: '"x" y', b: 'z "w"' }]);
  });
});

describe('a table', () => {
  it('gives one row per line, by the names in its first line', () => {
    const rows = [
      { id: '1', title: 'One' },
      { id: '2', title: '' },
    ];
    expect(rowsOf('"id";"title"\n"1";"One"\n"2";""\n')).toEqual(rows);
    expect(rowsOf('"id";"title"\r\n"1";"One"\r\n"2";""\r\n')).toEqual(rows);
    expect(rowsOf('"id";"title"\n"1";"One"\n"2";""')).toEqual(rows);
  });

  it('without a record gives no rows', () => {
    expect(rowsOf('"id";"title"\n')).toEqual([]);
    expect(rowsOf('')).toEqual([]);
  });

  it.each([
    ['too few fields', '"id";"title"\n"1";"One"\n"2"\n', /Line 3 of project\.csv has 1 columns/],
    ['too many fields', '"id";"title"\n"1";"One";"x"\n', /Line 2 of project\.csv has 3 columns/],
    ['a line break in a field', '"id";"title"\n"1";"One\ntwo"\n', /Line 2 of project\.csv/],
    ['a field without quotes', '"id";"title"\n1;One\n', /Line 2 of project\.csv/],
    ['an empty line', '"id";"title"\n\n"1";"One"\n', /Line 2 of project\.csv/],
    ['a byte order mark', '\ufeff"id";"title"\n', /Line 1 of project\.csv/],
  ])('with %s fails and names the line', (_, table, message) => {
    const error = failure(table);
    expect(error).toMatchObject(UNEXPECTED);
    expect(String(error)).toMatch(message);
  });

  it('that is not UTF-8 fails', () => {
    expect(failure(Buffer.from('"id"\n"Universit\xe9"\n', 'latin1'))).toMatchObject(UNEXPECTED);
  });
});
