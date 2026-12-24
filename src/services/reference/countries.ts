/**
 * @fileoverview The country list of CORDIS: codes, names in every language it publishes, and the names
 * that the runtime knows in the other languages of the EU and of each country.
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

/** The official languages of the EU. */
const EU_LANGUAGES =
  'bg cs da de el en es et fi fr ga hr hu it lt lv mt nl pl pt ro sk sl sv'.split(' ');

/** Code of Serbia and Montenegro, to which `Intl` gives the name of Serbia. */
const FORMER_COUNTRY = 'YU';

let byLocalName: ReadonlyMap<string, Country> | undefined;

/**
 * Countries by their names in the languages of the EU and in their own main language, as `Intl` has
 * them. Built when a name is not published, which few are.
 */
function namesOfRuntime(): ReadonlyMap<string, Country> {
  if (byLocalName) return byLocalName;
  const byName = new Map<string, Country>();
  const namesIn = (language: string) =>
    new Intl.DisplayNames([language], { type: 'region', fallback: 'none' });
  const everywhere = EU_LANGUAGES.map(namesIn);
  for (const country of COUNTRIES) {
    const { code, iso2 } = country;
    // The ISO code of `DC` is that of the United States.
    if (code === FORMER_COUNTRY || BY_CODE.get(iso2) !== country) continue;
    const { language } = new Intl.Locale(`und-${iso2}`).maximize();
    for (const names of [...everywhere, namesIn(language)]) {
      const name = names.of(iso2);
      if (name) byName.set(countryKey(name), country);
    }
  }
  byLocalName = byName;
  return byName;
}

/** The countries with a name. `St Lucia` finds `Saint Lucia`, unless a name is published that way. */
function withName(text: string): readonly Country[] {
  const key = countryKey(text);
  const published = BY_NAME.get(key) ?? BY_NAME.get(key.replace(/\bst\b/g, 'saint'));
  if (published || key === '') return published ?? [];
  const country = namesOfRuntime().get(key);
  return country ? [country] : [];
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
