/**
 * @fileoverview Cleans the text values of CORDIS, in the bulk files and in live records: what stands
 * for "no value", and the markup left in long texts.
 * @module services/cordis/source-text
 */

import { nameKey, oneLineText } from '@/services/text/normalize.js';

/** Name of a participant that CORDIS publishes without one. The words are the ones it uses most. */
export const NO_NAME = 'Not available';

/** Title of a deliverable that its project describes with nothing or with `-`. */
export const NO_DESCRIPTION = 'No description published';

/** Names that name nobody, by `organizationKey()`, beside those that {@link publishedText} drops. */
const NAMES_OF_NOBODY = new Set([
  'na',
  'to be decided',
  'to be decided by public tender',
  'to be defined',
  'undefined',
  'unknown',
]);

/** Digits from which on a VAT number is told apart from any other number in a text. */
const VAT_DIGITS = 8;

/** Texts that say no value is published, by {@link nameKey}. */
const NOT_PUBLISHED = new Set(['n a', 'not available']);

/** The five escapes of XML. A text from an XML export can keep them. */
const XML_ESCAPES: Readonly<Record<string, string>> = {
  apos: "'",
  gt: '>',
  lt: '<',
  quot: '"',
};

/** The values that are published, sorted, each once. */
export function sortedUnique(values: readonly (string | null)[]): string[] {
  return [...new Set(values)].filter((value) => value !== null).sort();
}

/** A participant's PIC, which has nine digits. Null for any other organization ID, or for none. */
export function publishedPic(value: string | null | undefined): string | null {
  return value && /^\d{9}$/.test(value) ? value : null;
}

/** Whether a text has something to say. One without a letter or digit, or such as `N/A`, has not. */
function isPublished(text: string): boolean {
  if (!/[\p{L}\p{N}]/u.test(text)) return false;
  // A longer text is none of the few words above.
  return text.length > 20 || !NOT_PUBLISHED.has(nameKey(text));
}

/**
 * A published title, name, code, or other value of one line, as {@link oneLineText}. Null when the
 * source publishes none: a blank, a text without a letter or digit such as `-`, or one that says so,
 * such as `N/A`.
 */
export function publishedText(value: string): string | null {
  const text = oneLineText(value);
  return isPublished(text) ? text : null;
}

/**
 * A long text with its own line breaks, or null as from {@link publishedText}. `<br/>` and `<p>` are
 * line breaks too, and XML escapes are decoded. Other markup is left as published, since the texts
 * also hold angle brackets of their own.
 */
export function publishedProse(value: string): string | null {
  const text = value
    .replace(/<(?:br|p) ?\/?>/gi, '\n')
    .replace(/&(apos|gt|lt|quot);/g, (_, name: string) => XML_ESCAPES[name] ?? '')
    // Escaped twice in places: `R&amp;amp;D`.
    .replace(/&(?:amp;)+/g, '&')
    .trim();
  return isPublished(text) ? text : null;
}

/**
 * Short name of an organization. Null as from {@link publishedText}, and for one that gives its VAT
 * number, which can be a person's.
 */
export function publishedShortName(value: string, vatNumber: string): string | null {
  const digits = vatNumber.replace(/\D/g, '');
  const isVat = digits.length >= VAT_DIGITS && value.replace(/\D/g, '').includes(digits);
  return isVat ? null : publishedText(value);
}

/** Whether a key from `organizationKey()` belongs to a name that stands for an unknown participant. */
export function isNameOfNobody(key: string): boolean {
  return key === '' || NAMES_OF_NOBODY.has(key);
}

/** An address on the web. Null as from {@link publishedText}, and for one with white space inside. */
export function publishedAddress(value: string): string | null {
  const url = publishedText(value);
  return url?.includes(' ') ? null : url;
}

/**
 * Address of an organization's site. Null when its host cannot exist, as in `http://na`, and for an
 * e-mail address in its place, which leads to a person.
 */
export function publishedWebsite(value: string): string | null {
  const url = publishedAddress(value);
  const [, host = ''] = /^(?:https?:\/+)*([^/?#]*)/i.exec(url ?? '') ?? [];
  return /[^.]\.[^.]/.test(host) && !host.includes('@') ? url : null;
}
