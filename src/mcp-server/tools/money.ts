/**
 * @fileoverview The one shape in which tools return a sum of EU contributions, and how amounts are
 * written in text. Sums stay in integer cents until here.
 * @module mcp-server/tools/money
 */

import { z } from '@cyanheads/mcp-ts-core';
import { type FundingSums, MONEY_BASES, type MoneyBasis } from '@/services/mirror/types.js';
import { centsToEuros } from '@/services/text/amounts.js';

/** Basis of an amount, as tools return it beside every amount of a participant. */
export const MoneyBasisSchema = z
  .enum(MONEY_BASES)
  .describe(
    "What the amount counts. grant: whole grants. net: each participant's own share (H2020, HORIZON). gross: what the grant books to each participant, including money for linked third parties (FP6, FP7). mixed: gross and net shares added. not_published: no amount is published.",
  );

/** A sum of EU contributions with its basis and coverage. */
export const FundingSchema = z.object({
  eu_contribution_eur: z
    .number()
    .nullable()
    .describe('EU contribution in euros, as committed. Null when no amount in scope is published.'),
  money_basis: MoneyBasisSchema,
  gross_part_eur: z
    .number()
    .nullable()
    .describe('The FP6 and FP7 part of a mixed sum. Null for any other basis.'),
  net_part_eur: z
    .number()
    .nullable()
    .describe('The H2020 and HORIZON part of a mixed sum. Null for any other basis.'),
  published_columns: z
    .object({
      ec_contribution_eur: z
        .number()
        .nullable()
        .describe(
          'Sum of the CORDIS column ecContribution. For H2020 and HORIZON it includes money passed on to linked third parties, and is usually 0 on the row of a linked third party itself, so it can be above or below the net sum.',
        ),
      net_ec_contribution_eur: z
        .number()
        .nullable()
        .describe('Sum of the CORDIS column netEcContribution.'),
    })
    .nullable()
    .describe(
      'Both CORDIS columns over the same rows, to check a figure quoted on either. They are two views of the same money and are never added. Null when whole grants are counted.',
    ),
  amounts_published: z.number().describe('Rows whose amount is published and counted.'),
  amounts_in_scope: z.number().describe('Rows that would count if every amount were published.'),
});

export type Funding = z.infer<typeof FundingSchema>;

/** The basis and the parts, read off the rows that contributed an amount. */
function basisOf(sums: FundingSums): { basis: MoneyBasis; cents: number | null } {
  if (sums.kind === 'grant') {
    return {
      basis: sums.grant_cents === null ? 'not_published' : 'grant',
      cents: sums.grant_cents,
    };
  }
  const { gross_part_cents: gross, net_part_cents: net } = sums;
  if (gross !== null && net !== null) return { basis: 'mixed', cents: gross + net };
  if (gross !== null) return { basis: 'gross', cents: gross };
  return { basis: net === null ? 'not_published' : 'net', cents: net };
}

/** Turns sums in cents into the object that tools return. */
export function toFunding(sums: FundingSums): Funding {
  const { basis, cents } = basisOf(sums);
  const share = sums.kind === 'share' ? sums : null;
  const mixed = basis === 'mixed' ? share : null;
  return {
    eu_contribution_eur: centsToEuros(cents),
    money_basis: basis,
    gross_part_eur: centsToEuros(mixed?.gross_part_cents ?? null),
    net_part_eur: centsToEuros(mixed?.net_part_cents ?? null),
    published_columns: share && {
      ec_contribution_eur: centsToEuros(share.ec_contribution_cents),
      net_ec_contribution_eur: centsToEuros(share.net_ec_contribution_cents),
    },
    amounts_published: sums.published,
    amounts_in_scope: sums.in_scope,
  };
}

const COUNT = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });

/** Cents show when there are any: `€150,000`, `€95,261,816.60`. */
const EUROS = new Intl.NumberFormat('en', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  trailingZeroDisplay: 'stripIfInteger',
});

/** A whole number with thousands separators, for text. */
export function formatCount(count: number): string {
  return COUNT.format(count);
}

/** `1 project`, `1,234 projects`. */
export function countOf(count: number, one: string, many: string): string {
  return `${formatCount(count)} ${count === 1 ? one : many}`;
}

/** An amount for text, such as `€636,628.44`, or `missing` for null. */
export function formatEuros(euros: number | null, missing = 'not published'): string {
  return euros === null ? missing : `€${EUROS.format(euros)}`;
}

/** {@link formatEuros} for a table cell, where null stays null. */
export function formatEurosCell(euros: number | null): string | null {
  return euros === null ? null : formatEuros(euros);
}

/** Every field of a {@link Funding} on one line of Markdown, for `format()`. */
export function formatFunding(funding: Funding): string {
  const parts = [
    `${formatEuros(funding.eu_contribution_eur)} (money_basis: ${funding.money_basis})`,
  ];
  if (funding.gross_part_eur !== null) {
    parts.push(`gross part ${formatEuros(funding.gross_part_eur)}`);
  }
  if (funding.net_part_eur !== null) parts.push(`net part ${formatEuros(funding.net_part_eur)}`);
  if (funding.published_columns) {
    const { ec_contribution_eur, net_ec_contribution_eur } = funding.published_columns;
    parts.push(
      `CORDIS ecContribution ${formatEuros(ec_contribution_eur)}`,
      `netEcContribution ${formatEuros(net_ec_contribution_eur)}`,
    );
  }
  parts.push(
    `${formatCount(funding.amounts_published)} of ${formatCount(funding.amounts_in_scope)} amounts published`,
  );
  return parts.join('; ');
}
