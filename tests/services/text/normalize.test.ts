/**
 * @fileoverview Tests for the normal forms of names, codes, identifiers, and amounts.
 * @module tests/services/text/normalize.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import {
  codeKey,
  grantNumberForms,
  nameKey,
  organizationKey,
  organizationKeys,
  parseEuroCents,
  searchForm,
  straightenQuotes,
  vatKey,
  withoutDigraphs,
} from '@/services/text/normalize.js';

describe('searchForm', () => {
  it.each([
    ['CO₂ and H₂O at 10 m²', 'CO2 and H2O at 10 m2'],
    ['ångström–łódź', 'angstrom–lodz'],
    ['Προϊόν', 'προιον'],
    ['µm and μm', 'μm and μm'],
    ['eﬃcient ﬁlms', 'efficient films'],
    ['bio\u00addiver\u200bsity', 'biodiversity'],
    ['Battery™ (Nº 1)', 'Battery™ (No 1)'],
    ['plain ASCII, As Typed', 'plain ASCII, As Typed'],
    ['', ''],
  ])('is %j as %j', (text, form) => {
    expect(searchForm(text)).toBe(form);
    expect(searchForm(text.normalize('NFD'))).toBe(form);
  });
});

describe('nameKey', () => {
  it.each([
    'INSTITUT NATIONAL D’ÉTUDES INVENTÉES',
    "Institut National d'Études Inventées",
    'Institut National d’Études Inventées'.normalize('NFD'),
    '  INSTITUT  NATIONAL D ETUDES - INVENTEES. ',
    'Institut\u00a0National (d’études) inventées',
    '"Institut National d\'Etudes Inventees"',
    'ＩＮＳＴＩＴＵＴ national d’études–inventées',
  ])('is one key for the spelling %j', (name) => {
    expect(nameKey(name)).toBe('institut national d etudes inventees');
  });

  it.each([
    ['A.B.C. (EXAMPLE) S.p.A.', 'a b c example s p a'],
    ['Köln & Söhne', 'koln and sohne'],
    ['R&D', 'r and d'],
    ['Örnek Üniversitesi İzmir', 'ornek universitesi izmir'],
    ['ΠΑΝΕΠΙΣΤΉΜΙΟ', 'πανεπιστημιο'],
    ['Straße 7²', 'strasse 72'],
    ['KØBENHAVN Ø', 'kobenhavn o'],
    ['Łódź', 'lodz'],
    ['Οδός', 'οδοσ'],
    ['Colegio Nº 1', 'colegio no 1'],
    ['Example™ Institute', 'example institute'],
  ])('is %j as %j', (name, key) => {
    expect(nameKey(name)).toBe(key);
  });

  it.each(['', ' ', '-', '…!', '“”', '\u0301'])('is empty for %j', (name) => {
    expect(nameKey(name)).toBe('');
  });

  it('keeps names of different organizations apart', () => {
    const names = ['Example University', 'University Example', 'Example Universiteit', 'Example'];
    expect(new Set(names.map(nameKey)).size).toBe(4);
  });
});

describe('organizationKey', () => {
  it.each([
    ['example ev', ['EXAMPLE EV', 'Example e.V.', 'EXAMPLE E. V.']],
    ['example spa', ['EXAMPLE SPA', 'Example S.p.A.', 'EXAMPLE - S.P.A']],
    ['example sarl', ['EXAMPLE SARL', 'Example S.à r.l.', 'EXAMPLE S.A R.L.']],
    ['example ltd', ['EXAMPLE LTD', 'Example Ltd.', 'EXAMPLE LIMITED', 'example (limited)']],
    ['uk centre for examples', ['UK CENTRE FOR EXAMPLES', 'U.K. Centre for Examples']],
  ])('is %s for every way to write it', (key, names) => {
    for (const name of names) expect(organizationKey(name), name).toBe(key);
  });

  it.each([
    ['INSTITUT D’ESSAI', 'institut d essai'],
    ['Plan B Foundation', 'plan b foundation'],
    ['UNLIMITED EXAMPLES', 'unlimited examples'],
    ['3 M EXAMPLE', '3 m example'],
    ['Example & Son', 'example and son'],
    [' - ', ''],
  ])('leaves the rest of %s as its name key', (name, key) => {
    expect(organizationKey(name)).toBe(key);
  });
});

describe('withoutDigraphs', () => {
  it.each([
    ['munchen muenchen', 'munchen munchen'],
    ['aarhus koebenhavn vaexjoe', 'arhus kobenhavn vaxjo'],
    ['xaaex queue', 'xax quu'],
    ['plain spelling', 'plain spelling'],
  ])('turns %s into %s, and leaves that as it is', (key, plain) => {
    expect(withoutDigraphs(key)).toBe(plain);
    expect(withoutDigraphs(plain)).toBe(plain);
  });
});

describe('organizationKeys', () => {
  it.each([
    ['Køgebæk Universitet', ['kogebaek universitet', 'koegebaek universitet']],
    ['Hochschule Mühlström', ['hochschule muhlstrom', 'hochschule muehlstroem']],
    ['Ångfors högskola', ['angfors hogskola', 'aangfors hoegskola']],
    ['WEIẞE STRAẞE', ['weisse strasse']],
    ['Politechnika Łąkowa', ['politechnika lakowa']],
    ['Đorđe Þór', ['dorde thor']],
    ['Example University', ['example university']],
    ['Science & Arts College', ['science and arts college']],
    ['Kunst&Bühne', ['kunst and buhne', 'kunst and buehne']],
  ])('gives the spellings of %s', (name, spellings) => {
    expect(organizationKeys(name)).toEqual(spellings);
    expect(organizationKeys(name.normalize('NFD'))).toEqual(spellings);
  });

  it.each(['', '--', '“”', ' & '])('gives none for %j', (name) => {
    expect(organizationKeys(name)).toEqual([]);
  });
});

describe('codeKey', () => {
  it.each([
    'HORIZON-CL5-2021-D2-01-11',
    'horizon-cl5-2021-d2-01-11',
    ' “HORIZON–CL5—2021\u2011D2\u221201-11” ',
    "'Horizon-CL5-2021-D2-01-11'",
  ])('is one key for %j', (code) => {
    expect(codeKey(code)).toBe('HORIZON-CL5-2021-D2-01-11');
  });

  it('keeps accents, dots, and single spaces', () => {
    expect(codeKey('fp4-Énergie  1C.')).toBe('FP4-ÉNERGIE 1C.');
  });
});

describe('straightenQuotes', () => {
  it('replaces every curly and angled quotation mark and apostrophe', () => {
    expect(straightenQuotes('“a” „b“ «c» ‘d’ l’e')).toBe('"a" "b" "c" \'d\' l\'e');
  });
});

describe('vatKey', () => {
  it.each([
    ['be 0999.999.999', 'BE0999999999'],
    ['XX-12/34', 'XX1234'],
    ['--', ''],
  ])('reads %j as %j', (vat, key) => {
    expect(vatKey(vat)).toBe(key);
  });
});

describe('grantNumberForms', () => {
  it.each([
    ['101000001', ['101000001']],
    ['019991', ['019991', '19991']],
    ['19991', ['19991', '019991']],
    ['1', ['1', '000001']],
    ['0', ['0', '000000']],
    ['zz*0381', ['zz*0381', 'ZZ*0381']],
    ['A1043-8002+8222', ['A1043-8002+8222']],
    [' 101000001\n', ['101000001']],
    ['“101000001”', ['101000001']],
    ["'101000001'", ['101000001']],
    ['101000001/', ['101000001']],
    ['ZZK5-CT-2001-00001//', ['ZZK5-CT-2001-00001']],
    ['ZZK5–CT–2001–00001', ['ZZK5-CT-2001-00001']],
    ['ZZK5\u2011CT\u20112001\u201100001', ['ZZK5-CT-2001-00001']],
    ['https://cordis.europa.eu/project/id/ZZK5%E2%80%93CT', ['ZZK5-CT']],
    ['10.3030/101000001', ['101000001']],
    ['https://doi.org/10.3030/101000001', ['101000001']],
    ['http://dx.doi.org/10.3030/019991', ['019991', '19991']],
    ['doi.org/10.3030/101000001', ['101000001']],
    ['doi: 10.3030/101000001', ['101000001']],
    ['DOI:10.3030/101000001', ['101000001']],
    ['https://cordis.europa.eu/project/id/101000001', ['101000001']],
    ['https://cordis.europa.eu/project/id/101000001/results/de', ['101000001']],
    ['cordis.europa.eu/project/id/101000001?format=json', ['101000001']],
    ['https://cordis.europa.eu/project/id/A1043%2B8222', ['A1043+8222']],
    ['https://cordis.europa.eu/project/id/INVENT', ['INVENT']],
    ['10.3030/invent-ed', ['invent-ed', 'INVENT-ED']],
  ])('gives the spellings of %j to try', (value, forms) => {
    expect(grantNumberForms(value)).toEqual(forms);
  });

  it.each([
    '',
    '/',
    'INVENT',
    'Invented cells 2',
    '1'.repeat(27),
    '101000001; DROP TABLE project',
    'https://example.org/project/id/101000001',
    'https://cordis.europa.eu/project/id/100%',
    'https://cordis.europa.eu/project/id/%2e%2e',
    'https://cordis.europa.eu/project/id/.',
    '10.3030/-*-',
    '10.5555/101000001x y',
  ])('gives none for %j', (value) => {
    expect(grantNumberForms(value)).toEqual([]);
  });

  it('reads a text of any length', () => {
    expect(grantNumberForms(`101000001${'/'.repeat(100_000)}`)).toEqual(['101000001']);
    expect(grantNumberForms(`${'/'.repeat(100_000)}x`)).toEqual([]);
  });
});

describe('parseEuroCents', () => {
  it.each([
    ['0', 0],
    ['1499241', 149_924_100],
    ['172750.08', 17_275_008],
    ['69132040.9', 6_913_204_090],
    ['1234,56', 123_456],
    ['1.005', 101],
    ['1.004999', 100],
    ['0.999', 100],
    ['2.675', 268],
    [' 45.5 ', 4550],
    ['007.10', 710],
  ])('reads %j as %i cents', (value, cents) => {
    expect(parseEuroCents(value)).toBe(cents);
  });

  it.each(['', '  ', '\t'])('reads %j as none', (value) => {
    expect(parseEuroCents(value)).toBeNull();
  });

  it.each(['-5', '1.234,56', '1,234.56', '1 000', '1e5', '.5', '5.', 'n/a', '€5', 'NaN'])(
    'refuses %j',
    (value) => {
      expect(() => parseEuroCents(value)).toThrow(
        expect.objectContaining({ code: JsonRpcErrorCode.ValidationError }),
      );
    },
  );
});
