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

  it.each([
    ['<a:msup> <a:mn>10</a:mn> <a:mrow><a:mo>−</a:mo> <a:mn>8</a:mn></a:mrow> </a:msup>', '10⁻⁸'],
    ['<msub><mi>H</mi><mn>2</mn></msub>O', 'H₂O'],
    ['<msubsup><mi>x</mi><mn>2</mn><mn>+3</mn></msubsup>', 'x₂⁺³'],
    ['<mml:mfrac><mml:mn>1</mml:mn><mml:mn>2</mml:mn></mml:mfrac>', '1/2'],
    ['<msqrt><mi>s</mi></msqrt>', '√s'],
    [
      '<mmultiscripts><mi>Te</mi><mprescripts/><none/><mrow><mn>117</mn><mo>,</mo><mn>119</mn></mrow></mmultiscripts>',
      'Te 117,119',
    ],
    ['<c:mn>2</c:mn><c:mtext> </c:mtext><c:mi>Hz</c:mi>', '2 Hz'],
    ['<mn>1</mn><mn>2</mn>', '1 2'],
    ['<math><mn>1</mn><mfrac><mn>1</mn><mn>2</mn></mfrac></math>', '1 1/2'],
    ['<msup><mn>10</mn><mn>1.5</mn></msup>', '10^(1.5)'],
    [
      '<g:msubsup><g:mn>9</g:mn><g:mrow><g:mo>−</g:mo><g:mn>0.04</g:mn></g:mrow><g:mrow><g:mo>+</g:mo><g:mn>0.03</g:mn></g:mrow></g:msubsup>',
      '9_(−0.04)^(+0.03)',
    ],
    ['A <none> flag', 'A <none> flag'],
    ['Set <NONE  > or <none> twice', 'Set <NONE > or <none> twice'],
    ['<none></none><mml:none/><none />x', 'x'],
    ['<math><none> </none><mi>y</mi></math>', 'y'],
    ['<msub><mi>x</mi><mn>−1.2</mn></msub>', 'x_(−1.2)'],
    ['<mml:msup><mi>a</mi><mi>b</mi></mml:msup>', 'a^(b)'],
    ['<msup><mi>e</mi><mrow><mi>x</mi><mo>+</mo><mn>1</mn></mrow></msup>', 'e^(x+1)'],
    ['<msup><mn>2</mn><msup><mi>x</mi><mn>2</mn></msup></msup>', '2^(x²)'],
    ['<msup><mn>2</mn><mn>3</mn>', '2³'],
    ['<msup><mn>2</mn><mn>3.5', '2^(3.5)'],
    ['<mi>x</mi> and <mn>2</mn> <LOQ> $x^2$ &foo;', 'x and 2 <LOQ> $x^2$ &foo;'],
  ])('renders the MathML fragment %j', (published, expected) => {
    expect(toPlainText(published)).toBe(expected);
  });

  it('puts paragraphs on lines of their own, and drops the line breaks of the file', () => {
    const published =
      '<jats:title>Aim</jats:title>\n   <jats:p>We test\n   cells.</jats:p>\n   <jats:p>They last.</jats:p>';
    expect(toPlainText(published)).toBe('Aim\n\nWe test cells.\n\nThey last.');
    expect(toPlainText('One<br/>two<br>three')).toBe('One\ntwo\nthree');
  });

  it('drops the alternate SVG formula only when the MathML is present', () => {
    const image = '<svg:svg class="svg-formula"><svg:image xlink:href="x.svg"/></svg:svg>';
    const formula = '<math><mi>x</mi></math>';
    expect(toPlainText(`${formula}<span>${image}</span> is positive`)).toBe('x is positive');
    expect(toPlainText(`<m:math><m:mi>y</m:mi></m:math> ${image}`)).toBe('y');
    expect(toPlainText(image)).toBe(image);
    expect(toPlainText(`<math><mi/></math>${image}`)).toBe(image);
    expect(toPlainText(`${formula} ${image}only`)).toBe('x only');
    const annotated = '<svg:svg class="svg-formula"><svg:image alt="units"/></svg:svg>';
    expect(toPlainText(`${formula}${annotated}`)).toBe(`x${annotated}`);
    const labelled = '<svg:svg class="svg-formula"><svg:text>y</svg:text></svg:svg>';
    expect(toPlainText(`${formula}${labelled}`)).toBe(`x${labelled}`);
    const chart = '<svg:svg class="chart"><svg:image xlink:href="x.svg"/></svg:svg>';
    expect(toPlainText(`${formula}${chart}`)).toBe(`x${chart}`);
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
