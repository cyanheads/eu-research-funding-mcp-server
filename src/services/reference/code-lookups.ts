/**
 * @fileoverview Finds what a caller's text for a programme part, a funding scheme, or a field of
 * science stands for among the values of `cordis.sqlite`. All are synchronous and run in a reader
 * worker.
 * @module services/reference/code-lookups
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import type { VocabularyMatch } from '@/services/cohort/types.js';
import { isPartBelow, partKey } from '@/services/cordis/part-tree.js';
import type { ProgrammeCode } from '@/services/mirror/types.js';
import { codeKey, nameKey } from '@/services/text/normalize.js';
import { findProgramme, partCodesOfAlias, schemeAlias } from './aliases.js';
import { closestValues } from './suggestions.js';

/** Names to suggest when nothing published comes close to a text. */
const USUAL_PARTS = ['ERC', 'MSCA', 'EIC', 'Euratom'];
const USUAL_SCHEMES = ['RIA', 'IA', 'CSA', 'ERC', 'MSCA', 'EIC'];

/** A code with its title, as an error suggests it and as `applied_filters` shows it. */
function withTitle({ code, title }: { code: string; title: string | null }): string {
  return title === null ? code : `${code} (${title})`;
}

/** The code in front of a title in parentheses, which is how codes are suggested. */
function withoutTitle(text: string): string {
  return /^(.+?) \(.*\)$/s.exec(text.trim())?.[1] ?? text;
}

// --- Programme parts ---

interface PartRow {
  code: string;
  prog: ProgrammeCode;
  title: string | null;
}

/** The parts that a text names itself, without what is below them. */
function namedParts(parts: readonly PartRow[], text: string): PartRow[] {
  const byCode = (code: string) => parts.filter((part) => partKey(part.code) === partKey(code));
  const [exact] = [byCode(text), byCode(withoutTitle(text))].filter((found) => found.length > 0);
  if (exact) return exact;
  const alias = partCodesOfAlias(text)?.map(partKey);
  if (alias) return parts.filter(({ code }) => alias.includes(partKey(code)));
  const title = nameKey(text);
  return title === '' ? [] : parts.filter((part) => nameKey(part.title ?? '') === title);
}

/**
 * Finds a part by its code, a common name such as `ERC`, or its exact title, and adds every part
 * below it. A level that no project is filed under, such as `HORIZON.2`, stands for what is below it.
 */
export function findProgrammePart(
  db: SqliteHandle,
  text: string,
  programmes: readonly ProgrammeCode[],
): VocabularyMatch<string> {
  const parts = db.prepare<PartRow>('SELECT code, title, prog FROM part ORDER BY code').all();
  const inScope = (part: PartRow) => programmes.includes(part.prog);
  const below = (key: string) => parts.filter((part) => isPartBelow(partKey(part.code), key));

  const named = namedParts(parts, text);
  // Those of other programmes are left out unless there are no others, which gives an empty result.
  const chosen = named.some(inScope) ? named.filter(inScope) : named;
  if (chosen.length > 0) {
    const codes = chosen.flatMap(({ code }) => [
      code,
      ...below(partKey(code)).map((part) => part.code),
    ]);
    const [only, another] = chosen;
    const label = only && !another ? withTitle(only) : chosen.map(({ code }) => code).join(', ');
    return { found: true, label, values: [...new Set(codes)] };
  }

  // Known, but none of its programmes is loaded.
  const alias = partCodesOfAlias(text);
  if (alias) return { found: true, label: alias.join(', '), values: [...alias] };

  const level = partKey(text);
  const subParts = findProgramme(text) ? [] : below(level);
  if (level !== '' && subParts.length > 0) {
    const label = `${level} (${subParts.length} parts below it)`;
    return { found: true, label, values: subParts.map(({ code }) => code) };
  }
  const offered = parts.some(inScope) ? parts.filter(inScope) : parts;
  const suggestions = offered.map((part) => ({
    texts: part.title === null ? [part.code] : [part.code, part.title],
    value: withTitle(part),
  }));
  return { found: false, suggestions: closestValues(text, suggestions, USUAL_PARTS) };
}

// --- Funding schemes ---

interface SchemeRow {
  code: string;
  prog: ProgrammeCode;
}

/** A scheme code as words between hyphens, so that `MSCA PF` is read as `MSCA-PF`. */
function schemeKey(code: string): string {
  return codeKey(code).replaceAll(' ', '-');
}

/** Whether a code has these words in a row, so that `MSCA-PF` is in `HORIZON-TMA-MSCA-PF-EF`. */
function hasWords(key: string, words: string): boolean {
  return `-${key}-`.includes(`-${words}-`);
}

function lastWord(key: string): string {
  return key.slice(key.lastIndexOf('-') + 1);
}

/** Tests for the codes that a text stands for, each given as {@link schemeKey}. The first that any code passes counts. */
function schemeTests(text: string): ((key: string) => boolean)[] {
  const alias = schemeAlias(text);
  if (alias) {
    const listed = alias.codes.map(schemeKey);
    const { word } = alias;
    return [
      (key) =>
        listed.includes(key) ||
        listed.includes(lastWord(key)) ||
        (word !== undefined && hasWords(key, word)),
    ];
  }
  const typed = schemeKey(text);
  return [
    (key) => (typed.includes('-') ? key : lastWord(key)) === typed,
    (key) => hasWords(key, typed),
  ];
}

/**
 * Finds the schemes that a text stands for: a full code, a word such as `RIA` that codes end in, a
 * common name, or words that codes have in a row, such as `MSCA-PF`.
 */
export function findFundingSchemes(
  db: SqliteHandle,
  text: string,
  programmes: readonly ProgrammeCode[],
): VocabularyMatch<string> {
  const rows = db
    .prepare<SchemeRow>(
      `SELECT DISTINCT scheme AS code, prog FROM project WHERE scheme IS NOT NULL ORDER BY scheme`,
    )
    .all();
  const inScope = ({ prog }: SchemeRow) => programmes.includes(prog);
  const isNamed = schemeKey(text) !== '' && findProgramme(text) === null;
  for (const test of isNamed ? schemeTests(text) : []) {
    const named = rows.filter(({ code }) => test(schemeKey(code)));
    const chosen = named.some(inScope) ? named.filter(inScope) : named;
    const values = [...new Set(chosen.map(({ code }) => code))];
    if (values.length > 0) return { found: true, label: values.join(', '), values };
  }
  const alias = schemeAlias(text);
  if (alias) return { found: true, label: alias.codes.join(', '), values: [...alias.codes] };

  const offered = rows.some(inScope) ? rows.filter(inScope) : rows;
  const codes = [...new Set(offered.map(({ code }) => code))];
  const suggestions = codes.map((code) => ({ texts: [code], value: code }));
  return { found: false, suggestions: closestValues(text, suggestions, USUAL_SCHEMES) };
}

// --- Fields of science ---

interface FieldRow {
  code: string;
  field_id: number;
  path: string;
  title: string;
  title_key: string;
}

/** Whether a field lies below another, going by codes such as `/23/53/373`. */
function isUnder(field: FieldRow, above: FieldRow): boolean {
  return field.code.startsWith(`${above.code}/`);
}

/**
 * Finds a field by its exact name, its code, or its path of names, and adds every field below it. A
 * name that stands at several places of the tree means all of them.
 */
export function findFieldsOfScience(db: SqliteHandle, text: string): VocabularyMatch<number> {
  const fields = db
    .prepare<FieldRow>('SELECT field_id, code, title, title_key, path FROM field ORDER BY code')
    .all();
  const key = nameKey(text);
  const code = `/${text.trim().replace(/^\/|\/$/g, '')}`;
  const named = fields.filter(
    (field) =>
      field.code === code ||
      (key !== '' && (field.title_key === key || nameKey(field.path) === key)),
  );
  if (named.length === 0) {
    const suggestions = [...new Set(fields.map(({ title }) => title))].map((title) => ({
      texts: [title],
      value: title,
    }));
    const broadest = fields.filter(({ path }) => !path.includes('/')).map(({ title }) => title);
    return { found: false, suggestions: closestValues(text, suggestions, broadest) };
  }
  const covered = fields.filter((field) =>
    named.some((above) => field === above || isUnder(field, above)),
  );
  return {
    found: true,
    label: named.map(({ path }) => path).join('; '),
    values: covered.map(({ field_id }) => field_id),
  };
}
