/**
 * @fileoverview Decides which programmes a search over deliverables and reports covers, and makes sure
 * that their documents are loaded.
 * @module mcp-server/tools/document-scope
 */

import { DOCUMENT_PROGRAMMES, documentsDataset } from '@/services/mirror/programmes.js';
import {
  type CallScope,
  type DatasetId,
  DOC_KINDS,
  type DocKind,
  type EnsuredDatasets,
  PROGRAMME_CODES,
  type ProgrammeCode,
} from '@/services/mirror/types.js';
import { getServices } from '@/services/services.js';
import { grantNumberForms } from '@/services/text/normalize.js';

/** What a caller restricts a search over documents to. */
export interface DocumentScope {
  kinds: readonly DocKind[];
  /** Programmes that the caller named. Empty when they named none. */
  named: readonly ProgrammeCode[];
  /** Grant numbers as typed, or null for all projects. */
  projects: readonly string[] | null;
}

/** The documents that a search reads, and those that it would read once they are loaded. */
export interface CoveredDocuments extends Pick<EnsuredDatasets, 'loaded' | 'pending'> {
  /** Grant numbers of projects for whose programme CORDIS publishes no document of these kinds. */
  uncovered: string[];
}

/** Programmes with documents of any kind, oldest first. */
const DOCUMENTED = PROGRAMME_CODES.filter((programme) =>
  DOC_KINDS.some((kind) => DOCUMENT_PROGRAMMES[kind].some((code) => code === programme)),
);

function datasetsOf(kinds: readonly DocKind[], programmes: readonly ProgrammeCode[]): DatasetId[] {
  return kinds.flatMap((kind) =>
    programmes.flatMap((programme) => documentsDataset(kind, programme) ?? []),
  );
}

/** Programmes of a scope for which CORDIS publishes no document of these kinds. */
export function programmesWithoutDocuments({ kinds, named }: DocumentScope): ProgrammeCode[] {
  return named.filter((programme) => datasetsOf(kinds, [programme]).length === 0);
}

/** Whether naming programmes leaves out documents of these kinds. */
export function narrowsProgrammes({ kinds, named }: DocumentScope): boolean {
  if (named.length === 0) return false;
  return DOCUMENTED.some(
    (programme) => !named.includes(programme) && datasetsOf(kinds, [programme]).length > 0,
  );
}

/**
 * The programme of each grant number, from the project itself or, when its programme is not loaded,
 * from a document of it. Null for a number that neither has.
 */
async function programmesOf(
  numbers: readonly string[],
  { signal }: CallScope,
): Promise<(ProgrammeCode | null)[]> {
  const { reader } = getServices();
  const { projects } = await reader.read(
    'cordis.identifyProjects',
    { projects: [...numbers] },
    signal,
  );
  return Promise.all(
    projects.map(async ({ project, requested }) => {
      if (project) return project.programme;
      const { documents } = await reader.read(
        'cordis.searchDocuments',
        {
          deliverable_type: null,
          kinds: [...DOC_KINDS],
          limit: 1,
          offset: 0,
          programmes: [...DOCUMENTED],
          project_ids: [requested],
          query: null,
        },
        signal,
      );
      return documents[0]?.programme ?? null;
    }),
  );
}

/**
 * Waits for the documents in scope: all of the programmes that the caller named, or at least one
 * dataset when nothing narrows the search. Grant numbers stand for the programmes of their projects.
 * One that nothing loaded has can belong to any programme still to come, so then all are waited for.
 *
 * Rejects as `MirrorManager.ensure()` and `ReaderPool.read()` do.
 */
export async function ensureDocuments(
  { kinds, named, projects }: DocumentScope,
  call: CallScope,
): Promise<CoveredDocuments> {
  const { mirror } = getServices();
  // The documents of a project are in no other programme than its own.
  const offerProgrammes = projects === null;
  const ensureAll = async (programmes: readonly ProgrammeCode[]) => ({
    ...(await mirror.ensure({ all: datasetsOf(kinds, programmes), offerProgrammes }, call)),
    uncovered: [],
  });
  if (named.length > 0) return ensureAll(named);

  const everything = datasetsOf(kinds, DOCUMENTED);
  if (projects === null || everything.length === 0) {
    return {
      ...(await mirror.ensure({ any: everything, offerProgrammes }, call)),
      uncovered: [],
    };
  }
  const numbers = projects.filter((value) => grantNumberForms(value).length > 0);
  if (numbers.length === 0) return { loaded: [], pending: [], uncovered: [] };

  const loaded = await mirror.loaded(call.signal);
  const hasProjectData = loaded.some(({ dataset }) => !dataset.startsWith('call'));
  let known = hasProjectData ? await programmesOf(numbers, call) : [];
  if (known.length === 0 || known.includes(null)) {
    await mirror.ensure({ any: everything }, call);
    known = await programmesOf(numbers, call);
  }
  const programmes = known.filter((programme) => programme !== null);
  return {
    ...(await ensureAll(
      programmes.length === known.length ? [...new Set(programmes)] : DOCUMENTED,
    )),
    uncovered: numbers.filter((_, index) => {
      const programme = known[index];
      return programme && datasetsOf(kinds, [programme]).length === 0;
    }),
  };
}
