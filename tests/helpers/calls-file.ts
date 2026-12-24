/**
 * @fileoverview A `calls.sqlite` for one test, filled by the real loaders: the list from a JSON file on
 * disk, and the details through the real client from a portal that the test stands in for.
 * @module tests/helpers/calls-file
 */

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadCallDetails } from '@/services/calls/load-call-details.js';
import { loadCalls } from '@/services/calls/load-calls.js';
import { createPortalClient } from '@/services/calls/portal-client.js';
import type { JobLogRecord } from '@/services/mirror/build-job.js';
import { relayingLog } from '@/services/mirror/build-job.js';
import type { LoadResult } from '@/services/mirror/types.js';
import { callList } from '../fixtures/portal.js';
import { createDataFile, type DataFile } from './data-file.js';

/** The day that the lists are loaded on, for `next_deadline`. */
export const TODAY = '2026-06-15';

export interface CallsFile extends DataFile {
  /** Loads the details, with what the loader logs added to `log`. */
  loadDetails(options?: { log?: JobLogRecord[]; signal?: AbortSignal }): Promise<LoadResult>;
  /** Loads a list of records, or the text of a whole list, in one transaction. */
  loadList(list: readonly Record<string, unknown>[] | string, today?: string): LoadResult;
}

/** Creates the file with empty tables. A load that fails throws the loader's error. */
export async function createCallsFile(): Promise<CallsFile> {
  const file = await createDataFile('calls');
  const listPath = path.join(file.directory, 'grantsTenders.json');
  const portal = createPortalClient();
  return {
    ...file,
    loadDetails: ({ log = [], signal = new AbortController().signal } = {}) =>
      loadCallDetails(file.db, {
        portal,
        signal,
        log: relayingLog((record) => {
          log.push(record);
        }),
      }),
    loadList(list, today = TODAY) {
      writeFileSync(listPath, typeof list === 'string' ? list : callList(list));
      return file.transaction((db) => loadCalls(db, listPath, today));
    },
  };
}
