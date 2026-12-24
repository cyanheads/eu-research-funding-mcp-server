/**
 * @fileoverview Reads the values that the portal writes the same way in its list of calls and in
 * the file of one topic: status, programme, deadline model, dates, short texts, and notices.
 * @module services/calls/portal-fields
 */

import { z } from '@cyanheads/mcp-ts-core';
import { brusselsDate, isCalendarDate } from '@/services/text/dates.js';
import { oneLineText } from '@/services/text/normalize.js';
import { CALL_STATUSES, type CallStages, type CallStatus, type CallUpdate } from './types.js';

/** A title, a name, a code, or an address in the portal's files. */
export const Line = z.string().transform(oneLineText);

const STATUSES: ReadonlyMap<string, CallStatus> = new Map([
  ['open', 'open'],
  ['forthcoming', 'upcoming'],
  ['closed', 'closed'],
]);

const STAGES: ReadonlyMap<string, CallStages> = new Map([
  ['single-stage', 'single'],
  ['two-stage', 'two'],
  ['multiple cut-off', 'multiple_cutoffs'],
  ['continuous', 'continuous'],
]);

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Status for the portal's word, or null for a word that is not one of its three. */
export function callStatus(word: string): CallStatus | null {
  return STATUSES.get(word.trim().toLowerCase()) ?? null;
}

/** The status that says most about what an applicant can still do: open, then upcoming, then closed. */
export function leadingStatus(statuses: Iterable<CallStatus>): CallStatus | null {
  const present = new Set(statuses);
  return CALL_STATUSES.find((status) => present.has(status)) ?? null;
}

/** Stages for the portal's deadline model, such as `two-stage`. Null for any other text. */
export function callStages(deadlineModel: string | null): CallStages | null {
  return STAGES.get(deadlineModel?.trim().toLowerCase() ?? '') ?? null;
}

/**
 * The deadline model of a topic whose parts each name one. Null when none does, and when they
 * differ, since then no single one is true of the topic.
 */
export function sharedDeadlineModel(models: Iterable<string | null | undefined>): string | null {
  const [first, ...others] = distinctTexts(models);
  return first !== undefined && others.length === 0 ? first : null;
}

/** Programme code without the year that some carry, such as `ERASMUS` for `ERASMUS2027`. */
export function programmeCode(code: string): string {
  const text = code.trim();
  return text === 'H2020' ? text : text.replace(/20\d{2}$/, '');
}

function calendarDate(year: string, month: string, day: string): string | null {
  const number = MONTHS.indexOf(month.slice(0, 3).toLowerCase()) + 1;
  const date = `${year}-${String(number).padStart(2, '0')}-${day.padStart(2, '0')}`;
  return isCalendarDate(date) ? date : null;
}

/** Whether a number of milliseconds is within the time that dates can express. */
export function isMoment(atMs: number): boolean {
  return !Number.isNaN(new Date(atMs).getTime());
}

function dayAt(atMs: number): string | null {
  if (!isMoment(atMs)) return null;
  const date = brusselsDate(atMs);
  return isCalendarDate(date) ? date : null;
}

/**
 * The day a date of the portal stands for, or null for text in no form it is known to use:
 * milliseconds as a number or as digits (`1791936000000`), `24 January 2019`,
 * `Feb 6, 2019 2:10:30 PM`, and `2026-10-19T10:16:38.497`. Milliseconds are read in Brussels, and
 * the other forms already are a day there.
 */
export function portalDate(value: number | string): string | null {
  const text = String(value).trim();
  if (/^\d{9,}$/.test(text)) return dayAt(Number(text));
  const iso = /^\d{4}-\d{2}-\d{2}(?=T|$)/.exec(text)?.[0];
  if (iso) return isCalendarDate(iso) ? iso : null;
  const dayFirst = /^(\d{1,2}) ([a-z]{3,}) (\d{4})\b/i.exec(text);
  if (dayFirst) {
    const [, day = '', month = '', year = ''] = dayFirst;
    return calendarDate(year, month, day);
  }
  const [, month = '', day = '', year = ''] = /^([a-z]{3,}) (\d{1,2}), (\d{4})\b/i.exec(text) ?? [];
  return calendarDate(year, month, day);
}

/** Texts in the order given, without padding, blank ones, or repeats. */
export function distinctTexts(texts: Iterable<string | null | undefined>): string[] {
  const seen = new Set<string>();
  for (const text of texts) {
    const line = oneLineText(text ?? '');
    if (line !== '') seen.add(line);
  }
  return [...seen];
}

/** A dated notice on a topic, as HTML. */
export const Notice = z.object({
  content: z.string().nullish(),
  lastChangeDate: z.string().nullish(),
});

export type Notice = z.infer<typeof Notice>;

/**
 * Notices as Markdown, newest first. Those of one day keep the source's order, and one without words
 * is left out.
 */
export function readUpdates(
  notices: readonly Notice[],
  toMarkdown: (html: string) => string,
): CallUpdate[] {
  return notices
    .map(({ content, lastChangeDate }) => ({
      date: portalDate(lastChangeDate ?? ''),
      text: toMarkdown(content ?? ''),
    }))
    .filter(({ text }) => text !== '')
    .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
}
