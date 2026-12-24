/**
 * @fileoverview The fixed reference lists, and the lookup of filter values in the local copy.
 * @module services/reference/vocabulary
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import type {
  CallFilter,
  FilterLookups,
  FilterLookupValue,
  PlaceFilter,
} from '@/services/cohort/types.js';
import { programmeKeyRange } from '@/services/mirror/programmes.js';
import type { ProgrammeCode } from '@/services/mirror/types.js';
import { cityNames, isCityNamed } from '@/services/text/city-names.js';
import { toFtsQuery } from '@/services/text/fts-query.js';
import { codeKey, grantNumberForms } from '@/services/text/normalize.js';
import { readCodeStart } from '@/services/text/topic-code.js';
import { findFieldsOfScience, findFundingSchemes, findProgrammePart } from './code-lookups.js';
import { STATIC_LISTS } from './static-lists.js';
import { closestValues } from './suggestions.js';
import type { ReferenceEntry, StaticReferenceTopic } from './types.js';

/** Rows of a fixed list, in display order. `count` is null throughout. */
export function staticReference(topic: StaticReferenceTopic): readonly ReferenceEntry[] {
  return STATIC_LISTS[topic];
}

/** Sorts after every text that starts with the one in front of it. */
const LAST_CHARACTER = '\u{10FFFF}';

/** Finds each project under the first spelling of its number that exists. */
function findProjects(
  db: SqliteHandle,
  numbers: readonly string[],
): NonNullable<FilterLookupValue['projects']> {
  const find = db.prepare<{ pk: number }>('SELECT pk FROM project WHERE id = ?');
  const missing: string[] = [];
  const pks = new Set<number>();
  for (const number of numbers) {
    let project: { pk: number } | undefined;
    // The few numbers without a digit have no other forms.
    for (const form of [...grantNumberForms(number), codeKey(number)]) project ??= find.get(form);
    if (project) pks.add(project.pk);
    else missing.push(number);
  }
  return { missing: [...new Set(missing)], pks: [...pks] };
}

/** A code when one in these programmes starts with the text, else words of a topic title. */
function findCall(
  db: SqliteHandle,
  text: string,
  programmes: readonly ProgrammeCode[],
): CallFilter {
  const start = readCodeStart(text);
  const starts = db.prepare(
    `SELECT 1 FROM project_code
     WHERE code_key >= ? AND code_key < ? AND project_pk BETWEEN ? AND ? LIMIT 1`,
  );
  const isCode = (prefix: string) =>
    prefix !== '' &&
    programmes.some((programme) => {
      const { first, last } = programmeKeyRange(programme);
      return starts.get(prefix, prefix + LAST_CHARACTER, first, last) !== undefined;
    });
  // Some codes of FP5 have spaces. In all others, a space stands for a hyphen.
  const prefix = [start, start.replaceAll(' ', '-')].find(isCode);
  return prefix === undefined
    ? { kind: 'words', match: toFtsQuery(text, 'call') }
    : { kind: 'code', prefix };
}

/**
 * The form of a NUTS code or its start: two letters for the country, then a letter or digit per
 * level. From the second level on there is a digit, which tells `ITC4` from a city such as Rome.
 */
const NUTS_CODE = /^[A-Z]{2}(?:[A-Z]|[A-Z]?\d[A-Z\d]{0,2})?$/;

/** Every name of a city in the copy. Steps along the index, which has far more entries than names. */
const CITY_KEYS = `WITH RECURSIVE city(city_key) AS (
    SELECT min(city_key) FROM participation
    UNION ALL
    SELECT (SELECT min(p.city_key) FROM participation p WHERE p.city_key > city.city_key)
    FROM city WHERE city.city_key IS NOT NULL
  )
  SELECT city_key FROM city WHERE city_key <> ''`;

function findCity(db: SqliteHandle, text: string): PlaceFilter {
  const published = db
    .prepare<{ city_key: string }>(CITY_KEYS)
    .all()
    .map(({ city_key }) => city_key);
  const names = cityNames(text);
  const matching = published.filter((key) => isCityNamed(key, names));
  if (matching.length === 0) {
    const suggestions = published.map((value) => ({ value, texts: [value] }));
    return { kind: 'city', city_keys: [], closest: closestValues(text, suggestions) };
  }
  const byFrequency = db
    .prepare<{ city_key: string }>(
      `SELECT city_key FROM participation WHERE city_key IN (SELECT value FROM json_each(?))
       GROUP BY city_key ORDER BY count(*) DESC, city_key`,
    )
    .all(JSON.stringify(matching));
  return { kind: 'city', city_keys: byFrequency.map(({ city_key }) => city_key), closest: [] };
}

/** A NUTS code when the text has the form of one that occurs in any programme, else a city. */
function findPlace(db: SqliteHandle, text: string): PlaceFilter {
  const prefix = codeKey(text);
  if (NUTS_CODE.test(prefix)) {
    const occurs = db
      .prepare('SELECT 1 FROM participation WHERE nuts >= ? AND nuts < ? LIMIT 1')
      .get(prefix, prefix + LAST_CHARACTER);
    if (occurs) return { kind: 'nuts', prefix };
  }
  return findCity(db, text);
}

/**
 * Turns filter values into the codes and keys they stand for in `cordis.sqlite`. Synchronous: it
 * runs in a reader worker, inside its transaction. A value that stands for nothing is part of the
 * answer, not an error.
 *
 * A code matches without its final dot and in any case. Parts and fields include everything below
 * them. `call` and `place` always resolve: to a code when one starts with the text, else to words of
 * a title and to a city.
 */
export function lookupFilterValues(db: SqliteHandle, args: FilterLookups): FilterLookupValue {
  const { programmes } = args;
  const lookUp = <T>(text: string | null, find: (text: string) => T) =>
    text === null ? null : find(text);
  return {
    call: lookUp(args.call, (text) => findCall(db, text, programmes)),
    field_of_science: lookUp(args.field_of_science, (text) => findFieldsOfScience(db, text)),
    funding_scheme: lookUp(args.funding_scheme, (text) => findFundingSchemes(db, text, programmes)),
    place: lookUp(args.place, (text) => findPlace(db, text)),
    programme_part: lookUp(args.programme_part, (text) => findProgrammePart(db, text, programmes)),
    projects: args.projects === null ? null : findProjects(db, args.projects),
  };
}
