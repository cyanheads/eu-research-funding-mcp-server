/**
 * @fileoverview The fields that place a page of rows within all of them, and the line that says so.
 * @module mcp-server/tools/page-output
 */

import { z } from '@cyanheads/mcp-ts-core';
import { formatCount } from './money.js';

/** Fields for `output` beside the rows of a page. */
export const PAGE_FIELDS = {
  total: z.number().describe('Rows that match, on all pages together.'),
  offset: z.number().describe('Rows skipped before this page.'),
  next_offset: z
    .number()
    .optional()
    .describe('offset of the next page. Left out when this page reaches the last row.'),
};

interface Page {
  next_offset?: number | undefined;
  offset: number;
  total: number;
}

/** `**32 calls.** Shown: 1 to 20, from offset 0. Next page: offset 20.` */
export function formatPage(
  { next_offset, offset, total }: Page,
  shown: number,
  [one, many]: readonly [one: string, many: string],
): string {
  const range =
    shown === 0
      ? `None shown at offset ${offset}.`
      : `Shown: ${formatCount(offset + 1)} to ${formatCount(offset + shown)}, from offset ${offset}.`;
  return [
    `**${formatCount(total)} ${total === 1 ? one : many}.**`,
    range,
    next_offset === undefined ? '' : `Next page: offset ${next_offset}.`,
  ]
    .filter(Boolean)
    .join(' ');
}
