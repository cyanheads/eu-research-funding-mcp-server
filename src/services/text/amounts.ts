/**
 * @fileoverview Checks amounts of money that a caller typed.
 * @module services/text/amounts
 */

import { validationError } from '@cyanheads/mcp-ts-core/errors';

/** One end of a range of amounts: its input name and what the caller sent. */
export interface AmountInput {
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
