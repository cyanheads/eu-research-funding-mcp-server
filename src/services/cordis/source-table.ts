/**
 * @fileoverview Reads one table of a CORDIS bundle as typed values. A value that is not in the form
 * its column has fails the load, with the table and line in the message.
 * @module services/cordis/source-table
 */

import type { McpError } from '@cyanheads/mcp-ts-core/errors';
import { isCalendarDate } from '@/services/text/dates.js';
import { oneLineText, parseEuroCents } from '@/services/text/normalize.js';
import { readCordisRows } from './cordis-rows.js';
import { unexpectedFormat } from './load-errors.js';
import {
  publishedAddress,
  publishedProse,
  publishedShortName,
  publishedText,
  publishedWebsite,
} from './source-text.js';
import type { ZipArchive } from './zip-reader.js';

/** One record of a table. Every value is null when the source publishes none. */
export class SourceRow<Column extends string> {
  readonly #line: number;
  readonly #table: string;
  readonly #values: Readonly<Record<Column, string>>;

  constructor(table: string, line: number, values: Readonly<Record<Column, string>>) {
    this.#table = table;
    this.#line = line;
    this.#values = values;
  }

  /** A value of one line. */
  text(column: Column): string | null {
    return publishedText(this.#values[column]);
  }

  /** Short name of an organization, given the column of its VAT number. */
  shortName(column: Column, vatColumn: Column): string | null {
    return publishedShortName(this.#values[column], this.#values[vatColumn]);
  }

  /** Address of a document. */
  address(column: Column): string | null {
    return publishedAddress(this.#values[column]);
  }

  /** Address of an organization's site. */
  website(column: Column): string | null {
    return publishedWebsite(this.#values[column]);
  }

  /** Text of an objective or another long description. */
  prose(column: Column): string | null {
    return publishedProse(this.#values[column]);
  }

  /** A value of one line that the record cannot do without. */
  required(column: Column): string {
    const text = oneLineText(this.#values[column]);
    if (text === '') throw this.unexpected(column, 'is blank');
    return text;
  }

  /** The first code where several are published, separated by semicolons. */
  firstCode(column: Column): string | null {
    const [first = ''] = this.#values[column].split(';', 1);
    return publishedText(first);
  }

  /** Amount in integer euro cents, 0 included. */
  cents(column: Column): number | null {
    const value = this.#values[column];
    try {
      return parseEuroCents(value);
    } catch (cause) {
      throw this.unexpected(column, `is not an amount in euros: "${value}"`, cause);
    }
  }

  /** Amount in integer euro cents where the source writes 0 for one it does not publish. */
  centsAboveZero(column: Column): number | null {
    return this.cents(column) || null;
  }

  /** Date and time as published, for comparing which record is newer. */
  timestamp(column: Column): string | null {
    return this.date(column) === null ? null : this.#values[column].trim();
  }

  /** Date as `YYYY-MM-DD`. A time after it is dropped. */
  date(column: Column): string | null {
    const value = this.#values[column].trim();
    if (value === '') return null;
    const date = /^(\S+)(?: \d{2}:\d{2}:\d{2})?$/.exec(value)?.[1] ?? '';
    if (!isCalendarDate(date)) throw this.unexpected(column, `is not a date: "${value}"`);
    return date;
  }

  /** `true` and `false` as 1 and 0. */
  flag(column: Column): 0 | 1 | null {
    const value = this.#values[column].trim();
    if (value === '') return null;
    if (value !== 'true' && value !== 'false') {
      throw this.unexpected(column, `is neither true nor false: "${value}"`);
    }
    return value === 'true' ? 1 : 0;
  }

  integer(column: Column): number | null {
    const value = this.#values[column].trim();
    if (value === '') return null;
    if (!/^-?\d{1,9}$/.test(value)) {
      throw this.unexpected(column, `is not a whole number: "${value}"`);
    }
    return Number(value);
  }

  /** The error for a value the loader cannot take. `problem` completes a sentence about the column. */
  unexpected(column: Column, problem: string, cause?: unknown): McpError {
    return unexpectedFormat(`Line ${this.#line} of ${this.#table}: ${column} ${problem}.`, cause);
  }
}

/** Whether the bundle has a table. */
export function hasTable(zip: ZipArchive, table: string): boolean {
  return zip.entries.some((entry) => entry.name === table);
}

/**
 * Yields the records of a table, in file order. Throws `SerializationError`, reason
 * `unexpected_format`, for a table the bundle does not have and for one without a listed column.
 */
export function* readTable<const Column extends string>(
  zip: ZipArchive,
  table: string,
  columns: readonly Column[],
): Generator<SourceRow<Column>> {
  if (!hasTable(zip, table)) throw unexpectedFormat(`The bundle has no ${table}.`);
  // The header is line 1.
  let line = 1;
  for (const row of readCordisRows(zip.read(table), table)) {
    line++;
    const missing = line === 2 && columns.find((column) => !Object.hasOwn(row, column));
    if (missing) throw unexpectedFormat(`${table} has no column ${missing}.`);
    yield new SourceRow(table, line, row as Readonly<Record<Column, string>>);
  }
}

/** Records of a side table by grant number, for a table that names projects in any order. */
export class RowsByProject<T> {
  readonly #rows = new Map<string, T[]>();
  readonly #table: string;

  constructor(table: string) {
    this.#table = table;
  }

  add(projectId: string, row: T): void {
    const rows = this.#rows.get(projectId);
    if (rows) rows.push(row);
    else this.#rows.set(projectId, [row]);
  }

  /** Removes and returns a project's records, in file order. Empty when it has none. */
  take(projectId: string): T[] {
    const rows = this.#rows.get(projectId) ?? [];
    this.#rows.delete(projectId);
    return rows;
  }

  /** Throws `SerializationError`, reason `unexpected_format`, when records are left over. */
  assertAllTaken(): void {
    const [projectId] = this.#rows.keys();
    if (projectId === undefined) return;
    throw unexpectedFormat(
      `${this.#table} names project ${projectId}, which project.csv does not have.`,
    );
  }
}
