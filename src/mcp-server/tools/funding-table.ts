/**
 * @fileoverview The columns of a Markdown table for sums of EU contributions, one sum to a row.
 * @module mcp-server/tools/funding-table
 */

import type { Column } from './markdown-table.js';
import { type Funding, formatCount, formatEuros } from './money.js';

const inEuros = (euros: number | null) => (euros === null ? null : formatEuros(euros));

/**
 * Every field of the {@link Funding} of each row. The parts of a mixed sum and the CORDIS columns
 * have a column only when a row has a value for them.
 */
export function fundingColumns<Row>(
  rows: readonly Row[],
  fundingOf: (row: Row) => Funding,
): Column<Row>[] {
  const amount = (header: string, read: (funding: Funding) => number | null): Column<Row> => ({
    header,
    align: 'right',
    cell: (row) => inEuros(read(fundingOf(row))),
  });
  const hasParts = rows.some((row) => {
    const { gross_part_eur, net_part_eur } = fundingOf(row);
    return gross_part_eur !== null || net_part_eur !== null;
  });
  // A sum on one basis has no parts, which is not the same as an amount that is not published.
  const part = (header: string, read: (funding: Funding) => number | null): Column<Row> => ({
    header,
    align: 'right',
    cell: (row) => inEuros(read(fundingOf(row))) ?? '',
  });
  const isShare = rows.some((row) => fundingOf(row).published_columns !== null);
  return [
    amount('EU contribution', (funding) => funding.eu_contribution_eur),
    { header: 'money_basis', cell: (row) => fundingOf(row).money_basis },
    {
      header: 'Amounts published',
      align: 'right',
      cell: (row) => {
        const { amounts_in_scope, amounts_published } = fundingOf(row);
        return `${formatCount(amounts_published)} of ${formatCount(amounts_in_scope)}`;
      },
    },
    ...(hasParts
      ? [
          part('Gross part', (funding) => funding.gross_part_eur),
          part('Net part', (funding) => funding.net_part_eur),
        ]
      : []),
    ...(isShare
      ? [
          amount(
            'CORDIS ecContribution',
            ({ published_columns }) => published_columns?.ec_contribution_eur ?? null,
          ),
          amount(
            'netEcContribution',
            ({ published_columns }) => published_columns?.net_ec_contribution_eur ?? null,
          ),
        ]
      : []),
  ];
}
