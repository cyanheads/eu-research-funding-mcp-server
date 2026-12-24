/**
 * @fileoverview Amounts of money: cents as euros, and the check of a range that a caller typed.
 * @module services/text/amounts
 */

import { validationError } from '@cyanheads/mcp-ts-core/errors';

/** Integer cents as euros. Null stays null. */
export function centsToEuros(cents: number | null): number | null {
  return cents === null ? null : cents / 100;
}

/** One end of a range of amounts: its input name and what the caller sent. */
interface AmountInput {
  field: string;
  value: number | undefined;
}

/** Throws `ValidationError` with reason `invalid_range` when the least amount is above the most. */
export function assertAmountRange(least: AmountInput, most: AmountInput): void {
  if (least.value === undefined || most.value === undefined || least.value <= most.value) return;
  throw validationError(`${least.field} (${least.value}) is above ${most.field} (${most.value}).`, {
    reason: 'invalid_range',
    field: least.field,
  });
}
