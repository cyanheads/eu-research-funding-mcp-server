/**
 * @fileoverview The programme and dataset tables: row key ranges, source files, which money column
 * a programme's shares come from, and which values each programme publishes.
 * @module services/mirror/programmes
 */

import {
  type DatasetId,
  type DeliverablesDataset,
  type DocKind,
  type MirrorFile,
  type MoneyBasis,
  PROGRAMME_CODES,
  type ProgrammeCode,
  type ProjectsDataset,
  type ReportsDataset,
} from './types.js';

/** Row keys set aside for each programme in every table keyed by project or participation. */
const KEYS_PER_PROGRAMME = 10_000_000;

/** Document keys set aside for each programme, split into one block per kind. */
const DOC_KEYS_PER_PROGRAMME = 100_000_000;
const DOC_KEYS_PER_KIND = 10_000_000;
const DOC_KIND_NUMBER = { deliverable: 1, report: 2 } as const satisfies Record<DocKind, number>;

export interface Programme {
  code: ProgrammeCode;
  /** Spelling used in the names of its CORDIS files. */
  fileName: string;
  name: string;
  /** 1 for FP1 to 9 for HORIZON. */
  no: number;
  /** OpenAIRE's identifier of the funding stream, or null for programmes it does not cover. */
  openAireStream: string | null;
  /**
   * The source column that holds a participant's share: `ecContribution` (gross) or
   * `netEcContribution` (net). Null where no amount per participant exists. The programme decides
   * this, never which column happens to be filled.
   */
  shareColumn: 'gross' | 'net' | null;
}

/** The nine programmes by code. */
export const PROGRAMMES: Readonly<Record<ProgrammeCode, Programme>> = {
  FP1: {
    code: 'FP1',
    no: 1,
    name: 'First Framework Programme',
    fileName: 'fp1',
    shareColumn: null,
    openAireStream: null,
  },
  FP2: {
    code: 'FP2',
    no: 2,
    name: 'Second Framework Programme',
    fileName: 'fp2',
    shareColumn: null,
    openAireStream: null,
  },
  FP3: {
    code: 'FP3',
    no: 3,
    name: 'Third Framework Programme',
    fileName: 'fp3',
    shareColumn: null,
    openAireStream: null,
  },
  FP4: {
    code: 'FP4',
    no: 4,
    name: 'Fourth Framework Programme',
    fileName: 'fp4',
    shareColumn: null,
    openAireStream: null,
  },
  FP5: {
    code: 'FP5',
    no: 5,
    name: 'Fifth Framework Programme',
    fileName: 'fp5',
    shareColumn: null,
    openAireStream: null,
  },
  FP6: {
    code: 'FP6',
    no: 6,
    name: 'Sixth Framework Programme',
    fileName: 'fp6',
    shareColumn: 'gross',
    openAireStream: null,
  },
  FP7: {
    code: 'FP7',
    no: 7,
    name: 'Seventh Framework Programme',
    fileName: 'fp7',
    shareColumn: 'gross',
    openAireStream: 'ec__________::EC::FP7',
  },
  H2020: {
    code: 'H2020',
    no: 8,
    name: 'Horizon 2020',
    fileName: 'h2020',
    shareColumn: 'net',
    openAireStream: 'ec__________::EC::H2020',
  },
  HORIZON: {
    code: 'HORIZON',
    no: 9,
    name: 'Horizon Europe',
    fileName: 'HORIZON',
    shareColumn: 'net',
    openAireStream: 'ec__________::EC::HE',
  },
};

// --- Row keys ---

/** First and last key of a block, both inclusive, for `BETWEEN ? AND ?`. */
export interface KeyRange {
  first: number;
  last: number;
}

function keyIn(range: KeyRange, n: number, what: string): number {
  const key = range.first + n;
  if (!Number.isInteger(n) || n < 0 || key > range.last) {
    throw new RangeError(`Row number ${n} does not fit the key block of ${what}.`);
  }
  return key;
}

/** Keys of a programme's rows in `project`, `project_text`, `project_fts`, and `participation`. */
export function programmeKeyRange(programme: ProgrammeCode): KeyRange {
  const first = PROGRAMMES[programme].no * KEYS_PER_PROGRAMME;
  return { first, last: first + KEYS_PER_PROGRAMME - 1 };
}

/** Key of a programme's row number `n`, from 0. Throws `RangeError` when `n` does not fit the block. */
export function programmeKey(programme: ProgrammeCode, n: number): number {
  return keyIn(programmeKeyRange(programme), n, programme);
}

/** Keys of one programme's documents of one kind in `doc`, `doc_text`, and `doc_fts`. */
export function documentKeyRange(programme: ProgrammeCode, kind: DocKind): KeyRange {
  const first =
    PROGRAMMES[programme].no * DOC_KEYS_PER_PROGRAMME + DOC_KIND_NUMBER[kind] * DOC_KEYS_PER_KIND;
  return { first, last: first + DOC_KEYS_PER_KIND - 1 };
}

/** Key of a programme's document number `n` of one kind, from 0. Throws `RangeError` when `n` does not fit. */
export function documentKey(programme: ProgrammeCode, kind: DocKind, n: number): number {
  return keyIn(documentKeyRange(programme, kind), n, `${programme} ${kind}s`);
}

/** Programme a project or participation key belongs to. Throws `RangeError` for a key outside every block. */
export function programmeOfKey(pk: number): ProgrammeCode {
  const code = PROGRAMME_CODES[Math.floor(pk / KEYS_PER_PROGRAMME) - 1];
  if (!code) throw new RangeError(`Key ${pk} belongs to no programme.`);
  return code;
}

// --- Money ---

/** The value stored as `share_cents`, given both published columns of one participation. */
export function shareOf(
  programme: ProgrammeCode,
  grossCents: number | null,
  netCents: number | null,
): number | null {
  switch (PROGRAMMES[programme].shareColumn) {
    case 'gross':
      return grossCents;
    case 'net':
      return netCents;
    case null:
      return null;
  }
}

/** Basis of one participation's share: the programme's column, or `not_published` for a null share. */
export function shareBasis(
  programme: ProgrammeCode,
  shareCents: number | null,
): Extract<MoneyBasis, 'gross' | 'net' | 'not_published'> {
  const { shareColumn } = PROGRAMMES[programme];
  return shareCents === null || shareColumn === null ? 'not_published' : shareColumn;
}

// --- Datasets ---

const PORTAL_DATA = 'https://ec.europa.eu/info/funding-tenders/opportunities/data';
/** Shared root for Funding & Tenders Portal pages and checks on links from its search API. */
export const PORTAL_SCREEN =
  'https://ec.europa.eu/info/funding-tenders/opportunities/portal/screen';
const CORDIS = 'https://cordis.europa.eu';

export interface Dataset {
  file: MirrorFile;
  id: DatasetId;
  kind: 'calls' | 'call_details' | 'project_calls' | 'projects' | 'deliverables' | 'reports';
  /** Largest file that is loaded, in bytes. Null when there is no one file. */
  maxBytes: number | null;
  /** Null for call datasets, which cover every programme. */
  programme: ProgrammeCode | null;
  /** Address of the one file to download. Null for datasets built from multiple requests. */
  url: string | null;
}

/** About three times the largest bundle. */
const MAX_BUNDLE_BYTES = 600_000_000;

const LATEST_FIRST = PROGRAMME_CODES.toReversed();

/** Programmes that publish each kind of document, latest first. */
export const DOCUMENT_PROGRAMMES = {
  deliverable: ['HORIZON', 'H2020'],
  report: ['HORIZON', 'H2020', 'FP7', 'FP6'],
} as const satisfies Record<DocKind, readonly ProgrammeCode[]>;

/** Every dataset, in the order they are loaded. */
export const DATASETS: readonly Dataset[] = [
  {
    id: 'calls',
    kind: 'calls',
    file: 'calls',
    programme: null,
    // About twice the size of the list.
    maxBytes: 300_000_000,
    url: `${PORTAL_DATA}/referenceData/grantsTenders.json`,
  },
  {
    id: 'call_details',
    kind: 'call_details',
    file: 'calls',
    programme: null,
    maxBytes: null,
    url: null,
  },
  {
    id: 'project_calls',
    kind: 'project_calls',
    file: 'calls',
    programme: null,
    maxBytes: null,
    url: null,
  },
  ...LATEST_FIRST.map(
    (programme): Dataset => ({
      id: projectsDataset(programme),
      kind: 'projects',
      file: 'cordis',
      programme,
      maxBytes: MAX_BUNDLE_BYTES,
      url: `${CORDIS}/data/cordis-${PROGRAMMES[programme].fileName}projects-csv.zip`,
    }),
  ),
  ...DOCUMENT_PROGRAMMES.deliverable.map(
    (programme): Dataset => ({
      id: `deliverables:${programme}` satisfies DeliverablesDataset,
      kind: 'deliverables',
      file: 'cordis',
      programme,
      maxBytes: MAX_BUNDLE_BYTES,
      url: `${CORDIS}/data/cordis-${PROGRAMMES[programme].fileName}projectDeliverables-csv.zip`,
    }),
  ),
  ...DOCUMENT_PROGRAMMES.report.map(
    (programme): Dataset => ({
      id: `reports:${programme}` satisfies ReportsDataset,
      kind: 'reports',
      file: 'cordis',
      programme,
      maxBytes: MAX_BUNDLE_BYTES,
      url: `${CORDIS}/data/cordis-${PROGRAMMES[programme].fileName}reports-json.zip`,
    }),
  ),
];

/** The dataset with this ID, or undefined for any other text. */
export function findDataset(id: string): Dataset | undefined {
  return DATASETS.find((dataset) => dataset.id === id);
}

/** The dataset that holds a programme's projects, participants, and organizations. */
export function projectsDataset(programme: ProgrammeCode): ProjectsDataset {
  return `projects:${programme}`;
}

/** The datasets of all projects, by programme, oldest first. */
export const PROJECT_DATASETS: readonly DatasetId[] = PROGRAMME_CODES.map(projectsDataset);

/** The dataset that holds a programme's documents of one kind, or null when CORDIS publishes none. */
export function documentsDataset(
  kind: DocKind,
  programme: ProgrammeCode,
): DeliverablesDataset | ReportsDataset | null {
  const dataset = DATASETS.find(
    (entry) => entry.kind === `${kind}s` && entry.programme === programme,
  );
  return (dataset?.id as DeliverablesDataset | ReportsDataset | undefined) ?? null;
}

/** Programmes whose projects are among these datasets, oldest first. */
export function projectProgrammes(datasets: Iterable<DatasetId>): ProgrammeCode[] {
  const ids = new Set(datasets);
  return PROGRAMME_CODES.filter((programme) => ids.has(projectsDataset(programme)));
}

// --- Addresses ---

/** Address of one topic's details. The file name is the topic code in lower case. */
export function topicDetailsUrl(topic: string): string {
  return `${PORTAL_DATA}/topicDetails/${encodeURIComponent(topic.toLowerCase())}.json`;
}

/** Portal page of a topic. */
export function portalTopicUrl(topic: string): string {
  return `${PORTAL_SCREEN}/opportunities/topic-details/${encodeURIComponent(topic)}`;
}

/** Page shared by all project calls under the same portal identifier. */
export function projectCallUrl(page: string): string {
  return `${PORTAL_SCREEN}/opportunities/competitive-calls-cs/${encodeURIComponent(page)}`;
}

/** CORDIS page of a project. Add `?format=json` for its live record. */
export function cordisProjectUrl(id: string): string {
  return `${CORDIS}/project/id/${encodeURIComponent(id)}`;
}

/** CORDIS page of a project's results, the link of a deliverable published without one. */
export function cordisResultsUrl(id: string): string {
  return `${cordisProjectUrl(id)}/results`;
}

/** CORDIS page of a result, such as a report summary. Add `?format=json` for its live record. */
export function cordisResultUrl(id: string): string {
  return `${CORDIS}/result/id/${encodeURIComponent(id)}`;
}

/** CORDIS page of an editorial article about a project. */
export function cordisArticleUrl(id: string): string {
  return `${CORDIS}/article/id/${encodeURIComponent(id)}`;
}

// --- What each programme publishes ---

/** A project or participant value that only later programmes publish. */
export interface PublishedValue {
  /** First programme that publishes it throughout. */
  from: ProgrammeCode;
  /** Inputs and groupings that depend on it, named as the tools name them. */
  inputs: readonly string[];
  label: string;
  /** Exceptions a reader has to know, or null. */
  note: string | null;
}

/** What a filter or grouping needs that some programmes do not publish, by a key of its own. */
export const PUBLISHED_VALUES = {
  status: {
    label: 'Project status',
    inputs: ['status'],
    from: 'FP7',
    note: 'FP4, FP5, and FP6 carry it on a few projects.',
  },
  signature_date: {
    label: 'Signature date',
    inputs: ['signed_from', 'signed_to', 'signature_year'],
    from: 'H2020',
    note: null,
  },
  activity_type: {
    label: 'Activity type of a participant',
    inputs: ['activity_type'],
    from: 'FP7',
    note: 'FP6 carries it on 4% of participations.',
  },
  nuts: {
    label: 'NUTS region of a participant',
    inputs: ['place'],
    from: 'FP7',
    note: 'Blank on 21% of FP7 participations. City names exist for every programme.',
  },
  sme: {
    label: 'SME flag of a participant',
    inputs: ['sme'],
    from: 'H2020',
    note: 'FP7 carries it on fewer than 1% of participations.',
  },
  policy_priority: {
    label: 'Policy priorities',
    inputs: ['policy_priority'],
    from: 'HORIZON',
    note: null,
  },
  pic: {
    label: 'Organization identifier (PIC)',
    inputs: ['organizations', 'with_organizations', 'partner_of'],
    from: 'FP7',
    note: 'Earlier participations are matched by name and country.',
  },
  grant_amount: {
    label: 'Whole grant of a project',
    inputs: ['min_eu_contribution_eur', 'max_eu_contribution_eur'],
    from: 'FP5',
    note: 'FP2, FP3, and FP4 publish it for 12%, 20%, and 28% of their projects, FP1 for none.',
  },
  participant_amount: {
    label: 'EU contribution per participant',
    inputs: [],
    from: 'FP7',
    note: 'FP6 publishes it for 2% of its projects. FP1 to FP5 publish none.',
  },
} as const satisfies Record<string, PublishedValue>;

export type PublishedValueKey = keyof typeof PUBLISHED_VALUES;

/** Programmes of `scope` that do not publish a value throughout, in the order given. */
export function programmesWithout(
  value: PublishedValueKey,
  scope: readonly ProgrammeCode[],
): ProgrammeCode[] {
  const from = PROGRAMMES[PUBLISHED_VALUES[value].from].no;
  return scope.filter((programme) => PROGRAMMES[programme].no < from);
}
