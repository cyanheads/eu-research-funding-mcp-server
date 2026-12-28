/**
 * @fileoverview Normal forms of names, codes, identifiers, and amounts. A value is stored and
 * looked up through the same function, so both sides always agree.
 * @module services/text/normalize
 */

import { validationError } from '@cyanheads/mcp-ts-core/errors';

/** Letters without a Unicode decomposition, as their plain spelling. */
const PLAIN_LETTERS: ReadonlyMap<string, string> = new Map([
  ['æ', 'ae'],
  ['đ', 'd'],
  ['ð', 'd'],
  ['ħ', 'h'],
  ['ı', 'i'],
  ['ł', 'l'],
  ['ø', 'o'],
  ['œ', 'oe'],
  ['ß', 'ss'],
  ['þ', 'th'],
  // The form of sigma at the end of a word.
  ['ς', 'σ'],
]);

/** German and Nordic vowels spelled as two letters. */
const DIGRAPHS: ReadonlyMap<string, string> = new Map([
  ['ä', 'ae'],
  ['å', 'aa'],
  ['ö', 'oe'],
  ['ø', 'oe'],
  ['ü', 'ue'],
]);

function respell(text: string, letters: ReadonlyMap<string, string>): string {
  return Array.from(text, (char) => letters.get(char) ?? char).join('');
}

/** Sorts after every text that starts with the one in front of it. */
export const LAST_CHARACTER = '\u{10FFFF}';

/** A text on one line, with one space where the source has any stretch of white space. */
export function oneLineText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** The text without any of these characters at its end. */
export function withoutTrailing(text: string, characters: string): string {
  let end = text.length;
  while (end > 0 && characters.includes(text.charAt(end - 1))) end -= 1;
  return text.slice(0, end);
}

/** Whether a text holds these words in a row, as whole words that `between` separates. */
export function holdsWords(text: string, words: string, between = ' '): boolean {
  return `${between}${text}${between}`.includes(`${between}${words}${between}`);
}

/**
 * Text as the full-text indexes hold it, and as queries ask for it: accents and invisible characters
 * removed, letters such as `ø` and `ł` as `o` and `l`, raised and lowered digits as plain ones
 * (`CO₂` as `CO2`), and compatibility forms such as ligatures as the letters they stand for. Only
 * letters outside ASCII are put in lower case, since the index ignores case anyway.
 */
export function searchForm(text: string): string {
  return text.replace(/[[\p{L}\p{N}\p{M}\p{Cf}]--\p{ASCII}]+/gv, (run) =>
    respell(
      run
        .normalize('NFKD')
        .toLowerCase()
        .replace(/[\p{M}\p{Cf}]+/gu, ''),
      PLAIN_LETTERS,
    ),
  );
}

/** Curly and angled quotation marks as `"`, and curly apostrophes as `'`. */
export function straightenQuotes(text: string): string {
  return text.replace(/[“”„«»]/gu, '"').replace(/[‘’]/gu, "'");
}

/**
 * Key of a name, title, or city: {@link searchForm} in lower case, with `&` as `and`, and with every
 * other run of characters that are not letters or digits replaced by one space. Empty when the text
 * has no letter or digit, and an empty key identifies nothing.
 */
export function nameKey(text: string): string {
  if (!/[\p{L}\p{N}]/u.test(text)) return '';
  return searchForm(text)
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Key of an acronym: {@link nameKey} without spaces and with nothing for `&`, so that `Sea Star` and
 * `SEA-STAR` are `seastar`, and `SCR&TOX` is `scrtox`.
 */
export function acronymKey(acronym: string): string {
  return nameKey(acronym.replaceAll('&', ' ')).replaceAll(' ', '');
}

/** Distinct keys to look a typed acronym up under, with `&` and the word `and` read as each other. */
export function acronymKeys(typed: string): string[] {
  const spelledOut = nameKey(typed);
  const withoutAnd = spelledOut.replace(/\band\b/g, '');
  const keys = [acronymKey(typed), ...[spelledOut, withoutAnd].map(acronymKey)];
  return [...new Set(keys)].filter((key) => key !== '');
}

/**
 * Key of an organization's name: {@link nameKey} with letters that stand alone in a row joined, and
 * `limited` as `ltd`. CORDIS files one organization as `EXAMPLE E.V.` and `EXAMPLE EV`, or as
 * `EXAMPLE LTD.` and `EXAMPLE LIMITED`.
 */
export function organizationKey(name: string): string {
  return nameKey(name)
    .replace(/(?<!\S)\p{L}(?: \p{L})+(?!\S)/gu, (letters) => letters.replaceAll(' ', ''))
    .replace(/(?<!\S)limited(?!\S)/g, 'ltd');
}

/**
 * A name key with `ae oe ue aa` as `a o u a`, so that `MÜNCHEN`, `MUENCHEN`, and `MUNCHEN` are one.
 * It tells short names apart less well than the key does: `AAU` and `AU` are two universities.
 */
export function withoutDigraphs(key: string): string {
  return key.replace(/a[ae]+|[ou]e+/g, (vowels) => vowels.charAt(0));
}

/** The distinct keys of a text as typed and with `ä ö ü å ø` as `ae oe ue aa oe`, in this order. */
function keysOf(text: string, toKey: (text: string) => string): string[] {
  if (nameKey(text) === '') return [];
  const spelledOut = respell(text.normalize('NFC').toLowerCase(), DIGRAPHS);
  return [...new Set([text, spelledOut].map(toKey))];
}

/**
 * Distinct keys to look a typed city up under. CORDIS holds both kinds of spelling, often for one
 * city. Empty when the text has no letter or digit.
 */
export function nameKeys(text: string): string[] {
  return keysOf(text, nameKey);
}

/** Distinct keys to look a typed organization up under, as {@link nameKeys} for a city. */
export function organizationKeys(name: string): string[] {
  return keysOf(name, organizationKey);
}

/** A pasted code or number without quotes around it, and with every kind of dash as `-`. */
function plainCode(code: string): string {
  return straightenQuotes(code)
    .replace(/["']/gu, '')
    .replace(/[\p{Pd}\u2212]/gu, '-')
    .trim();
}

/**
 * Key of a topic, call, scheme, or programme part code: quotes dropped, every dash as `-`, runs of
 * white space as one space, upper case. Accents are kept.
 */
export function codeKey(code: string): string {
  return plainCode(code).replace(/\s+/gu, ' ').toUpperCase();
}

/** Refuse punctuation-only lookups before a source read. The caller handles optional blanks. */
export function assertSearchable(value: string, parameter: string, hint?: string): void {
  if (nameKey(value) === '') {
    throw validationError(`${parameter} has no letters or digits.`, {
      reason: 'empty_query',
      parameter,
      ...(hint && { recovery: { hint } }),
    });
  }
}

/** Key of a VAT number: upper case, letters and digits only. Empty when it has none. */
export function vatKey(vat: string): string {
  return vat.toUpperCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

const GRANT_DOI = /^(?:(?:https?:\/\/)?(?:dx\.)?doi\.org\/|doi:\s*)?10\.3030\/([^?#]+)/i;
const PROJECT_URL = /^(?:https?:\/\/)?cordis\.europa\.eu\/project\/id\/([^/?#]+)/i;
const GRANT_NUMBER = /^(?=.*[A-Za-z0-9])[A-Za-z0-9._\-*+/]{1,26}$/;

/** A part of a URL with its `%` escapes read, or as it stands when they cannot be. */
export function decodePercent(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch (error) {
    // A stray `%` is part of what was typed, and no grant number or code holds one.
    if (error instanceof URIError) return text;
    throw error;
  }
}

/**
 * Spellings under which a grant number can be stored, in the order to try them; the first that
 * exists is the project. They are the number as given, without leading zeros, digits padded with
 * zeros to six places, and in upper case. FP6 numbers are cited both with and without the zero.
 *
 * Accepts a bare number, a grant DOI (`10.3030/...`, also as a URL), and a CORDIS project URL, with
 * quotes around it and with any kind of dash. Empty when the value does not look like a grant
 * number: over 26 characters, a character other than letters, digits, and `. _ - * + /`, no letter
 * or digit at all, or a bare value without a digit. Four projects have a number without one, but it
 * is far more often an acronym.
 */
export function grantNumberForms(value: string): string[] {
  const text = plainCode(value);
  const linked = GRANT_DOI.exec(text)?.[1] ?? PROJECT_URL.exec(text)?.[1];
  // Some numbers have a slash inside, and none ends in one.
  const given = withoutTrailing(
    linked === undefined ? text : plainCode(decodePercent(linked)),
    '/',
  );
  if (!GRANT_NUMBER.test(given) || (linked === undefined && !/\d/.test(given))) return [];
  const bare = given.replace(/^0+(?=.)/, '');
  const padded = /^\d+$/.test(bare) ? bare.padStart(6, '0') : bare;
  return [...new Set([given, bare, padded, given.toUpperCase()])];
}

/**
 * Amount in euros as integer cents. Takes a comma or a point as the decimal mark and rounds half a
 * cent up. Null for blank text. Throws `ValidationError`, without the text, for anything else that is
 * not a plain decimal number, such as a sign or a thousands separator.
 */
export function parseEuroCents(value: string): number | null {
  const text = value.trim();
  if (text === '') return null;
  const match = /^(\d+)(?:[.,](\d+))?$/.exec(text);
  if (!match) throw validationError('A value is not an amount in euros.');
  const [, whole = '', fraction = ''] = match;
  const cents = Number(whole + fraction.slice(0, 2).padEnd(2, '0'));
  const roundUp = (fraction[2] ?? '0') >= '5';
  return roundUp ? cents + 1 : cents;
}
