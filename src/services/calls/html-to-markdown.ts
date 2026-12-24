/**
 * @fileoverview Converts the HTML of call texts to Markdown.
 *
 * The texts come out of two editors. The current one writes a nested list as one flat list whose
 * items carry their level and kind as attributes, and the older one keeps markup pasted from Word.
 * @module services/calls/html-to-markdown
 */

import TurndownService from 'turndown';
import { shiftScriptDigits } from '@/services/text/script-digits.js';
import { prepareHtml } from './source-html.js';

/** What the rules read of a DOM element. The project compiles without the DOM's own types. */
interface HtmlElement {
  readonly children: ArrayLike<HtmlElement>;
  getAttribute(name: string): string | null;
  getElementsByTagName(name: string): ArrayLike<HtmlElement>;
  readonly nodeName: string;
  readonly parentNode: HtmlElement | null;
  readonly textContent: string | null;
}

/** What stands in a text for an image that has no address of its own. */
export const EMBEDDED_IMAGE = '[embedded image, see the portal page]';

/**
 * A kind of marked text. Whether a marker works depends on the characters around it, so `open` and
 * `close` stand in for it until the whole text is there. Unicode keeps these code points out of texts.
 */
interface Mark {
  close: string;
  elements: readonly string[];
  marker: string;
  open: string;
}

const MARKS: readonly Mark[] = [
  { elements: ['STRONG', 'B'], marker: '**', open: '\ufdd0', close: '\ufdd1' },
  { elements: ['EM', 'I'], marker: '*', open: '\ufdd2', close: '\ufdd3' },
  { elements: ['S', 'STRIKE', 'DEL'], marker: '~~', open: '\ufdd4', close: '\ufdd5' },
];

const HEADINGS = ['H1', 'H2', 'H3', 'H4', 'H5', 'H6'];
const LISTS = ['OL', 'UL'];

/** Text that would open a block if it stood at the start of a line. */
const BLOCK_START = /^(?=[-+](?:\s|$)|-{3}|=+\s*$|#{1,6}(?:\s|$)|>|~~~)/;

function escapeText(text: string): string {
  return text
    .replace(/[\\`*[\]]/g, '\\$&')
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\_')
    .replace(/<(?=[a-z/!?])/gi, '\\<')
    .replace(/&(?=#?\w+;)/g, '\\&')
    .replace(/~(?=~)/g, '\\~')
    .replace(BLOCK_START, '\\')
    .replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2');
}

function isInside(node: HtmlElement, names: readonly string[]): boolean {
  for (let above = node.parentNode; above; above = above.parentNode) {
    if (names.includes(above.nodeName)) return true;
  }
  return false;
}

/** Content on one line, for the places where Markdown allows no line break. */
function oneLine(content: string): string {
  return content.replace(/\s+/g, ' ').trim();
}

/** What is known of the text that is being converted. */
interface TextState {
  /** Converted content of each table cell, kept until its table is written. */
  readonly cells: WeakMap<HtmlElement, string>;
  /** Marker of each list item with the spaces before it, kept once its list has been read. */
  readonly markers: WeakMap<HtmlElement, string>;
  /** Places that merged cells have covered so far. */
  mergedPlaces: number;
}

// --- Inline text ---

/** Marks a text, with the spaces and line breaks at its ends outside. Whole blocks stay unmarked. */
function marked(content: string, node: HtmlElement, { elements, open, close }: Mark): string {
  const text = content.trim();
  if (text === '' || /\n\s*\n/.test(content)) return content;
  if (isInside(node, [...elements, ...HEADINGS])) return content;
  return content.replace(text, () => `${open}${text}${close}`);
}

function startsWithWord(text: string): boolean {
  return /^[\p{L}\p{N}]/u.test(text);
}

function endsWithWord(text: string): boolean {
  return /[\p{L}\p{N}]$/u.test(text);
}

/** Markers of other kinds next to a stretch, in place or still to come. */
const NEXT_MARKS = '[\ufdd0-\ufdd5*~]+';
const MARKS_BEFORE = new RegExp(`${NEXT_MARKS}$`);
const MARKS_AFTER = new RegExp(`^${NEXT_MARKS}`);

/** Characters to look at beside a stretch: the markers of the other kinds, and a letter behind them. */
const REACH = 8;

/** A text without the spaces and punctuation at its end. */
function withoutPunctuation(text: string): string {
  let end = text.length;
  while (end > 0 && /[\s.,:;!?]/.test(text.charAt(end - 1))) end -= 1;
  return text.slice(0, end);
}

/** Makes one stretch of those that follow each other with nothing but spaces between them. */
function joinStretches(markdown: string): string {
  // Twice, since joining one kind can bring stretches of another kind together.
  return [...MARKS, ...MARKS].reduce(
    (text, { open, close }) => text.replace(new RegExp(`${close}( *)${open}`, 'g'), '$1'),
    markdown,
  );
}

/**
 * Puts the markers of one kind in place. A marker between two characters of which only the outer one
 * is a letter does not count as one, as in `**Budget:**5`. There the punctuation moves out of the
 * stretch, and a stretch that this does not help goes unmarked. Markers that touch are read as one, so
 * the outer character is the one behind them.
 */
function placeMarkers(markdown: string, { marker, open, close }: Mark): string {
  const stretches = new RegExp(`${open}([^${open}${close}]*)${close}`, 'g');
  return markdown.replace(stretches, (stretch: string, text: string, at: number) => {
    const end = at + stretch.length;
    const before = markdown.slice(Math.max(0, at - REACH), at).replace(MARKS_BEFORE, '');
    const after = markdown.slice(end, end + REACH).replace(MARKS_AFTER, '');
    const meetsWord = startsWithWord(after);
    const inner = meetsWord ? withoutPunctuation(text) : text;
    const opens = startsWithWord(inner) || !endsWithWord(before);
    const closes = endsWithWord(inner) || !meetsWord;
    if (!opens || !closes || !/[\p{L}\p{N}]/u.test(inner)) return text;
    return `${marker}${inner}${marker}${text.slice(inner.length)}`;
  });
}

/** An address as it goes between the parentheses of a link, or null for one that leads nowhere. */
function linkTarget(address: string | null): string | null {
  // Some addresses lack `https:`. Others lead to a file on the editor's own computer.
  const url = (address?.trim() ?? '').replace(/^(?:\/\/)?(?=[\w-]+(?:\.[\w-]+)+\/)/, 'https://');
  if (!/^(?:https?|ftp|mailto|tel):/i.test(url)) return null;
  return url.replace(/[\s()<>\\]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

function link(content: string, node: HtmlElement): string {
  const text = content.trim();
  const target = linkTarget(node.getAttribute('href'));
  if (text === '' || target === null) return content;
  return content.replace(text, () => `[${oneLine(text)}](${target})`);
}

function image(node: HtmlElement): string {
  const source = node.getAttribute('src');
  if (source?.trim().toLowerCase().startsWith('data:')) return EMBEDDED_IMAGE;
  const target = linkTarget(source);
  return target === null
    ? ''
    : `![${escapeText(oneLine(node.getAttribute('alt') ?? ''))}](${target})`;
}

/** Shifts plain `sup`/`sub` digits and signs to Unicode so exponents and footnotes stay distinct. */
function scriptText(content: string, node: HtmlElement): string {
  if (node.children.length > 0) return content;
  const shifted = shiftScriptDigits(
    (node.textContent ?? '').trim(),
    node.nodeName === 'SUP' ? 'sup' : 'sub',
  );
  return shifted ?? content;
}

// --- Lists ---

interface ListItem {
  kind: 'bullet' | 'ordered';
  level: number;
}

/** Deepest level that an item's class can give it. The current editor has 8, and texts use 2. */
const MAX_ITEM_LEVEL = 20;

function readItem(node: HtmlElement, list: HtmlElement): ListItem {
  const kind = node.getAttribute('data-list') ?? (list.nodeName === 'OL' ? 'ordered' : 'bullet');
  const level = /\bql-indent-(\d+)\b/.exec(node.getAttribute('class') ?? '')?.[1];
  return {
    kind: kind === 'ordered' ? 'ordered' : 'bullet',
    level: Math.min(Number(level ?? 0), MAX_ITEM_LEVEL),
  };
}

/**
 * Works out the marker of every item of a list. In the current editor's lists the items of every
 * level are siblings, so the ones before an item give its depth and its number.
 */
function markItems(list: HtmlElement, markers: TextState['markers']): void {
  const open: { item: ListItem; marker: string; number: number }[] = [];
  const start = Number.parseInt(list.getAttribute('start') ?? '', 10) || 1;
  for (const node of Array.from(list.children)) {
    if (node.nodeName !== 'LI') continue;
    const item = readItem(node, list);
    while ((open.at(-1)?.item.level ?? -1) > item.level) open.pop();
    const last = open.at(-1)?.item.level === item.level ? open.pop() : undefined;
    const first = open.length === 0 ? start : 1;
    const number = last?.item.kind === item.kind ? last.number + 1 : first;
    const marker = item.kind === 'ordered' ? `${number}. ` : '- ';
    const indent = open.reduce((width, above) => width + above.marker.length, 0);
    markers.set(node, ' '.repeat(indent) + marker);
    open.push({ item, number, marker });
  }
}

function listItem(content: string, node: HtmlElement, { markers }: TextState): string {
  const list = node.parentNode;
  const text = content.trim();
  if (text === '') return '';
  if (list && LISTS.includes(list.nodeName) && !markers.has(node)) markItems(list, markers);
  const marker = markers.get(node) ?? '- ';
  return `\n${marker}${text.replaceAll('\n', `\n${' '.repeat(marker.length)}`)}\n`;
}

function listBlock(content: string, node: HtmlElement): string {
  const text = content.replace(/^\n+/, '').trimEnd();
  return node.parentNode?.nodeName === 'LI' ? `\n${text}\n` : `\n\n${text}\n\n`;
}

// --- Tables ---

function ownRows(table: HtmlElement): HtmlElement[] {
  return Array.from(table.getElementsByTagName('tr')).filter(
    ({ parentNode }) => parentNode === table || parentNode?.parentNode === table,
  );
}

/** Columns or rows that a cell covers, up to the 1,000 that HTML allows for columns. */
function span(cell: HtmlElement, name: 'colspan' | 'rowspan'): number {
  const count = Number(cell.getAttribute(name));
  return Number.isInteger(count) && count > 1 ? Math.min(count, 1000) : 1;
}

/**
 * Places that the merged cells of a text can cover, and places up to which the rows of a table are
 * filled up. Tables of the portal reach about 2,000.
 */
const MAX_PLACES = 10_000;

/**
 * The cells of a table as rows of equal places. A cell that covers several places has its text in
 * the first one only, so an amount that covers three rows is not read as an amount for each. One that
 * would go past {@link MAX_PLACES} covers a single place.
 */
function readGrid(table: HtmlElement, state: TextState): string[][] {
  const rows = ownRows(table);
  const grid = rows.map((): string[] => []);
  /** Columns and rows that a cell covers. */
  const areaOf = (cell: HtmlElement, y: number): [columns: number, rows: number] => {
    const columns = span(cell, 'colspan');
    const below = Math.min(span(cell, 'rowspan'), rows.length - y);
    const places = columns * below;
    if (places === 1 || state.mergedPlaces + places > MAX_PLACES) return [1, 1];
    state.mergedPlaces += places;
    return [columns, below];
  };
  for (const [y, row] of rows.entries()) {
    const line = grid[y] ?? [];
    let x = 0;
    for (const cell of Array.from(row.children)) {
      while (line[x] !== undefined) x += 1;
      const [columns, below] = areaOf(cell, y);
      const end = x + columns;
      for (const covered of grid.slice(y, y + below)) {
        for (let column = x; column < end; column += 1) covered[column] = '';
      }
      line[x] = state.cells.get(cell)?.trim() ?? '';
      x = end;
    }
  }
  return grid.filter((line) => line.some((text) => text));
}

function cellLine(content: string): string {
  return oneLine(content.replace(/^[^\S\n]*- /gm, '\u2022 ')).replaceAll('|', '\\|');
}

function tableBlock(node: HtmlElement, state: TextState): string {
  const grid = readGrid(node, state);
  const lengths = grid.map((line) => line.findLastIndex((text) => text) + 1);
  const width = lengths.reduce((most, length) => Math.max(most, length), 0);
  // One column, or a table that holds tables, only places its content on the page.
  if (width < 2 || node.getElementsByTagName('table').length > 0) {
    return `\n\n${grid
      .flat()
      .filter((text) => text)
      .join('\n\n')}\n\n`;
  }
  // Below the header a row can end at its last text. Markdown takes the places after it as empty.
  const isFilledUp = width * grid.length <= MAX_PLACES;
  const lines = grid.map((line, y) => {
    const length = isFilledUp || y === 0 ? width : lengths[y];
    const cells = Array.from({ length: length ?? 0 }, (_, column) => cellLine(line[column] ?? ''));
    return `| ${cells.join(' | ')} |`;
  });
  lines.splice(1, 0, `|${' --- |'.repeat(width)}`);
  return `\n\n${lines.join('\n')}\n\n`;
}

// --- Conversion ---

/** Returns a function that writes HTML as Markdown, with markers still as their stand-ins. */
function createConverter(): (html: string) => string {
  let state: TextState;
  let converted: string;
  const service = new TurndownService({ headingStyle: 'atx', hr: '---', codeBlockStyle: 'fenced' });
  service.escape = escapeText;
  service.remove((node: HtmlElement) => ['STYLE', 'SCRIPT', 'XML'].includes(node.nodeName));
  for (const mark of MARKS) {
    service.addRule(mark.marker, {
      filter: (node: HtmlElement) => mark.elements.includes(node.nodeName),
      replacement: (content, node: HtmlElement) => marked(content, node, mark),
    });
  }
  service.addRule('heading', {
    filter: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
    replacement: (content, node: HtmlElement) => {
      const text = content.trim();
      // Some texts hold whole paragraphs and tables in a heading element.
      if (text === '' || text.includes('\n\n')) return `\n\n${text}\n\n`;
      return `\n\n${'#'.repeat(Number(node.nodeName.charAt(1)))} ${oneLine(text)}\n\n`;
    },
  });
  service.addRule('link', {
    filter: 'a',
    replacement: (content, node: HtmlElement) => link(content, node),
  });
  service.addRule('image', {
    filter: 'img',
    replacement: (_content, node: HtmlElement) => image(node),
  });
  service.addRule('script', {
    filter: ['sup', 'sub'],
    replacement: (content, node: HtmlElement) => scriptText(content, node),
  });
  service.addRule('listItem', {
    filter: 'li',
    replacement: (content, node: HtmlElement) => listItem(content, node, state),
  });
  service.addRule('list', {
    filter: ['ul', 'ol'],
    replacement: (content, node: HtmlElement) => listBlock(content, node),
  });
  service.addRule('cell', {
    filter: ['td', 'th'],
    replacement: (content, node: HtmlElement) => {
      state.cells.set(node, content);
      return '';
    },
  });
  service.addRule('table', {
    filter: 'table',
    replacement: (_content, node: HtmlElement) => tableBlock(node, state),
  });
  // Every text is wrapped in one `main`, and no other is left in it. {@link tidy} trims its content.
  service.addRule('whole', {
    filter: 'main',
    replacement: (content) => {
      converted = content;
      return '';
    },
  });
  return (html) => {
    state = { cells: new WeakMap(), markers: new WeakMap(), mergedPlaces: 0 };
    converted = '';
    service.turndown(`<main>${prepareHtml(html)}</main>`);
    return converted;
  };
}

/** Removes the spaces and blank lines that empty elements leave behind. */
function tidy(markdown: string): string {
  const lines: string[] = [];
  for (const line of markdown.split('\n')) {
    if (line.trim() !== '') {
      lines.push(line);
      continue;
    }
    const before = lines.at(-1);
    if (before === undefined || before === '') continue;
    lines[lines.length - 1] = before.trimEnd();
    lines.push('');
  }
  return lines.join('\n').trimEnd();
}

let convert: ((html: string) => string) | undefined;

/**
 * The text as Markdown. A table becomes a pipe table with its first row as the header, an image a
 * Markdown image, an embedded `data:` image the words `[embedded image, see the portal page]`, and
 * plain `sup`/`sub` digits and signs Unicode superscripts and subscripts. Styles, scripts, and XML
 * islands are dropped. Blank HTML gives an empty string.
 */
export function htmlToMarkdown(html: string): string {
  const text = html
    .replace(/&nbsp;|&#160;|&#xa0;|[\u00a0\u2028\u2029\v\f]/gi, ' ')
    .replace(/[\u200b\ufdd0-\ufdd5\ufeff]/g, '');
  convert ??= createConverter();
  return tidy(MARKS.reduce(placeMarkers, joinStretches(convert(text))));
}
