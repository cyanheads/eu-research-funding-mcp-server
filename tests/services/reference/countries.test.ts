/**
 * @fileoverview Tests for finding a country by a code or a name.
 * @module tests/services/reference/countries.test
 */

import { describe, expect, it } from 'vitest';
import { findCountry, listCountries, suggestCountries } from '@/services/reference/countries.js';

describe('a country', () => {
  it.each([
    ['EL', ['EL', 'gr', 'GRC', 'Greece', 'GREECE', 'Grèce', 'Griechenland', 'Hellenic Republic']],
    [
      'UK',
      ['UK', 'GB', 'gbr', 'U.K.', 'u k', 'Great Britain', 'the United Kingdom', 'Royaume-Uni'],
    ],
    ['US', ['US', 'USA', 'U.S.A.', 'United States', 'the United States of America']],
    ['CZ', ['CZ', 'CZE', 'Czechia', 'Czech Republic', 'The Czech Republic']],
    ['TR', ['Turkey', 'Türkiye', 'Turkiye', 'Türkiye'.normalize('NFD')]],
    ['NL', ['NL', 'Netherlands', 'The Netherlands', 'Holland']],
    ['CI', ['Côte d’Ivoire', "Cote d'Ivoire", 'COTE D IVOIRE', 'Ivory Coast']],
    ['BA', ['Bosnia and Herzegovina', 'Bosnia & Herzegovina', 'Bosnia-Herzegovina', 'Bosnia']],
    ['TT', ['Trinidad and Tobago', 'Trinidad & Tobago']],
    ['LC', ['Saint Lucia', 'St. Lucia', 'st lucia']],
    ['KN', ['Saint Kitts and Nevis', 'St Kitts & Nevis']],
    ['VA', ['Holy See/Vatican City', 'Holy See', 'Vatican City']],
    ['KR', ['South Korea', 'Republic of Korea', 'KOR']],
    ['KP', ['North Korea', "Democratic People's Republic of Korea"]],
    ['CD', ['Democratic Republic of the Congo', 'DR Congo', 'COD']],
    ['CG', ['Congo', 'Republic of the Congo', 'Congo-Brazzaville']],
    ['MK', ['North Macedonia', 'FYROM', 'MKD']],
    ['XK', ['Kosovo', 'XK', 'XKX']],
    ['AT', [' at ', 'Österreich', 'Osterreich', 'Austria']],
    ['IE', ['Ireland', 'Republic of Ireland']],
    ['GE', ['Georgia', 'GEO']],
    ['DC', ['DC', 'District of Columbia']],
  ])('%s is found by every usual way to write it', (code, texts) => {
    expect(texts.map((text) => [text, findCountry(text)?.code])).toEqual(
      texts.map((text) => [text, code]),
    );
  });

  it.each([
    ['EL', ['Ελλάδα', 'ΕΛΛΑΔΑ', 'Ελλάδα'.normalize('NFD'), 'Гърция', 'Görögország', 'Řecko']],
    ['HU', ['Magyarország', 'Ungarn', 'Maďarsko', 'Unkari']],
    ['FI', ['Suomi', 'Soome']],
    ['SE', ['Sverige', 'Zviedrija']],
    ['DE', ['Nemecko', 'Tyskland', 'Vokietija', 'an Ghearmáin']],
    ['CZ', ['Česko', 'Cesko', 'Csehország']],
    ['UA', ['Україна', 'Ukrajina']],
    ['IS', ['Ísland', 'Island']],
    ['JP', ['日本', 'Japāna']],
    ['US', ['Sjedinjene Američke Države', 'Yhdysvallat']],
    ['RS', ['Србија', 'Srbija', 'Szerbia']],
    ['UK', ['Spojené kráľovstvo', 'Storbritannien']],
  ])('%s is found by its name in its own language and those of the EU', (code, texts) => {
    expect(texts.map((text) => [text, findCountry(text)?.code])).toEqual(
      texts.map((text) => [text, code]),
    );
  });

  it.each(['Atlantis', 'Korea', 'EU', 'Europe', 'XX', '', '--', 'Belgium and France'])(
    'is not found by %j',
    (text) => {
      expect(findCountry(text)).toBeNull();
    },
  );

  it('is not guessed from a name that two have', () => {
    for (const text of ['St. Martin', 'St Martin', 'San Martín']) {
      expect(findCountry(text)).toBeNull();
      expect(suggestCountries(text)).toEqual(['MF', 'SX']);
    }
    expect(findCountry('Saint Martin')?.code).toBe('MF');
    expect(findCountry('Sint Maarten')?.code).toBe('SX');
  });

  it('comes with its codes and its English name', () => {
    expect(findCountry('Greece')).toMatchObject({
      code: 'EL',
      iso2: 'GR',
      iso3: 'GRC',
      name: 'Greece',
    });
    expect(findCountry('GB')).toMatchObject({ code: 'UK', iso2: 'GB', iso3: 'GBR' });
  });
});

describe('the list of countries', () => {
  it('has each once, in the order of their codes', () => {
    const codes = listCountries().map(({ code }) => code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes).toEqual(codes.toSorted());
    expect(codes).toEqual(expect.arrayContaining(['EL', 'UK', 'XK', 'PT']));
    expect(codes).not.toEqual(expect.arrayContaining(['GR']));
  });

  it.each(['code', 'iso2', 'iso3', 'name'] as const)(
    'leads back to each country by its %s',
    (field) => {
      // The one participant under `DC` is published with the ISO codes of the United States.
      const isShared = field.startsWith('iso');
      const wrong = listCountries()
        .filter((country) => !(isShared && country.code === 'DC'))
        .filter((country) => findCountry(country[field])?.code !== country.code);
      expect(wrong).toEqual([]);
    },
  );

  it('has codes in the form of each standard', () => {
    for (const { code, iso2, iso3 } of listCountries()) {
      expect([code, iso2, iso3]).toEqual([
        expect.stringMatching(/^[A-Z]{2}$/),
        expect.stringMatching(/^[A-Z]{2}$/),
        expect.stringMatching(/^[A-Z]{3}$/),
      ]);
    }
  });
});

describe('the countries suggested for an unknown one', () => {
  it.each([
    ['Korea', ['North Korea', 'South Korea']],
    ['Germony', ['Germany']],
    ['Portugl', ['Portugal']],
  ])('are those close to %s, as names that are accepted', (text, names) => {
    const suggestions = suggestCountries(text);
    expect(suggestions.slice(0, names.length).toSorted()).toEqual(names);
    expect(suggestions.filter((name) => findCountry(name) === null)).toEqual([]);
  });

  it('are none for a text like nothing', () => {
    expect(suggestCountries('qqqq')).toEqual([]);
  });
});
