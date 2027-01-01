/**
 * @fileoverview Types of calls for proposals: what the local copy stores, what the portal's live
 * record gives, and the arguments and answers of the reads over `calls.sqlite`.
 *
 * Amounts are euros as the call text states them. Dates are days in Brussels.
 * @module services/calls/types
 */

import type { LiveRequest, LoadedDataset, SourceVersion } from '@/services/mirror/types.js';
import type { ReferenceArgs, ReferencePage } from '@/services/reference/types.js';

export const CALL_STATUSES = ['open', 'upcoming', 'closed'] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];

export const CALL_STAGES = ['single', 'two', 'multiple_cutoffs', 'continuous'] as const;
export type CallStages = (typeof CALL_STAGES)[number];

export const CALL_SORTS = ['deadline', 'relevance', 'newest'] as const;
export const CALL_OPERATORS = ['eu', 'projects'] as const;
export type CallSort = (typeof CALL_SORTS)[number];

/** Columns of `call_fts`, as `matched_in` names them. */
export const CALL_TEXT_FIELDS = ['title', 'call', 'tags', 'description'] as const;
export type CallTextField = (typeof CALL_TEXT_FIELDS)[number];

/** A line of a call's budget that applies to one topic. */
export interface BudgetLine {
  /** The topic code and its types of action, as the portal words them. */
  action: string;
  amount_eur: number;
  /** Other topics that the same amount is for. Empty when it is this topic's alone. */
  shared_with: string[];
  /** Null for the year 0, under which an old call can file its whole budget. */
  year: string | null;
}

/** A submission page. */
export interface CallLink {
  label: string;
  url: string;
}

/** A dated notice on a call. */
export interface CallUpdate {
  date: string | null;
  /** Markdown, as written. */
  text: string;
}

/** What the call list holds for every topic, and a stored detail completes. */
export interface CallSummary {
  /** Codes of the types of action, such as `HORIZON-RIA`. */
  action_types: string[];
  /** Null when the detail is not loaded or states none. */
  budget_eur: number | null;
  /** Some of `budget_eur` is for other topics too, so budgets of topics do not add up. */
  budget_shared: boolean;
  call_code: string;
  call_title: string;
  /** Every deadline, earliest first. */
  deadlines: string[];
  expected_grants: number | null;
  max_grant_eur: number | null;
  min_grant_eur: number | null;
  /** Earliest deadline on or after the day asked about. Null when every listed date has passed. */
  next_deadline: string | null;
  opens: string | null;
  /** Portal code without a year suffix, such as `HORIZON` or `ERASMUS`. */
  programme: string;
  programme_name: string;
  project?: { id: string; acronym: string; topic: string | null };
  project_page?: string;
  run_by?: (typeof CALL_OPERATORS)[number];
  /** Known from the list for topics before 2021, else null until the detail is loaded. */
  stages: CallStages | null;
  status: CallStatus;
  /** Start of the call's own text without markup, at most 400 characters. Null without a detail. */
  summary: string | null;
  title: string;
  /** Topic code as published. Its letters are not always upper case. */
  topic: string;
}

export interface CallHit extends CallSummary {
  /** Where the query matched. Empty without a query. */
  matched_in: CallTextField[];
}

/** Everything `calls.sqlite` holds about one topic. */
export interface StoredCall extends CallSummary {
  budget: BudgetLine[];
  /** Markdown. Null for a closed topic and for one whose detail is not loaded. */
  conditions: string | null;
  description: string | null;
  /** ISO 8601 time the detail was fetched, or null without a detail. */
  detail_fetched_at: string | null;
  grant_agreement_types: string[];
  keywords: string[];
  links: CallLink[];
  project_details?: {
    duration: string | null;
    beneficiary_administration: string | null;
    further_information: string | null;
  };
  support: string | null;
  tags: string[];
  /** Newest first. */
  updates: CallUpdate[];
}

/** The answer for one requested topic code, whether or not it is known. */
export interface StoredCallLookup {
  call: StoredCall | null;
  choices?: { topic: string; title: string }[];
  members?: string[];
  /** For an unknown topic, up to five codes that share the longest start with it. Empty otherwise. */
  nearest: string[];
  /** The code as asked for. */
  requested: string;
}

/**
 * One topic as the portal's live record gives it. A field that the record does not carry is null,
 * which is not the same as a list that it carries empty.
 */
export interface LiveCall {
  action_types: string[] | null;
  /** Lines of this topic only. A record's budget covers the whole call. */
  budget: BudgetLine[] | null;
  budget_eur: number | null;
  /** Some of `budget_eur` is for other topics too. */
  budget_shared: boolean;
  call_code: string | null;
  call_title: string | null;
  /** A sole object can name one topic while stating the total of the entire call. */
  candidate_budget?: { topic: string; lines: BudgetLine[] };
  /** Markdown. */
  conditions: string | null;
  /** Portal wording, such as `two-stage`. */
  deadline_model: string | null;
  /** Every deadline, earliest first. */
  deadlines: string[] | null;
  /** Markdown. */
  description: string | null;
  expected_grants: number | null;
  grant_agreement_types: string[] | null;
  keywords: string[] | null;
  links: CallLink[] | null;
  max_grant_eur: number | null;
  min_grant_eur: number | null;
  opens: string | null;
  programme: string | null;
  programme_name: string | null;
  stages: CallStages | null;
  status: CallStatus | null;
  /** Start of the call's own text without markup, at most 400 characters. */
  summary: string | null;
  /** Markdown. */
  support: string | null;
  tags: string[] | null;
  title: string | null;
  topic: string;
  /** Newest first. */
  updates: CallUpdate[] | null;
}

/** Live topic details from the EU Funding & Tenders Portal. */
export interface PortalClient {
  /**
   * Reads one topic, in any letter case, and converts its HTML to Markdown. Null when the portal
   * does not know the topic.
   *
   * Rejects with `ServiceUnavailable`, reason `portal_unavailable`, once retries or the time left
   * are used up, `unsupported_topic_format` for an unrecognized file, and the signal's reason on cancellation.
   */
  getTopic(topic: string, request: LiveRequest): Promise<LiveCall | null>;
  /** Validators of a topic's file, for a change test. Null when it does not exist. Rejects as `getTopic` does. */
  getVersion(topic: string, request: LiveRequest): Promise<SourceVersion | null>;
}

// --- Reads ---

export interface CallSearchArgs {
  /** The caller's text: a type of action or grant agreement, or a word such as `lump sum`. */
  action_type: string | null;
  /** The caller's text: the start of a topic or call code. */
  call: string | null;
  count_projects?: boolean;
  deadline_from: string | null;
  deadline_to: string | null;
  limit: number;
  max_grant_eur: number | null;
  min_grant_eur: number | null;
  offset: number;
  /** The caller's text: portal programme codes or names, with or without a year. Null for all. */
  programmes: string[] | null;
  project_page?: string;
  /** The caller's query, not an FTS5 expression. */
  query: string | null;
  run_by?: (typeof CALL_OPERATORS)[number][];
  sort: CallSort;
  statuses: CallStatus[];
  /** Day in Brussels to compute `next_deadline` for. */
  today: string;
}

/** Filters that a search without results can suggest dropping, in the order they are tried. */
export const CALL_FILTERS_TO_RELAX = [
  'grant_size',
  'action_type',
  'deadline',
  'programmes',
] as const;

export interface CallSearchValue {
  /** Action type and programme codes that the caller's text stands for. Null for a filter not used. */
  applied: { action_types: string[] | null; programmes: string[] | null };
  calls: CallHit[];
  /** Every programme with a match, most matches first. Not limited to the page. */
  counts_by_programme: { count: number; name: string; programme: string }[];
  /** Open and upcoming topics, and how many of them have their detail loaded. */
  details_loaded: { loaded: number; of: number };
  /**
   * Open and upcoming topics left out only because every deadline of theirs is past. They come with
   * the closed ones, so this is 0 when those are searched.
   */
  expired: number;
  /** Topics left out only because they state no grant size. 0 without a grant size filter. */
  no_grant_size: number;
  project_matches?: { calls: number; projects: number };
  total: number;
  /** Set only when `total` is 0. */
  zero_hits: {
    /** What a search for closed calls would find with every other filter kept, without `expired`. */
    closed_matches: number;
    /** The first filter whose removal alone gives results, or null when none does. */
    relax: (typeof CALL_FILTERS_TO_RELAX)[number] | null;
  } | null;
}

/** Reads over `calls.sqlite`. Synchronous: they run in a reader worker, inside its transaction. */
export interface CallsStore {
  /** Topics by code, in any letter case. One entry per requested code, in the order asked. */
  get(args: { today: string; topics: string[]; membership?: boolean }): {
    lookups: StoredCallLookup[];
  };
  loaded(): { datasets: LoadedDataset[] };
  /** Rows of the topics whose source is the call list. `count` is the number of open calls. */
  reference(args: ReferenceArgs<'action_types'> & { today: string }): ReferencePage;
  /**
   * Searches calls. Ordered by `sort`, then by topic code. `relevance` without a query sorts as
   * `deadline`: soonest first, topics without a coming deadline last.
   *
   * Throws `ValidationError` with reason `unknown_code` (`data` has `parameter` and `suggestions`)
   * for a programme or action type that matches nothing, and `empty_query` or `query_too_long`.
   */
  search(args: CallSearchArgs): CallSearchValue;
}
