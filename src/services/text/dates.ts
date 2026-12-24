/**
 * @fileoverview Calendar dates as `YYYY-MM-DD` text: reading what a caller typed, and the day it is
 * in Brussels, where call deadlines are set.
 * @module services/text/dates
 */

import { validationError } from '@cyanheads/mcp-ts-core/errors';

const BRUSSELS = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Brussels',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Day in Brussels at a moment, given as milliseconds since the epoch. Without one, today. */
export function brusselsDate(atMs: number = Date.now()): string {
  const parts = Object.fromEntries(
    BRUSSELS.formatToParts(atMs).map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** Whether text is `YYYY-MM-DD` and names a day that exists. */
export function isCalendarDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const time = Date.parse(`${text}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(text);
}

/** The first or the last day of a year or a month. Any other text comes back as it is. */
function dayAtEdge(value: string, edge: 'start' | 'end'): string {
  if (/^\d{4}$/.test(value)) return `${value}-${edge === 'start' ? '01-01' : '12-31'}`;
  if (!/^\d{4}-\d{2}$/.test(value)) return value;
  const days = edge === 'start' ? ['01'] : ['31', '30', '29', '28'];
  return days.map((day) => `${value}-${day}`).find(isCalendarDate) ?? value;
}

/**
 * Reads a date input. `YYYY` and `YYYY-MM` become the first day of the year or month for
 * `edge: 'start'` and the last for `edge: 'end'`. Throws `ValidationError` with reason `invalid_date`
 * for text that is no year, month, or day that exists; `field` is the input's name, for the message.
 */
export function parseDateInput(text: string, edge: 'start' | 'end', field: string): string {
  const value = text.trim();
  const date = dayAtEdge(value, edge);
  if (isCalendarDate(date)) return date;
  throw validationError(`${field} is "${value}", which is not a date.`, {
    reason: 'invalid_date',
    field,
  });
}

/** One end of a date range: its input name and what the caller sent. Blank text means unset. */
interface DateInput {
  field: string;
  value: string | undefined;
}

/**
 * Reads both ends of a range. An end that was not given is null. Throws `ValidationError` with
 * reason `invalid_date` when an end is not a date or the range is reversed.
 */
export function parseDateRange(
  start: DateInput,
  end: DateInput,
): { from: string | null; to: string | null } {
  const read = ({ field, value }: DateInput, edge: 'start' | 'end') =>
    value?.trim() ? parseDateInput(value, edge, field) : null;
  const from = read(start, 'start');
  const to = read(end, 'end');
  if (from && to && from > to) {
    throw validationError(`${start.field} (${from}) is after ${end.field} (${to}).`, {
      reason: 'invalid_date',
      field: start.field,
    });
  }
  return { from, to };
}
