/**
 * @fileoverview Reads escaped Markdown back as the text that a reader sees.
 * @module tests/helpers/shown-text
 */

/** A link as `markdownLink()` writes it: the address in angle brackets. */
const LINK = /^\[((?:[^[\]\\]|\\.)*)\]\(<((?:[^>\\]|\\.)*)>\)/s;

/**
 * The text of inline Markdown, with a link as `label (address)`. Throws for a character that a
 * CommonMark or table reader would take as syntax, since then something was not escaped.
 */
export function shownText(markdown: string): string {
  let text = '';
  for (let rest = markdown; rest !== ''; ) {
    const [link, label = '', address = ''] = LINK.exec(rest) ?? [];
    const [escaped, literal = ''] = /^\\([!-/:-@[-`{-~\n])/.exec(rest) ?? [];
    const [reference, code = ''] = /^&#(\d+);/.exec(rest) ?? [];
    if (link) text += `${shownText(label)} (${address.replace(/\\(.)/g, '$1')})`;
    else if (escaped) text += literal;
    else if (reference) text += String.fromCodePoint(Number(code));
    else if (/^(?:[`*[\]|~]|<[A-Za-z/!?])/.test(rest)) {
      throw new Error(`Unescaped Markdown at: ${rest.slice(0, 20)}`);
    } else text += rest.charAt(0);
    rest = rest.slice((link ?? escaped ?? reference ?? ' ').length);
  }
  return text;
}
