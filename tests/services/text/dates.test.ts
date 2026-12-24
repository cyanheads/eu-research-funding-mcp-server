/**
 * @fileoverview Tests for calendar dates: the day in Brussels around midnight and clock changes, and
 * the reading of typed dates.
 * @module tests/services/text/dates.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  brusselsDate,
  isCalendarDate,
  parseDateInput,
  parseDateRange,
} from '@/services/text/dates.js';

afterEach(() => {
  vi.useRealTimers();
});

const invalidDate = (field: string) =>
  expect.objectContaining({
    code: JsonRpcErrorCode.ValidationError,
    data: { field, reason: 'invalid_date' },
  });

describe('brusselsDate', () => {
  it.each([
    ['the end of a winter day', '2026-01-14T22:59:59.999Z', '2026-01-14'],
    ['midnight in winter', '2026-01-14T23:00:00Z', '2026-01-15'],
    ['the end of a summer day', '2026-07-14T21:59:59.999Z', '2026-07-14'],
    ['midnight in summer', '2026-07-14T22:00:00Z', '2026-07-15'],
    ['midnight before the clocks go forward', '2026-03-28T23:00:00Z', '2026-03-29'],
    ['the last second before the clocks go forward', '2026-03-29T00:59:59Z', '2026-03-29'],
    ['the end of the day the clocks went forward', '2026-03-29T21:59:59Z', '2026-03-29'],
    ['midnight after the clocks went forward', '2026-03-29T22:00:00Z', '2026-03-30'],
    ['midnight before the clocks go back', '2026-10-24T22:00:00Z', '2026-10-25'],
    ['an hour that comes twice', '2026-10-25T01:30:00Z', '2026-10-25'],
    ['the end of the day the clocks went back', '2026-10-25T22:59:59Z', '2026-10-25'],
    ['midnight after the clocks went back', '2026-10-25T23:00:00Z', '2026-10-26'],
    ['the turn of the year', '2025-12-31T23:00:00Z', '2026-01-01'],
    ['a leap day', '2028-02-28T23:30:00Z', '2028-02-29'],
  ])('gives the day at %s', (_, moment, day) => {
    expect(brusselsDate(Date.parse(moment))).toBe(day);
  });

  it('gives today without a moment', () => {
    vi.useFakeTimers({ now: new Date('2026-07-14T22:30:00Z') });
    expect(brusselsDate()).toBe('2026-07-15');
  });
});

describe('isCalendarDate', () => {
  it.each(['2024-02-29', '2000-02-29', '1984-01-01', '2026-12-31', '9999-12-31'])(
    'accepts %s',
    (text) => {
      expect(isCalendarDate(text)).toBe(true);
    },
  );

  it.each([
    '2023-02-29',
    '1900-02-29',
    '2024-02-30',
    '2024-04-31',
    '2024-13-01',
    '2024-00-10',
    '2024-01-00',
    '2024-1-1',
    '2024-01-01T00:00:00Z',
    ' 2024-01-01',
    '2024-01-01\n',
    '01/02/2024',
    '２０２４-01-01',
    '',
  ])('refuses %j', (text) => {
    expect(isCalendarDate(text)).toBe(false);
  });
});

describe('parseDateInput', () => {
  it('reads a year as its first or its last day', () => {
    expect(parseDateInput('2024', 'start', 'start_from')).toBe('2024-01-01');
    expect(parseDateInput(' 2024 ', 'end', 'start_to')).toBe('2024-12-31');
  });

  it.each([
    ['2024-02', '2024-02-01', '2024-02-29'],
    ['2023-02', '2023-02-01', '2023-02-28'],
    ['2024-06', '2024-06-01', '2024-06-30'],
    [' 2024-12 ', '2024-12-01', '2024-12-31'],
  ])('reads the month %j as its first or its last day', (text, first, last) => {
    expect(parseDateInput(text, 'start', 'start_from')).toBe(first);
    expect(parseDateInput(text, 'end', 'start_to')).toBe(last);
  });

  it('reads a day as it is, at either end', () => {
    expect(parseDateInput('2024-02-29', 'start', 'start_from')).toBe('2024-02-29');
    expect(parseDateInput(' 2024-02-29\n', 'end', 'start_to')).toBe('2024-02-29');
  });

  it.each(['2023-02-29', '2024-13', '2024-6', '24', 'yesterday', '1/2/2024', ''])(
    'refuses %j and names the input',
    (text) => {
      const read = () => parseDateInput(text, 'start', 'signed_from');
      expect(read).toThrow(invalidDate('signed_from'));
      expect(read).toThrow(`signed_from is "${text}", which is not a date.`);
    },
  );
});

describe('parseDateRange', () => {
  const range = (from: string | undefined, to: string | undefined) =>
    parseDateRange({ field: 'start_from', value: from }, { field: 'start_to', value: to });

  it.each([
    ['2020', '2021', { from: '2020-01-01', to: '2021-12-31' }],
    ['2020', '2020', { from: '2020-01-01', to: '2020-12-31' }],
    ['2020-05-05', '2020-05-05', { from: '2020-05-05', to: '2020-05-05' }],
    ['2020', undefined, { from: '2020-01-01', to: null }],
    ['', '2020', { from: null, to: '2020-12-31' }],
    ['  ', '\t', { from: null, to: null }],
    [undefined, undefined, { from: null, to: null }],
  ])('reads %j to %j', (from, to, expected) => {
    expect(range(from, to)).toEqual(expected);
  });

  it('refuses a reversed range, naming both ends', () => {
    expect(() => range('2021', '2020')).toThrow(invalidDate('start_from'));
    expect(() => range('2021', '2020')).toThrow(
      'start_from (2021-01-01) is after start_to (2020-12-31).',
    );
  });

  it('names the end that is no date', () => {
    expect(() => range('2020', '2020-02-31')).toThrow(invalidDate('start_to'));
  });
});
