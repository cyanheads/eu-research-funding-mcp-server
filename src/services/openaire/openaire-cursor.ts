/**
 * @fileoverview The cursor of a product search: a position in the results, bound to the query it
 * belongs to.
 * @module services/openaire/openaire-cursor
 */

import { createHash } from 'node:crypto';
import { validationError } from '@cyanheads/mcp-ts-core/errors';

export interface CursorPosition {
  /** Products served so far. */
  offset: number;
  /** Products that OpenAIRE lists first and this search serves last. */
  postponed: number;
}

function digest({ offset, postponed }: CursorPosition, queryKey: string): string {
  return createHash('sha256')
    .update(`${offset}.${postponed}.${queryKey}`)
    .digest('base64url')
    .slice(0, 22);
}

/** The cursor for a position. `queryKey` is any text that is the same for the same query only. */
export function encodeCursor(position: CursorPosition, queryKey: string): string {
  return `${position.offset}.${position.postponed}.${digest(position, queryKey)}`;
}

/** Returns the position only for a cursor bound to this exact search. */
export function matchingPosition(cursor: string, queryKey: string): CursorPosition | null {
  const match = /^(\d{1,9})\.(\d{1,9})\.([\w-]{22})$/.exec(cursor.trim());
  const position = { offset: Number(match?.[1]), postponed: Number(match?.[2]) };
  return match?.[3] === digest(position, queryKey) ? position : null;
}

/**
 * Reads a cursor. Throws `ValidationError`, reason `invalid_cursor`, for one that is damaged or
 * belongs to another query.
 */
export function decodeCursor(cursor: string, queryKey: string): CursorPosition {
  const position = matchingPosition(cursor, queryKey);
  if (!position) {
    throw validationError('The cursor is damaged or belongs to a search with other filters.', {
      reason: 'invalid_cursor',
    });
  }
  return position;
}
