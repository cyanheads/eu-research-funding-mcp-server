/**
 * @fileoverview Read one layer of terminated HTML character references in published text.
 * @module services/text/decode-entities
 */

import { decodeHTMLStrict } from 'entities';

/** Keep unknown names and invalid code points literal. Use an ordinary space for &nbsp;. */
export function decodeEntities(text: string): string {
  return text.replace(
    /&(?:#(\d{1,7})|#x([\da-f]{1,6})|[a-z][a-z0-9]*);/gi,
    (whole, decimal?: string, hex?: string) => {
      if (!decimal && !hex) {
        if (/^&nbsp;$/i.test(whole)) return ' ';
        return decodeHTMLStrict(
          /^&(?:amp|apos|gt|lt|quot);$/i.test(whole) ? whole.toLowerCase() : whole,
        );
      }
      const code = decimal ? Number(decimal) : Number.parseInt(hex ?? '', 16);
      return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)
        ? String.fromCodePoint(code)
        : whole;
    },
  );
}
