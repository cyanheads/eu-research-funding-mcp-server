/**
 * @fileoverview Prepares the HTML of a call text for the converter: limits how deep elements are
 * nested, and writes the line ends of preformatted text as line breaks.
 * @module services/calls/source-html
 */

/**
 * Levels of nested elements that are kept. Of what is nested deeper, the words, line breaks, and
 * images stay, and the elements around them are left out. The portal's texts have up to 19 levels.
 */
const MAX_LEVELS = 100;

/**
 * Levels in all, added up over the elements of a text. From the element on that goes past it, words,
 * line breaks, and images stay as they do below {@link MAX_LEVELS}. The portal's texts reach 13,000.
 */
const MAX_LEVELS_IN_ALL = 500_000;

const namesOf = (names: string): ReadonlySet<string> => new Set(names.split(' '));

/** Elements without content. */
const EMPTY = namesOf(
  'area base basefont bgsound br col embed frame hr img input keygen link meta param source track wbr',
);

/** Elements that go on in the next block when a block ends before they do. */
const FORMATTING = namesOf('a b big code em font i nobr s small strike strong tt u');

/** Elements that the next one of their name ends. */
const SELF_ENDING = namesOf('a dd dt li option p tbody td tfoot th thead tr');

/** Elements in which a {@link SELF_ENDING} one can stand inside another of its name. */
const HOLDERS = namesOf('dl menu ol table ul');

/** Elements on lines of their own. The end of any other element does not end them. */
const BLOCKS = namesOf(
  'address article aside blockquote button caption center dd details dir div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup li main menu nav object ol p pre section select summary table tbody td template tfoot th thead tr ul',
);

/** Elements whose content is text, whatever it looks like. */
const RAW_TEXT = namesOf('iframe noembed noframes script style textarea title xmp');

/** Written as a `div`: the converter wraps each text in a `main`, and reads no preformatted text. */
const WRITTEN_AS_DIV = namesOf('main pre');

// --- Tags ---

interface Tag {
  /** Where the tag ends. */
  end: number;
  isEnd: boolean;
  /** In lower case. */
  name: string;
  start: number;
}

const TAG_NAME = /<(\/?)([a-z][^\s/>]*)/iy;
const COMMENT = /<!(?=--)[\s\S]*?--!?>/y;
const DECLARATION = /<[!?/][^>]*>/y;

/** Up to the end of a tag, or to the value of its next attribute. */
const TO_VALUE = /[^>=]*(?:>|=\s*(["']?))/y;

/** Matches a sticky pattern at a place. */
function matchAt(pattern: RegExp, html: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at;
  return pattern.exec(html);
}

/** Where a tag ends, whose attribute values can hold `>`. The end of the text for one cut short. */
function endOfTag(html: string, from: number): number {
  for (let at = from; ; ) {
    const match = matchAt(TO_VALUE, html, at);
    if (!match) return html.length;
    at += match[0].length;
    const quote = match[1];
    if (quote === undefined) return at;
    if (quote === '') continue;
    const close = html.indexOf(quote, at);
    if (close === -1) return html.length;
    at = close + 1;
  }
}

/** Where the content of a raw text element ends, before its end tag. */
function endOfRawText(html: string, name: string, from: number): number {
  const endTag = new RegExp(`</${name}(?=[\\s/>])`, 'gi');
  endTag.lastIndex = from;
  return endTag.exec(html)?.index ?? html.length;
}

/** The tags of a text, in order, without those in comments and in raw text. */
function* tagsOf(html: string): Generator<Tag> {
  let end = 0;
  for (;;) {
    const start = html.indexOf('<', end);
    if (start === -1) return;
    const [opening = '', slash, name] = matchAt(TAG_NAME, html, start) ?? [];
    if (name !== undefined) {
      const tag = { start, isEnd: slash !== '', name: name.toLowerCase() };
      end = endOfTag(html, start + opening.length);
      yield { ...tag, end };
      if (!tag.isEnd && RAW_TEXT.has(tag.name)) end = endOfRawText(html, tag.name, end);
    } else if (/[!?/]/.test(html.charAt(start + 1))) {
      const pattern = html.startsWith('<!--', start) ? COMMENT : DECLARATION;
      end = start + (matchAt(pattern, html, start)?.[0].length ?? html.length);
    } else {
      end = start + 1;
    }
  }
}

// --- Levels ---

/** The elements that are open at a place, as a browser keeps them for tags that do not match up. */
class OpenElements {
  #names: string[] = [];

  get levels(): number {
    return this.#names.length;
  }

  /** The end tags that would end them all. */
  get endTags(): string {
    return this.#names
      .map((name) => `</${name}>`)
      .reverse()
      .join('');
  }

  open(name: string): void {
    if (SELF_ENDING.has(name)) this.close(name);
    this.#names.push(name);
  }

  /** Ends the last element of a name. Whether that ends everything in it, too. */
  close(name: string): boolean {
    const at = this.#names.lastIndexOf(name);
    if (at === -1) return false;
    const inside = this.#names.slice(at + 1);
    if (FORMATTING.has(name)) {
      this.#names.splice(at, 1);
      return false;
    }
    if (inside.some((inner) => keepsOpen(inner, name))) return false;
    this.#names = [...this.#names.slice(0, at), ...inside.filter((it) => FORMATTING.has(it))];
    return true;
  }
}

/** Whether an open element keeps the end tag of an outer one from ending that. */
function keepsOpen(inner: string, outer: string): boolean {
  if (SELF_ENDING.has(outer)) return HOLDERS.has(inner);
  return BLOCKS.has(outer) ? inner === 'table' : BLOCKS.has(inner);
}

/**
 * The HTML with its elements nested {@link MAX_LEVELS} deep at most, and with a `<br>` for each line
 * end of preformatted text. No word is left out.
 */
export function prepareHtml(html: string): string {
  const parts: string[] = [];
  const open = new OpenElements();
  /** Elements that are left out and have not ended yet, by name. */
  const leftOut = new Map<string, number>();
  let levelsInAll = 0;
  let preformatted = 0;

  const write = (part: string): void => {
    if (part !== '') parts.push(part);
  };
  /** Breaks the line where an element that is left out starts or ends one. Two make a blank line. */
  const leaveOut = (name: string): void => {
    if (BLOCKS.has(name) && parts.slice(-2).join('') !== '<br><br>') parts.push('<br>');
  };
  const start = (name: string, source: string): void => {
    if (open.levels >= MAX_LEVELS) {
      leftOut.set(name, (leftOut.get(name) ?? 0) + 1);
      leaveOut(name);
      return;
    }
    open.open(name);
    levelsInAll += open.levels;
    write(source);
    if (levelsInAll > MAX_LEVELS_IN_ALL) write(open.endTags);
  };
  const end = (name: string, source: string): void => {
    const waiting = leftOut.get(name) ?? 0;
    if (waiting > 0) {
      leftOut.set(name, waiting - 1);
      leaveOut(name);
      return;
    }
    if (open.close(name)) leftOut.clear();
    write(source);
  };

  let at = 0;
  for (const tag of tagsOf(html)) {
    const text = html.slice(at, tag.start);
    write(preformatted > 0 ? text.replace(/\r\n?|\n/g, '<br>') : text);
    at = tag.end;
    if (tag.name === 'pre') preformatted = Math.max(0, preformatted + (tag.isEnd ? -1 : 1));
    // Code is written on one line.
    if (tag.name === 'code' && preformatted > 0) continue;
    const isDiv = WRITTEN_AS_DIV.has(tag.name);
    const name = isDiv ? 'div' : tag.name;
    const source = isDiv ? `<${tag.isEnd ? '/' : ''}div>` : html.slice(tag.start, tag.end);
    if (EMPTY.has(name)) write(source);
    else if (levelsInAll > MAX_LEVELS_IN_ALL) leaveOut(name);
    else if (tag.isEnd) end(name, source);
    else start(name, source);
  }
  write(html.slice(at));
  return parts.join('');
}
