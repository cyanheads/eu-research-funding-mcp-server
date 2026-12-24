/**
 * @fileoverview What each grouping of a cohort reads, and what its groups are called.
 * @module services/cohort/group-keys
 */

import { PROGRAMMES } from '@/services/mirror/programmes.js';
import type { ReferenceEntry } from '@/services/reference/types.js';
import { staticReference } from '@/services/reference/vocabulary.js';
import {
  type GroupKey,
  PARTICIPANT_GROUP_KEYS,
  type ParticipantGroupKey,
  type ProjectGroupKey,
} from './types.js';

/** SQL over `project p` and what the joins add. */
interface ProjectGrouping {
  code: string;
  /** Joins that give a row for each value the project has, or one row of nulls. */
  joins?: string;
  /** The published title of the code, where it has one. */
  title?: string;
}

const PROJECT_GROUPINGS: Readonly<Record<ProjectGroupKey, ProjectGrouping>> = {
  programme: { code: 'p.prog' },
  programme_part: {
    code: 'p.main_part',
    title: 'm.title',
    joins: 'LEFT JOIN part m ON m.code = p.main_part',
  },
  call: { code: 'COALESCE(p.sub_call, p.master_call)' },
  topic: {
    code: 't.code',
    title: 'COALESCE(l.title, t.title)',
    joins: `LEFT JOIN project_topic l ON l.project_pk = p.pk
      LEFT JOIN topic t ON t.code_key = l.code_key AND t.prog = p.prog`,
  },
  funding_scheme: { code: 'p.scheme' },
  field_of_science: {
    code: 'f.code',
    title: 'f.title',
    joins: `LEFT JOIN project_field s ON s.project_pk = p.pk
      LEFT JOIN field f ON f.field_id = s.field_id`,
  },
  policy_priority: {
    code: 'w.priority',
    joins: 'LEFT JOIN project_priority w ON w.project_pk = p.pk AND w.weight > 0',
  },
  status: { code: 'p.status' },
  start_year: { code: 'CAST(p.start_year AS TEXT)' },
  signature_year: { code: 'CAST(p.signed_year AS TEXT)' },
};

/** SQL over `participation x`. */
const PARTICIPANT_GROUPINGS: Readonly<Record<ParticipantGroupKey, string>> = {
  country: 'x.country',
  activity_type: 'x.activity_type',
  role: 'x.role',
  sme: "CASE x.sme WHEN 1 THEN 'true' WHEN 0 THEN 'false' END",
};

export function isParticipantKey(key: GroupKey): key is ParticipantGroupKey {
  return (PARTICIPANT_GROUP_KEYS as readonly GroupKey[]).includes(key);
}

export function isYearKey(key: GroupKey): boolean {
  return key === 'start_year' || key === 'signature_year';
}

/** Whether a project can have several values of the key, and so be in several of its groups. */
export function isOverlappingKey(key: GroupKey): boolean {
  return key === 'field_of_science' || key === 'policy_priority' || key === 'topic';
}

// --- Columns ---

/** The value of one key for a group. The title is null where the code has none of its own. */
export interface GroupValue {
  code: string | null;
  title: string | null;
}

/** The columns that a row has for the keys it decides, by their place in the list of keys. */
export type GroupColumns = Partial<Record<`code_${number}` | `title_${number}`, string | null>>;

/** The names of one key's columns, and the SQL that reads them. */
export interface KeyColumns {
  code: `code_${number}`;
  place: number;
  sql: string;
  title: `title_${number}`;
}

/** The columns to read for a list of keys: from each project, and from each of its participations. */
export function keyColumns(
  keys: readonly GroupKey[],
): Record<'participation' | 'project', KeyColumns[]> {
  const columns: Record<'participation' | 'project', KeyColumns[]> = {
    participation: [],
    project: [],
  };
  for (const [place, key] of keys.entries()) {
    const code = `code_${place}` as const;
    const title = `title_${place}` as const;
    if (isParticipantKey(key)) {
      const sql = `${PARTICIPANT_GROUPINGS[key]} AS ${code}`;
      columns.participation.push({ code, place, sql, title });
    } else {
      const grouping = PROJECT_GROUPINGS[key];
      const sql = `${grouping.code} AS ${code}, ${grouping.title ?? 'NULL'} AS ${title}`;
      columns.project.push({ code, place, sql, title });
    }
  }
  return columns;
}

/** The joins that the project's columns need. */
export function projectJoins(keys: readonly GroupKey[]): string {
  return keys
    .flatMap((key) => (isParticipantKey(key) ? [] : (PROJECT_GROUPINGS[key].joins ?? [])))
    .join(' ');
}

// --- Labels ---

function labelsOf(entries: readonly ReferenceEntry[]): ReadonlyMap<string, string> {
  return new Map(entries.map(({ code, label }) => [code, label]));
}

/** Names of the codes that CORDIS publishes no title for. */
const FIXED_LABELS: Partial<Record<GroupKey, ReadonlyMap<string, string>>> = {
  programme: new Map(Object.values(PROGRAMMES).map(({ code, name }) => [code, name])),
  country: labelsOf(staticReference('countries')),
  activity_type: labelsOf(staticReference('activity_types')),
  role: labelsOf(staticReference('roles')),
  sme: new Map([
    ['true', 'Small or medium-sized enterprise'],
    ['false', 'Not a small or medium-sized enterprise'],
  ]),
};

/** What a group is called: the title or name of its code, else the code itself. */
export function groupLabel(key: GroupKey, { code, title }: GroupValue): string {
  if (code === null) return 'Not published';
  const label = title ?? FIXED_LABELS[key]?.get(code);
  if (label !== undefined) return label;
  // A few FP6 participants have IND, GOV, PRI, R, or X, which CORDIS explains nowhere.
  return key === 'activity_type' ? 'FP6 code, as published' : code;
}
