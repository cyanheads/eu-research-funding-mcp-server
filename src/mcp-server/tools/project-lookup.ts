/**
 * @fileoverview Finds the projects that `euresearch_get_projects` is asked for: a grant number in the
 * local copy or else live on CORDIS, an acronym in the local copy. Each value has its own outcome, so
 * one that cannot be read costs no other.
 * @module mcp-server/tools/project-lookup
 */

import { McpError } from '@cyanheads/mcp-ts-core/errors';
import type {
  LiveProject,
  ProjectCandidate,
  ProjectLookup,
  ProjectRecord,
} from '@/services/cordis/types.js';
import {
  PROJECT_DATASETS,
  projectProgrammes,
  projectsDataset,
} from '@/services/mirror/programmes.js';
import {
  type CallScope,
  type DatasetNeed,
  type LoadedDataset,
  PROGRAMME_CODES,
  type ProgrammeCode,
} from '@/services/mirror/types.js';
import { getServices } from '@/services/services.js';
import { grantNumberForms } from '@/services/text/normalize.js';
import { readOptional } from './optional-read.js';

/** Longest the first look into the local copy may take. CORDIS answers a grant number without it. */
const COPY_LIMIT_MS = 10_000;

interface AnswerContext {
  /** Datasets of the local copy that this answer rests on. */
  datasets: LoadedDataset[];
  /** CORDIS answered for this value, be it that there is no such project. */
  isLive: boolean;
  /** For an acronym, the programmes that were not loaded when it was looked up. */
  pending: ProgrammeCode[];
  requested: string;
}

/** A project that was found. */
export interface FoundProject extends AnswerContext {
  /** Dates behind the availability flags, for reporting a conflict with the live record. */
  documentDatasets: LoadedDataset[];
  /** Its programme is loaded and does not have it, so searches and totals leave it out. */
  isMissingFromCopy: boolean;
  /** The live record it comes from. Null when it comes from the local copy. */
  live: LiveProject | null;
  outcome: 'found';
  project: ProjectRecord;
}

/** What became of one requested value. */
export type ProjectAnswer =
  | FoundProject
  | (AnswerContext & { candidates: ProjectCandidate[]; guidance: string; outcome: 'ambiguous' })
  | (AnswerContext & { guidance: string; outcome: 'not_found' })
  /** `loading`: an acronym that a programme still to come can have. `unavailable`: a source failed. */
  | (AnswerContext & { error: McpError; guidance: string; outcome: 'loading' | 'unavailable' });

const NO_CONTEXT = { datasets: [], isLive: false, pending: [] };

// --- What a value can be ---

/** A link or DOI. It can hold a grant number and is never an acronym. */
const ADDRESS = /^\s*["']?(?:doi:|\w+:\/\/|(?:www\.|cordis\.|(?:dx\.)?doi\.))/i;

/** An organization's PIC. Grant numbers of nine digits start with 1. */
const PIC = /^\s*[89]\d{8}\s*$/;

function canBeAcronym(value: string): boolean {
  return /\p{L}/u.test(value) && !ADDRESS.test(value);
}

/** What to try for a value that no project has. */
function unknownGuidance(value: string): string {
  const search = 'Find the project by words from its title with euresearch_search_projects.';
  if (PIC.test(value)) {
    return `No project has this number. Nine digits that start with 8 or 9 are usually the PIC of an organization, which euresearch_get_organization takes. ${search}`;
  }
  if (canBeAcronym(value)) {
    return `No project has this acronym or grant number. Send a grant number by itself, such as 101084323, and an acronym in full. ${search}`;
  }
  return grantNumberForms(value).length > 0
    ? `CORDIS has no framework programme project with this number. ${search}`
    : `This holds no grant number. Send one such as 101084323, its DOI, a cordis.europa.eu/project/id link, or an acronym. ${search}`;
}

// --- Sources ---

/** How far a lookup goes. */
interface LookupOptions {
  /**
   * Whether an acronym waits for programmes that are not loaded. Without, one that no loaded
   * programme has is `not_found` with the others in `pending`. A grant number never waits.
   */
  mayWait: boolean;
}

type Attempt<T> = { error: McpError; value?: never } | { error?: never; value: T };

/** What `read` gives, or the error of a source that failed. Rejects when the call is cancelled. */
async function attempt<T>(
  read: () => Promise<T>,
  { context, signal }: CallScope,
): Promise<Attempt<T>> {
  try {
    return { value: await read() };
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof McpError)) throw error;
    context.log.warning('A project could not be looked up.', { problem: error.message });
    return { error };
  }
}

/** What the loaded programmes say about some values. */
interface CopyLookups {
  /** The loaded datasets with projects. */
  datasets: LoadedDataset[];
  documentDatasets: LoadedDataset[];
  lookups: ReadonlyMap<string, ProjectLookup>;
  /** Programmes that are not loaded. */
  pending: ProgrammeCode[];
}

async function lookUpInCopy(values: readonly string[], signal: AbortSignal): Promise<CopyLookups> {
  const { reader } = getServices();
  const { lookups, datasets: snapshot } = await reader.read(
    'cordis.getProjects',
    { projects: [...values] },
    signal,
  );
  const datasets = snapshot.filter(({ dataset }) => PROJECT_DATASETS.includes(dataset));
  const loaded = projectProgrammes(datasets.map(({ dataset }) => dataset));
  return {
    datasets,
    documentDatasets: snapshot.filter(({ dataset }) => !PROJECT_DATASETS.includes(dataset)),
    lookups: new Map(lookups.map((lookup) => [lookup.requested, lookup])),
    pending: PROGRAMME_CODES.filter((programme) => !loaded.includes(programme)),
  };
}

/** All values in what is loaded now, without waiting. Null when no programme is, or it cannot be read. */
async function readLoaded(values: readonly string[], call: CallScope): Promise<CopyLookups | null> {
  return await readOptional('the local copy of projects', COPY_LIMIT_MS, call, async (signal) => {
    const loaded = await getServices().mirror.loaded(signal);
    return loaded.some(({ dataset }) => PROJECT_DATASETS.includes(dataset))
      ? await lookUpInCopy(values, signal)
      : null;
  });
}

/** An acronym in the first programmes that load, and then in all of them while it is unknown. */
async function waitForAcronym(acronym: string, call: CallScope): Promise<CopyLookups> {
  const lookUpIn = async (need: DatasetNeed) => {
    await getServices().mirror.ensure(need, call);
    return await lookUpInCopy([acronym], call.signal);
  };
  const first = await lookUpIn({ any: PROJECT_DATASETS });
  const isUnknown = first.lookups.get(acronym)?.outcome === 'not_found';
  return isUnknown && first.pending.length > 0 ? await lookUpIn({ all: PROJECT_DATASETS }) : first;
}

/** The live record of a grant number, in the first of its spellings that CORDIS knows. */
async function readLive(value: string, call: CallScope): Promise<LiveProject | null> {
  for (const number of grantNumberForms(value)) {
    const live = await getServices().cordis.getProject(number, call);
    if (live) return live;
  }
  return null;
}

// --- One value ---

/** The answer of the local copy, or null when it has no project for the value. */
function answerFromCopy(requested: string, copy: CopyLookups | null): ProjectAnswer | null {
  const lookup = copy?.lookups.get(requested);
  if (!copy || !lookup || lookup.outcome === 'not_found') return null;
  const { datasets, pending } = copy;
  if (lookup.outcome === 'ambiguous') {
    const { candidates } = lookup;
    const guidance =
      'Several projects have this acronym. Repeat the call with the id of the one you mean.';
    return {
      requested,
      outcome: 'ambiguous',
      candidates,
      guidance,
      datasets,
      pending,
      isLive: false,
    };
  }
  const { project } = lookup;
  const own = projectsDataset(project.programme);
  return {
    requested,
    outcome: 'found',
    project,
    live: null,
    documentDatasets: copy.documentDatasets,
    isLive: false,
    isMissingFromCopy: false,
    datasets: datasets.filter(({ dataset }) => dataset === own),
    pending: grantNumberForms(requested).includes(project.id) ? [] : pending,
  };
}

function unreadAnswer(requested: string, error: McpError): ProjectAnswer {
  const unread = { ...NO_CONTEXT, requested, error };
  switch (error.data?.reason) {
    case 'mirror_building':
      return {
        ...unread,
        outcome: 'loading',
        guidance: `No programme loaded so far has this acronym. ${error.message} Repeat the call in 30 seconds, or send the grant number, which needs no local copy.`,
      };
    case 'mirror_failed':
    case 'mirror_unavailable':
      return {
        ...unread,
        outcome: 'unavailable',
        guidance: `An acronym can only be looked up in the local copy. ${error.message} Send the grant number instead.`,
      };
    case 'cordis_unavailable':
      return {
        ...unread,
        outcome: 'unavailable',
        guidance: `${error.message} The local copy does not have this project either. Repeat the call in a minute. If it keeps failing, a search with euresearch_search_projects loads the local copy, which answers without CORDIS.`,
      };
    default:
      return {
        ...unread,
        outcome: 'unavailable',
        guidance: 'This could not be looked up. Repeat the call in a minute.',
      };
  }
}

async function answerOne(
  requested: string,
  copy: CopyLookups | null,
  call: CallScope,
  { mayWait }: LookupOptions,
): Promise<ProjectAnswer> {
  const stored = answerFromCopy(requested, copy);
  if (stored) return stored;

  const live = await attempt(() => readLive(requested, call), call);
  if (live.value) {
    const { project } = live.value;
    const own = projectsDataset(project.programme);
    return {
      ...NO_CONTEXT,
      requested,
      outcome: 'found',
      project,
      live: live.value,
      documentDatasets: [],
      isLive: true,
      isMissingFromCopy: copy?.datasets.some(({ dataset }) => dataset === own) ?? false,
    };
  }
  let searched = copy;
  if (mayWait && canBeAcronym(requested)) {
    const named = await attempt(() => waitForAcronym(requested, call), call);
    if (named.error) return unreadAnswer(requested, named.error);
    searched = named.value;
    const answer = answerFromCopy(requested, searched);
    if (answer) return answer;
  }
  if (live.error) return unreadAnswer(requested, live.error);
  return {
    requested,
    outcome: 'not_found',
    guidance: unknownGuidance(requested),
    datasets: searched?.datasets ?? [],
    isLive: grantNumberForms(requested).length > 0,
    pending: canBeAcronym(requested) ? (searched?.pending ?? [...PROGRAMME_CODES]) : [],
  };
}

/**
 * Looks every value up at once: one promise for each, in the order given, so that those found need
 * not wait for those that take longer.
 *
 * They reject only when the call is cancelled. A source that fails gives an answer with its `error`.
 */
export function lookUpProjects(
  values: readonly string[],
  call: CallScope,
  options: LookupOptions = { mayWait: true },
): Promise<ProjectAnswer>[] {
  // A read that nobody waits for would end the process when the call is cancelled.
  if (values.length === 0) return [];
  const copy = readLoaded(values, call);
  return values.map(async (value) => await answerOne(value, await copy, call, options));
}
