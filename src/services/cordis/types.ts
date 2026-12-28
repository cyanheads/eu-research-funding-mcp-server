/**
 * @fileoverview Types of CORDIS facts: projects, participants, and documents, whether read from
 * `cordis.sqlite` or from the live record, and the arguments and answers of the reads.
 *
 * Amounts are integer euro cents. Null means that CORDIS publishes no value.
 * @module services/cordis/types
 */

import type {
  AmountCoverage,
  DocKind,
  GrantSums,
  LiveRequest,
  LoadedDataset,
  ProgrammeCode,
  ShareSums,
} from '@/services/mirror/types.js';
import type { OrganizationPartner } from '@/services/organizations/types.js';
import type {
  CordisReferenceTopic,
  ReferenceArgs,
  ReferencePage,
} from '@/services/reference/types.js';

/** Parts a participation can have in a project, as CORDIS spells them. */
export const ROLES = [
  'coordinator',
  'participant',
  'thirdParty',
  'associatedPartner',
  'partner',
  'internationalPartner',
] as const;
export type Role = (typeof ROLES)[number];

/** Codes of the type of organization. FP6 also has a few others, which are kept as published. */
export const ACTIVITY_TYPES = ['HES', 'REC', 'PRC', 'PUB', 'OTH'] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

export const POLICY_PRIORITIES = [
  'ai',
  'biodiversity',
  'clean_air',
  'climate',
  'digital_agenda',
] as const;
export type PolicyPriority = (typeof POLICY_PRIORITIES)[number];

/** CORDIS's name for each: the category code in a live record, and the column of the bulk table. */
export const CORDIS_PRIORITY_NAMES = {
  ai: 'ai',
  biodiversity: 'biodiversity',
  clean_air: 'cleanAir',
  climate: 'climate',
  digital_agenda: 'digitalAgenda',
} as const satisfies Record<PolicyPriority, string>;

/** A code with its published title. The title is null where the programme publishes none. */
export interface CodeTitle {
  code: string;
  title: string | null;
}

export interface ProjectDates {
  end_date: string | null;
  start_date: string | null;
  termination_date: string | null;
}

/** Whether a project was terminated on or before the day it was to start. */
export function neverStarted({
  start_date,
  termination_date,
}: Pick<ProjectDates, 'start_date' | 'termination_date'>): boolean {
  return Boolean(start_date && termination_date && termination_date <= start_date);
}

/**
 * Whether a project runs on a day: it has started, and is not past its end or its termination,
 * whichever is earlier. Both last days count as running. Null without a start date, or without
 * either end.
 */
export function isRunning(dates: ProjectDates, today: string): boolean | null {
  const { start_date, end_date, termination_date } = dates;
  const last =
    end_date && termination_date && termination_date < end_date
      ? termination_date
      : (end_date ?? termination_date);
  if (!start_date || !last) return null;
  return start_date <= today && today <= last;
}

/** The facts of a project that lists and full records share. */
export interface ProjectSummary extends ProjectDates {
  acronym: string | null;
  /** The sub-call, or the master call where no sub-call is published. */
  call: string | null;
  /** The first coordinator row, or null for a project without one. */
  coordinator: {
    country: string | null;
    name: string;
    pic: string | null;
    share_cents: number | null;
  } | null;
  /** Total cost: EU money and other costs. Null when published as 0 or blank. */
  cost_cents: number | null;
  /** EU country codes of the participants, sorted, each once. */
  countries: string[];
  /** EuroSciVoc names, sorted, each once. */
  fields_of_science: string[];
  funding_scheme: string | null;
  /** The whole grant: the most the EU committed. Null when published as 0 or blank. */
  grant_cents: number | null;
  grant_doi: string | null;
  /** Grant number. Text, since early ones hold letters and leading zeros. */
  id: string;
  /** Terminated on or before the start date. */
  never_started: boolean;
  /** Distinct organizations. */
  participant_count: number;
  programme: ProgrammeCode;
  /** The main part. */
  programme_part: CodeTitle | null;
  signed_date: string | null;
  /** As published: `SIGNED`, `CLOSED`, or `TERMINATED`. Null for nearly all projects before FP7. */
  status: string | null;
  title: string;
  /** The first topic. */
  topic: CodeTitle | null;
}

export interface ProjectParticipant {
  activity_type: string | null;
  city: string | null;
  cost_cents: number | null;
  country: string | null;
  /** The participation ended before the project did. */
  ended: boolean | null;
  /** `ecContribution` as published, 0 included. */
  gross_cents: number | null;
  name: string;
  /** `netEcContribution` as published, 0 included. */
  net_cents: number | null;
  nuts: string | null;
  pic: string | null;
  role: string;
  short_name: string | null;
  sme: boolean | null;
  website: string | null;
}

/** One project in full, without its documents. */
export interface ProjectRecord extends ProjectSummary {
  /** Whether documents exist to include. Null when their dataset is not loaded. */
  available: { deliverables: boolean | null; report: boolean | null };
  /** As published: one text, with separators that differ between projects. */
  keywords: string | null;
  objective: string | null;
  /** In the order CORDIS lists them. */
  participants: ProjectParticipant[];
  /** Horizon Europe only. Weights are 0, 40, or 100. Empty for other programmes. */
  policy_priorities: { priority: PolicyPriority; weight: number }[];
  programme_parts: (CodeTitle & { is_main: boolean })[];
  topics: CodeTitle[];
}

/** One of several projects that share an acronym. */
export interface ProjectCandidate {
  acronym: string | null;
  id: string;
  programme: ProgrammeCode;
  start_year: number | null;
  title: string;
}

/** What one requested grant number or acronym stands for. */
export type ProjectLookup =
  | { outcome: 'found'; project: ProjectRecord; requested: string }
  /** Up to 20, latest first. Only an acronym can be ambiguous. */
  | { candidates: ProjectCandidate[]; outcome: 'ambiguous'; requested: string }
  | { outcome: 'not_found'; requested: string };

/** The least that identifies a project. */
export interface ProjectIdentity {
  acronym: string | null;
  /** Grant number as stored, which can differ from the one asked for by its leading zeros. */
  id: string;
  programme: ProgrammeCode;
}

export interface Deliverable {
  /** What the project wrote about it. */
  description: string;
  /** Null when none is published, and for one from the bulk file, which has no titles. */
  title: string | null;
  type: string | null;
  url: string;
}

/** The project's published summary of its results. FP6 and FP7 have `summary` only. */
export interface ProjectReport {
  final_results: string | null;
  period_from: string | null;
  period_to: string | null;
  summary: string | null;
  title: string;
  /** Its page on CORDIS. */
  url: string;
  work_performed: string | null;
}

/** An editorial article published by CORDIS about a project. */
export interface ProjectArticle {
  /** CORDIS collection code, such as `brief`, `projectDescription`, `resultsPack`, or `news`. */
  kind: string | null;
  teaser: string | null;
  title: string;
  /** Page on CORDIS, or null when CORDIS has no article page for this kind or no identifier. */
  url: string | null;
}

/** Documents of one project. Empty and null mean that the loaded datasets hold none. */
export interface ProjectDocuments {
  /** Grant number as stored. */
  deliverables: Deliverable[];
  project_id: string;
  /** The latest one, by the end of its period. */
  report: ProjectReport | null;
}

/** An association recorded by CORDIS. Its presence says nothing about ownership. */
export type CordisResult = {
  id: string | null;
  title: string | null;
  type: string | null;
} & (
  | {
      collection: 'publication';
      authors: string | null;
      doi: string | null;
      venue: string | null;
      year: string | null;
    }
  | {
      collection: 'ipr';
      ipr_awarded: string | null;
      ipr_date: string | null;
      ipr_number: string | null;
      ipr_prefix: string | null;
    }
);

/** A project as its live CORDIS record gives it. The personal data that the local copy leaves out is left out here too. */
export interface LiveProject {
  /** Editorial articles listed on the project page. */
  articles: ProjectArticle[];
  /** The live record gives a title apart from the description. It goes in front when they differ. */
  deliverables: Deliverable[];
  /**
   * `share_cents` follows the programme's column, as in the local copy. `available` is what the
   * record lists.
   */
  project: ProjectRecord;
  /** Identifier of the latest published report summary for `/result/id/<id>?format=json`, or null. */
  reportId: string | null;
  /** Null when the results could not be decoded. Other parts remain usable. */
  results: CordisResult[] | null;
}

/** Live project and report records from CORDIS. */
export interface CordisClient {
  /**
   * Reads one project by its exact grant number; other spellings are the caller's to try. Null when
   * CORDIS has no such project.
   *
   * Rejects with `ServiceUnavailable`, reason `cordis_unavailable`, once retries or the time left
   * are used up, and with the signal's reason when the call is cancelled.
   */
  getProject(id: string, request: LiveRequest): Promise<LiveProject | null>;
  /**
   * Reads one project report summary by its CORDIS result ID. Null when CORDIS has no such report.
   *
   * Rejects with `ServiceUnavailable`, reason `cordis_unavailable`, once retries or the time left
   * are used up, and with the signal's reason when the call is cancelled.
   */
  getReport(
    reportId: string,
    projectId: string,
    request: LiveRequest,
  ): Promise<ProjectReport | null>;
}

// --- Reads ---

export interface DocumentSearchArgs {
  /** Exact type, ignoring case, such as `Documents, reports`. Leaves reports out. */
  deliverable_type: string | null;
  kinds: DocKind[];
  limit: number;
  offset: number;
  programmes: ProgrammeCode[];
  /** Grant numbers as the caller typed them. Null for all projects. */
  project_ids: string[] | null;
  /** The caller's query, not an FTS5 expression. Null lists documents by project. */
  query: string | null;
}

export interface DocumentHit {
  kind: DocKind;
  period_from: string | null;
  period_to: string | null;
  programme: ProgrammeCode;
  /** Null when the project's programme is not loaded or publishes none. */
  project_acronym: string | null;
  project_id: string;
  /** Around the first match in the body, as written. Null when only the title matches or there is no query. */
  snippet: string | null;
  /** The description, for a deliverable. */
  title: string;
  type: string | null;
  url: string;
}

export interface DocumentSearchValue {
  documents: DocumentHit[];
  total: number;
}

/** What earlier projects under one call topic received. */
export interface TopicFunding {
  funding: GrantSums;
  /** Largest grants first. */
  largest: {
    acronym: string | null;
    /** Name of the coordinator, or null for a project without one. */
    coordinator: string | null;
    country: string | null;
    grant_cents: number | null;
    id: string;
    title: string;
  }[];
  projects: number;
  /** The topic code as asked for. */
  topic: string;
}

export interface OrganizationProfileArgs {
  /** Those of `org_ids` that were joined by name and country. */
  joined_org_ids: number[];
  /** Projects in `latest_projects`. */
  latest: number;
  /** Every record of the identity, from `OrganizationIdentity`. */
  org_ids: number[];
  /** Organizations in `top_partners`. */
  partners: number;
}

/** An organization over all loaded programmes. A project counts once, however many of its records are in it. */
export interface OrganizationProfile {
  activity_type: string | null;
  /** Oldest programme first. Programmes without a project are left out. */
  by_programme: {
    coordinated: number;
    funding: ShareSums;
    programme: ProgrammeCode;
    projects: number;
  }[];
  /** Most projects first. A project with two roles counts under both. */
  by_role: { coordinated: number; funding: ShareSums; projects: number; role: string }[];
  city: string | null;
  coordinated_count: number;
  country: string | null;
  coverage: AmountCoverage[];
  funding: ShareSums;
  /** Projects in which only records joined by name take part. */
  joined_projects: number;
  latest_projects: {
    acronym: string | null;
    id: string;
    programme: ProgrammeCode;
    role: string;
    /** Sum over the organization's rows in the project. Its basis is `shareBasis()`. */
    share_cents: number | null;
    start_date: string | null;
    title: string;
  }[];
  name: string;
  nuts: string | null;
  pic: string | null;
  project_count: number;
  short_name: string | null;
  sme: boolean | null;
  /** Most shared projects first. The organization itself is left out, and so are records that name nobody. */
  top_partners: OrganizationPartner[];
  website: string | null;
}

/** Reads over `cordis.sqlite` outside a cohort. Synchronous: they run in a reader worker, inside its transaction. */
export interface CordisStore {
  /**
   * Deliverables and the report of projects, by grant number as stored. One entry per number, in
   * the order asked. Kinds not asked for come back empty.
   */
  documents(args: { kinds: DocKind[]; project_ids: string[] }): {
    documents: ProjectDocuments[];
    datasets: LoadedDataset[];
  };
  /**
   * Projects filed under call topics, in any letter case. One entry per topic, in the order asked.
   * `largest` is how many projects to list for each, 0 for the counts alone.
   */
  fundedByTopic(args: { largest: number; topics: string[] }): { topics: TopicFunding[] };
  /**
   * Full records by grant number, grant DOI, CORDIS URL, or acronym. One entry per value, in the
   * order asked. A value is tried as a grant number first, in the order of `grantNumberForms()`,
   * then as an acronym, ignoring case, and last as one of the few grant numbers without a digit.
   */
  getProjects(args: { projects: string[] }): {
    lookups: ProjectLookup[];
    datasets: LoadedDataset[];
  };
  /** Whether grant numbers exist, without their records. Null for one that does not. Acronyms are not tried. */
  identifyProjects(args: { projects: string[] }): {
    projects: { project: ProjectIdentity | null; requested: string }[];
  };
  loaded(): { datasets: LoadedDataset[] };
  /** `args.org_ids` has at least one ID that exists. */
  organizationProfile(args: OrganizationProfileArgs): { profile: OrganizationProfile };
  reference(args: ReferenceArgs<CordisReferenceTopic>): ReferencePage;
  /**
   * Searches document titles and bodies. Best match first with a query, else by project and then in
   * file order.
   *
   * Throws `ValidationError` with reason `empty_query` or `query_too_long`.
   */
  searchDocuments(args: DocumentSearchArgs): DocumentSearchValue;
}
