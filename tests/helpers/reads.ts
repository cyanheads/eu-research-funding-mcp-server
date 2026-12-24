/**
 * @fileoverview Reads of the local copy as the server makes them, through a reader pool: over the
 * sample copy, or over files that one test fills with the real loaders.
 * @module tests/helpers/reads
 */

import { afterAll, beforeAll, onTestFinished } from 'vitest';
import { type MirrorPaths, mirrorPaths } from '@/services/mirror/paths.js';
import type { ReadArgs, ReaderPool, ReadOpName, ReadResult } from '@/services/mirror/read-ops.js';
import type { DatasetId, ProgrammeCode } from '@/services/mirror/types.js';
import { createCallsFile } from './calls-file.js';
import type { SourceDeliverable, SourceProject, SourceReport } from './cordis-bundle.js';
import { type CordisFile, createCordisFile } from './cordis-file.js';
import { type PortalTopic, portalRoutes } from './fake-portal.js';
import { createInProcessReaderPool } from './in-process-reader-pool.js';
import { recordLoaded, type SampleCopy, useSampleCopy } from './sample-copy.js';
import { installRoutes } from './upstream.js';

/** Runs one read, and gives what a tool gets for it. */
export type Read = <Op extends ReadOpName>(op: Op, args: ReadArgs<Op>) => Promise<ReadResult<Op>>;

function readThrough(pool: ReaderPool): Read {
  const { signal } = new AbortController();
  return (op, args) => pool.read(op, args, signal);
}

/** Reads over the data files at these paths, until the test ends. */
export function readsOver(paths: MirrorPaths): Read {
  const pool = createInProcessReaderPool(paths);
  onTestFinished(() => pool.close());
  return readThrough(pool);
}

/** The sample copy for the tests of a file, with reads over it. Call it outside of hooks and tests. */
export function useSampleReads(): { copy: SampleCopy; read: Read } {
  const copy = useSampleCopy();
  let pool: ReaderPool;
  beforeAll(() => {
    pool = createInProcessReaderPool(copy.paths);
  });
  // Hooks of this kind run last to first, so the pool is closed before its files are deleted.
  afterAll(() => pool.close());
  return { copy, read: (op, args) => readThrough(pool)(op, args) };
}

const NO_VERSION = { etag: null, last_modified: null };

/**
 * Reads over a `calls.sqlite` with these records of the portal's list. With `details`, the files of
 * topics by code are loaded too, and the portal has none for the other open and upcoming topics.
 */
export async function callsOf(
  list: readonly Record<string, unknown>[],
  details?: Readonly<Record<string, PortalTopic>>,
): Promise<Read> {
  const file = await createCallsFile();
  recordLoaded(file.db, 'calls', file.loadList(list), NO_VERSION);
  if (details) {
    const unknown = list.map(({ identifier }) => [String(identifier), { file: null }]);
    installRoutes(portalRoutes({ ...Object.fromEntries(unknown), ...details }));
    recordLoaded(file.db, 'call_details', await file.loadDetails(), NO_VERSION);
  }
  return readsOver({ ...mirrorPaths(file.directory), calls: file.path });
}

/** What a `cordis.sqlite` is filled with, by programme. */
export interface CordisContent {
  deliverables?: Partial<Record<'H2020' | 'HORIZON', readonly SourceDeliverable[]>>;
  projects?: Partial<Record<ProgrammeCode, readonly SourceProject[]>>;
  reports?: Partial<Record<'FP6' | 'FP7' | 'H2020' | 'HORIZON', readonly SourceReport[]>>;
}

/** Writes a `cordis.sqlite` with these records, loaded in the order given, and gives its file. */
export async function cordisFileOf({
  deliverables = {},
  projects = {},
  reports = {},
}: CordisContent): Promise<CordisFile> {
  const file = await createCordisFile();
  const loadAll = <Item>(
    kind: 'deliverables' | 'projects' | 'reports',
    load: (programme: ProgrammeCode, records: readonly Item[]) => { rows: number },
    content: Partial<Record<ProgrammeCode, readonly Item[]>>,
  ) => {
    for (const [programme, records] of Object.entries(content)) {
      const loaded = load(programme as ProgrammeCode, records);
      recordLoaded(file.db, `${kind}:${programme}` as DatasetId, loaded, NO_VERSION);
    }
  };
  loadAll('projects', file.loadProjects, projects);
  loadAll('deliverables', file.loadDeliverables, deliverables);
  loadAll('reports', file.loadReports, reports);
  return file;
}

/** Reads over a `cordis.sqlite` with these records, loaded in the order given. */
export async function cordisOf(content: CordisContent): Promise<Read> {
  const file = await cordisFileOf(content);
  return readsOver({ ...mirrorPaths(file.directory), cordis: file.path });
}
