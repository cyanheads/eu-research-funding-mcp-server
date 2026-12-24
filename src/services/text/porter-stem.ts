/**
 * @fileoverview The Porter stemmer, as SQLite's `porter` tokenizer applies it, so TypeScript can
 * tell which words of a text a full-text query matched.
 * @module services/text/porter-stem
 */

/** SQLite passes words outside these byte lengths through unstemmed. */
const MIN_BYTES = 3;
const MAX_BYTES = 64;

type SuffixRule = readonly [suffix: string, replacement: string];

const STEP_2: readonly SuffixRule[] = [
  ['ational', 'ate'],
  ['tional', 'tion'],
  ['enci', 'ence'],
  ['anci', 'ance'],
  ['izer', 'ize'],
  ['logi', 'log'],
  ['bli', 'ble'],
  ['alli', 'al'],
  ['entli', 'ent'],
  ['eli', 'e'],
  ['ousli', 'ous'],
  ['ization', 'ize'],
  ['ation', 'ate'],
  ['ator', 'ate'],
  ['alism', 'al'],
  ['iveness', 'ive'],
  ['fulness', 'ful'],
  ['ousness', 'ous'],
  ['aliti', 'al'],
  ['iviti', 'ive'],
  ['biliti', 'ble'],
];

const STEP_3: readonly SuffixRule[] = [
  ['icate', 'ic'],
  ['ative', ''],
  ['alize', 'al'],
  ['iciti', 'ic'],
  ['ical', 'ic'],
  ['ful', ''],
  ['ness', ''],
];

const STEP_4 = [
  'al',
  'ance',
  'ence',
  'er',
  'ic',
  'able',
  'ible',
  'ant',
  'ement',
  'ment',
  'ent',
  'ion',
  'ou',
  'ism',
  'ate',
  'iti',
  'ous',
  'ive',
  'ize',
] as const;

function isVowel(word: string, index: number): boolean {
  const char = word[index];
  if (char === 'y') return index > 0 && !isVowel(word, index - 1);
  return char !== undefined && 'aeiou'.includes(char);
}

function hasVowel(stem: string): boolean {
  for (let index = 0; index < stem.length; index += 1) {
    if (isVowel(stem, index)) return true;
  }
  return false;
}

/** Number of vowel-consonant sequences in a stem. */
function measure(stem: string): number {
  let count = 0;
  for (let index = 1; index < stem.length; index += 1) {
    if (isVowel(stem, index - 1) && !isVowel(stem, index)) count += 1;
  }
  return count;
}

/** Whether a stem ends consonant, vowel, consonant, with the last one not `w`, `x`, or `y`. */
function endsShort(stem: string): boolean {
  const last = stem.length - 1;
  return (
    last >= 2 &&
    !isVowel(stem, last - 2) &&
    isVowel(stem, last - 1) &&
    !isVowel(stem, last) &&
    !'wxy'.includes(stem.charAt(last))
  );
}

/** Applies the longest rule whose suffix the word ends in, when its stem has a vowel-consonant sequence. */
function replaceSuffix(word: string, rules: readonly SuffixRule[]): string {
  const rule = rules
    .filter(([suffix]) => word.endsWith(suffix))
    .reduce<SuffixRule | undefined>(
      (best, next) => (best && best[0].length >= next[0].length ? best : next),
      undefined,
    );
  if (!rule) return word;
  const stem = word.slice(0, -rule[0].length);
  return measure(stem) > 0 ? stem + rule[1] : word;
}

function step1a(word: string): string {
  if (word.length > 4 && word.endsWith('sses')) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('ies')) return word.slice(0, -2);
  if (word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

function step1b(word: string): string {
  if (word.length > 3 && word.endsWith('eed'))
    return measure(word.slice(0, -3)) > 0 ? word.slice(0, -1) : word;
  const suffix = ['ed', 'ing'].find((ending) => word.endsWith(ending));
  if (!suffix) return word;
  const stem = word.slice(0, -suffix.length);
  if (!hasVowel(stem)) return word;
  if (/(?:at|bl|iz)$/.test(stem)) return `${stem}e`;
  const last = stem.length - 1;
  // SQLite counts every `y` as a consonant here.
  if (stem[last] === stem[last - 1] && !/[aeioulsz]$/.test(stem)) {
    return stem.slice(0, -1);
  }
  return measure(stem) === 1 && endsShort(stem) ? `${stem}e` : stem;
}

function step4(word: string): string {
  const suffix = STEP_4.filter((ending) => word.endsWith(ending)).reduce(
    (best, next) => (next.length > best.length ? next : best),
    '',
  );
  if (!suffix) return word;
  const stem = word.slice(0, -suffix.length);
  if (measure(stem) <= 1) return word;
  return suffix === 'ion' && !/[st]$/.test(stem) ? word : stem;
}

function step5(word: string): string {
  let stem = word;
  if (stem.endsWith('e')) {
    const base = stem.slice(0, -1);
    if (measure(base) > 1 || (measure(base) === 1 && !endsShort(base))) stem = base;
  }
  return stem.endsWith('ll') && measure(stem.slice(0, -1)) > 1 ? stem.slice(0, -1) : stem;
}

/**
 * Stem of a word that is already in lower case and free of accents. SQLite stems UTF-8 bytes and
 * counts each byte of a letter such as `ß` as a consonant, so this does too.
 */
export function porterStem(word: string): string {
  const bytes = Buffer.from(word, 'utf8');
  if (bytes.length < MIN_BYTES || bytes.length > MAX_BYTES) return word;
  let stem = step1b(step1a(bytes.toString('latin1')));
  if (stem.endsWith('y') && hasVowel(stem.slice(0, -1))) stem = `${stem.slice(0, -1)}i`;
  stem = step5(step4(replaceSuffix(replaceSuffix(stem, STEP_2), STEP_3)));
  return Buffer.from(stem, 'latin1').toString('utf8');
}
