/**
 * @fileoverview Other forms in which CORDIS can file the name that a caller typed: with the legal
 * form of a company after it, and in another language with the same stems.
 * @module services/organizations/name-forms
 */

import { cityWords } from '@/services/text/city-names.js';
import { MAX_QUERY_TERMS } from '@/services/text/fts-query.js';

/**
 * Legal forms at the end of a name, as `organizationKey()` leaves them: those that at least 40
 * records end in, and the ones that are written out most often.
 */
const LEGAL_FORMS: readonly string[] = [
  ...['ab', 'ad', 'ae', 'ag', 'aisbl', 'aps', 'as', 'asa', 'asbl', 'bv', 'bvba', 'co', 'co kg'],
  ...['co ltd', 'coop', 'dd', 'doo', 'ee', 'eg', 'ehf', 'eood', 'epe', 'ets', 'ev', 'gbr'],
  ...['gesmbh', 'ggmbh', 'gmbh', 'gmbh and co kg', 'gmbh co kg', 'hf', 'ike', 'inc', 'kft', 'kg'],
  ...['lbg', 'lda', 'llc', 'llp', 'ltd', 'ltda', 'nv', 'oe', 'ohg', 'onlus', 'ood', 'ou', 'oy'],
  ...['oyj', 'plc', 'pty ltd', 'ry', 'sa', 'sarl', 'sas', 'sau', 'sc', 'scarl', 'scpa', 'scrl'],
  ...['se', 'sia', 'sl', 'slu', 'snc', 'sp zoo', 'spa', 'spol sro', 'sprl', 'srl', 'sro', 'uab'],
  ...['unipessoal lda', 'vof', 'vvi', 'vzw', 'zrt'],
  ...['aktiebolag', 'aktiengesellschaft', 'anonim sirketi', 'anonymi etaireia'],
  ...['korlatolt felelossegu tarsasag', 'ltd by guarantee', 'ltd liability company'],
  ...['sociedad anonima', 'sociedad limitada', 'societa a responsabilita limitata'],
  ...['societa per azioni', 'spolka akcyjna', 'spolka z ograniczona odpowiedzialnoscia'],
  ...['zartkoruen mukodo reszvenytarsasag'],
];

const LEGAL_FORM_AT_END = new RegExp(` (?:${LEGAL_FORMS.join('|')})$`);

/** Shortest word that says something about a name. Leaves out `of`, `de`, `and`, and `für`. */
const MIN_WORD_LENGTH = 4;

/** Share of a word that its forms in other languages begin with, as in `institute` and `institut`. */
const STEM_SHARE = 0.75;

/** How the word for a university begins in the languages of the participants. */
const UNIVERSITY = [
  'univer',
  'uniwer',
  'yliopisto',
  'egyetem',
  'sveucilist',
  'ulikool',
  'panepistimi',
];

/** The ways in which one word of a name can begin. */
export type Stem = readonly string[];

/** The keys that these have with each legal form after them. */
export function withLegalForms(keys: readonly string[]): string[] {
  return keys.flatMap((key) => LEGAL_FORMS.map((form) => `${key} ${form}`));
}

function tellingWords(key: string): string[] {
  const words = key.replace(LEGAL_FORM_AT_END, '').split(' ');
  return words.filter((word) => word.length >= MIN_WORD_LENGTH);
}

function stemOf(word: string): Stem {
  if (UNIVERSITY.some((start) => word.startsWith(start))) return UNIVERSITY;
  return cityWords(word).map((name) =>
    name.slice(0, Math.max(MIN_WORD_LENGTH, Math.ceil(name.length * STEM_SHARE))),
  );
}

/** How the telling words of a name begin. Empty when it has none, or more than a query takes. */
export function stemsOf(key: string): Stem[] {
  const words = tellingWords(key);
  return words.length > MAX_QUERY_TERMS ? [] : words.map(stemOf);
}

/** The `org_fts` expression for names that have a word with each of these stems. Not for an empty list. */
export function toStemFtsQuery(stems: readonly Stem[]): string {
  return stems.map((stem) => `(${stem.map((start) => `"${start}"*`).join(' OR ')})`).join(' AND ');
}

/** Whether a name has a word for each stem, and no other telling word. */
export function hasOnlyStems(key: string, stems: readonly Stem[]): boolean {
  const words = tellingWords(key);
  return (
    words.length === stems.length &&
    stems.every((stem) => words.some((word) => stem.some((start) => word.startsWith(start))))
  );
}
