/**
 * @fileoverview Tests for taking markup out of titles and abstracts without changing what they say.
 * @module tests/mcp-server/tools/plain-text.test
 */

import { describe, expect, it } from 'vitest';
import { toPlainLine, toPlainText } from '@/mcp-server/tools/plain-text.js';

describe('toPlainText', () => {
  it.each([
    ['HTML elements', 'A <i>new</i> <b class="x">cell</b>', 'A new cell'],
    ['elements of JATS', '<jats:italic>In vitro</jats:italic> tests', 'In vitro tests'],
    ['MathML', '<mml:math><mml:mi>x</mml:mi></mml:math> grows', 'x grows'],
    [
      'entities',
      'R&amp;D &lt; 5&nbsp;years &quot;ahead&quot; &#8211; &#x2013;',
      'R&D < 5 years "ahead" – –',
    ],
    ['markup that was escaped twice', 'CO&amp;lt;sub&amp;gt;2&amp;lt;/sub&amp;gt; use', 'CO₂ use'],
  ])('takes out %s', (_, published, plain) => {
    expect(toPlainText(published)).toBe(plain);
  });

  it.each([
    ['10<sup>5</sup> cells', '10⁵ cells'],
    ['10<sup>-12</sup> m', '10⁻¹² m'],
    ['10<sup>−3</sup> and 10<sup>–3</sup>', '10⁻³ and 10⁻³'],
    ['CO <sub>2</sub> and H<jats:sub>2</jats:sub>O', 'CO₂ and H₂O'],
    ['the 5<sup>th</sup> year', 'the 5th year'],
    ['x<sub>max</sub>', 'xmax'],
  ])('keeps %j another number than its digits in a row', (published, plain) => {
    expect(toPlainText(published)).toBe(plain);
  });

  it.each([
    'Cells with p<0.05 and q>0.1',
    'Ages <5 and >65',
    'The <110> axis',
    'From <http://example.org/a> on',
    'if a<b and b>c',
    'AT&T and R&D; &unknown; &#0;',
    'Price in $ * [x] _y_',
  ])('leaves %j as it is', (text) => {
    expect(toPlainText(text)).toBe(text);
  });

  it('puts paragraphs on lines of their own, and drops the line breaks of the file', () => {
    const published =
      '<jats:title>Aim</jats:title>\n   <jats:p>We test\n   cells.</jats:p>\n   <jats:p>They last.</jats:p>';
    expect(toPlainText(published)).toBe('Aim\n\nWe test cells.\n\nThey last.');
    expect(toPlainText('One<br/>two<br>three')).toBe('One\ntwo\nthree');
  });

  it('keeps the line breaks of a text without markup', () => {
    expect(toPlainText(' First line \nsecond\n\n\n\nthird ')).toBe('First line\nsecond\n\nthird');
  });

  it('gives nothing for markup alone', () => {
    expect(toPlainText('<jats:p> </jats:p>')).toBe('');
  });
});

describe('toPlainLine', () => {
  it('gives one line, whatever breaks the published title has', () => {
    expect(toPlainLine('Cells\n  under <br/>load\u2028and <i>heat</i>')).toBe(
      'Cells under load and heat',
    );
  });
});
