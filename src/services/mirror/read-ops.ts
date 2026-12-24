/**
 * @fileoverview The typed map of reads over `calls.sqlite` and `cordis.sqlite`. Reads run in worker
 * threads, so arguments and answers are plain JSON values, and both sides share this map.
 *
 * The part of an operation's name before the dot is the file it reads. Each operation reads one
 * file inside one read transaction.
 * @module services/mirror/read-ops
 */

import type { CallsStore } from '@/services/calls/types.js';
import type { StagedParticipationRow, StagedProjectRow } from '@/services/canvas/types.js';
import type {
  FilterLookups,
  FilterLookupValue,
  FundingAnalysisArgs,
  FundingAnalysisValue,
  OrganizationRankingArgs,
  OrganizationRankingValue,
  ProjectSearchArgs,
  ProjectSearchValue,
  ResolvedCohort,
} from '@/services/cohort/types.js';
import type { CordisStore } from '@/services/cordis/types.js';
import type {
  OrganizationLookup,
  OrganizationLookupValue,
} from '@/services/organizations/types.js';
import type { MirrorFile } from './types.js';

interface Operation<Args, Value> {
  args: Args;
  value: Value;
}

/** An operation that is one method of a store. */
type StoreOperation<Method extends (args: never) => object> = Operation<
  Parameters<Method> extends [infer Args] ? Args : Record<string, never>,
  ReturnType<Method>
>;

/** Every read that answers at once: its arguments, and its value before the revision is added. */
export interface ReadOps {
  'calls.get': StoreOperation<CallsStore['get']>;
  'calls.loaded': StoreOperation<CallsStore['loaded']>;
  'calls.reference': StoreOperation<CallsStore['reference']>;
  'calls.search': StoreOperation<CallsStore['search']>;
  'cordis.analyzeFunding': Operation<FundingAnalysisArgs, FundingAnalysisValue>;
  'cordis.documents': StoreOperation<CordisStore['documents']>;
  'cordis.fundedByTopic': StoreOperation<CordisStore['fundedByTopic']>;
  'cordis.getProjects': StoreOperation<CordisStore['getProjects']>;
  'cordis.identifyProjects': StoreOperation<CordisStore['identifyProjects']>;
  'cordis.loaded': StoreOperation<CordisStore['loaded']>;
  'cordis.lookupFilters': Operation<FilterLookups, FilterLookupValue>;
  'cordis.lookupOrganizations': Operation<
    { lookups: OrganizationLookup[] },
    OrganizationLookupValue
  >;
  'cordis.organizationProfile': StoreOperation<CordisStore['organizationProfile']>;
  'cordis.rankOrganizations': Operation<OrganizationRankingArgs, OrganizationRankingValue>;
  'cordis.reference': StoreOperation<CordisStore['reference']>;
  'cordis.searchDocuments': StoreOperation<CordisStore['searchDocuments']>;
  'cordis.searchProjects': Operation<ProjectSearchArgs, ProjectSearchValue>;
}

export type ReadOpName = keyof ReadOps & `${MirrorFile}.${string}`;
export type ReadArgs<Op extends ReadOpName> = ReadOps[Op]['args'];
/** What a store or query function returns. The worker adds the revision. */
export type ReadValue<Op extends ReadOpName> = ReadOps[Op]['value'];
/**
 * What a caller receives. `revision` is the file's revision inside the same transaction. An answer
 * built from several reads of one file is consistent only when their revisions are equal, and keys
 * from one read are only good for reads of the same revision.
 */
export type ReadResult<Op extends ReadOpName> = ReadValue<Op> & { revision: number };

/** Every read that yields its rows in batches: its arguments, and one row. */
export interface RowOps {
  /** Participations counted, by project key and then participation key. */
  'cordis.participationRows': { args: { cohort: ResolvedCohort }; row: StagedParticipationRow };
  /** Projects counted, by project key. */
  'cordis.projectRows': { args: { cohort: ResolvedCohort }; row: StagedProjectRow };
}

export type RowOpName = keyof RowOps & `${MirrorFile}.${string}`;
export type RowArgs<Op extends RowOpName> = RowOps[Op]['args'];
export type RowOf<Op extends RowOpName> = RowOps[Op]['row'];

/**
 * Runs reads away from the serving thread, one at a time per worker, in the order they were asked.
 * Those that can take seconds use all workers of several but one, and wait for each other when they
 * have them.
 *
 * Both methods reject with:
 * - the `McpError` the operation threw, with its code, message, and `data`.
 * - `ServiceUnavailable`, reason `mirror_building`, when the file does not exist yet. `calls.loaded`
 *   and `cordis.loaded` answer an empty list instead, with revision 0.
 * - `ConfigurationError`, reason `mirror_unavailable`, when the SQLite driver or a worker cannot
 *   start.
 * - `Timeout` 30 seconds after the read started running.
 * - `InternalError` when the worker ends while it runs the read, or the answer cannot be sent.
 * - the signal's reason when it aborts. A read that is already running finishes, and its answer is
 *   dropped, unless another read needs its worker: then the worker is ended and replaced.
 */
export interface ReaderPool {
  /** Ends every worker. Reads still waiting reject. */
  close(): Promise<void>;
  read<Op extends ReadOpName>(
    op: Op,
    args: ReadArgs<Op>,
    signal: AbortSignal,
  ): Promise<ReadResult<Op>>;
  /**
   * Yields batches of up to `STAGING_BATCH_ROWS` rows, all from one read transaction. The worker
   * stays busy until the last batch, an error, or an early `return()`. Its 30 seconds count per batch.
   *
   * Also rejects with `Conflict`, reason `mirror_changed`, before the first batch when the file's
   * revision is not `args.cohort.revision`.
   */
  readRows<Op extends RowOpName>(
    op: Op,
    args: RowArgs<Op>,
    signal: AbortSignal,
  ): AsyncIterable<RowOf<Op>[]>;
}

/** Reads whose answers are worth keeping, since they cost most and change only with a load. */
export type CachedOp = 'cordis.analyzeFunding' | 'cordis.rankOrganizations';

/** Keeps recent answers in memory on the serving thread. */
export interface ResultCache {
  /** The answer to the same operation and arguments at this revision, or undefined. */
  get<Op extends CachedOp>(
    op: Op,
    args: ReadArgs<Op>,
    revision: number,
  ): ReadResult<Op> | undefined;
  /** Keeps an answer under its own revision. The least recently used one makes room. */
  set<Op extends CachedOp>(op: Op, args: ReadArgs<Op>, result: ReadResult<Op>): void;
}
