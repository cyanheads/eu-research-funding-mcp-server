/**
 * @fileoverview The filters that `euresearch_search_projects`, `euresearch_search_organizations`,
 * and `euresearch_analyze_funding` share, what they resolve to, and the answers computed over the
 * projects they select.
 * @module services/cohort/types
 */

import type { SqlValue } from '@cyanheads/mcp-ts-core/mirror';
// From `zod` itself: reader workers load this file, and the framework's main entry would bring the
// whole server into each of them.
import { z } from 'zod';
import {
  ACTIVITY_TYPES,
  POLICY_PRIORITIES,
  type ProjectSummary,
  ROLES,
} from '@/services/cordis/types.js';
import type { PublishedValueKey } from '@/services/mirror/programmes.js';
import type {
  AmountCoverage,
  FundingSums,
  LoadedDataset,
  ProgrammeCode,
  ShareSums,
} from '@/services/mirror/types.js';
import {
  LinkText,
  MAX_LISTED_VALUES,
  MAX_NAMED_ORGANIZATIONS,
  MAX_NAMED_RECORDS,
  ShortText,
} from '@/services/text/input-limits.js';

// --- Input ---

/**
 * Makes blank text count as an input that was left out, which is how some clients send an unset
 * field. What `tools/list` advertises is the schema given.
 */
export function blankAsUnset<T extends z.ZodType>(schema: T) {
  return z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    schema,
  );
}

const text = (description: string) => blankAsUnset(ShortText.optional()).describe(description);

/** One of a few values or unset, in any letter case: answers show the status as `SIGNED`. */
function choice<const Values extends readonly [string, ...string[]]>(values: Values) {
  const byLowerCase = new Map<string, string>(values.map((value) => [value.toLowerCase(), value]));
  return z.preprocess((value) => {
    if (typeof value !== 'string') return value;
    const typed = value.trim().toLowerCase();
    return typed === '' ? undefined : (byLowerCase.get(typed) ?? value);
  }, z.enum(values).optional());
}

/**
 * Input fields of the shared filters. A tool adds its own with `.extend()`. Within one filter a
 * list means any of its values, but all of them for `with_countries` and `with_organizations`, and
 * between filters all must hold.
 */
export const CohortFiltersSchema = z.object({
  // Its own limit has an error that says how to shorten it.
  query: blankAsUnset(z.string().optional()).describe(
    'Words to find in projects. All words are required, except small ones such as "of" or "the". "quotes" make a phrase, and OR and NOT in capitals and parentheses work: battery (recycling OR reuse) NOT lithium. English word endings are ignored.',
  ),
  match: blankAsUnset(z.enum(['focus', 'any']).default('focus')).describe(
    'Where the query must match: focus reads acronym, title, keywords, topic, and field of science; any also reads the objective, which adds projects that only mention the words.',
  ),
  projects: z
    .array(LinkText)
    .min(1)
    .max(MAX_NAMED_RECORDS)
    .optional()
    .describe('Count only these projects, by grant number. At most 500.'),
  programmes: z
    .array(ShortText)
    .max(MAX_LISTED_VALUES)
    .optional()
    .describe(
      'Framework programmes: FP1 to FP7, H2020, or HORIZON. Names such as "Horizon Europe" also work.',
    ),
  programme_part: text(
    'Part of a programme, with its sub-parts: a code such as HORIZON.2.5, an exact title, or ERC, MSCA, EIC, or Euratom across programmes.',
  ),
  call: blankAsUnset(LinkText.optional()).describe(
    'A topic or call code prefix, such as HORIZON-CL5-2024. Text that starts no code is searched as words in topic titles. For one exact topic use topic.',
  ),
  topic: blankAsUnset(LinkText.optional()).describe(
    'Exact topic code or portal topic link. Matches any topic of the project, ignoring case. Keep leading zeros and punctuation. With call, both filters must match.',
  ),
  funding_scheme: text('Funding scheme: a full code such as HORIZON-RIA, or RIA, IA, or CSA.'),
  field_of_science: text(
    'Field of science by its exact EuroSciVoc name, such as "electrochemistry", with its sub-fields.',
  ),
  policy_priority: choice(POLICY_PRIORITIES).describe(
    'Policy priority that the project is marked as contributing to.',
  ),
  status: choice(['signed', 'closed', 'terminated']).describe(
    'Status of the grant. A project can stay signed after its end, so for projects under way use active_on.',
  ),
  active_on: text(
    'A day on which the project was running, as YYYY-MM-DD. Projects without a start date or without an end or termination date never match.',
  ),
  start_from: text(
    'Earliest start date, as YYYY-MM-DD, YYYY-MM, or YYYY. Projects without a start date never match.',
  ),
  start_to: text(
    'Latest start date, as YYYY-MM-DD, YYYY-MM, or YYYY. Projects without a start date never match.',
  ),
  end_from: text(
    'Earliest project end, inclusive, as YYYY-MM-DD, YYYY-MM, or YYYY. Uses the earlier of the planned end and termination, or the one published. Projects missing both never match.',
  ),
  end_to: text(
    'Latest project end, inclusive, as YYYY-MM-DD, YYYY-MM, or YYYY. Uses the earlier of the planned end and termination, or the one published. Projects missing both never match.',
  ),
  signed_from: text(
    'Earliest date the grant was signed, as YYYY-MM-DD, YYYY-MM, or YYYY. Projects without a signature date never match.',
  ),
  signed_to: text(
    'Latest date the grant was signed, as YYYY-MM-DD, YYYY-MM, or YYYY. Projects without a signature date never match.',
  ),
  min_eu_contribution_eur: z
    .number()
    .min(0)
    .optional()
    .describe('Smallest whole grant of the project, in euros.'),
  max_eu_contribution_eur: z
    .number()
    .min(0)
    .optional()
    .describe('Largest whole grant of the project, in euros.'),
  organizations: z
    .array(ShortText)
    .min(1)
    .max(MAX_NAMED_ORGANIZATIONS)
    .optional()
    .describe(
      'Participants, any of them, at most 50: PIC, legal or short name, VAT number, or ROR ID. Each name needs a letter or digit. Together with country, place, activity_type, role, and sme, it must hold for one and the same participation.',
    ),
  country: text(
    'Country of the participant: a code such as PT, EL, or GRC, or a name. Greece is EL and the United Kingdom is UK in results.',
  ),
  place: text('City of the participant, or a NUTS region code or the start of one, such as PT11.'),
  activity_type: choice(ACTIVITY_TYPES).describe(
    'Type of participant: HES higher education, REC research organization, PRC private company, PUB public body, OTH other.',
  ),
  role: choice(ROLES).describe('Role of the participant in the project.'),
  sme: z
    .boolean()
    .optional()
    .describe('Whether the participant is registered as a small or medium-sized enterprise.'),
  with_countries: z
    .array(ShortText)
    .min(1)
    .max(MAX_LISTED_VALUES)
    .optional()
    .describe(
      'Countries that must each have a participant in the project. Does not restrict whose money is counted.',
    ),
  with_organizations: z
    .array(ShortText)
    .min(1)
    .max(MAX_NAMED_ORGANIZATIONS)
    .optional()
    .describe(
      'Organizations that must each take part in the project. Each name needs a letter or digit. Does not restrict whose money is counted.',
    ),
});

/** The filters as a handler receives them: blanks are unset and `match` has its default. */
export type CohortFilters = z.infer<typeof CohortFiltersSchema>;

/** What each input became, by input name. Defaults are included. Never holds a VAT number. */
export type AppliedFilters = Record<string, string | string[]>;

/** What {@link CohortFilters} alone does not say. */
export interface ResolveOptions {
  /** Programmes to cover when neither `programmes` nor `projects` is given. All nine without it. */
  readonly defaultProgrammes?: readonly ProgrammeCode[];
  /**
   * One organization whose partners are wanted. Selects the projects it takes part in, and leaves
   * its own participations out of what is counted.
   */
  readonly partnerOf?: string;
}

// --- Resolved filters ---

/** Where a participant is: a NUTS code or its start, or a city. */
export type PlaceFilter =
  | { kind: 'nuts'; prefix: string }
  | {
      /** Every published name that the city was found under, as `nameKey()`, most frequent first. */
      city_keys: string[];
      /** Published names spelled alike. Only when `city_keys` is empty. */
      closest: string[];
      kind: 'city';
    };

/** A topic or call code or its start as `codeKey()`, or words of a topic title. */
export type CallFilter = { kind: 'code'; prefix: string } | { kind: 'words'; match: string };

/** Conditions that one participation has to meet together. A null field is not a condition. */
export interface ParticipantFilter {
  activity_type: string | null;
  country: string | null;
  org_ids: number[] | null;
  place: PlaceFilter | null;
  role: string | null;
  sme: boolean | null;
}

/** A filter on a value that some programmes in scope do not publish, so they drop out. */
export interface UnpublishedFilter {
  /** Input name. */
  input: string;
  programmes: ProgrammeCode[];
  value: PublishedValueKey;
}

/**
 * The filters with every name turned into codes and keys. Plain JSON, so it can go to a reader
 * worker. A null field is not a filter. Keys are only good for one `revision` of the file.
 */
export interface ResolvedCohort {
  active_on: string | null;
  applied_filters: AppliedFilters;
  call: CallFilter | null;
  end_from: string | null;
  end_to: string | null;
  /** Keys of the field and its sub-fields. */
  field_ids: number[] | null;
  /**
   * Those of `participant.org_ids` that were joined to an identifier by name and country.
   * Empty when none was.
   */
  joined_org_ids: number[];
  /** Datasets the answer comes from. */
  loaded: LoadedDataset[];
  max_grant_cents: number | null;
  min_grant_cents: number | null;
  /** Grant numbers of the `projects` filter that the local copy does not hold, as typed. */
  missing_projects: string[];
  /** Codes of the part and its sub-parts. */
  part_codes: string[] | null;
  /** Null when no participant filter is set, which is what decides whether money is whole grants. */
  participant: ParticipantFilter | null;
  /** Records of the organization whose partners are wanted. */
  partner_of_org_ids: number[] | null;
  /** Programmes without a local copy so far. Set only when the caller named none. */
  pending_programmes: ProgrammeCode[];
  policy_priority: string | null;
  /** Programmes the answer covers, oldest first. All are loaded. */
  programmes: ProgrammeCode[];
  /** Keys of the named set. Empty when none of its numbers is in the local copy. */
  project_pks: number[] | null;
  /** The caller's query, which `parseQuery` takes, and where to look for it. */
  query: { scope: 'any' | 'focus'; text: string } | null;
  /**
   * Records without a PIC that a bare name led to, each as its `select` value. One can hold the
   * early years of an institution whose main record has another name.
   */
  records_without_pic: string[];
  /** Revision of `cordis.sqlite` that every key above belongs to. */
  revision: number;
  schemes: string[] | null;
  signed_from: string | null;
  signed_to: string | null;
  start_from: string | null;
  start_to: string | null;
  /** As stored: `SIGNED`, `CLOSED`, or `TERMINATED`. */
  status: string | null;
  topic: string | null;
  unpublished: UnpublishedFilter[];
  /** Whether names in OpenAIRE helped to tell which organization was meant. */
  used_openaire: boolean;
  with_countries: string[];
  /** One list of records per organization. */
  with_org_ids: number[][];
}

/** Values to look up in `cordis.sqlite`, as the caller typed them. A null field is not looked up. */
export interface FilterLookups {
  call: string | null;
  field_of_science: string | null;
  funding_scheme: string | null;
  place: string | null;
  programme_part: string | null;
  programmes: ProgrammeCode[];
  projects: string[] | null;
}

/** What a vocabulary value stands for, or the closest accepted values when it stands for nothing. */
export type VocabularyMatch<T> =
  { found: true; label: string; values: T[] } | { found: false; suggestions: string[] };

export interface FilterLookupValue {
  call: CallFilter | null;
  field_of_science: VocabularyMatch<number> | null;
  funding_scheme: VocabularyMatch<string> | null;
  place: PlaceFilter | null;
  programme_part: VocabularyMatch<string> | null;
  projects: { missing: string[]; pks: number[] } | null;
}

// --- Compiled query ---

/** The filters as SQL. Every value is a bound parameter. */
export interface CompiledCohort {
  appliedFilters: AppliedFilters;
  /** FTS5 expression with its column list, or null without a query. */
  match: string | null;
  /** The `org_fts` expression of a search by name, or null without one. */
  nameMatch: string | null;
  participantParams: SqlValue[];
  /** Condition over `participation` with the alias `x`, or null without a participant filter. */
  participantWhere: string | null;
  /** Programmes the answer covers. */
  programmes: ProgrammeCode[];
  projectParams: SqlValue[];
  /** Condition over `project` with the alias `p`. Never empty. */
  projectWhere: string;
  /** The caller's query, which a list by relevance needs beside `match`. */
  query: string | null;
}

/** Groupings that keep a project whole, so money stays whole grants. */
export const PROJECT_GROUP_KEYS = [
  'programme',
  'programme_part',
  'call',
  'topic',
  'funding_scheme',
  'field_of_science',
  'policy_priority',
  'status',
  'start_year',
  'signature_year',
] as const;

/** Groupings that split a project between its participants, so money is their shares. */
export const PARTICIPANT_GROUP_KEYS = ['country', 'activity_type', 'role', 'sme'] as const;

export type ProjectGroupKey = (typeof PROJECT_GROUP_KEYS)[number];
export type ParticipantGroupKey = (typeof PARTICIPANT_GROUP_KEYS)[number];
export type GroupKey = ProjectGroupKey | ParticipantGroupKey;

export const PROJECT_SORTS = ['relevance', 'start_date', 'eu_contribution'] as const;
export type ProjectSort = (typeof PROJECT_SORTS)[number];

export const ORGANIZATION_SORTS = [
  'projects',
  'coordinated',
  'eu_contribution',
  'shared_projects',
] as const;
export type OrganizationSort = (typeof ORGANIZATION_SORTS)[number];

/** Columns of `project_fts`, as `matched_in` names them. */
export const PROJECT_TEXT_FIELDS = [
  'acronym',
  'title',
  'keywords',
  'topic',
  'field',
  'objective',
] as const;
export type ProjectTextField = (typeof PROJECT_TEXT_FIELDS)[number];

/** Rows to return, both whole numbers. */
export interface Page {
  limit: number;
  offset: number;
}

// --- Answers ---

export interface TerminatedProjects {
  funding: FundingSums;
  /** Those that ended on or before their start date. */
  never_started: number;
  /** Projects whose status is `TERMINATED`. */
  projects: number;
}

/** Counts and money over a set of participations or projects. Each project and organization counts once. */
export interface CohortTotal {
  funding: FundingSums;
  organizations: number;
  participations: number;
  projects: number;
  /** Included in the figures beside it, not subtracted from them. */
  terminated: TerminatedProjects;
  /** Cost of whole projects. Null when money is split between participants. */
  total_cost: { cost_cents: number | null; projects: number; projects_with_cost: number } | null;
}

export interface FundingGroup extends CohortTotal {
  /** One entry per grouping, in the order asked. A null `code` is the group without a published value. */
  key: { code: string | null; field: GroupKey; label: string }[];
}

export interface GroupPage {
  groups: FundingGroup[];
  /** A project can be in several groups, so they do not add up to the total. */
  groups_overlap: boolean;
  groups_total: number;
  /** Codes in the page whose sub-parts are groups of their own. Only for `programme_part`. */
  groups_with_sub_parts: string[];
}

export interface MatchedParticipant {
  country: string | null;
  name: string;
  pic: string | null;
  role: string;
  share_cents: number | null;
}

export interface ProjectHit extends ProjectSummary {
  /** Where the query matched. Empty without a query. */
  matched_in: ProjectTextField[];
  /** Participations that meet the participant filter. Empty without one. */
  matched_participants: MatchedParticipant[];
}

export interface ProjectPage {
  projects: ProjectHit[];
  total: number;
}

export interface OrganizationHit {
  activity_type: string | null;
  coordinated_count: number;
  /** Whole grants of the projects it coordinates. Null when none is published. */
  coordinated_grants_cents: number | null;
  country: string | null;
  funding: ShareSums;
  name: string;
  pic: string | null;
  project_count: number;
  /** Up to five, newest first. */
  project_ids: string[];
  /** Null for a participant that CORDIS does not name, which no input can stand for. */
  select: string | null;
  /** Projects shared with the organization of `partner_of`. Null without one. */
  shared_projects: number | null;
  short_name: string | null;
  terminated: TerminatedProjects;
}

export interface OrganizationPage {
  organizations: OrganizationHit[];
  total: number;
}

/** Words that an organization's legal or short name must contain. */
export interface NameFilter {
  /** Keys to compare whole names with, so that exact names come first. */
  keys: string[];
  /** FTS5 expression over `org_fts`, from `toNameFtsQuery()`. */
  match: string;
}

/** Filters that a project search without results can suggest dropping, in the order they are tried. */
export const COHORT_FILTERS_TO_RELAX = [
  'with_countries',
  'with_organizations',
  'place',
  'role',
  'activity_type',
  'country',
  'call',
  'topic',
  'programmes',
] as const;

export interface ProjectSearchArgs extends Page {
  cohort: ResolvedCohort;
  sort: ProjectSort;
}

export interface ProjectSearchValue extends ProjectPage {
  /** Of the matches, projects found only through records joined by name. */
  joined_projects: number;
  /** With `focus`, projects that would be added by `any`. 0 otherwise. */
  objective_only: number;
  /** For an empty result, the first filter whose removal alone gives results. Null when none does. */
  relax: (typeof COHORT_FILTERS_TO_RELAX)[number] | null;
  /** Projects matching non-date filters and known bounds, left out for lacking a required date. */
  undated_projects: number;
}

export interface OrganizationRankingArgs extends Page {
  cohort: ResolvedCohort;
  name: NameFilter | null;
  sort: OrganizationSort;
}

export interface OrganizationRankingValue extends OrganizationPage {
  /** Published and expected shares per programme over the whole ranking, oldest first. */
  coverage: AmountCoverage[];
  joined_projects: number;
  undated_projects: number;
}

export interface FundingAnalysisArgs extends Page {
  cohort: ResolvedCohort;
  /** None, one, or two. Without any, only the total is computed. */
  group_by: GroupKey[];
}

export interface FundingAnalysisValue extends GroupPage {
  coverage: AmountCoverage[];
  joined_projects: number;
  total: CohortTotal;
  undated_projects: number;
}
