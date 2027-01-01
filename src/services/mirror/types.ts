/**
 * @fileoverview Types and constants that every part of the local copy shares: programmes,
 * datasets, money sums, build state, and the time limits of one tool call.
 *
 * Objects whose fields come from a table or go into a tool's output use snake_case names.
 * Options and method names use camelCase.
 * @module services/mirror/types
 */

import type { Context } from '@cyanheads/mcp-ts-core';
import type { RequestContext } from '@cyanheads/mcp-ts-core/utils';

/** Framework programmes, oldest first. The position in this list is the programme's number less one. */
export const PROGRAMME_CODES = [
  'FP1',
  'FP2',
  'FP3',
  'FP4',
  'FP5',
  'FP6',
  'FP7',
  'H2020',
  'HORIZON',
] as const;

export type ProgrammeCode = (typeof PROGRAMME_CODES)[number];

/** Kinds of document a project publishes on CORDIS. */
export const DOC_KINDS = ['deliverable', 'report'] as const;

export type DocKind = (typeof DOC_KINDS)[number];

/** The two data files. The part of a read operation's name before the dot is one of these. */
export type MirrorFile = 'calls' | 'cordis';

export type ProjectsDataset = `projects:${ProgrammeCode}`;
export type DeliverablesDataset = `deliverables:${'HORIZON' | 'H2020'}`;
export type ReportsDataset = `reports:${'HORIZON' | 'H2020' | 'FP7' | 'FP6'}`;

/** One unit of download and loading. `DATASETS` in `programmes.ts` lists them in load order. */
export type DatasetId =
  | 'calls'
  | 'call_details'
  | 'project_calls'
  | ProjectsDataset
  | DeliverablesDataset
  | ReportsDataset;

// --- Time limits ---

/** Time one tool call has for everything it does, in milliseconds. */
export const CALL_DEADLINE_MS = 50_000;

/** Longest a tool call waits for a dataset to load, in milliseconds. */
export const DATASET_WAIT_MS = 40_000;

/** Longest one live lookup may take with its retries, in milliseconds. What is left of the call's deadline caps it further. */
export const LIVE_REQUEST_BUDGET_MS = 25_000;

/** Retries after the first attempt of a live request. */
export const LIVE_REQUEST_RETRIES = 2;

/** What a live request needs from its caller. The build job has no {@link Context}, so this asks for less. */
export interface LiveRequest {
  /** Correlates log records and outgoing requests. */
  readonly context: RequestContext;
  /** When the whole operation has to be finished, in milliseconds since the epoch. */
  readonly deadlineAt: number;
  readonly signal: AbortSignal;
}

/** One tool call: its context, its cancellation signal, and its one deadline. */
export interface CallScope extends LiveRequest {
  readonly context: Context;
}

// --- Money ---

/** What an amount counts. `not_published` goes with a null amount. */
export const MONEY_BASES = ['grant', 'net', 'gross', 'mixed', 'not_published'] as const;

export type MoneyBasis = (typeof MONEY_BASES)[number];

/** Sum of whole grants over a set of projects, in integer euro cents. */
export interface GrantSums {
  /** Null when no project in the set publishes its grant. */
  grant_cents: number | null;
  /** Projects in the set. */
  in_scope: number;
  kind: 'grant';
  /** Projects whose grant is published. */
  published: number;
}

/**
 * Sum of participants' shares over a set of participations, in integer euro cents. A part is
 * null when no row of its kind publishes a share, so the null pattern is what decides the basis.
 */
export interface ShareSums {
  /** Sum of `gross_cents` over every row in scope. */
  ec_contribution_cents: number | null;
  /** Sum of `share_cents` over FP6 and FP7 rows. */
  gross_part_cents: number | null;
  /** Participation rows in the set. */
  in_scope: number;
  kind: 'share';
  /** Sum of `net_cents` over every row in scope. */
  net_ec_contribution_cents: number | null;
  /** Sum of `share_cents` over H2020 and HORIZON rows. */
  net_part_cents: number | null;
  /** Rows whose `share_cents` is not null. */
  published: number;
}

export type FundingSums = GrantSums | ShareSums;

/** How many amounts one programme publishes within a sum. */
export interface AmountCoverage {
  in_scope: number;
  programme: ProgrammeCode;
  published: number;
}

// --- Loaded data ---

/** Validators of a source file, exactly as received, to send back in a change test. */
export interface SourceVersion {
  etag: string | null;
  last_modified: string | null;
}

/** A row of the `loaded` table: a dataset with a queryable copy. */
export interface LoadedDataset {
  dataset: DatasetId;
  /** ISO 8601 time the load committed. */
  loaded_at: string;
  /**
   * One more than the highest revision in the same file before this load. The highest revision
   * in a file is the file's revision, so it changes with every load into that file.
   */
  revision: number;
  /** Records loaded: topics, details, projects, or documents. */
  rows: number;
  /** Validator of the source, sent back exactly as received. Null for CORDIS files, which have none. */
  source_etag: string | null;
  /** `Last-Modified` of the source, sent back exactly as received. Null when the source gives none. */
  source_last_modified: string | null;
}

/** Datasets a tool call reads. Every loaded one is also refreshed when its last check is a day old. */
export interface DatasetNeed {
  /** Every one of these has to be loaded: what the caller named, or the tool cannot do without. */
  readonly all?: readonly DatasetId[];
  /** Makes the answer better and is not waited for, such as the details of calls. Queued when missing. */
  readonly also?: readonly DatasetId[];
  /**
   * At least one of these has to be loaded: what the tool covers when the caller names nothing.
   * The missing ones are queued.
   */
  readonly any?: readonly DatasetId[];
  /** The tool has a `programmes` input, so a `mirror_building` error may suggest the loaded ones. */
  readonly offerProgrammes?: boolean;
}

/** What {@link MirrorManager.ensure} found once the need was met. */
export interface EnsuredDatasets {
  /** Requested datasets that have a copy, in load order. */
  loaded: LoadedDataset[];
  /** Requested datasets still to come, in load order. Empty when everything was there. */
  pending: DatasetId[];
  /** Revision of each data file, counting every dataset in it. Null when the file holds none. */
  revisions: Record<MirrorFile, number | null>;
}

// --- Builds ---

/** Steps of one build, in order. */
export type BuildStep = 'check' | 'download' | 'read' | 'load' | 'remove';

/** Why the last build of a dataset failed. */
export interface BuildFailure {
  /** Stable cause, such as `corrupt_download` or `source_unreachable`. */
  code: string;
  /** Readable cause. Holds no path and no credential. */
  message: string;
  /** ISO 8601 time of the next attempt. */
  next_attempt_at: string;
  step: BuildStep;
}

/** What the build queue holds for a dataset. Null in {@link DatasetStatus} when nothing is due. */
export type BuildState =
  | { state: 'queued' }
  | { state: 'running'; step: BuildStep }
  | ({ state: 'failed' } & BuildFailure);

/** State of one dataset. A loaded copy stays queryable while its refresh runs or fails. */
export interface DatasetStatus {
  build: BuildState | null;
  dataset: DatasetId;
  loaded: LoadedDataset | null;
}

export interface MirrorStatus {
  /** One entry per dataset, in load order. */
  datasets: DatasetStatus[];
  /** Size of the mirror directory in bytes, or null when it cannot be read. */
  disk_bytes: number | null;
  /** Why no local copy can be used here, or null when it can. Holds no path. */
  unavailable: string | null;
}

/** Where build steps report. */
export interface BuildLog {
  error(message: string, data?: Record<string, unknown>): void;
  info(message: string, data?: Record<string, unknown>): void;
  warning(message: string, data?: Record<string, unknown>): void;
}

/**
 * What a loader wrote. The caller stores it in the `loaded` row, in the same transaction.
 *
 * A loader that reads a downloaded file takes an open handle and the file's path. It is synchronous
 * and writes inside the caller's transaction, after the caller has created the tables: it deletes
 * the dataset's old rows, writes the new ones, and leaves `loaded` alone. It throws
 * `SerializationError` with `data.reason` `corrupt_download` when the file itself is damaged and
 * has to be fetched again, or `unexpected_format` when its content is not what the loader knows.
 */
export interface LoadResult {
  /** Topics, projects, or documents written. */
  rows: number;
}

/**
 * Builds, refreshes, and reports on the local copy.
 *
 * Reasons its errors carry in `data.reason`:
 * - `mirror_building` (ServiceUnavailable): a needed dataset is not loaded after the wait. `data`
 *   has `loaded` and `loading`, both `DatasetId[]`.
 * - `mirror_failed` (ServiceUnavailable): the last build of a needed dataset failed and there is
 *   no earlier copy. `data` has `dataset`, `cause`, and `next_attempt_at`.
 * - `mirror_unavailable` (ConfigurationError): the SQLite driver or the directory cannot be used.
 */
export interface MirrorManager {
  /**
   * Waits until the need is met, queueing what is missing and starting a build when none runs.
   * Waits at most {@link DATASET_WAIT_MS}, and never past the call's deadline. On stdio it also
   * starts a background check of the datasets in the need whose last check is over 24 hours old.
   *
   * Rejects with `mirror_building`, `mirror_failed`, `mirror_unavailable`, or the signal's reason
   * when the call is cancelled.
   */
  ensure(need: DatasetNeed, call: CallScope): Promise<EnsuredDatasets>;
  /**
   * Datasets loaded right now, in load order, without queueing or waiting for a build. Empty when
   * nothing is loaded or the local copy is unavailable; it does not reject for either.
   */
  loaded(signal: AbortSignal): Promise<LoadedDataset[]>;
  /**
   * Prepares the directory. Over HTTP it also queues every missing dataset and starts the daily
   * refresh. Does not wait for a build, and resolves with the reason logged when the copy is
   * unavailable.
   */
  start(): Promise<void>;
  /**
   * State of every dataset, for `euresearch_list_reference`. Never waits for a build, and an
   * unavailable copy is a state too. Rejects only when the files could not be read this once.
   */
  status(signal: AbortSignal): Promise<MirrorStatus>;
  /** Stops the timer and any build this process started. Resolves once the build has ended. */
  stop(): Promise<void>;
}
