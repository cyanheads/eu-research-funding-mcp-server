/**
 * @fileoverview The country list of CORDIS: codes and names in every language it publishes.
 * @module services/reference/countries
 */

import { nameKey } from '@/services/text/normalize.js';
import { COUNTRY_NAMES, ISO2_CODES, USUAL_NAMES } from './country-names.js';
import { closestValues } from './suggestions.js';

export interface Country {
  /** EU code, as stored and returned everywhere: `EL` for Greece and `UK` for the United Kingdom. */
  code: string;
  /**
   * ISO 3166-1 alpha-2 code. It differs from `code` for Greece and the United Kingdom, and for `DC`,
   * under which one participant in the United States is published.
   */
  iso2: string;
  iso3: string;
  /** English name. */
  name: string;
}

interface NamedCountry extends Country {
  /** Every name that is looked up, the English one first. */
  names: string[];
}

const COUNTRIES: readonly NamedCountry[] = Object.entries(COUNTRY_NAMES)
  .map(([code, entry]) => {
    const [iso3 = '', name = '', ...others] = entry.split('|');
    const names = [name, ...others, ...(USUAL_NAMES[code] ?? [])];
    return { code, iso2: ISO2_CODES[code] ?? code, iso3, name, names };
  })
  .sort((a, b) => (a.code < b.code ? -1 : 1));

/** A name without the words that people leave out. */
function countryKey(name: string): string {
  return nameKey(name)
    .replace(/\b(?:and|the)\b/g, ' ')
    .replace(/ +/g, ' ')
    .trim();
}

/** The last of several entries with one key counts, so an EU code goes before an ISO code. */
const BY_CODE: ReadonlyMap<string, Country> = new Map([
  ...COUNTRIES.map((country) => [country.iso3, country] as const),
  ...COUNTRIES.map((country) => [country.iso2, country] as const),
  ...COUNTRIES.map((country) => [country.code, country] as const),
]);

/** A name such as `Holy See/Vatican City` is also looked up by each of its halves. */
const BY_NAME: ReadonlyMap<string, readonly Country[]> = (() => {
  const byName = new Map<string, Set<Country>>();
  for (const country of COUNTRIES) {
    for (const name of country.names.flatMap((name) => [name, ...name.split('/')])) {
      const key = countryKey(name);
      byName.set(key, (byName.get(key) ?? new Set()).add(country));
    }
  }
  return new Map(Array.from(byName, ([key, countries]) => [key, [...countries]]));
})();

/** The countries with a name. `St Lucia` finds `Saint Lucia`, unless a name is published that way. */
function withName(text: string): readonly Country[] {
  const key = countryKey(text);
  return BY_NAME.get(key) ?? BY_NAME.get(key.replace(/\bst\b/g, 'saint')) ?? [];
}

/**
 * The country an EU code, an ISO alpha-2 or alpha-3 code, or a name stands for, ignoring case,
 * accents, and punctuation. Null when it stands for none, or for several.
 */
export function findCountry(text: string): Country | null {
  const code = text.replace(/[\s.]/g, '').toUpperCase();
  const [named, another] = withName(text);
  return BY_CODE.get(code) ?? (another ? null : (named ?? null));
}

/** What to pass instead of a text that stands for no country: the codes of a shared name, else close names. */
export function suggestCountries(text: string): string[] {
  const sharing = withName(text);
  if (sharing.length > 1) return sharing.map(({ code }) => code);
  return closestValues(
    text,
    COUNTRIES.map(({ code, name, names }) => ({
      texts: names,
      value: findCountry(name) ? name : code,
    })),
  );
}

/** Every country, by code. */
export function listCountries(): readonly Country[] {
  return COUNTRIES;
}
