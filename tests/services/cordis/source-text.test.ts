/**
 * @fileoverview Tests for cleaning the text values of CORDIS: what counts as no value, and the markup
 * in long texts.
 * @module tests/services/cordis/source-text.test
 */

import { describe, expect, it } from 'vitest';
import {
  isNameOfNobody,
  publishedAddress,
  publishedProse,
  publishedText,
  publishedWebsite,
} from '@/services/cordis/source-text.js';
import { nameKey } from '@/services/text/normalize.js';

describe('publishedText', () => {
  it.each([
    '',
    '  ',
    '-',
    '.',
    '---',
    ' / ',
    'N/A',
    'n/a',
    'n.a.',
    'Not available',
    'NOT AVAILABLE',
  ])('takes %j as no value', (value) => {
    expect(publishedText(value)).toBeNull();
  });

  it.each([
    [' EXAMPLE ', 'EXAMPLE'],
    ['3', '3'],
    ['NA', 'NA'],
    ['Ω', 'Ω'],
    ['N/A Systems', 'N/A Systems'],
    ['Results are not available', 'Results are not available'],
    ['One\r\r# two\n  three\u2028four\u00a0 five', 'One # two three four five'],
    ["UNIVERSITA CA' FOSCARI  VENEZIA", "UNIVERSITA CA' FOSCARI VENEZIA"],
  ])('keeps %j', (value, text) => {
    expect(publishedText(value)).toBe(text);
  });
});

describe('publishedProse', () => {
  it.each([
    ['One.<br/>Two.<br>Three.<BR />Four.', 'One.\nTwo.\nThree.\nFour.'],
    ['One.<p>Two.<p/>Three.', 'One.\nTwo.\nThree.'],
    ['R&amp;D, R&amp;amp;D, and R&D', 'R&D, R&D, and R&D'],
    ['a &lt; b &gt; c, &quot;x&quot;, it&apos;s', 'a < b > c, "x", it\'s'],
    ['written as &amp;lt; in XML', 'written as &lt; in XML'],
    ['NBSP &nbsp; &alpha;\n&ldquo;β&rdquo; &#0; &foo;', 'NBSP   α\n“β” &#0; &foo;'],
    ['below <5 % and above >7 %', 'below <5 % and above >7 %'],
  ])('reads %j', (value, text) => {
    expect(publishedProse(value)).toBe(text);
  });

  it('keeps the lines of a text and the spaces in them', () => {
    expect(publishedProse(' One\n\n  two  three\r\nfour ')).toBe('One\n\n  two  three\r\nfour');
  });

  it.each(['<br/>', '<p> <br/>', '&lt;&gt;', 'N/A'])('takes %j as no value', (value) => {
    expect(publishedProse(value)).toBeNull();
  });
});

describe('publishedAddress', () => {
  it.each([
    [' https://example.org/a?b=1 ', 'https://example.org/a?b=1'],
    ['https://example.org/a\r\r# b', null],
    ['https://example.org/a b', null],
    ['N/A', null],
  ])('reads %j as %j', (value, url) => {
    expect(publishedAddress(value)).toBe(url);
  });
});

describe('publishedWebsite', () => {
  it.each([
    'https://www.example.org',
    'http://example.org/path?x=a@b',
    'www.example.org',
    'http://http://example.org',
    'HTTPS://EXAMPLE.ORG:8080',
  ])('keeps %s', (url) => {
    expect(publishedWebsite(url)).toBe(url);
  });

  it.each([
    'http://na',
    'http://www/example.org',
    'http://www.',
    'http://',
    'http://-',
    'http://info@example.org',
    'info@example.org',
    'https://example.org\n# b',
    '',
  ])('leaves out %j', (url) => {
    expect(publishedWebsite(url)).toBeNull();
  });
});

it('knows names that stand for no one', () => {
  for (const name of ['', '-', 'NA', 'To be defined', 'TO BE DECIDED', 'UNDEFINED', 'Unknown']) {
    expect(isNameOfNobody(nameKey(name)), name).toBe(true);
  }
  for (const name of ['Nansen', 'Unknown Pleasures Ltd', 'NA Systems']) {
    expect(isNameOfNobody(nameKey(name)), name).toBe(false);
  }
});
