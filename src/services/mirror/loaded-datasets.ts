/**
 * @fileoverview Reads which datasets a data file holds.
 * @module services/mirror/loaded-datasets
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { DATASETS } from './programmes.js';
import type { LoadedDataset } from './types.js';

/** The datasets with a copy in this file, in load order. The file has had at least one load. */
export function readLoadedDatasets(db: SqliteHandle): LoadedDataset[] {
  const rows = db
    .prepare<LoadedDataset>(
      'SELECT dataset, loaded_at, revision, rows, source_etag, source_last_modified FROM loaded',
    )
    .all();
  const byId = new Map(rows.map((row) => [row.dataset, row]));
  return DATASETS.flatMap(({ id }) => byId.get(id) ?? []);
}
