/**
 * @fileoverview Tests for reading an ORCID iD in the ways people write and paste one.
 * @module tests/mcp-server/tools/orcid.test
 */

import { describe, expect, it } from 'vitest';
import { parseOrcid } from '@/mcp-server/tools/orcid.js';

describe('parseOrcid', () => {
  it.each([
    '0000-0002-1825-0097',
    '0000000218250097',
    ' 0000 0002 1825 0097 ',
    '0000\u20130002\u20131825\u20130097',
    '0000\u20110002\u20111825\u20110097',
    '0000\u22120002\u22121825\u22120097',
    'https://orcid.org/0000-0002-1825-0097',
    'http://www.orcid.org/0000-0002-1825-0097/',
    'orcid.org/0000-0002-1825-0097?lang=en',
    'https://orcid.org/0000-0002-1825-0097#works',
    'ORCID: 0000-0002-1825-0097',
    'ORCID iD 0000-0002-1825-0097',
    'ORCID: https://orcid.org/0000-0002-1825-0097',
    'ORCID iD: orcid.org/0000-0002-1825-0097',
  ])('reads %j', (written) => {
    expect(parseOrcid(written)).toBe('0000-0002-1825-0097');
  });

  // The sum is 4 for the digits up to 2, and 12 - 4 is 8. Up to 1 it is 2, and 10 is written as X.
  it.each([
    ['0000-0000-0000-0028', '0000-0000-0000-0028'],
    ['0000-0000-0000-001X', '0000-0000-0000-001X'],
    ['0000-0000-0000-001x', '0000-0000-0000-001X'],
  ])('checks the last character of %s', (written, id) => {
    expect(parseOrcid(written)).toBe(id);
  });

  it.each([
    ['a wrong check digit', '0000-0002-1825-0098'],
    ['two digits in each other\u2019s place', '0000-0002-1852-0097'],
    ['a digit where X belongs', '0000-0000-0000-0010'],
    ['an X before the end', '0000-0002-182X-0097'],
    ['a digit too few', '0000-0002-1825-009'],
    ['a digit too many', '0000-0002-1825-00977'],
    ['two iDs', '0000-0002-1825-0097, 0000-0000-0000-0028'],
    ['a name', 'A. Example'],
    ['the address alone', 'https://orcid.org/'],
    ['nothing', ' '],
    ['an iD with a second line', '0000-0002-1825-0097?\nx'],
    ['two addresses on two lines', 'orcid.org/0000-0002-1825-0097/\norcid.org/0000-0000-0000-0028'],
    ['a long text', `${'/'.repeat(100_000)}\nx`],
  ])('refuses %s', (_, written) => {
    expect(parseOrcid(written)).toBeNull();
  });
});
