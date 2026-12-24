/**
 * @fileoverview Adds up participants' shares, keeping apart the two measures that programmes publish.
 * @module services/cordis/share-sums
 */

import { PROGRAMMES } from '@/services/mirror/programmes.js';
import type { ProgrammeCode, ShareSums } from '@/services/mirror/types.js';

/** What {@link addShares} needs of each group, as SQL over `participation` with the alias `x`. */
export const SHARE_SUM_COLUMNS = `
  COUNT(*) AS in_scope, COUNT(x.share_cents) AS published, SUM(x.share_cents) AS share_cents,
  SUM(x.gross_cents) AS gross_cents, SUM(x.net_cents) AS net_cents`;

/** Participations of one programme, added up. A sum is null when none of them publishes the amount. */
export interface ShareSumRow {
  gross_cents: number | null;
  in_scope: number;
  net_cents: number | null;
  prog: ProgrammeCode;
  published: number;
  share_cents: number | null;
}

/** Sum of the amounts that are published, or null when none is. */
export function sumPublished(amounts: readonly (number | null)[]): number | null {
  const published = amounts.filter((amount) => amount !== null);
  return published.length === 0 ? null : published.reduce((sum, amount) => sum + amount, 0);
}

/** The shares of several groups as one sum. Each programme's go to the part of its measure. */
export function addShares(rows: readonly ShareSumRow[]): ShareSums {
  const shares = (column: 'gross' | 'net') =>
    rows
      .filter(({ prog }) => PROGRAMMES[prog].shareColumn === column)
      .map(({ share_cents }) => share_cents);
  return {
    kind: 'share',
    in_scope: rows.reduce((sum, row) => sum + row.in_scope, 0),
    published: rows.reduce((sum, row) => sum + row.published, 0),
    gross_part_cents: sumPublished(shares('gross')),
    net_part_cents: sumPublished(shares('net')),
    ec_contribution_cents: sumPublished(rows.map(({ gross_cents }) => gross_cents)),
    net_ec_contribution_cents: sumPublished(rows.map(({ net_cents }) => net_cents)),
  };
}
