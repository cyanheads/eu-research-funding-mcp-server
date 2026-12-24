/**
 * @fileoverview {@link unsaid} for answers with sums, which their text partly puts in other words.
 * @module tests/helpers/unsaid-figures
 */

import { unsaid } from './unsaid.js';

/**
 * What an answer of a tool with cohort filters holds and its text does not say. A share of the total
 * is looked for as a percentage. Terminated projects are left out where there are none, since the
 * text says `none` then and has no line of zeros.
 */
export function unsaidFigures(data: unknown, text: string): string[] {
  const inWords: unknown = JSON.parse(JSON.stringify(data), (key, value) => {
    if (key === 'terminated' && value.projects === 0) return;
    if (key !== 'share_of_total' || value === null) return value;
    return `${Number((value * 100).toPrecision(4))}%`;
  });
  return unsaid(inWords, text);
}
