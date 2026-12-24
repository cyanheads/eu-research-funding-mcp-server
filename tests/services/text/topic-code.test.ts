/**
 * @fileoverview Tests for finding a call's code in the ways people write and paste one.
 * @module tests/services/text/topic-code.test
 */

import { describe, expect, it } from 'vitest';
import { readCodeStart, readTopicCode } from '@/services/text/topic-code.js';

const CODE = 'HORIZON-INV-2026-01-02';
const PORTAL =
  'https://ec.europa.eu/info/funding-tenders/opportunities/portal/screen/opportunities';

describe('readTopicCode', () => {
  it.each([
    CODE,
    ` ${CODE.toLowerCase()} `,
    `“${CODE}”`,
    `(${CODE}).`,
    `**${CODE}**:`,
    `[${CODE}]!?`,
    CODE.replaceAll('-', '\u2013'),
    `${CODE}: Invented cells`,
    `${CODE} \u2013 Invented cells`,
    `${PORTAL}/topic-details/${CODE.toLowerCase()}`,
    `${PORTAL}/topic-details/${CODE}.html?keywords=cells`,
  ])('reads %j', (written) => {
    expect(readTopicCode(written)).toBe(CODE);
  });

  it.each(['', '***', '."', 'two codes: ERC-2027-STG and ERC-2027-COG', 'Invented cells'])(
    'gives none for %j',
    (written) => {
      expect(readTopicCode(written)).toBeNull();
    },
  );

  it('reads a text of any length', () => {
    expect(readTopicCode(`${CODE}${'.'.repeat(100_000)}`)).toBe(CODE);
    expect(readTopicCode(`${'.'.repeat(100_000)} x`)).toBeNull();
  });
});

describe('readCodeStart', () => {
  it.each([
    ['HORIZON-INV-2026', 'HORIZON-INV-2026'],
    ['horizon\u2013inv\u20132026*', 'HORIZON-INV-2026'],
    ['HORIZON-INV-2026-* /', 'HORIZON-INV-2026-'],
    [`${PORTAL}/topic-details/${CODE}`, CODE],
    ['HORIZON * INV', 'HORIZON * INV'],
    ['* */', ''],
  ])('takes %j as %j', (written, start) => {
    expect(readCodeStart(written)).toBe(start);
  });

  it('reads a text of any length', () => {
    expect(readCodeStart(`${CODE}${'*'.repeat(100_000)}`)).toBe(CODE);
    expect(readCodeStart(`${'*'.repeat(100_000)}x`)).toMatch(/X$/);
  });
});
