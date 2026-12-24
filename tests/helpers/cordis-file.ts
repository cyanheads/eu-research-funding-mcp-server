/**
 * @fileoverview A `cordis.sqlite` for one test, filled by the real loaders from bundles that are
 * real ZIP archives on disk.
 * @module tests/helpers/cordis-file
 */

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadDeliverables } from '@/services/cordis/load-deliverables.js';
import { loadProjects } from '@/services/cordis/load-projects.js';
import { loadReports } from '@/services/cordis/load-reports.js';
import type { LoadResult, ProgrammeCode } from '@/services/mirror/types.js';
import {
  deliverableBundle,
  projectBundle,
  reportBundle,
  type SourceDeliverable,
  type SourceProject,
  type SourceReport,
} from './cordis-bundle.js';
import { createDataFile, type DataFile } from './data-file.js';
import { type ArchiveFiles, zipOf } from './zip-file.js';

/** Records to build a bundle from, the files of one, or the bytes of an archive. */
type Source<Item> = readonly Item[] | ArchiveFiles | Buffer;

export interface CordisFile extends DataFile {
  loadDeliverables(programme: ProgrammeCode, source: Source<SourceDeliverable>): LoadResult;
  loadProjects(programme: ProgrammeCode, source: Source<SourceProject>): LoadResult;
  loadReports(programme: ProgrammeCode, source: Source<SourceReport>): LoadResult;
}

function archiveOf<Item>(
  source: Source<Item>,
  toFiles: (items: readonly Item[]) => ArchiveFiles,
): Buffer {
  if (Buffer.isBuffer(source)) return source;
  return zipOf(Array.isArray(source) ? toFiles(source) : (source as ArchiveFiles));
}

/**
 * Creates the file with empty tables. Each load is one transaction, as in the build job, and a load
 * that fails throws the loader's error.
 */
export async function createCordisFile(): Promise<CordisFile> {
  const file = await createDataFile('cordis');
  const bundlePath = path.join(file.directory, 'bundle.zip');
  const loading =
    <Item>(
      load: typeof loadProjects,
      toFiles: (items: readonly Item[]) => ArchiveFiles,
    ): ((programme: ProgrammeCode, source: Source<Item>) => LoadResult) =>
    (programme, source) => {
      writeFileSync(bundlePath, archiveOf(source, toFiles));
      return file.transaction((db) => load(db, bundlePath, programme));
    };
  return {
    ...file,
    loadDeliverables: loading(loadDeliverables, deliverableBundle),
    loadProjects: loading(loadProjects, projectBundle),
    loadReports: loading(loadReports, reportBundle),
  };
}
