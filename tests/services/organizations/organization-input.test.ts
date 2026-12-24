/**
 * @fileoverview Tests for telling apart the ways to name an organization.
 * @module tests/services/organizations/organization-input.test
 */

import { describe, expect, it } from 'vitest';
import { parseOrganizationInput } from '@/services/organizations/organization-input.js';

describe('a PIC', () => {
  it.each([
    '900000001',
    ' 900 000 001 ',
    'PIC 900000001',
    'pic:900000001',
    'PIC: 900\u00a0000\u00a0001',
  ])('is read from %j', (text) => {
    expect(parseOrganizationInput(text)).toEqual({ kind: 'pic', pic: '900000001' });
  });

  it('is nine digits that would also do as a ROR ID', () => {
    expect(parseOrganizationInput('012345678')).toEqual({ kind: 'pic', pic: '012345678' });
  });

  it.each(['90000000', '9000000010'])('is not read from %s, which is a number', (text) => {
    expect(parseOrganizationInput(text)).toEqual({
      kind: 'name',
      name: text,
      country: null,
      isNumber: true,
      vatKey: null,
    });
  });
});

describe('a ROR ID', () => {
  it.each([
    '0abcdef12',
    ' 0ABCDEF12 ',
    'ror.org/0abcdef12',
    'https://ror.org/0abcdef12',
    'http://www.ror.org/0abcdef12/',
    'HTTPS://ROR.ORG/0ABCDEF12',
  ])('is read from %j', (text) => {
    expect(parseOrganizationInput(text)).toEqual({ kind: 'ror', ror: '0abcdef12' });
  });

  it.each([
    ['a letter that ROR does not use', '0abcdel12'],
    ['a letter among the check digits', '0abcdef1x'],
    ['another first digit', '1abcdef12'],
    ['a character too many', '0abcdef123'],
  ])('is not read from a text with %s', (_, text) => {
    expect(parseOrganizationInput(text)).toMatchObject({ kind: 'name', name: text });
  });
});

describe('a VAT number', () => {
  it.each([
    'BE0999999999',
    'be 0999.999.999',
    'VAT BE 0999 999 999',
    'VAT number: BE-0999-999-999',
    'VAT no. BE0999999999',
  ])('has one key for %j', (text) => {
    expect(parseOrganizationInput(text)).toMatchObject({
      kind: 'name',
      vatKey: 'BE0999999999',
      isNumber: true,
    });
  });

  it.each([
    ['a number of another register', 'HRB 123456', 'HRB123456', true],
    ['a number without a country', '12345678', null, true],
    ['more letters than digits', 'EU Trade 2000 Ltd', 'EUTRADE2000LTD', false],
    ['three digits', 'IT 123', null, false],
    ['as many letters as digits', 'ABCD 1234', 'ABCD1234', false],
    ['a digit in front', '3D 20001 GmbH', null, true],
    ['no digit', 'EXAMPLE UNIVERSITY', null, false],
  ])('is told by its form, as for %s', (_, text, vatKey, isNumber) => {
    expect(parseOrganizationInput(text)).toMatchObject({ kind: 'name', vatKey, isNumber });
  });
});

describe('a name with its country in brackets', () => {
  it.each([
    ['EXAMPLE TRANSPORT LTD. [UK]', 'EXAMPLE TRANSPORT LTD.', 'UK'],
    ['Example Transport Ltd. [gb]', 'Example Transport Ltd.', 'UK'],
    ['Example Transport Ltd.[United Kingdom]', 'Example Transport Ltd.', 'UK'],
    ['Παράδειγμα Α.Ε. [Greece]', 'Παράδειγμα Α.Ε.', 'EL'],
    ['EXAMPLE [TRANSPORT] [UK]', 'EXAMPLE [TRANSPORT]', 'UK'],
    ['EXAMPLE [BE] [UK]', 'EXAMPLE [BE]', 'UK'],
    ['EXAMPLE\nTRANSPORT [UK]', 'EXAMPLE\nTRANSPORT', 'UK'],
    ['EXAMPLE TRANSPORT [no country]', 'EXAMPLE TRANSPORT', null],
    ['EXAMPLE TRANSPORT [ No Country ]', 'EXAMPLE TRANSPORT', null],
  ])('is read from %j', (text, name, code) => {
    expect(parseOrganizationInput(text)).toMatchObject({ kind: 'name', name, country: { code } });
  });

  it.each([
    'EXAMPLE TRANSPORT [Holding]',
    'EXAMPLE TRANSPORT []',
    '[UK] EXAMPLE TRANSPORT',
    '[UK]',
    'EXAMPLE TRANSPORT (UK)',
    'EXAMPLE TRANSPORT [UK] LTD',
  ])('is not read from %j, where the brackets belong to the name', (text) => {
    expect(parseOrganizationInput(text)).toMatchObject({ kind: 'name', name: text, country: null });
  });
});
