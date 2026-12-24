/**
 * @fileoverview A reader pool without worker threads, for tests of everything that reads through a
 * `ReaderPool`. The real pool starts its workers from the compiled `read-worker.js`, which does not
 * exist while tests run from `src/`.
 *
 * It is the real pool over one reader that runs on the calling thread: the same queue, cancellation,
 * batches, transactions, and errors, with every request and reply cloned as they are between threads.
 * Two things differ. A read blocks the test until it is done, and there is no deadline, so neither
 * `Timeout` nor a crashed worker can be tested with it.
 * @module tests/helpers/in-process-reader-pool
 */

import type { McpError } from '@cyanheads/mcp-ts-core/errors';
import type { MirrorPaths } from '@/services/mirror/paths.js';
import type { ReaderPool } from '@/services/mirror/read-ops.js';
import { resultOf } from '@/services/mirror/read-protocol.js';
import { createReadServer } from '@/services/mirror/read-worker.js';
import { poolOfReaders } from '@/services/mirror/reader-pool.js';
import type { Reader } from '@/services/mirror/reader-thread.js';

/** Creates the pool over the data files at these paths. Close it before deleting them. */
export function createInProcessReaderPool(paths: MirrorPaths): ReaderPool {
  return poolOfReaders(1, () => startReader(paths));
}

function startReader(paths: MirrorPaths): Reader {
  const server = createReadServer(paths);
  let endedBy: McpError | null = null;
  return {
    get hasEnded() {
      return endedBy !== null;
    },
    ask: async (request) => {
      if (endedBy) throw endedBy;
      return resultOf(structuredClone(await server.answer(structuredClone(request))));
    },
    end: async (reason) => {
      endedBy ??= reason;
      server.close();
    },
  };
}
