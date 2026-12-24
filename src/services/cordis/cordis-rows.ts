/**
 * @fileoverview Splits the tables of a CORDIS bundle into rows. Their quoting is not standard CSV:
 * each record is one line, and some fields are quoted twice.
 * @module services/cordis/cordis-rows
 */

import { isUtf8 } from 'node:buffer';
import { unexpectedFormat } from './load-errors.js';

/** One record by column name. Blank fields are empty strings. */
export type CordisRow = Readonly<Record<string, string>>;

const NEWLINE = 0x0a;

/**
 * Whether the quotes at both ends of a field belong to a second quoting of the whole field. Inside
 * one, quotes are doubled, but a few fields keep single ones. Those tell a quoted field with a
 * quotation in it (`"the "Fit for 55" package"`) from two quotations side by side
 * (`"SALT" - "SUGAR"`): in the first the next single quote opens a quotation, so it follows a space
 * or a bracket.
 */
function isQuotedTwice(field: string): boolean {
  if (field.length < 2 || !field.startsWith('"') || !field.endsWith('"')) return false;
  const inside = field.slice(1, -1);
  const single = /(?<!")"(?!")/.exec(inside);
  return single === null || /(?:^|[\s([])$/.test(inside.slice(0, single.index));
}

/** Text of a field, given what stood between its outer quotes. */
function unquote(field: string): string {
  if (!field.includes('"')) return field;
  const text = isQuotedTwice(field) ? field.slice(1, -1) : field;
  // Some texts were escaped more than once, so a run of quotes of any length stands for one.
  return text.replace(/"{2,}/g, '"');
}

/** Splits one line into its raw fields. */
function splitLine(line: string, tableName: string, lineNumber: number): string[] {
  const record = line.endsWith('\r') ? line.slice(0, -1) : line;
  if (record.length < 2 || !record.startsWith('"') || !record.endsWith('"')) {
    throw unexpectedFormat(`Line ${lineNumber} of ${tableName} is not a quoted record.`);
  }
  return record.slice(1, -1).split('";"');
}

/**
 * Yields the records of a table, in file order. Lines end at `\n` only, since text fields hold other
 * line separators.
 *
 * Throws `SerializationError`, reason `unexpected_format`, with the table's name and the line number,
 * for a record whose number of columns differs from the header.
 */
export function* readCordisRows(table: Uint8Array, tableName: string): Generator<CordisRow> {
  if (!isUtf8(table)) throw unexpectedFormat(`${tableName} is not UTF-8 text.`);
  const bytes = Buffer.from(table.buffer, table.byteOffset, table.byteLength);
  let columns: string[] | undefined;
  let lineNumber = 0;
  for (let start = 0; start < bytes.length; ) {
    const newline = bytes.indexOf(NEWLINE, start);
    const end = newline === -1 ? bytes.length : newline;
    lineNumber++;
    const fields = splitLine(bytes.toString('utf8', start, end), tableName, lineNumber);
    start = end + 1;
    if (!columns) {
      columns = fields;
      continue;
    }
    if (fields.length !== columns.length) {
      throw unexpectedFormat(
        `Line ${lineNumber} of ${tableName} has ${fields.length} columns, and its header has ${columns.length}.`,
      );
    }
    const row: Record<string, string> = {};
    for (const [index, column] of columns.entries()) row[column] = unquote(fields[index] ?? '');
    yield row;
  }
}
