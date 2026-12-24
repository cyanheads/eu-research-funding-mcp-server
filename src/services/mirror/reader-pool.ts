/**
 * @fileoverview The pool of worker threads that run every read of the two data files.
 * @module services/mirror/reader-pool
 */

import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import type { MirrorPaths } from './paths.js';
import type {
  ReadArgs,
  ReaderPool,
  ReadOpName,
  ReadResult,
  RowArgs,
  RowOf,
  RowOpName,
} from './read-ops.js';
import { type Reader, startReaderThread } from './reader-thread.js';

export interface ReaderPoolOptions {
  readonly paths: MirrorPaths;
  /** Most workers: one for stdio, three over HTTP. Each starts when it is first needed. */
  readonly workers: number;
}

/** Creates a pool. It starts no worker and opens no file until the first read. */
export function createReaderPool({ paths, workers }: ReaderPoolOptions): ReaderPool {
  return poolOfReaders(workers, () => startReaderThread(paths));
}

/**
 * Creates a pool over readers of any kind. `start` makes one, and is called when a read finds none
 * free and fewer than `size` exist, so also for the first read after one has ended.
 */
export function poolOfReaders(size: number, start: () => Reader): ReaderPool {
  const queue = new ReaderQueue(size, start);

  return {
    close: () => queue.close(),

    read: async <Op extends ReadOpName>(op: Op, args: ReadArgs<Op>, signal: AbortSignal) => {
      const reader = await queue.take(signal);
      const result = reader
        .ask({ kind: 'read', op, args })
        .finally(() => queue.giveBack(reader)) as Promise<ReadResult<Op>>;
      return untilAborted(result, signal);
    },

    readRows: <Op extends RowOpName>(op: Op, args: RowArgs<Op>, signal: AbortSignal) =>
      readBatches<RowOf<Op>>(queue, (reader) => reader.ask({ kind: 'rows', op, args }), signal),
  };
}

/** Lends each reader to one read at a time, in the order the reads came. */
class ReaderQueue {
  readonly #free: Reader[] = [];
  #isClosed = false;
  readonly #readers = new Set<Reader>();
  readonly #size: number;
  readonly #start: () => Reader;
  readonly #waiting: PromiseWithResolvers<Reader>[] = [];

  constructor(size: number, start: () => Reader) {
    this.#size = size;
    this.#start = start;
  }

  /**
   * Waits for a reader. Whoever gets one has to give it back. Rejects with the signal's reason when
   * it aborts first, and the place in the queue is gone with it.
   */
  async take(signal: AbortSignal): Promise<Reader> {
    signal.throwIfAborted();
    if (this.#isClosed) throw closing();
    const turn = Promise.withResolvers<Reader>();
    const leave = () => {
      const place = this.#waiting.indexOf(turn);
      if (place >= 0) this.#waiting.splice(place, 1);
      turn.reject(signal.reason);
    };
    signal.addEventListener('abort', leave, { once: true });
    this.#waiting.push(turn);
    this.#serve();
    try {
      return await turn.promise;
    } finally {
      signal.removeEventListener('abort', leave);
    }
  }

  /** Makes a reader free for the next read. One that has ended leaves its place to a new one. */
  giveBack(reader: Reader): void {
    if (reader.hasEnded) this.#readers.delete(reader);
    else this.#free.push(reader);
    this.#serve();
  }

  async close(): Promise<void> {
    this.#isClosed = true;
    for (const turn of this.#waiting.splice(0)) turn.reject(closing());
    await Promise.all(Array.from(this.#readers, (reader) => reader.end(closing())));
  }

  #serve(): void {
    while (this.#waiting.length > 0) {
      try {
        const reader = this.#nextFree();
        if (!reader) return;
        this.#waiting.shift()?.resolve(reader);
      } catch (error) {
        this.#waiting.shift()?.reject(error);
      }
    }
  }

  /**
   * The free reader used last, whose pages are most likely still in memory, or a new one. Null when
   * all are busy. Throws when a new one cannot be started.
   */
  #nextFree(): Reader | null {
    for (let reader = this.#free.pop(); reader; reader = this.#free.pop()) {
      if (!reader.hasEnded) return reader;
      this.#readers.delete(reader);
    }
    if (this.#readers.size >= this.#size) return null;
    const reader = this.#start();
    this.#readers.add(reader);
    return reader;
  }
}

function closing() {
  return serviceUnavailable('The server is shutting down.');
}

/**
 * Settles as `work` does, or rejects with the signal's reason when that comes first. The work itself
 * goes on, and what comes of it is dropped.
 */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const leave = () => reject(signal.reason);
    const stay = () => signal.removeEventListener('abort', leave);
    if (signal.aborted) leave();
    else signal.addEventListener('abort', leave, { once: true });
    work.finally(stay).then(resolve, reject);
  });
}

/**
 * Yields the batches of one read, each asked for when the one before has been used. The reader is
 * free again after the last batch, after an error, and as soon as it can stop once the caller leaves
 * early or the signal aborts, also while the caller holds a batch.
 */
async function* readBatches<Row>(
  queue: ReaderQueue,
  start: (reader: Reader) => Promise<unknown>,
  signal: AbortSignal,
): AsyncGenerator<Row[], void, undefined> {
  const reader = await queue.take(signal);
  let asked = start(reader) as Promise<Row[] | null>;
  let freed: Promise<void> | null = null;
  const free = () => {
    freed ??= stopReading(reader, asked).finally(() => queue.giveBack(reader));
    return freed;
  };
  signal.addEventListener('abort', free, { once: true });
  try {
    for (;;) {
      const rows = await untilAborted(asked, signal);
      if (!rows) return;
      yield rows;
      signal.throwIfAborted();
      asked = reader.ask({ kind: 'next' }) as Promise<Row[] | null>;
    }
  } finally {
    signal.removeEventListener('abort', free);
    // A caller that was cancelled does not wait for the batch it no longer wants.
    if (signal.aborted) free();
    else await free();
  }
}

/**
 * Has a reader stop after the batch it was last asked for. Never rejects: an error means that the
 * reader has already stopped, or has ended.
 */
async function stopReading(reader: Reader, asked: Promise<unknown>): Promise<void> {
  const [last] = await Promise.allSettled([asked]);
  if (last.status === 'fulfilled' && last.value !== null) {
    await Promise.allSettled([reader.ask({ kind: 'stop' })]);
  }
}
