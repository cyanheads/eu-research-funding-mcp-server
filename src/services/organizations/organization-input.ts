/**
 * @fileoverview Tells apart the ways to name an organization: a PIC, a ROR ID, a VAT number, a name
 * with its country, and a bare name.
 * @module services/organizations/organization-input
 */

import { findCountry } from '@/services/reference/countries.js';
import { assertSearchable, vatKey } from '@/services/text/normalize.js';
import { NO_COUNTRY } from './types.js';

/** A name, with everything else its text can be. */
export interface NameInput {
  /** The country in brackets after the name. Its code is null for a record without a country. */
  country: { code: string | null } | null;
  /**
   * The text looks like a number of some register, as a VAT number does. It can be a person's, so it
   * is not sent to another service.
   */
  isNumber: boolean;
  kind: 'name';
  name: string;
  /** Key to look a VAT number up by, or null when the text does not have the form of one. */
  vatKey: string | null;
}

/** What a caller typed for an organization. */
export type OrganizationInput =
  { kind: 'pic'; pic: string } | { kind: 'ror'; ror: string } | NameInput;

const PIC = /^(?:PIC:?)?(\d{9})$/i;

/** ROR uses neither `i`, `l`, `o`, nor `u`, and ends in two check digits. */
const ROR = /^(?:https?:\/\/)?(?:(?:www\.)?ror\.org\/)?(0[a-hjkmnp-tv-z\d]{6}\d{2})\/?$/i;

const VAT = /^[A-Z]{2}[A-Z\d]*$/;

function countOf(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0;
}

/** Reads `NAME [CC]`. Brackets around anything but a country belong to the name. */
function splitCountry(text: string): Pick<NameInput, 'country' | 'name'> {
  const [, name, inBrackets] = /^(.*\S)\s*\[([^[\]]+)\]$/su.exec(text) ?? [];
  if (name === undefined || inBrackets === undefined) return { country: null, name: text };
  if (inBrackets.trim().toLowerCase() === NO_COUNTRY) return { country: { code: null }, name };
  const country = findCountry(inBrackets);
  return country ? { country: { code: country.code }, name } : { country: null, name: text };
}

/** A country qualifier alone cannot supply the letters missing from the name. */
export function assertOrganizationInput(
  input: string,
  parameter: 'organization' | 'organizations' | 'partner_of' | 'with_organizations',
): void {
  const { name } = splitCountry(input.trim());
  assertSearchable(
    name,
    parameter,
    `Send a name or identifier with letters or digits in ${parameter}.`,
  );
}

/** Reads what a caller typed for an organization. */
export function parseOrganizationInput(input: string): OrganizationInput {
  const text = input.trim();
  const pic = PIC.exec(text.replace(/\s/g, ''))?.[1];
  if (pic) return { kind: 'pic', pic };
  const ror = ROR.exec(text)?.[1];
  if (ror) return { kind: 'ror', ror: ror.toLowerCase() };
  const key = vatKey(text.replace(/^VAT\b(?:\s*(?:number|no)\b)?/i, ''));
  const digits = countOf(key, /\d/g);
  return {
    kind: 'name',
    ...splitCountry(text),
    isNumber: digits >= 4 && digits > countOf(key, /\p{L}/gu),
    vatKey: VAT.test(key) && digits >= 4 ? key : null,
  };
}
