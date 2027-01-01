/**
 * @fileoverview Turns what a caller typed for a programme or a type of action into the codes that the
 * stored calls use.
 * @module services/calls/call-vocabulary
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import {
  findProgramme as findFrameworkProgramme,
  schemeAlias,
} from '@/services/reference/aliases.js';
import { unknownCode } from '@/services/reference/suggestions.js';
import { codeKey, holdsWords, nameKey } from '@/services/text/normalize.js';
import { listOf } from './call-rows.js';

/** Most values that an error suggests. */
const MAX_SUGGESTIONS = 10;

/** Short names that cover a type of action in every programme that has it. */
const ACTION_TYPE_NAMES = ['RIA', 'IA', 'CSA', 'COFUND', 'ERC', 'MSCA', 'EIC', 'lump sum'];

/** The parts of a code that say it is a lump sum, which grant agreements abbreviate. */
const LUMP_SUM_PARTS = ['LS', 'LSP'];

// --- Programmes ---

interface Programme {
  code: string;
  /** The EU grant list and project-call facets can label the same programme differently. */
  names: string[];
}

/** Key of a name, which is the same with and without the word programme and with `+` as `plus`. */
function programmeKey(name: string): string {
  return nameKey(name)
    .replace(/ plus\b/, '')
    .replace(/ program(?:me)?$/, '');
}

/** Keys of `Horizon Europe (HORIZON)`: with and without the code in brackets. */
function nameKeys(name: string): string[] {
  return [name, name.replace(/\s*\([^)]*\)$/, '')].map(programmeKey);
}

/**
 * The programmes that a code or name stands for. They are several only when they go by one name, as
 * the two periods of Erasmus+ do. A code can carry a year, as the portal writes some, and a part of
 * a name counts when only one programme has it.
 */
function findProgrammes(programmes: readonly Programme[], text: string): Programme[] {
  const typed = [text.trim(), text.trim().replace(/[ -]?20\d{2}$/, '')];
  // The whole text first, or `Horizon 2020` without its year would be Horizon Europe.
  const framework = [...typed, ...typed.map(programmeKey)]
    .map(findFrameworkProgramme)
    .find((code) => code);
  if (framework) return programmes.filter(({ code }) => code === framework);

  for (const words of typed) {
    const key = programmeKey(words);
    if (key === '') continue;
    const matches = [
      programmes.filter(({ code }) => codeKey(code) === codeKey(words)),
      programmes.filter(({ names }) => names.some((name) => nameKeys(name).includes(key))),
      programmes.filter(({ code }) => nameKey(code) === key),
    ].find((found) => found.length > 0);
    if (matches) return matches;
    const partly = programmes.filter(({ names }) =>
      names.some((name) => holdsWords(nameKey(name), key)),
    );
    if (partly.length === 1) return partly;
  }
  return [];
}

/**
 * Codes of the programmes that the caller named, each once. Throws `ValidationError`, reason
 * `unknown_code`, for the first value that stands for none, or is a word that several names have.
 */
export function resolveCallProgrammes(
  db: SqliteHandle,
  values: readonly string[],
  includeProjects: boolean,
): string[] {
  const programmes = db
    .prepare<{ code: string; names: string }>(
      `SELECT programme AS code, json_group_array(DISTINCT programme_name) AS names, SUM(status <> 'closed') AS live
       FROM call_topic WHERE run_by='eu' OR ? GROUP BY programme ORDER BY live DESC, COUNT(*) DESC, programme`,
    )
    .all(Number(includeProjects))
    .map(({ code, names }) => ({ code, names: listOf<string>(names) }));
  const codes = values.flatMap((value, index) => {
    const found = findProgrammes(programmes, value);
    if (found.length > 0) return found.map(({ code }) => code);
    const words = nameKey(value).split(' ');
    const similar = programmes.filter(({ names }) =>
      names.some((name) => words.some((word) => holdsWords(nameKey(name), word))),
    );
    const suggested = similar.length > 0 ? similar : programmes;
    throw unknownCode(
      'programmes',
      `Value ${index + 1} of programmes does not name one programme of the portal. counts_by_programme of a search without this filter lists all codes.`,
      suggested.slice(0, MAX_SUGGESTIONS).map(({ code }) => code),
    );
  });
  return [...new Set(codes)];
}

// --- Types of action ---

interface ActionCode {
  code: string;
  /** Null for a grant agreement, which has no published label. */
  label: string | null;
}

/** Codes of every type of action and grant agreement that a stored call has. */
function readActionCodes(db: SqliteHandle): ActionCode[] {
  return db
    .prepare<ActionCode>(
      `SELECT code, MAX(label) AS label FROM (
         SELECT code, label FROM action_type
         UNION ALL SELECT m.value, NULL FROM call_topic t, json_each(t.mga) m
       ) GROUP BY code ORDER BY code`,
    )
    .all();
}

/** Whether a code has these parts in a row, so that `IA` is in `HORIZON-IA` and not in `HORIZON-RIA`. */
function hasParts(code: string, parts: string): boolean {
  return holdsWords(codeKey(code), parts, '-');
}

function matchActionCodes(codes: readonly ActionCode[], text: string): Pick<ActionCode, 'code'>[] {
  // `Innovation action` is `IA`, not only the code that Horizon 2020 labelled with these words.
  const parts = codeKey(schemeAlias(text)?.names[0] ?? text).replaceAll(' ', '-');
  const key = nameKey(text);
  if (key === '') return [];
  if (key === 'lump sum') {
    return codes.filter(({ code }) => LUMP_SUM_PARTS.some((part) => hasParts(code, part)));
  }
  // One part, such as `RIA`, is a code of Horizon 2020 and also stands for its successors.
  const exact = parts.includes('-') ? codes.filter(({ code }) => codeKey(code) === parts) : [];
  if (exact.length > 0) return exact;
  const inCode = codes.filter(({ code }) => hasParts(code, parts));
  if (inCode.length > 0) return inCode;
  const labels = codes.flatMap(({ code, label }) =>
    label ? [{ code, label: nameKey(label) }] : [],
  );
  const labelled = labels.filter(({ label }) => label === key);
  if (labelled.length > 0) return labelled;
  // One word of a label, such as `grants`, says too little.
  return key.includes(' ') ? labels.filter(({ label }) => holdsWords(label, key)) : [];
}

/**
 * Codes of the types of action and grant agreements that a caller's text stands for: a full code, a
 * part of one such as `RIA` or `ERC`, what that is short for, a published label or some words of one,
 * or `lump sum`. Throws `ValidationError`, reason `unknown_code`, when there is none.
 */
export function resolveActionTypes(db: SqliteHandle, text: string): string[] {
  const codes = readActionCodes(db);
  const found = matchActionCodes(codes, text);
  if (found.length > 0) return found.map(({ code }) => code);
  throw unknownCode(
    'action_type',
    'The value of action_type is no type of action or grant agreement of the portal. Topic action_types lists the codes.',
    ACTION_TYPE_NAMES,
  );
}
