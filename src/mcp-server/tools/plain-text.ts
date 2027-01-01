/**
 * @fileoverview Turns titles and abstracts that a publisher deposited with markup into plain text.
 * @module mcp-server/tools/plain-text
 */

import { decodeEntities } from '@/services/text/decode-entities.js';
import { type ScriptPosition, shiftScriptDigits } from '@/services/text/script-digits.js';

/** Some texts are escaped twice, as in `&amp;lt;sub&amp;gt;`. */
const MAX_ESCAPES = 3;

const ATTRIBUTES = String.raw`(?:\s+[\w:-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'|[^\s"'<>]+))*\s*\/?`;

/** Elements of HTML and of JATS, the format of journal articles, that start or end a line. */
const BLOCK = new RegExp(
  String.raw`<\/?(?:jats:)?(?:br|div|h[1-6]|li|list|list-item|ol|p|sec|table|title|tr|ul)${ATTRIBUTES}>`,
  'gi',
);

/** Other elements, by name, since a text can hold angle brackets of its own. */
const INLINE = new RegExp(
  String.raw`<\/?(?:(?:jats|mml):[\w-]+|a|b|em|font|i|inf|italic|math|scp?|small|span|strong|sub|sup|td|tt|u)${ATTRIBUTES}>`,
  'gi',
);

/** With the space before it, which is the line break of a file and not part of `CO<sub>2</sub>`. */
const RAISED_OR_LOWERED = /( ?)<((?:jats:)?(?:inf|sub|sup))(?:\s[^<>]*)?>([^<>]*)<\/\2\s*>/gi;

/** Namespace aliases vary even within a single abstract. Match presentation elements by local name. */
const MATH = new RegExp(
  String.raw`<(\/?)(?:[\w.-]+:)?(math|mi|mn|mo|ms|mtext|mspace|mrow|mfrac|msqrt|mroot|mstyle|merror|mpadded|mphantom|mfenced|menclose|msub|msup|msubsup|munder|mover|munderover|mmultiscripts|mprescripts|none|mtable|mlabeledtr|mtr|mtd|maligngroup|malignmark|maction|semantics|annotation|annotation-xml)${ATTRIBUTES}>`,
  'gi',
);

/** Copernicus repeats a formula as an image after its MathML. Keep other SVGs and text. */
const FORMULA_IMAGE = new RegExp(
  String.raw`^\s*(?:<span>\s*)?<svg:svg(?=[^<>]*\sclass\s*=\s*["']svg-formula["'])${ATTRIBUTES}>\s*<svg:image${ATTRIBUTES}>\s*<\/svg:svg>`,
  'i',
);

interface Element {
  children: number;
  grouped: boolean;
  index: number;
  name: string;
  script: { position: ScriptPosition; start: number } | undefined;
}

/** Track operand positions on a stack so deeply nested fragments need only a single pass. */
function mathText(text: string): string {
  const stack: Element[] = [];
  const out: string[] = [];
  let cursor = 0;
  let previous = '';
  let lastScript = -1;
  let lastContent = -1;

  /**
   * A decimal or expression has no Unicode script. Wrap it as a whole, including its sign.
   * Only innermost scripts scan their text, so nested exponents still take linear time.
   */
  function close(element: Element): void {
    if (element.grouped) out.push(')');
    if (!element.script) return;
    const { start, position } = element.script;
    if (start === lastScript) {
      const value = out.slice(start + 1).join('');
      const shifted = shiftScriptDigits(value, position);
      if (!value || shifted) {
        out.length = start + 1;
        out[start] = shifted ?? '';
        return;
      }
    }
    out[start] = position === 'sup' ? '^(' : '_(';
    out.push(')');
  }
  for (const match of text.matchAll(MATH)) {
    const [tag, closing, local] = match;
    const name = local?.toLowerCase() ?? '';
    const parent = stack.at(-1);
    // Outside a formula a bare <none> can be a prose placeholder.
    if (
      !parent &&
      name === 'none' &&
      !closing &&
      !tag.includes(':') &&
      !tag.endsWith('/>') &&
      !/^\s*<\/none\s*>/i.test(text.slice(match.index + tag.length))
    )
      continue;
    const raw = text.slice(cursor, match.index);
    cursor = match.index + tag.length;
    // Ignore indentation inside formulae, but keep explicit spaces and the surrounding prose.
    const value = !parent || parent.name === 'mtext' ? raw : raw.trim();
    if (value) {
      out.push(value);
      if (value.trim()) lastContent = match.index;
      previous = '';
    }
    if (closing) {
      if (parent?.name === name) {
        stack.pop();
        close(parent);
        if (name === 'math' && lastContent > parent.index) {
          const image = FORMULA_IMAGE.exec(text.slice(cursor));
          if (image && !/\s(?:alt|title|aria-label)\s*=/i.test(image[0])) {
            out.push(image[0].slice(0, image[0].indexOf('<')));
            cursor += image[0].length;
          }
        }
        previous = name;
      }
      continue;
    }
    const index = parent ? parent.children++ : 0;
    let script: ScriptPosition | undefined;
    if (index === 1 && parent?.name === 'mfrac') out.push('/');
    else if (index === 1 && parent?.name === 'msup') script = 'sup';
    else if (index === 1 && (parent?.name === 'msub' || parent?.name === 'msubsup')) script = 'sub';
    else if (index === 2 && parent?.name === 'msubsup') script = 'sup';
    else if (previous === 'mn' && (name === 'mn' || name === 'mfrac')) out.push(' ');
    if (script) lastScript = out.push('') - 1;
    if (name === 'mspace' || name === 'mprescripts' || name === 'mtd') out.push(' ');
    if (name === 'msqrt') out.push('√');
    const grouped =
      name === 'mfenced' ||
      ((parent?.name === 'mfrac' || parent?.name === 'msqrt') &&
        (name === 'mrow' || name === 'mfrac'));
    if (grouped) out.push('(');
    const element = {
      name,
      children: 0,
      index: match.index,
      script: script && { position: script, start: lastScript },
      grouped,
    };
    if (tag.endsWith('/>')) close(element);
    else stack.push(element);
    previous = '';
  }
  if (!cursor) return text;
  out.push(text.slice(cursor));
  for (const element of stack.reverse()) close(element);
  return out.join('');
}

/** `10<sup>5</sup>` as `10⁵`, since `105` would be another number. Letters and blank tags stay as they are. */
function shiftDigits(before: string, element: string, content: string): string {
  const trimmed = content.trim();
  const shifted = shiftScriptDigits(trimmed, /sup$/i.test(element) ? 'sup' : 'sub');
  if (shifted === null) return `${before}${content}`;
  const start = content.indexOf(trimmed);
  return `${content.slice(0, start)}${shifted}${content.slice(start + trimmed.length)}`;
}

/**
 * The text without HTML, JATS, and MathML elements, with entities decoded and each paragraph on
 * lines of its own. A text without markup keeps its line breaks.
 */
export function toPlainText(published: string): string {
  let text = published;
  for (let pass = 0; pass < MAX_ESCAPES && text.includes('&'); pass += 1) {
    text = decodeEntities(text);
  }
  // In a marked-up text the line breaks are those of the file.
  if (text.search(BLOCK) >= 0) text = text.replace(/\s+/g, ' ');
  const marked = text
    .replace(/[^\S\n]+/g, ' ')
    .replace(RAISED_OR_LOWERED, (_, before: string, element: string, content: string) =>
      shiftDigits(before, element, content),
    )
    .replace(BLOCK, '\n');
  return mathText(marked)
    .replace(INLINE, '')
    .replace(/ {2,}/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** {@link toPlainText} on one line, for a title or a name. */
export function toPlainLine(published: string): string {
  return toPlainText(published).replace(/\s+/g, ' ');
}
