/**
 * @fileoverview Filters and organization names as a caller types them, resolved over a file that the
 * real loaders filled. The lookups, the search for organizations, and the client of OpenAIRE are the
 * real ones. Only the network and the builds that fill the file are not.
 *
 * Needs `vi.useFakeTimers()`, since the client of OpenAIRE spaces out its requests.
 * @module tests/helpers/typed-filters
 */

import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import type { FetchMockResponder } from '@cyanheads/mcp-ts-core/testing';
import { onTestFinished } from 'vitest';
import type { z } from 'zod';
import { resolveFilters } from '@/services/cohort/resolve-filters.js';
import {
  CohortFiltersSchema,
  type ResolvedCohort,
  type ResolveOptions,
} from '@/services/cohort/types.js';
import { mirrorPaths } from '@/services/mirror/paths.js';
import { DATASETS } from '@/services/mirror/programmes.js';
import type { ReaderPool, ReadOpName } from '@/services/mirror/read-ops.js';
import type {
  CallScope,
  DatasetId,
  MirrorManager,
  ProgrammeCode,
} from '@/services/mirror/types.js';
import { createOpenAireClient } from '@/services/openaire/openaire-client.js';
import { createOrganizationResolver } from '@/services/organizations/organization-resolver.js';
import type { OrganizationResolution } from '@/services/organizations/types.js';
import { initServices, type Services } from '@/services/services.js';
import { loadProgramme } from './cohort-answers.js';
import type { SourceParticipant, SourceProject } from './cordis-bundle.js';
import { type CordisFile, createCordisFile } from './cordis-file.js';
import { createInProcessReaderPool } from './in-process-reader-pool.js';
import { callScope, settle } from './live-request.js';
import { installRoutes, paramsOf } from './upstream.js';

type Projects = Partial<Record<ProgrammeCode, readonly SourceProject[]>>;

export interface TypedFiltersOptions {
  /**
   * Programmes that are not loaded yet. A call that needs one waits until these projects are in the
   * file. One that is `'unfinished'` is still loading when the call gives up.
   */
  coming?: Partial<Record<ProgrammeCode, readonly SourceProject[] | 'unfinished'>>;
  /** Answers every request to OpenAIRE. Without it, a request fails the test. */
  openaire?: FetchMockResponder;
  /** Runs each time a call has been told what is loaded, before it reads any of it. */
  whenEnsured?: (file: CordisFile) => void;
  /** Runs after each read of the file, before its answer is used. */
  whenRead?: (file: CordisFile, op: ReadOpName) => void;
}

/** What a caller types, over one file. */
export interface TypedFiltersResolver {
  /** The names and identifiers that OpenAIRE was asked for, in order. */
  readonly asked: string[];
  readonly file: CordisFile;
  organizations(inputs: readonly string[], call?: CallScope): Promise<OrganizationResolution[]>;
  readonly reader: ReaderPool;
  resolve(
    filters: z.input<typeof CohortFiltersSchema>,
    options?: ResolveOptions,
    call?: CallScope,
  ): Promise<ResolvedCohort>;
}

/**
 * Projects of a programme in which each participant takes part as many times as it says. A project
 * has every participant whose number is high enough.
 */
export function projectsWith(
  programme: ProgrammeCode,
  ...counts: readonly (readonly [participant: SourceParticipant, projects: number])[]
): SourceProject[] {
  const most = Math.max(...counts.map(([, count]) => count));
  return Array.from({ length: most }, (_, index) => ({
    id: `${programme}-${index + 1}`,
    participants: counts.flatMap(([participant, count]) => (index < count ? [participant] : [])),
  }));
}

/** Says what is loaded, and loads what a call waits for before it answers. */
function mirrorOver(
  file: CordisFile,
  { reader }: Pick<Services, 'reader'>,
  { coming = {}, whenEnsured }: TypedFiltersOptions,
): MirrorManager {
  const waiting = new Map(
    Object.entries(coming).map(([programme, projects]) => [`projects:${programme}`, projects]),
  );
  const ensure: MirrorManager['ensure'] = async ({ all = [], any = [] }, { signal }) => {
    for (const dataset of all) {
      const projects = waiting.get(dataset);
      if (projects === 'unfinished') {
        throw serviceUnavailable(`${dataset} is still loading.`, { reason: 'mirror_building' });
      }
      if (!projects) continue;
      loadProgramme(file, dataset.slice('projects:'.length) as ProgrammeCode, projects);
      waiting.delete(dataset);
    }
    const { datasets, revision } = await reader.read('cordis.loaded', {}, signal);
    const needed = new Set<DatasetId>([...all, ...any]);
    whenEnsured?.(file);
    return {
      loaded: datasets.filter(({ dataset }) => needed.has(dataset)),
      pending: DATASETS.map(({ id }) => id).filter((id) => needed.has(id) && waiting.has(id)),
      revisions: { calls: null, cordis: revision },
    };
  };
  return { ensure } as MirrorManager;
}

/** Everything that a test may type, over a file with these projects, loaded in the order given. */
export async function typedFiltersOver(
  projects: Projects,
  options: TypedFiltersOptions = {},
): Promise<TypedFiltersResolver> {
  const file = await createCordisFile();
  for (const [programme, records] of Object.entries(projects)) {
    loadProgramme(file, programme as ProgrammeCode, records);
  }
  const pool = createInProcessReaderPool({ ...mirrorPaths(file.directory), cordis: file.path });
  onTestFinished(() => pool.close());
  // Opens the file in real time, so that no fake time passes until a call waits for something.
  await pool.read('cordis.loaded', {}, new AbortController().signal);
  const reader: ReaderPool = {
    ...pool,
    read: async (op, args, signal) => {
      const answer = await pool.read(op, args, signal);
      options.whenRead?.(file, op);
      return answer;
    },
  };

  const upstream = installRoutes(
    ...(options.openaire ? [{ match: /^/, respond: options.openaire }] : []),
  );
  const openaire = createOpenAireClient({ auth: null });
  const organizations = createOrganizationResolver({ openaire, reader });
  const mirror = mirrorOver(file, { reader }, options);
  // No other service has a part in reading filters, and one that is used after all is undefined.
  const services = { mirror, openaire, organizations, reader } as unknown as Services;
  return {
    file,
    reader,
    get asked() {
      return upstream.calls.map(({ request }) => {
        const { legalName, pid } = paramsOf(request);
        return (legalName ?? pid ?? '').replaceAll('"', '');
      });
    },
    organizations: async (inputs, call = callScope()) =>
      (await settle(organizations.resolve(inputs, call))).resolutions,
    resolve: (typed, resolveOptions, call = callScope()) => {
      initServices(services);
      const filters = CohortFiltersSchema.strict().parse(typed);
      return settle(resolveFilters(filters, call, resolveOptions));
    },
  };
}
