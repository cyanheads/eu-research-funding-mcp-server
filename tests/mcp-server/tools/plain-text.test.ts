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
    ['x<sup>0123456789+-=()</sup>', 'x⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾'],
    ['y<sub>0123456789+-=()</sub>', 'y₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎'],
    ['<p>(TRL)<sup>1 </sup>at</p>', '(TRL)¹ at'],
    ['<p>x<sup> 1 </sup>y</p>', 'x ¹ y'],
    ['<p><em><sup>1 </sup>Technology</em></p>', '¹ Technology'],
    ['<p>[3] <sup> </sup><a href="https://example.org">ETIP</a></p>', '[3] ETIP'],
    ['a <sub> </sub>b and c <sup></sup>d', 'a b and c d'],
    ['see <sup>[1]</sup> here', 'see [1] here'],
    ['foo <sup>bar</sup> baz', 'foo bar baz'],
    ['<p>10<sup class="x">5</sup> cells</p>', '10⁵ cells'],
    [
      '<p>CO<sub id="s1" data-chem="1">2</sub> and H<jats:inf class="k">2</jats:inf>O</p>',
      'CO₂ and H₂O',
    ],
    ['<p><sup><b>2</b></sup> and <sup>1 2</sup></p>', '2 and 1 2'],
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

  it('stays linear on adversarial unclosed, nested, and repeated sup/sub shapes', () => {
    const start = process.cpuUsage();
    expect(toPlainText('<sup '.repeat(50_000))).toBe('<sup '.repeat(50_000).trimEnd());
    expect(toPlainText('<sup class="a" '.repeat(25_000))).toBe(
      '<sup class="a" '.repeat(25_000).trimEnd(),
    );
    expect(toPlainText(`${'<sup>'.repeat(25_000)}2${'</sup>'.repeat(25_000)}`)).toBe('²');
    expect(toPlainText(`<sup>${'1'.repeat(50_000)}</sup>`)).toBe('¹'.repeat(50_000));
    expect(toPlainText(`a <sup>${' '.repeat(50_000)}</sup>b`)).toBe('a b');
    expect(toPlainText(`${'a'.repeat(50_000)}\n`)).toBe('a'.repeat(50_000));
    expect(toPlainText('  \r\n'.repeat(25_000))).toBe('');
    const { user, system } = process.cpuUsage(start);
    expect(user + system).toBeLessThan(2_000_000);
  });
});

describe('toPlainLine', () => {
  it('gives one line, whatever breaks the published title has', () => {
    expect(toPlainLine('Cells\n  under <br/>load\u2028and <i>heat</i>')).toBe(
      'Cells under load and heat',
    );
  });
});
