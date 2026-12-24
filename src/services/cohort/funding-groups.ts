/**
 * @fileoverview The totals of a cohort and of its groups, all from one pass over its participations.
 * @module services/cohort/funding-groups
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { projectParts } from '@/services/cordis/programme-parts.js';
import { type SumKind, sumKindOf } from './amount-coverage.js';
import { participationReader, projectReader, readIdentities } from './cohort-rows.js';
import {
  type GroupColumns,
  type GroupValue,
  groupLabel,
  isOverlappingKey,
  isYearKey,
  type KeyColumns,
  keyColumns,
  projectJoins,
} from './group-keys.js';
import { PROJECT_FACTS, type ProjectFacts, SHARE_FACTS, type ShareFacts, Tally } from './tally.js';
import type { CompiledCohort, FundingGroup, GroupKey, GroupPage, Page } from './types.js';

/** Sorts after every year. */
const NO_YEAR = 'none';

/** One group with what it adds up to. */
interface Group {
  tally: Tally;
  /** One per key, in the order of the keys. */
  values: GroupValue[];
}

/** The figures of a cohort under a list of keys. */
export interface Analysis {
  groups: readonly Group[];
  total: Tally;
}

/** More than any key has values, so that the numbers of two keys fit into one. */
const VALUES_PER_KEY = 2 ** 24;

/**
 * The groups seen so far. A group is found by a number, made of the numbers that the values of its
 * keys got when they were first seen: building a text for every row takes much longer.
 */
class Groups {
  readonly #groups = new Map<number, Group>();
  readonly #kind: SumKind;
  readonly #numbers: Map<string | null, number>[];
  readonly #values: GroupValue[][];

  constructor(kind: SumKind, keys: readonly GroupKey[]) {
    this.#kind = kind;
    this.#numbers = keys.map(() => new Map());
    this.#values = keys.map(() => []);
  }

  /** The part of a group's number that these columns of a row decide. The parts of all keys add up to it. */
  numberIn(row: GroupColumns, columns: readonly KeyColumns[]): number {
    return columns.reduce(
      (sum, { code, place, title }) =>
        sum +
        this.#numberOf(place, row[code] ?? null, row[title] ?? null) * VALUES_PER_KEY ** place,
      0,
    );
  }

  tallyOf(number: number): Tally {
    const known = this.#groups.get(number);
    if (known) return known.tally;
    const values = this.#values.flatMap(
      (ofKey, place) => ofKey[Math.floor(number / VALUES_PER_KEY ** place) % VALUES_PER_KEY] ?? [],
    );
    const tally = new Tally(this.#kind);
    this.#groups.set(number, { tally, values });
    return tally;
  }

  all(): Group[] {
    return [...this.#groups.values()];
  }

  #numberOf(place: number, code: string | null, title: string | null): number {
    const numbers = this.#numbers[place];
    const values = this.#values[place];
    if (!numbers || !values) return 0;
    // One code can stand for several topics, which only the title tells apart.
    const id = title === null ? code : `${code}\n${title}`;
    const known = numbers.get(id);
    if (known !== undefined) return known;
    numbers.set(id, values.length);
    return values.push({ code, title }) - 1;
  }
}

/** Adds up the cohort as a whole and under each value of up to two keys. */
export function analyseCohort(
  db: SqliteHandle,
  compiled: CompiledCohort,
  keys: readonly GroupKey[],
): Analysis {
  const kind = sumKindOf(compiled, keys);
  const total = new Tally(kind);
  const groups = new Groups(kind, keys);
  const columns = keyColumns(keys);
  /** A project is in different groups with different participants. */
  const isSplit = columns.participation.length > 0;

  const identityOf = readIdentities(db);
  const readProjects = projectReader<GroupColumns & ProjectFacts>(
    db,
    [PROJECT_FACTS, ...columns.project.map(({ sql }) => sql)],
    projectJoins(keys),
  );
  // A sum of whole grants does not look at the shares, so they are not read for it.
  const readParticipations = participationReader<GroupColumns & ShareFacts>(db, compiled, [
    ...(kind === 'share' ? [SHARE_FACTS] : []),
    ...columns.participation.map(({ sql }) => sql),
  ]);

  for (const programme of compiled.programmes) {
    const projects = readProjects(programme);
    const participations = readParticipations(programme);
    for (let project = projects.take(); project; project = projects.take()) {
      const { project_pk } = project;
      const numbers = keys.length > 0 ? [groups.numberIn(project, columns.project)] : [];
      for (let row = projects.takeOf(project_pk); row; row = projects.takeOf(project_pk)) {
        numbers.push(groups.numberIn(row, columns.project));
      }
      const tallies = isSplit ? [] : numbers.map((number) => groups.tallyOf(number));
      for (const tally of [total, ...tallies]) tally.addProject(project);

      let row = participations.takeOf(project_pk);
      for (; row; row = participations.takeOf(project_pk)) {
        const organization = identityOf(row.org_id);
        total.addParticipation(project, organization, row);
        for (const tally of tallies) tally.addParticipation(project, organization, row);
        if (isSplit) {
          const number = groups.numberIn(row, columns.participation);
          for (const own of numbers) {
            groups.tallyOf(own + number).addParticipation(project, organization, row);
          }
        }
      }
    }
  }
  return { groups: groups.all(), total };
}

// --- Page ---

/** A group with what it is sorted by. */
interface RankedGroup {
  amount: number;
  group: Group;
  id: string;
  projects: number;
  /** Empty when no key is a year, and after every year for the group without one. */
  year: string;
}

/** Years in order, then the highest amount, then the most projects. */
function compareGroups(a: RankedGroup, b: RankedGroup): number {
  if (a.year !== b.year) return a.year < b.year ? -1 : 1;
  if (a.amount !== b.amount) return b.amount - a.amount;
  if (a.projects !== b.projects) return b.projects - a.projects;
  return a.id < b.id ? -1 : 1;
}

/** Those of the codes that have parts below them among all parts that are groups. */
function withSubParts(codes: ReadonlySet<string>, all: ReadonlySet<string>): string[] {
  const others = Array.from(all, (code) => ({ code, isUnique: false }));
  return [...codes].filter((code) =>
    projectParts([{ code, isUnique: true }, ...others]).some(
      ({ counted, isMain }) => counted && !isMain,
    ),
  );
}

/**
 * One page of the groups of an analysis under the same keys: by amount and then project count, both
 * descending, or by year for a year grouping.
 */
export function pageOfGroups(
  { groups }: Analysis,
  keys: readonly GroupKey[],
  { limit, offset }: Page,
): GroupPage {
  const yearPlace = keys.findIndex(isYearKey);
  const partPlace = keys.indexOf('programme_part');
  const yearOf = ({ values }: Group) => (yearPlace < 0 ? '' : (values[yearPlace]?.code ?? NO_YEAR));
  const partsOf = (some: readonly Group[]) =>
    new Set(some.flatMap(({ values }) => values[partPlace]?.code ?? []));

  const page = groups
    .map(
      (group): RankedGroup => ({
        group,
        // A group without a published amount comes after one with 0.
        amount: group.tally.amount ?? -1,
        projects: group.tally.projects,
        year: yearOf(group),
        id: group.values.map(({ code, title }) => `${code}\n${title}`).join('\n'),
      }),
    )
    .sort(compareGroups)
    .slice(offset, offset + limit)
    .map(({ group }) => group);
  return {
    groups: page.map(
      ({ tally, values }): FundingGroup => ({
        key: keys.flatMap((field, place) => {
          const value = values[place];
          return value ? [{ field, code: value.code, label: groupLabel(field, value) }] : [];
        }),
        ...tally.total(),
      }),
    ),
    groups_total: groups.length,
    groups_overlap: keys.some(isOverlappingKey),
    groups_with_sub_parts: withSubParts(partsOf(page), partsOf(groups)),
  };
}
