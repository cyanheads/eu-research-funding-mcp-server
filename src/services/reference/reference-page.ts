/**
 * @fileoverview Filters and pages the rows of a reference list, for every topic alike.
 * @module services/reference/reference-page
 */

import { validationError } from '@cyanheads/mcp-ts-core/errors';
import { codeKey, nameKey } from '@/services/text/normalize.js';
import type { ReferenceArgs, ReferenceEntry, ReferencePage } from './types.js';

/**
 * A test for the rows that a filter lets through. Each of its words has to be in the code or in the
 * label, whole or as a part, ignoring case and accents. A code such as `HORIZON.2.5` is one word.
 * Throws `ValidationError` with reason `empty_query` when the filter has no letter or digit.
 */
function entryFilter(filter: string): (entry: ReferenceEntry) => boolean {
  const words = filter
    .split(/\s+/)
    .map((word) => ({ inCode: codeKey(word), inLabel: nameKey(word) }))
    .filter(({ inLabel }) => inLabel !== '');
  if (words.length === 0) {
    throw validationError('filter has no letters or digits.', { reason: 'empty_query' });
  }
  return ({ code, label }) => {
    const codeText = codeKey(code);
    const labelText = nameKey(label);
    return words.every(
      ({ inCode, inLabel }) => codeText.includes(inCode) || labelText.includes(inLabel),
    );
  };
}

/**
 * One page of the rows that pass the filter, in the order given. A null or blank filter passes all.
 * Throws `ValidationError` with reason `empty_query` when a non-blank filter has no letter or
 * digit. `named` is the code of a row that the filter stands for in another way.
 */
export function pageOfEntries(
  entries: readonly ReferenceEntry[],
  { filter, limit, offset }: Pick<ReferenceArgs<string>, 'filter' | 'limit' | 'offset'>,
  named?: string,
): ReferencePage {
  const trimmed = filter?.trim() || null;
  const isPassing = trimmed === null ? () => true : entryFilter(trimmed);
  const passing = entries.filter((entry) => isPassing(entry) || entry.code === named);
  return { entries: passing.slice(offset, offset + limit), total: passing.length };
}
