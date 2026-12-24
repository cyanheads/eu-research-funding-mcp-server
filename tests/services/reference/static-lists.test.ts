/**
 * @fileoverview Tests for the reference lists that do not depend on the local copy.
 * @module tests/services/reference/static-lists.test
 */

import { describe, expect, it } from 'vitest';
import { ACTIVITY_TYPES, ROLES } from '@/services/cordis/types.js';
import { MONEY_BASES } from '@/services/mirror/types.js';
import { pageOfEntries } from '@/services/reference/reference-page.js';
import { STATIC_LISTS } from '@/services/reference/static-lists.js';
import { STATIC_REFERENCE_TOPICS } from '@/services/reference/types.js';

const codesOf = (topic: keyof typeof STATIC_LISTS) => STATIC_LISTS[topic].map(({ code }) => code);

it.each(STATIC_REFERENCE_TOPICS)(
  '%s has codes that are each there once, all with a label',
  (topic) => {
    const codes = codesOf(topic);
    expect(codes.length).toBeGreaterThan(0);
    expect(new Set(codes).size).toBe(codes.length);
    for (const { count, label } of STATIC_LISTS[topic]) {
      expect(label.trim()).not.toBe('');
      expect(count).toBeNull();
    }
  },
);

it('lists every role, activity type, and money basis that an answer can have', () => {
  expect(codesOf('roles')).toEqual([...ROLES]);
  expect(codesOf('activity_types')).toEqual([...ACTIVITY_TYPES]);
  const bases = STATIC_LISTS.money_fields.filter(({ parent }) => parent === 'money_basis');
  expect(bases.map(({ code }) => code).sort()).toEqual([...MONEY_BASES].sort());
  expect(codesOf('money_fields')).toContain('money_basis');
});

describe('countries', () => {
  const find = (filter: string) =>
    pageOfEntries(STATIC_LISTS.countries, { filter, limit: 500, offset: 0 }).entries;

  it.each([
    ['greece', 'EL', 'ISO codes GR and GRC'],
    ['united kingdom', 'UK', 'ISO codes GB and GBR'],
    ['portugal', 'PT', 'ISO codes PT and PRT'],
  ])('have the code that CORDIS uses, and the ISO ones beside it: %s', (name, code, meaning) => {
    expect(find(name)).toMatchObject([{ code, meaning, parent: null }]);
  });
});
