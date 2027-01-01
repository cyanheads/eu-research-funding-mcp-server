/**
 * @fileoverview Reads an ORCID iD in the ways people write one.
 * @module services/text/orcid
 */

/** The word before an iD, the address, or one after the other, as in `ORCID: https://orcid.org/...`. */
const PREFIX = /^(?:orcid(?!\.)(?:\s*id)?\s*:?\s*)?(?:(?:https?:\/\/)?(?:www\.)?orcid\.org\/)?/i;

/** The last character of an iD, computed from the 15 digits before it (ISO 7064 MOD 11-2). */
function checkCharacter(digits: string): string {
  let sum = 0;
  for (const digit of digits) sum = (sum + Number(digit)) * 2;
  const check = (12 - (sum % 11)) % 11;
  return check === 10 ? 'X' : String(check);
}

/**
 * An iD as `0000-0002-1825-0097`, with a capital `X` where it ends in one. Takes it bare or as a
 * URL, with any dashes or none. Null when it has the wrong length or its check character is wrong.
 */
export function parseOrcid(text: string): string | null {
  // The rest of an address after the iD goes, but not a second line.
  const [, written = ''] = /^([^/?#]*)(?:[/?#].*)?$/.exec(text.trim().replace(PREFIX, '')) ?? [];
  return canonicalOrcid(written);
}

/** Checks the bare iD on an author record without accepting trailing URL components. */
export function canonicalOrcid(written: string): string | null {
  const id = written.replace(/[\s\p{Pd}\u2212]/gu, '').toUpperCase();
  if (!/^\d{15}[\dX]$/.test(id) || checkCharacter(id.slice(0, 15)) !== id.at(-1)) return null;
  return id.replace(/.{4}(?=.)/g, '$&-');
}
