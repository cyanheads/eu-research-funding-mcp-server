/**
 * @fileoverview The tree of programme parts, which CORDIS publishes only through the form of their
 * codes: `HORIZON.2.5.1` lies below `HORIZON.2.5`, and `H2020-Euratom-1.1.` below `H2020-Euratom`.
 * @module services/cordis/part-tree
 */

import { codeKey } from '@/services/text/normalize.js';

/** A part code to compare with others: without its final dot, which most codes of H2020 have. */
export function partKey(code: string): string {
  return codeKey(code).replace(/\.$/, '');
}

/** What the keys below a part start with. The parts of `EURATOM2027` start with `EURATOM`. */
function stemOf(key: string): string {
  return key === 'EURATOM2027' ? 'EURATOM' : key;
}

/** Whether a part lies anywhere below another. Both are given as {@link partKey}. */
export function isPartBelow(key: string, above: string): boolean {
  const stem = stemOf(above);
  return key.startsWith(`${stem}.`) || key.startsWith(`${stem}-`);
}

/**
 * The nearest of these parts above one, or null at the top. A level between them need not have a
 * part of its own. All are given as {@link partKey}.
 */
export function nearestPartAbove(key: string, keys: Iterable<string>): string | null {
  let nearest: string | null = null;
  for (const other of keys) {
    const isNearer = nearest === null || stemOf(other).length > stemOf(nearest).length;
    if (isNearer && isPartBelow(key, other)) nearest = other;
  }
  return nearest;
}
