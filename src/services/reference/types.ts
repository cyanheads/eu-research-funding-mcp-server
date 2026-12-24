/**
 * @fileoverview Rows of the reference lists: codes, their labels, and how often they occur.
 * @module services/reference/types
 */

/** Topics whose rows are read from `cordis.sqlite`. */
export const CORDIS_REFERENCE_TOPICS = [
  'programmes',
  'programme_parts',
  'calls_and_topics',
  'funding_schemes',
  'fields_of_science',
] as const;

/** Topics whose rows are fixed. */
export const STATIC_REFERENCE_TOPICS = [
  'roles',
  'activity_types',
  'countries',
  'money_fields',
  'identifiers',
  'sources',
] as const;

export type CordisReferenceTopic = (typeof CORDIS_REFERENCE_TOPICS)[number];
export type StaticReferenceTopic = (typeof STATIC_REFERENCE_TOPICS)[number];

export interface ReferenceEntry {
  code: string;
  /** Projects, or open calls, that carry the code. Null where a count means nothing. */
  count: number | null;
  label: string;
  /** What the code stands for beyond its label, or null. */
  meaning: string | null;
  /** Code one level up, or null at the top and in flat lists. */
  parent: string | null;
}

export interface ReferenceArgs<Topic extends string> {
  /** Every word must appear in the code or the label, ignoring case and accents. Null for all rows. */
  filter: string | null;
  limit: number;
  offset: number;
  topic: Topic;
}

export interface ReferencePage {
  /** Ordered by code, except `calls_and_topics` and `action_types`: most used first. */
  entries: ReferenceEntry[];
  /** Rows that pass the filter. */
  total: number;
}
