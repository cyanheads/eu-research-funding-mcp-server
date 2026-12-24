/**
 * @fileoverview The answers of the three cohort tools before they are written out: typed filters are
 * resolved as a handler does it, and every read goes through a reader pool.
 *
 * Organizations are named by PIC or as `NAME [CC]`. When the copy has the record, that is looked up
 * nowhere else. A test that reaches any other service fails.
 * @module tests/helpers/cohort-answers
 */

import { afterAll, beforeAll, onTestFinished } from 'vitest';
import type { z } from 'zod';
import type { StagedParticipationRow, StagedProjectRow } from '@/services/canvas/types.js';
import { resolveFilters } from '@/services/cohort/resolve-filters.js';
import {
  type CohortFilters,
  CohortFiltersSchema,
  type FundingAnalysisArgs,
  type OrganizationRankingArgs,
  type ProjectSearchArgs,
  type ResolvedCohort,
  type ResolveOptions,
} from '@/services/cohort/types.js';
import { type MirrorPaths, mirrorPaths } from '@/services/mirror/paths.js';
import type { ReaderPool, ReadResult } from '@/services/mirror/read-ops.js';
import { fileRevision } from '@/services/mirror/schema.js';
import type { DatasetId, MirrorManager, ProgrammeCode } from '@/services/mirror/types.js';
import { createOrganizationResolver } from '@/services/organizations/organization-resolver.js';
import { initServices } from '@/services/services.js';
import { toNameFtsQuery } from '@/services/text/fts-query.js';
import { organizationKeys } from '@/services/text/normalize.js';
import type { SourceProject } from './cordis-bundle.js';
import { type CordisFile, createCordisFile } from './cordis-file.js';
import { createInProcessReaderPool } from './in-process-reader-pool.js';
import { callScope } from './live-request.js';
import { recordLoaded, type SampleCopy, useSampleCopy } from './sample-copy.js';

/** Filters as a caller types them. */
export type TypedFilters = z.input<typeof CohortFiltersSchema>;

type Rest<Args> = Partial<Omit<Args, 'cohort'>>;

/** What a caller can ask, by typed filters. Without a page, every row there is comes back. */
export interface CohortAnswers {
  analyze(
    filters: TypedFilters,
    args?: Rest<FundingAnalysisArgs>,
  ): Promise<ReadResult<'cordis.analyzeFunding'>>;
  list(
    filters: TypedFilters,
    args?: Rest<ProjectSearchArgs>,
  ): Promise<ReadResult<'cordis.searchProjects'>>;
  /** `name` is what a caller types to search organizations by name. */
  rank(
    filters: TypedFilters,
    args?: Omit<Rest<OrganizationRankingArgs>, 'name'> & { name?: string },
    options?: ResolveOptions,
  ): Promise<ReadResult<'cordis.rankOrganizations'>>;
  readonly reader: ReaderPool;
  resolve(filters: TypedFilters, options?: ResolveOptions): Promise<ResolvedCohort>;
  stagedParticipations(cohort: ResolvedCohort): Promise<StagedParticipationRow[]>;
  stagedProjects(cohort: ResolvedCohort): Promise<StagedProjectRow[]>;
}

const EVERYTHING = { limit: 10_000, offset: 0 };

/** A service of which no test needs more than what is given. */
function unexpected<T extends object>(service: string, known: Partial<T> = {}): T {
  return new Proxy(known as T, {
    get: (target, property) => {
      if (Object.hasOwn(target, property)) return Reflect.get(target, property);
      throw new Error(`Unexpected use of ${service}.${String(property)}.`);
    },
  });
}

/** Finds what is needed in the files, where every programme that a test loads is from the start. */
function loadedMirror(reader: ReaderPool): MirrorManager {
  const ensure: MirrorManager['ensure'] = async ({ all = [], any = [] }, { signal }) => {
    const { datasets, revision } = await reader.read('cordis.loaded', {}, signal);
    const needed = new Set<DatasetId>([...all, ...any]);
    const loaded = datasets.filter(({ dataset }) => needed.has(dataset));
    const missing = all.filter((id) => !loaded.some(({ dataset }) => dataset === id));
    if (missing.length > 0) throw new Error(`The test has not loaded ${missing.join(', ')}.`);
    return { loaded, pending: [], revisions: { calls: null, cordis: revision } };
  };
  return unexpected<MirrorManager>('mirror', { ensure });
}

function answersThrough(reader: ReaderPool): CohortAnswers {
  const { signal } = new AbortController();
  const services = {
    cordis: unexpected<never>('cordis'),
    mirror: loadedMirror(reader),
    openaire: unexpected<never>('openaire'),
    organizations: createOrganizationResolver({ openaire: unexpected<never>('openaire'), reader }),
    portal: unexpected<never>('portal'),
    reader,
    results: unexpected<never>('results'),
  };
  const resolve = (typed: TypedFilters, options?: ResolveOptions) => {
    const filters: CohortFilters = CohortFiltersSchema.strict().parse(typed);
    initServices(services);
    return resolveFilters(filters, callScope(), options);
  };
  const allRows = async <Row>(batches: AsyncIterable<Row[]>) => {
    const rows: Row[] = [];
    for await (const batch of batches) rows.push(...batch);
    return rows;
  };
  return {
    reader,
    resolve,
    list: async (filters, args) =>
      reader.read(
        'cordis.searchProjects',
        { sort: 'start_date', ...EVERYTHING, ...args, cohort: await resolve(filters) },
        signal,
      ),
    analyze: async (filters, args) =>
      reader.read(
        'cordis.analyzeFunding',
        { group_by: [], ...EVERYTHING, ...args, cohort: await resolve(filters) },
        signal,
      ),
    rank: async (filters, { name, ...args } = {}, options) =>
      reader.read(
        'cordis.rankOrganizations',
        {
          sort: 'projects',
          ...EVERYTHING,
          ...args,
          name:
            name === undefined
              ? null
              : { keys: organizationKeys(name), match: toNameFtsQuery(name) },
          cohort: await resolve(filters, options),
        },
        signal,
      ),
    stagedParticipations: (cohort) =>
      allRows(reader.readRows('cordis.participationRows', { cohort }, signal)),
    stagedProjects: (cohort) => allRows(reader.readRows('cordis.projectRows', { cohort }, signal)),
  };
}

/** Answers over the data files at these paths, until the test ends. */
export function answersOver(paths: MirrorPaths): CohortAnswers {
  const pool = createInProcessReaderPool(paths);
  onTestFinished(() => pool.close());
  return answersThrough(pool);
}

/** Answers over the sample copy for the tests of a file. Call it outside of hooks and tests. */
export function useSampleAnswers(): { answers: CohortAnswers; copy: SampleCopy } {
  const copy = useSampleCopy();
  let open: CohortAnswers | undefined;
  beforeAll(() => {
    open = answersThrough(createInProcessReaderPool(copy.paths));
  });
  // Hooks of this kind run last to first, so the pool is closed before its files are deleted.
  afterAll(() => open?.reader.close());
  const opened = (): CohortAnswers => {
    if (!open) throw new Error('The answers exist only while tests run.');
    return open;
  };
  return {
    copy,
    get answers() {
      return opened();
    },
  };
}

/** A `cordis.sqlite` with these projects, loaded in the order given, and the answers over it. */
export async function answersOf(
  projects: Partial<Record<ProgrammeCode, readonly SourceProject[]>>,
): Promise<{ answers: CohortAnswers; file: CordisFile }> {
  const file = await createCordisFile();
  for (const [programme, records] of Object.entries(projects)) {
    loadProgramme(file, programme as ProgrammeCode, records);
  }
  const paths = { ...mirrorPaths(file.directory), cordis: file.path };
  return { file, answers: answersOver(paths) };
}

/** Loads a programme as the build job does, which gives the file a new revision. */
export function loadProgramme(
  file: CordisFile,
  programme: ProgrammeCode,
  projects: readonly SourceProject[],
): void {
  const dataset = `projects:${programme}` as const;
  const loaded = file.loadProjects(programme, projects);
  const replaced = file.db
    .prepare('UPDATE loaded SET rows = ?, revision = ? WHERE dataset = ?')
    .run(loaded.rows, fileRevision(file.db) + 1, dataset);
  if (Number(replaced.changes) > 0) return;
  recordLoaded(file.db, dataset, loaded, { etag: null, last_modified: null });
}
