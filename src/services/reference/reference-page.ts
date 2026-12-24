/**
 * @fileoverview Filters and pages the rows of a reference list, for every topic alike.
 * @module services/reference/reference-page
 */

import { codeKey, nameKey } from '@/services/text/normalize.js';
import type { ReferenceArgs, ReferenceEntry, ReferencePage } from './types.js';

/**
 * A test for the rows that a filter lets through. Each of its words has to be in the code or in the
 * label, whole or as a part, ignoring case and accents. A code such as `HORIZON.2.5` is one word.
 */
function entryFilter(filter: string): (entry: ReferenceEntry) => boolean {
  const words = filter
    .split(/\s+/)
    .map((word) => ({ inCode: codeKey(word), inLabel: nameKey(word) }))
    .filter(({ inLabel }) => inLabel !== '');
  return ({ code, label }) => {
    const codeText = codeKey(code);
    const labelText = nameKey(label);
    return words.every(
      ({ inCode, inLabel }) => codeText.includes(inCode) || labelText.includes(inLabel),
    );
  };
}

/**
 * One page of the rows that pass the filter, in the order given. A filter without a letter or digit
 * passes all. `named` is the code of a row that the filter stands for in another way.
 */
export function pageOfEntries(
  entries: readonly ReferenceEntry[],
  { filter, limit, offset }: Pick<ReferenceArgs<string>, 'filter' | 'limit' | 'offset'>,
  named?: string,
): ReferencePage {
  const isPassing = filter === null ? () => true : entryFilter(filter);
  const passing = entries.filter((entry) => isPassing(entry) || entry.code === named);
  return { entries: passing.slice(offset, offset + limit), total: passing.length };
}
