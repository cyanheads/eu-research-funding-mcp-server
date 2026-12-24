/**
 * @fileoverview Tests for converting the HTML of call texts to Markdown, in the forms that the two
 * editors of the portal write.
 * @module tests/services/calls/html-to-markdown.test
 */

import { describe, expect, it } from 'vitest';
import { htmlToMarkdown } from '@/services/calls/html-to-markdown.js';

/** A list as the current editor writes it: every item a sibling, with its level in a class. */
function flatList(...items: [kind: 'bullet' | 'ordered', level: number, text: string][]): string {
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
