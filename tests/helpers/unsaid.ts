/**
 * @fileoverview Compares the two surfaces of a tool's answer: what `structuredContent` holds and its
 * text does not say.
 * @module tests/helpers/unsaid
 */

const COUNT = new Intl.NumberFormat('en', { maximumFractionDigits: 20 });
const CENTS = new Intl.NumberFormat('en', { minimumFractionDigits: 2 });

/** The text as a reader sees it: without the marks of quotes, and with escapes undone. */
function read(markdown: string): string {
  return markdown
    .replace(/^ *> ?/gm, '')
    .replace(/\\([!-/:-@[-`{-~])/g, '$1')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)));
}

/** Whether a number stands in the text by itself, not as a part of a longer one. */
function hasNumber(text: string, value: number): boolean {
  return [String(value), COUNT.format(value), CENTS.format(value)].some((written) => {
    const literal = written.replace(/[.\\]/g, '\\$&');
    return new RegExp(`(?<![\\d.,])${literal}(?![\\d]|[.,]\\d)`).test(text);
  });
}

function hasString(text: string, seen: string, value: string): boolean {
  return value
    .split('\n')
    .map((line) => line.trim())
    .every((line) => text.includes(line) || seen.includes(line) || seen.includes(read(line)));
}

/**
 * Every string and number of an answer that its text does not hold, as `calls[0].title: Fuel cells`.
 * Null, true, and false are left out, since each tool words them in its own way.
 */
export function unsaid(data: unknown, text: string): string[] {
  const seen = read(text);
  const visit = (value: unknown, at: string): string[] => {
    if (typeof value === 'string') return hasString(text, seen, value) ? [] : [`${at}: ${value}`];
    if (typeof value === 'number') return hasNumber(seen, value) ? [] : [`${at}: ${value}`];
    if (Array.isArray(value)) return value.flatMap((item, index) => visit(item, `${at}[${index}]`));
    if (typeof value !== 'object' || value === null) return [];
    return Object.entries(value).flatMap(([key, item]) => visit(item, at ? `${at}.${key}` : key));
  };
  return visit(data, '');
}
