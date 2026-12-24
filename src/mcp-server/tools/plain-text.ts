/**
 * @fileoverview Turns titles and abstracts that a publisher deposited with markup into plain text.
 * @module mcp-server/tools/plain-text
 */

import { shiftScriptDigits } from '@/services/text/script-digits.js';

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  nbsp: ' ',
  quot: '"',
};

/** Some texts are escaped twice, as in `&amp;lt;sub&amp;gt;`. */
const MAX_ESCAPES = 3;

const ATTRIBUTES = String.raw`(?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))*\s*\/?`;

/** Elements of HTML and of JATS, the format of journal articles, that start or end a line. */
const BLOCK = new RegExp(
  String.raw`<\/?(?:jats:)?(?:br|div|h[1-6]|li|list|list-item|ol|p|sec|table|title|tr|ul)${ATTRIBUTES}>`,
  'gi',
);

/** Other elements, by name, since a text can hold angle brackets of its own. */
const INLINE = new RegExp(
  String.raw`<\/?(?:(?:jats|mml):[\w-]+|a|b|em|font|i|inf|italic|math|scp?|small|span|strong|sub|sup|td|tt|u)${ATTRIBUTES}>`,
  'gi',
);

/** With the space before it, which is the line break of a file and not part of `CO<sub>2</sub>`. */
const RAISED_OR_LOWERED = /( ?)<((?:jats:)?(?:inf|sub|sup))(?:\s[^<>]*)?>([^<>]*)<\/\2\s*>/gi;

function decodeEntities(text: string): string {
  return text.replace(
    /&(?:#(\d{1,7})|#x([\da-f]{1,6})|(amp|apos|gt|lt|nbsp|quot));/gi,
    (whole, decimal?: string, hex?: string, name?: string) => {
      if (name) return ENTITIES[name.toLowerCase()] ?? whole;
      const code = decimal ? Number(decimal) : Number.parseInt(hex ?? '', 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    },
  );
}

/** `10<sup>5</sup>` as `10⁵`, since `105` would be another number. Letters and blank tags stay as they are. */
function shiftDigits(before: string, element: string, content: string): string {
  const trimmed = content.trim();
  const shifted = shiftScriptDigits(trimmed, /sup$/i.test(element) ? 'sup' : 'sub');
  if (shifted === null) return `${before}${content}`;
  const start = content.indexOf(trimmed);
  return `${content.slice(0, start)}${shifted}${content.slice(start + trimmed.length)}`;
}

/**
 * The text without HTML, JATS, and MathML elements, with entities decoded and each paragraph on
 * lines of its own. A text without markup keeps its line breaks.
 */
export function toPlainText(published: string): string {
  let text = published;
  for (let pass = 0; pass < MAX_ESCAPES && text.includes('&'); pass += 1) {
    text = decodeEntities(text);
  }
  // In a marked-up text the line breaks are those of the file.
  if (text.search(BLOCK) >= 0) text = text.replace(/\s+/g, ' ');
  return text
    .replace(/[^\S\n]+/g, ' ')
    .replace(RAISED_OR_LOWERED, (_, before: string, element: string, content: string) =>
      shiftDigits(before, element, content),
    )
    .replace(BLOCK, '\n')
    .replace(INLINE, '')
    .replace(/ {2,}/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** {@link toPlainText} on one line, for a title or a name. */
export function toPlainLine(published: string): string {
  return toPlainText(published).replace(/\s+/g, ' ');
}
