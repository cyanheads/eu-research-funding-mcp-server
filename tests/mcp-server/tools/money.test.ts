/**
 * @fileoverview Tests for sums of EU contributions: the basis read off what is published, exact
 * euros, and the same facts in the text as in the data.
 * @module tests/mcp-server/tools/money.test
 */

import { describe, expect, it } from 'vitest';
import {
  FundingSchema,
  formatCount,
  formatEuros,
  formatFunding,
  toFunding,
} from '@/mcp-server/tools/money.js';
import type { FundingSums, ShareSums } from '@/services/mirror/types.js';
import { centsToEuros } from '@/services/text/amounts.js';

function shares(sums: Partial<ShareSums>): ShareSums {
  return {
    ec_contribution_cents: null,
    gross_part_cents: null,
    in_scope: 12_345,
    kind: 'share',
    net_ec_contribution_cents: null,
    net_part_cents: null,
    published: 0,
    ...sums,
  };
}

/** Sums, the object that tools return for them, and its line of text. */
const CASES: [string, FundingSums, object, string][] = [
  [
    'grant',
    { kind: 'grant', grant_cents: 15_000_000, published: 2, in_scope: 3 },
    {
      eu_contribution_eur: 150_000,
      published_columns: null,
      amounts_published: 2,
      amounts_in_scope: 3,
    },
    '€150,000 (money_basis: grant); 2 of 3 amounts published',
  ],
  [
    'net',
    shares({
      net_part_cents: 63_662_844,
      net_ec_contribution_cents: 63_662_844,
      ec_contribution_cents: 70_000_000,
      published: 1234,
    }),
    {
      eu_contribution_eur: 636_628.44,
      published_columns: { ec_contribution_eur: 700_000, net_ec_contribution_eur: 636_628.44 },
      amounts_published: 1234,
      amounts_in_scope: 12_345,
    },
    '€636,628.44 (money_basis: net); CORDIS ecContribution €700,000; netEcContribution €636,628.44; 1,234 of 12,345 amounts published',
  ],
  [
    'gross',
    shares({ gross_part_cents: 9_526_181_660, ec_contribution_cents: 9_526_181_660, published: 1 }),
    {
      eu_contribution_eur: 95_261_816.6,
      published_columns: { ec_contribution_eur: 95_261_816.6, net_ec_contribution_eur: null },
      amounts_published: 1,
      amounts_in_scope: 12_345,
    },
    '€95,261,816.60 (money_basis: gross); CORDIS ecContribution €95,261,816.60; netEcContribution not published; 1 of 12,345 amounts published',
  ],
  [
    'mixed',
    shares({
      gross_part_cents: 10,
      net_part_cents: 20,
      ec_contribution_cents: 35,
      net_ec_contribution_cents: 20,
      published: 2,
    }),
    {
      eu_contribution_eur: 0.3,
      gross_part_eur: 0.1,
      net_part_eur: 0.2,
      published_columns: { ec_contribution_eur: 0.35, net_ec_contribution_eur: 0.2 },
      amounts_published: 2,
      amounts_in_scope: 12_345,
    },
    '€0.30 (money_basis: mixed); gross part €0.10; net part €0.20; CORDIS ecContribution €0.35; netEcContribution €0.20; 2 of 12,345 amounts published',
  ],
  [
    'not_published',
    shares({ net_ec_contribution_cents: 500 }),
    {
      eu_contribution_eur: null,
      published_columns: { ec_contribution_eur: null, net_ec_contribution_eur: 5 },
      amounts_published: 0,
      amounts_in_scope: 12_345,
    },
    'not published (money_basis: not_published); CORDIS ecContribution not published; netEcContribution €5; 0 of 12,345 amounts published',
  ],
];

describe('toFunding and formatFunding', () => {
  it.each(CASES)('give a sum with the basis %s in data and in text', (basis, sums, facts, text) => {
    const funding = toFunding(sums);
    const parts = { gross_part_eur: null, net_part_eur: null };
    expect(funding).toEqual({ money_basis: basis, ...parts, ...facts });
    expect(FundingSchema.strict().parse(funding)).toEqual(funding);
    expect(formatFunding(funding)).toBe(text);
  });

  it('gives a grant sum without any amount as not published', () => {
    const funding = toFunding({ kind: 'grant', grant_cents: null, published: 0, in_scope: 4 });
    expect(funding).toMatchObject({
      eu_contribution_eur: null,
      money_basis: 'not_published',
      published_columns: null,
    });
    expect(formatFunding(funding)).toBe(
      'not published (money_basis: not_published); 0 of 4 amounts published',
    );
  });

  it('keeps published zeros apart from missing amounts', () => {
    const net = toFunding(shares({ net_part_cents: 0, published: 3 }));
    expect(net).toMatchObject({ eu_contribution_eur: 0, money_basis: 'net', net_part_eur: null });
    expect(formatFunding(net)).toMatch(/^€0 \(money_basis: net\)/);
    const mixed = toFunding(shares({ gross_part_cents: 0, net_part_cents: 100, published: 3 }));
    expect(mixed).toMatchObject({ gross_part_eur: 0, money_basis: 'mixed', net_part_eur: 1 });
    expect(formatFunding(mixed)).toContain('gross part €0; net part €1');
  });
});

describe('amounts', () => {
  it('are exact to the cent, up to the sum of every programme', () => {
    expect(centsToEuros(29)).toBe(0.29);
    expect(centsToEuros(20_000_000_000_001)).toBe(200_000_000_000.01);
    expect(centsToEuros(null)).toBeNull();
  });

  it.each([
    [0, '€0'],
    [5, '€5'],
    [0.5, '€0.50'],
    [0.1 + 0.2, '€0.30'],
    [1.999, '€2'],
    [999.99, '€999.99'],
    [200_000_000_000.01, '€200,000,000,000.01'],
  ])('show %d as %s', (euros, text) => {
    expect(formatEuros(euros)).toBe(text);
  });

  it('show a missing amount in words, and counts with separators', () => {
    expect(formatEuros(null)).toBe('not published');
    expect(formatEuros(null, 'not stated')).toBe('not stated');
    expect([0, 999, 1000, 75_230].map(formatCount)).toEqual(['0', '999', '1,000', '75,230']);
  });
});
