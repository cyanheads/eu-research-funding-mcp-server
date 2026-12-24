/**
 * @fileoverview Tests for converting the HTML of call texts to Markdown, in the forms that the two
 * editors of the portal write.
 * @module tests/services/calls/html-to-markdown.test
 */

import { describe, expect, it } from 'vitest';
import { summarize } from '@/services/calls/call-text.js';
import { htmlToMarkdown } from '@/services/calls/html-to-markdown.js';
import { searchForm } from '@/services/text/normalize.js';

type FlatItem = [kind: 'bullet' | 'ordered', level: number, text: string];

/** A list as the current editor writes it: every item a sibling, with its level in a class. */
function flatList(...items: FlatItem[]): string {
  const lines = items.map(([kind, level, text]) => {
    const indent = level === 0 ? '' : ` class="ql-indent-${level}"`;
    return `<li data-list="${kind}"${indent}><span class="ql-ui" contenteditable="false"></span>${text}</li>`;
  });
  return `<ol>${lines.join('')}</ol>`;
}

function table(...rows: string[][]): string {
  const lines = rows.map(
    (cells) =>
      `<tr>${cells.map((cell) => (cell.startsWith('<td') ? cell : `<td><p>${cell}</p></td>`)).join('')}</tr>`,
  );
  return `<table class="qlbt"><colgroup><col><col></colgroup><tbody>${lines.join('\n')}</tbody></table>`;
}

describe('marked text', () => {
  it.each([
    ['<p><strong>Scope:</strong> all</p>', '**Scope:** all'],
    ['<p><strong>Budget:</strong>5 million</p>', '**Budget**:5 million'],
    ['<p>The<strong> call </strong>opens</p>', 'The **call** opens'],
    ['<p><b>One </b><strong>two</strong></p>', '**One two**'],
    ['<p><strong>One</strong><strong>, two</strong></p>', '**One, two**'],
    ['<p><em>Note</em> and <s>old</s></p>', '*Note* and ~~old~~'],
    ['<p><strong><em>Both</em></strong></p>', '***Both***'],
    ['<p><strong>one <strong>two</strong></strong></p>', '**one two**'],
    ['<p>a<strong>(b)</strong>c</p>', 'a(b)c'],
    ['<p><strong>, </strong>so</p>', ', so'],
    ['<p><strong>&nbsp;</strong>so</p>', 'so'],
    ['<p>price<sup>[1]</sup></p>', 'price\\[1\\]'],
  ])('%s becomes %s', (html, markdown) => {
    expect(htmlToMarkdown(html)).toBe(markdown);
  });

  it('leaves no markers around whole blocks', () => {
    expect(htmlToMarkdown('<strong><p>One</p><p>Two</p></strong>')).toBe('One\n\nTwo');
  });

  it('leaves no stray marker where bold and italic text touch', () => {
    const html = '<p><i>FARM-02 (</i><b>Networks</b><i>)</i></p>';
    expect(htmlToMarkdown(html)).toBe('FARM-02 (**Networks**)');
  });

  it.each([
    ['<i>one</i><b>two</b>', '*one***two**'],
    ['<b>two</b><i>one</i>', '**two***one*'],
    ['<i>Note:</i><b>Late</b>', '*Note*:**Late**'],
    ['<b>Networks</b><i>(new)</i>', '**Networks**(new)'],
    ['<b><i>both</i></b> here', '***both*** here'],
  ])('reads %s as %s', (html, markdown) => {
    expect(htmlToMarkdown(`<p>${html}</p>`)).toBe(markdown);
  });
});

describe('characters that Markdown would read as marks', () => {
  it.each([
    ['5 * 3 * 2 and snake_case', '5 \\* 3 \\* 2 and snake_case'],
    ['_private_ [1] `x`', '\\_private\\_ \\[1\\] \\`x\\`'],
    ['a &lt;b&gt; c, x &lt; y', 'a \\<b> c, x < y'],
    ['&amp;lt; and R&amp;D', '\\&lt; and R&D'],
    ['1. First', '1\\. First'],
    ['2027) First', '2027\\) First'],
    ['- dash', '\\- dash'],
    ['# hash and #tag', '\\# hash and #tag'],
    ['~~old~~ ~5', '\\~~old\\~~ ~5'],
    ['C:\\dir', 'C:\\\\dir'],
  ])('%s is escaped', (text, markdown) => {
    expect(htmlToMarkdown(`<p>${text}</p>`)).toBe(markdown);
  });
});

describe('lists', () => {
  it('that are nested by indentation only become nested', () => {
    const html = flatList(
      ['bullet', 0, 'A'],
      ['bullet', 1, 'A1'],
      ['ordered', 2, 'A1 first'],
      ['ordered', 2, 'A1 second'],
      ['bullet', 1, 'A2'],
      ['bullet', 0, 'B'],
    );
    expect(htmlToMarkdown(html)).toBe(
      '- A\n  - A1\n    1. A1 first\n    2. A1 second\n  - A2\n- B',
    );
  });

  it('whose first item is indented start at the margin', () => {
    const html = flatList(
      ['bullet', 1, 'A'],
      ['bullet', 1, 'B'],
      ['bullet', 2, 'C'],
      ['bullet', 0, 'D'],
    );
    expect(htmlToMarkdown(`<p>Such as:</p>${html}`)).toBe('Such as:\n\n- A\n- B\n  - C\n- D');
  });

  it('count each level on its own, and nested items stand below wide numbers', () => {
    const items = Array.from({ length: 10 }, (_, n) => ['ordered', 0, `item ${n + 1}`] as const);
    const html = flatList(
      ...items.map(([kind, level, text]): ['ordered', number, string] => [kind, level, text]),
      ['ordered', 1, 'below'],
      ['ordered', 0, 'item 11'],
    );
    expect(htmlToMarkdown(html).split('\n').slice(8)).toEqual([
      '9. item 9',
      '10. item 10',
      '    1. below',
      '11. item 11',
    ]);
  });

  it('start again after a list of another kind on the same level', () => {
    const html = flatList(['ordered', 0, 'a'], ['bullet', 0, 'b'], ['ordered', 0, 'c']);
    expect(htmlToMarkdown(html)).toBe('1. a\n- b\n1. c');
  });

  it('that are nested in items stay nested, with paragraphs in them', () => {
    const html =
      '<ul><li><p>A</p><p>More on A</p><ol start="3"><li>three<ul><li>deep</li></ul></li><li>four</li></ol></li><li>B</li></ul>';
    expect(htmlToMarkdown(html)).toBe(
      '- A\n\n  More on A\n\n  3. three\n     - deep\n  4. four\n- B',
    );
  });

  it('can have items on 20 levels, and deeper ones stand on the last of them', () => {
    const levels = Array.from({ length: 24 }, (_, level) => level);
    const html = flatList(...levels.map((level): FlatItem => ['bullet', level, `item ${level}`]));
    expect(htmlToMarkdown(html).split('\n')).toEqual(
      levels.map((level) => `${'  '.repeat(Math.min(level, 20))}- item ${level}`),
    );
  });

  it('number every item of a long list', () => {
    const count = 25_000;
    const lines = htmlToMarkdown(`<ol>${'<li>a</li>'.repeat(count)}</ol>`).split('\n');
    expect(lines).toHaveLength(count);
    expect([lines[0], lines.at(-1)]).toEqual(['1. a', `${count}. a`]);
  });

  it('leave out empty items', () => {
    const html = '<ul><li>A</li><li> </li><li><br></li><li>B</li></ul>';
    const lines = htmlToMarkdown(html).split('\n');
    expect(lines.filter((line) => line !== '')).toEqual(['- A', '- B']);
  });
});

describe('tables', () => {
  it('have their first row as the header', () => {
    expect(
      htmlToMarkdown(`<p>Results:</p>${table(['Topic', 'Budget'], ['A', '5'])}<p>End</p>`),
    ).toBe('Results:\n\n| Topic | Budget |\n| --- | --- |\n| A | 5 |\n\nEnd');
  });

  it('hold the text of a merged cell once', () => {
    const html = table(
      ['Topic', 'Type', 'Budget'],
      ['<td rowspan="2">A</td>', 'RIA', '<td rowspan="3">20</td>'],
      ['IA'],
      ['<td colspan="2">B and C</td>'],
      ['<td colspan="3">All</td>'],
    );
    expect(htmlToMarkdown(html)).toBe(
      [
        '| Topic | Type | Budget |',
        '| --- | --- | --- |',
        '| A | RIA | 20 |',
        '|  | IA |  |',
        '| B and C |  |  |',
        '| All |  |  |',
      ].join('\n'),
    );
  });

  it('keep a cell on one line, with its bars escaped and its lists as bullets', () => {
    const cell = '<td><p>RIA | IA</p><p>and</p><ul><li>one</li><li>two</li></ul></td>';
    expect(htmlToMarkdown(table(['Type', 'Note'], [cell, 'a\\|b<br>c']))).toBe(
      '| Type | Note |\n| --- | --- |\n| RIA \\| IA and • one • two | a\\\\\\|b c |',
    );
  });

  it('leave out empty rows and the columns after the last one with text', () => {
    const html = table(['', '', ''], ['Topic', 'Budget', ''], ['', '', ''], ['A', '', '']);
    expect(htmlToMarkdown(html)).toBe('| Topic | Budget |\n| --- | --- |\n| A |  |');
  });

  it('of one column, or that hold tables, become paragraphs', () => {
    expect(htmlToMarkdown(table(['One'], ['Two | three']))).toBe('One\n\nTwo | three');
    const inner = table(['Topic', 'Budget'], ['A', '5']);
    expect(htmlToMarkdown(table(['Left', `<td>${inner}</td>`]))).toBe(
      'Left\n\n| Topic | Budget |\n| --- | --- |\n| A | 5 |',
    );
  });

  it('can say that a cell covers more places than there are', () => {
    const html = table(
      ['<td colspan="0">A</td>', 'B'],
      ['<td rowspan="500" colspan="-2">C</td>', 'D'],
    );
    expect(htmlToMarkdown(html)).toBe('| A | B |\n| --- | --- |\n| C | D |');
  });
});

describe('a table larger than 10,000 places', () => {
  it('has the merged cells that go past them in a single place', () => {
    const wide = '<td colspan="950" rowspan="10">A</td>';
    // The first one covers 9,500 places, and each of the others would go past 10,000.
    const html = table([wide, wide, 'B'], ...Array.from({ length: 9 }, () => [wide, 'C']));
    const [header = '', , ...rows] = htmlToMarkdown(html).split('\n');
    const cells = (line: string) => line.slice(2, -2).split(' | ');
    expect(cells(header)).toHaveLength(952);
    expect(cells(header).filter((text) => text)).toEqual(['A', 'A', 'B']);
    expect(rows).toHaveLength(9);
    for (const row of rows) expect(cells(row).slice(948)).toEqual(['', '', 'A', 'C']);
  });

  it('counts the merged cells of every table of a text', () => {
    const one = table(['<td colspan="1000">A</td>', 'B'], ['C', 'D']);
    const headers = htmlToMarkdown(one.repeat(12)).match(/^\| A .*$/gm) ?? [];
    const widths = headers.map((line) => line.split(' | ').length);
    expect(widths).toEqual([...Array.from({ length: 10 }, () => 1001), 2, 2]);
    expect(htmlToMarkdown(one).split('\n')[0]?.split(' | ')).toHaveLength(1001);
  });

  it('ends its rows at their last text, below a header that has every column', () => {
    const names = Array.from({ length: 101 }, (_, n) => `c${n}`);
    const rows = Array.from({ length: 99 }, (_, n) => [`r${n}`, '', 'x']);
    const lines = htmlToMarkdown(table(names, ...rows)).split('\n');
    expect(lines.slice(0, 3)).toEqual([
      `| ${names.join(' | ')} |`,
      `|${' --- |'.repeat(101)}`,
      '| r0 |  | x |',
    ]);
    expect(lines).toHaveLength(101);
    // One row fewer, and every row is filled up.
    const [, , row = ''] = htmlToMarkdown(table(names, ...rows.slice(1))).split('\n');
    expect(row).toBe(`| r1 |  | x |${'  |'.repeat(98)}`);
  });
});

describe('links and images', () => {
  it.each([
    ['https://example.org/a b(1).pdf', '[text](https://example.org/a%20b%281%29.pdf)'],
    ['  https://example.org/?a=1&amp;b=2 ', '[text](https://example.org/?a=1&b=2)'],
    ['//example.org/x', '[text](https://example.org/x)'],
    ['www.example.org/x', '[text](https://www.example.org/x)'],
    ['mailto:office@example.org', '[text](mailto:office@example.org)'],
    ['#section', 'text'],
    ['file:///C:/Users/x.docx', 'text'],
    ['javascript:alert(1)', 'text'],
    ['', 'text'],
  ])('to %j', (address, markdown) => {
    expect(htmlToMarkdown(`<p><a href="${address}">text</a></p>`)).toBe(markdown);
  });

  it('keep brackets and marks in their text, and spaces around it', () => {
    expect(
      htmlToMarkdown('<p>See<a href="https://example.org"> the [draft] <b>guide</b> </a>here</p>'),
    ).toBe('See [the \\[draft\\] **guide**](https://example.org) here');
  });

  it('without a text or an address leave nothing behind', () => {
    expect(htmlToMarkdown('<p>a<a href="https://example.org"></a><a name="x"></a>b</p>')).toBe(
      'ab',
    );
  });

  it('show an image by its address, and an embedded one by words', () => {
    expect(
      htmlToMarkdown(
        '<p><img src="https://example.org/a.png" alt="A [map]"> <img src="DATA:image/png;base64,AAAA"> <img alt="x"></p>',
      ),
    ).toBe('![A \\[map\\]](https://example.org/a.png) [embedded image, see the portal page]');
  });
});

describe('elements nested in each other', () => {
  const nested = (levels: number, html: string) =>
    `${'<div>'.repeat(levels)}${html}${'</div>'.repeat(levels)}`;
  const TEXT = '<p>One <b>two</b></p><ul><li>three</li></ul><p><img src="data:x"></p>';

  it('are all there up to 100 levels', () => {
    expect(htmlToMarkdown(nested(97, TEXT))).toBe(
      'One **two**\n\n- three\n\n[embedded image, see the portal page]',
    );
  });

  it('leave their words, line breaks, and images below that, and what follows is as ever', () => {
    expect(htmlToMarkdown(`${nested(100, TEXT)}<p><b>Four</b></p>`)).toBe(
      'One two\n\nthree\n\n[embedded image, see the portal page]\n\n**Four**',
    );
    // The end tags of what is left out end nothing else.
    expect(htmlToMarkdown(nested(99, `<ul>${nested(3, 'One')}<li>two</li></ul>`))).toBe(
      'One\n\ntwo',
    );
  });

  it('can be nested any number of times', () => {
    expect(htmlToMarkdown(`${nested(200_000, '<p>One</p>')}<p>Two</p>`)).toBe('One\n\nTwo');
  });

  it.each([
    [
      'paragraphs, items, and cells without end tags',
      '<p>a<ul><li>b<li>c</ul><table><tr><td>d<td>e</table>',
    ],
    ['end tags without a start', '<p>a</p></div></b></li></p>'],
    ['links and Word elements that never end', '<p><a name="x">a <o:p/><span>b</p>'],
    ['tags in comments and styles', '<!-- <div><div> --><style><b><b></style><p>a</p>'],
    ['tags in the value of an attribute', '<p title="<div><div>" class=\'<b>\'>a</p>'],
  ])('do not grow deeper with %s', (_, html) => {
    expect(htmlToMarkdown(`${html.repeat(200)}<p><b>End</b></p>`)).toMatch(/\n\n\*\*End\*\*$/);
  });

  it('are kept up to 500,000 levels in all, added up over the elements of a text', () => {
    // Each word is on level 100, below 4,950 levels of the elements around it.
    const parts = htmlToMarkdown(nested(99, '<b>w</b> '.repeat(6000))).split('\n\n');
    const wordsOf = (part = '') => part.split(' ').length;
    expect(parts).toHaveLength(2);
    expect(parts.map(wordsOf)).toEqual([4950, 1050]);
    expect(parts.map((part) => part.includes('**'))).toEqual([true, false]);
  });
});

describe('a text with a very long part', () => {
  const COUNT = 200_000;

  it.each([
    ['dots in marked text', `<b>${'.'.repeat(COUNT)}x</b>y`, `**${'.'.repeat(COUNT)}x**y`],
    ['line breaks', `x${'<br>'.repeat(COUNT)}y`, 'x\n\ny'],
    ['line breaks in an item', `<ul><li>x${'<br>'.repeat(COUNT / 4)}y</li></ul>`, '- x\n\n  y'],
    [
      'line breaks in a cell',
      `<table><tr><td>x${'<br>'.repeat(COUNT)}y</td><td>z</td></tr></table>`,
      '| x y | z |\n| --- | --- |',
    ],
    ['spaces of another kind', `x${'\u2003'.repeat(COUNT)}y`, `x${'\u2003'.repeat(COUNT)}y`],
    ['preformatted spaces', `<pre><i>x${' '.repeat(COUNT)}\u2003</i>y</pre>`, '*x* \u2003y'],
    ['code', `<pre>x <code> ${'y'.repeat(COUNT)}</code></pre>`, `x ${'y'.repeat(COUNT)}`],
    ['superscript digits', `<p><sup>${'1'.repeat(COUNT)}</sup></p>`, '¹'.repeat(COUNT)],
  ])('such as %s', (_, html, markdown) => {
    expect(htmlToMarkdown(html)).toBe(markdown);
  });
});

describe('preformatted text', () => {
  it('keeps its line breaks, and each line is text', () => {
    const html = '<p>Dates</p><pre>- May\n  <b>June</b>\r\n# July&#13;# August</pre>';
    expect(htmlToMarkdown(html)).toBe('Dates\n\n\\- May  \n**June**  \n\\# July # August');
  });

  it('can hold code', () => {
    expect(htmlToMarkdown('<pre><code>a_\nb*</code></pre><p>x <code>c*</code></p>')).toBe(
      'a\\_  \nb\\*\n\nx `c*`',
    );
  });

  it('does not end where a tag has a line break in it', () => {
    expect(htmlToMarkdown('<pre>a <a\nhref="https://example.org">b</a>\nc</pre>')).toBe(
      'a [b](https://example.org)  \nc',
    );
  });
});

it('a text can have a main part of its own', () => {
  expect(htmlToMarkdown('<main><p>One</p></main></main><p>Two</p>')).toBe('One\n\nTwo');
});

describe('what an editor leaves behind', () => {
  it('styles, scripts, XML islands, and comments are gone', () => {
    const html =
      '<style>p { color: red }</style><!--[if gte mso 9]><xml><w:View>Normal</w:View></xml><![endif]--><p>Text</p><script>alert(1)</script><xml><o:p>x</o:p></xml>';
    expect(htmlToMarkdown(html)).toBe('Text');
  });

  it('invisible characters and spaces of other kinds are gone', () => {
    expect(htmlToMarkdown('<p>a\u00a0b\u2028c\u200bd&#xa0;e&nbsp;&nbsp;f\ufeff</p>')).toBe(
      'a b cd e f',
    );
  });

  it.each(['', '<p></p>', '<p>&nbsp;</p>\r\n<p><br></p>', '<ul><li></li></ul>', '<table></table>'])(
    '%j has no text',
    (html) => {
      expect(htmlToMarkdown(html)).toBe('');
    },
  );

  it('headings are headings when they are one line, and paragraphs when they hold blocks', () => {
    expect(htmlToMarkdown('<h2><strong>Expected</strong><br>outcome</h2><p>Text</p>')).toBe(
      '## Expected outcome\n\nText',
    );
    expect(htmlToMarkdown('<h1><p>One</p><p>Two</p></h1>')).toBe('One\n\nTwo');
  });
});

describe('superscripts and subscripts', () => {
  it.each([
    [
      'BBI.2017.R2 TRL footnote and exponent',
      '<p>The Technology Readiness Level (TRL)<sup>1 </sup>at the end of the project should be 5<sup>2</sup>.</p>',
      'The Technology Readiness Level (TRL)¹ at the end of the project should be 5².',
    ],
    [
      'HORIZON-CL5-2027-02-D3-09 multi-digit footnote',
      '<p>services offered by European research infrastructures<sup>110</sup>, especially</p>',
      'services offered by European research infrastructures¹¹⁰, especially',
    ],
    [
      'HORIZON-CL5-2027-02-D3-09 bracketed inline footnotes',
      '<p>priorities<sup>[1]</sup> and targets<sup>[1]</sup></p>',
      'priorities\\[1\\] and targets\\[1\\]',
    ],
    [
      'HORIZON-CL5-2027-02-D3-09 blank sup before link',
      '<p class="eui-u-font-s">[3] <sup> </sup><a href="https://www.etipocean.eu/">ETIP | Home</a></p>',
      '\\[3\\] [ETIP | Home](https://www.etipocean.eu/)',
    ],
    [
      'BBI.2017.R1 chemical formula',
      '<p>exhaust gases (containing mainly CO<sub>2</sub>) and CO<sub>2</sub>-emissions</p>',
      'exhaust gases (containing mainly CO₂) and CO₂-emissions',
    ],
    [
      'BBI.2017.R1 emphasis wrapping sup with trailing space',
      '<p><em><sup>1 </sup>Technology Readiness Levels</em></p>',
      '*¹ Technology Readiness Levels*',
    ],
    [
      'BBI.2017.R1 period inside sup left unshifted',
      '<p>product quality standards<sup>3.</sup></p>',
      'product quality standards3\\.',
    ],
  ])('portal capture: %s', (_, html, markdown) => {
    expect(htmlToMarkdown(html)).toBe(markdown);
  });

  it.each([
    [
      'all convertible superscript characters',
      '<p>x<sup>0123456789+-=()</sup></p>',
      'x⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾',
    ],
    [
      'all convertible subscript characters',
      '<p>y<sub>0123456789+-=()</sub></p>',
      'y₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎',
    ],
    [
      'single-char operators and markers without escape backslashes',
      '<p>x<sup>+</sup>, Cl<sup>-</sup>, a<sup>=</sup>, n<sup>1)</sup>, a<sup>(2)</sup></p>',
      'x⁺, Cl⁻, a⁼, n¹⁾, a⁽²⁾',
    ],
    [
      'subscript operators and dashes',
      '<p>a<sub>+</sub>, b<sub>-</sub>, c<sub>=</sub>, d<sub>1)</sub>, e<sub>−2</sub>, f<sub>–3</sub></p>',
      'a₊, b₋, c₌, d₁₎, e₋₂, f₋₃',
    ],
    [
      'en dash and minus sign in exponents',
      '<p>10<sup>−12</sup> and 10<sup>–3</sup></p>',
      '10⁻¹² and 10⁻³',
    ],
    [
      'leading and trailing spaces inside sup and sub',
      '<p>x<sup> 1 </sup>y and a<sub> 2 </sub>b</p>',
      'x ¹ y and a ₂ b',
    ],
    [
      'attributes on sup and sub',
      '<p>10<sup class="exp">5</sup> and CO<sub id="s1">2</sub></p>',
      '10⁵ and CO₂',
    ],
    ['empty and blank tags', '<p>a<sup></sup>b<sub>&nbsp;</sub>c</p>', 'ab c'],
    [
      'ordinals, letters, symbols, and spaced digits stay plain',
      '<p>1<sup>st</sup>, x<sub>max</sub>, brand<sup>®</sup>, a<sup>1 2</sup></p>',
      '1st, xmax, brand®, a1 2',
    ],
    [
      'nested link inside sup',
      '<p>see<sup><a href="https://example.org">1</a></sup></p>',
      'see[1](https://example.org)',
    ],
    ['nested strong inside sup', '<p><sup><strong>2</strong></sup></p>', '**2**'],
    ['nested em inside sup', '<p><sup><em>1</em></sup></p>', '*1*'],
    ['nested sup inside sup', '<p><sup><sup>2</sup></sup></p>', '²'],
    ['br inside sup keeps line break', '<p><sup>1<br>2</sup></p>', '1  \n2'],
    [
      'inside emphasis, links, and tables',
      '<p><strong>CO<sub>2</sub></strong> in <a href="https://example.org">5<sup>2</sup></a></p><table><tr><td>CO<sub>2</sub></td><td>5<sup>2</sup></td></tr></table>',
      '**CO₂** in [5²](https://example.org)\n\n| CO₂ | 5² |\n| --- | --- |',
    ],
    [
      'inline code with sup shifts, escaped tag stays literal',
      '<p><code>5<sup>2</sup></code> and <code>5&lt;sup&gt;2&lt;/sup&gt;</code></p>',
      '`5²` and `5<sup>2</sup>`',
    ],
  ])('%s', (_, html, markdown) => {
    expect(htmlToMarkdown(html)).toBe(markdown);
  });

  it('keeps summarize() and searchForm() compatible with shifted digits', () => {
    const markdown = htmlToMarkdown(
      '<p>The Technology Readiness Level (TRL)<sup>1 </sup>should be 5<sup>2</sup> for CO<sub>2</sub> infrastructures<sup>110</sup>.</p>',
    );
    expect(summarize(markdown)).toBe(
      'The Technology Readiness Level (TRL)¹ should be 5² for CO₂ infrastructures¹¹⁰.',
    );
    expect(searchForm('CO₂')).toBe('CO2');
    expect(searchForm('5²')).toBe('52');
    expect(searchForm('infrastructures¹¹⁰')).toBe('infrastructures110');
  });
});
