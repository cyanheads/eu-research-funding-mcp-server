/**
 * @fileoverview Which loader reads the downloaded file of each dataset.
 * @module services/mirror/dataset-loaders
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { loadCalls } from '@/services/calls/load-calls.js';
import { loadDeliverables } from '@/services/cordis/load-deliverables.js';
import { loadProjects } from '@/services/cordis/load-projects.js';
import { loadReports } from '@/services/cordis/load-reports.js';
import { brusselsDate } from '@/services/text/dates.js';
import type { Dataset } from './programmes.js';
import type { LoadResult } from './types.js';

const BUNDLE_LOADERS = {
  projects: loadProjects,
  deliverables: loadDeliverables,
  reports: loadReports,
} as const;

/**
 * Loads a downloaded file inside the caller's transaction, by the rules on {@link LoadResult}.
 * Call details and project calls have no single file.
 */
export function loadDownload(db: SqliteHandle, dataset: Dataset, filePath: string): LoadResult {
  const { id, kind, programme } = dataset;
  if (kind === 'calls') return loadCalls(db, filePath, brusselsDate());
  if (kind === 'call_details' || kind === 'project_calls' || programme === null)
    throw new Error(`${id} has no file to load.`);
  return BUNDLE_LOADERS[kind](db, filePath, programme);
}
