/**
 * @fileoverview A reader that runs in a worker thread, as the pool sees it: something to ask, one
 * request at a time, until it ends.
 * @module services/mirror/reader-thread
 */

import { Worker } from 'node:worker_threads';
import { internalError, type McpError, timeout } from '@cyanheads/mcp-ts-core/errors';
import { mirrorUnavailable } from './mirror-errors.js';
import {
  type ReaderMessage,
  type ReaderWorkerData,
  type ReadRequest,
  resultOf,
} from './read-protocol.js';

/** Longest a reader may take over one request, in milliseconds. The time a new worker needs to start counts. */
const READ_DEADLINE_MS = 30_000;

/** Runs the reads it is asked for. */
export interface Reader {
  /**
   * Sends one request and resolves with the value of its reply. The next one may only be sent after
   * that. Rejects with the error of the read, or with the reason the reader has ended.
   */
  ask(request: ReadRequest): Promise<unknown>;
  /**
   * Ends the reader, if it has not ended yet, and resolves when its thread is gone. A request without
   * a reply rejects with `reason` at once.
   */
  end(reason: McpError): Promise<void>;
  /** An ended reader answers nothing any more, and another has to take its place. */
  readonly hasEnded: boolean;
}

/**
 * Starts a worker. It keeps the process alive only while it owes a reply.
 *
 * It ends by itself when a request takes longer than {@link READ_DEADLINE_MS}, which rejects with
 * `Timeout`, when the worker crashes, which rejects with `InternalError`, and when the worker cannot
 * start, which rejects with `ConfigurationError`, reason `mirror_unavailable`.
 *
 * Whoever waits for a reply gets it or an error at once in each case. The thread itself ends when
 * SQLite has done the step it is at on Bun, and the whole statement on Node.
 */
export function startReaderThread({ calls, cordis }: ReaderWorkerData['readerPaths']): Reader {
  const workerData: ReaderWorkerData = { readerPaths: { calls, cordis } };
  const worker = new Worker(new URL('./read-worker.js', import.meta.url), { workerData });
  worker.unref();

  let hasStarted = false;
  let endedBy: McpError | null = null;
  let termination: Promise<unknown> | null = null;
  let owed: { deadline: NodeJS.Timeout; reply: PromiseWithResolvers<unknown> } | null = null;

  /** Takes the request that is waiting for its reply, if there is one, off the books. */
  const settle = () => {
    const reply = owed?.reply;
    clearTimeout(owed?.deadline);
    owed = null;
    worker.unref();
    return reply;
  };

  const end = (reason: McpError) => {
    endedBy ??= reason;
    termination ??= worker.terminate();
    settle()?.reject(endedBy);
    return termination;
  };

  /** The worker is gone, or is about to be, without having been told to end. */
  const lose = (cause?: unknown) =>
    end(
      hasStarted
        ? internalError(
            'The reader of the local copy stopped before it had an answer.',
            undefined,
            { cause },
          )
        : mirrorUnavailable('The reader of the local copy cannot start on this server.', cause),
    );

  worker.on('message', (message: ReaderMessage) => {
    if (message === 'ready') {
      hasStarted = true;
      return;
    }
    const reply = settle();
    try {
      reply?.resolve(resultOf(message));
    } catch (error) {
      reply?.reject(error);
    }
  });
  worker.on('error', lose);
  worker.on('exit', () => lose());

  return {
    get hasEnded() {
      return endedBy !== null;
    },
    ask: async (request) => {
      if (endedBy) throw endedBy;
      worker.postMessage(request);
      worker.ref();
      const reply = Promise.withResolvers<unknown>();
      const seconds = READ_DEADLINE_MS / 1000;
      const deadline = setTimeout(
        () => end(timeout(`Reading the local copy took longer than ${seconds} seconds.`)),
        READ_DEADLINE_MS,
      );
      owed = { deadline, reply };
      return await reply.promise;
    },
    end: async (reason) => {
      const ended = end(reason);
      // Whoever waits for the end wants the process to last until then.
      worker.ref();
      await ended;
    },
  };
}
