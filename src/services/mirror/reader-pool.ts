/**
 * @fileoverview The pool of worker threads that run every read of the two data files.
 * @module services/mirror/reader-pool
 */

import { requestCancelled, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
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
import type { ReadRequest } from './read-protocol.js';
import { type Reader, startReaderThread } from './reader-thread.js';

/**
 * Reads that can take seconds, or as long as their caller takes to use the rows. All others take a
 * fraction of a second.
 */
const LONG_READS: ReadonlySet<ReadOpName | RowOpName> = new Set([
  'cordis.analyzeFunding',
  'cordis.participationRows',
  'cordis.projectRows',
  'cordis.rankOrganizations',
  'cordis.searchDocuments',
  'cordis.searchProjects',
]);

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
 * free and fewer than `size` exist. One that has ended exists until its `end()` resolves.
 */
export function poolOfReaders(size: number, start: () => Reader): ReaderPool {
  const queue = new ReaderQueue(size, start);

  return {
    close: () => queue.close(),

    read: async <Op extends ReadOpName>(op: Op, args: ReadArgs<Op>, signal: AbortSignal) => {
      const loan = await queue.take(op, signal);
      const result = loan
        .ask({ kind: 'read', op, args })
        .finally(() => queue.giveBack(loan)) as Promise<ReadResult<Op>>;
      return untilAborted(result, signal);
    },

    readRows: <Op extends RowOpName>(op: Op, args: RowArgs<Op>, signal: AbortSignal) =>
      readBatches<RowOf<Op>>(queue, { kind: 'rows', op, args }, signal),
  };
}

/** A read that waits for a reader. */
interface Turn {
  readonly isLong: boolean;
  readonly loan: PromiseWithResolvers<Loan>;
  readonly signal: AbortSignal;
}

/** A reader while one read has it. */
class Loan {
  readonly isLong: boolean;
  /** False between two batches and while the reader stops, when it is about to be free by itself. */
  #isReading = true;
  readonly reader: Reader;
  readonly signal: AbortSignal;

  constructor({ isLong, signal }: Turn, reader: Reader) {
    this.isLong = isLong;
    this.reader = reader;
    this.signal = signal;
  }

  /** Whether the reader is at work for a caller who has left. */
  get isAbandoned(): boolean {
    return this.#isReading && this.signal.aborted && !this.reader.hasEnded;
  }

  async ask(request: ReadRequest): Promise<unknown> {
    this.#isReading = request.kind !== 'stop';
    try {
      return await this.reader.ask(request);
    } finally {
      this.#isReading = false;
    }
  }
}

/**
 * Lends each reader to one read at a time. Reads are served in the order they came, except that long
 * ones leave one reader of several to the others, and wait while they have all the rest.
 */
class ReaderQueue {
  readonly #free: Reader[] = [];
  #isClosed = false;
  /** By reader, until it is free again or gone. */
  readonly #loans = new Map<Reader, Loan>();
  /** Most long reads at a time. */
  readonly #mostLong: number;
  /** All that are not gone. */
  readonly #readers = new Set<Reader>();
  readonly #size: number;
  readonly #start: () => Reader;
  readonly #waiting = new Set<Turn>();

  constructor(size: number, start: () => Reader) {
    this.#mostLong = Math.max(1, size - 1);
    this.#size = size;
    this.#start = start;
  }

  /**
   * Waits for a reader. Whoever gets one has to give it back. Rejects with the signal's reason when
   * it aborts first, and the place in the queue is gone with it. When it aborts later, the reader can
   * be ended to make room for another read.
   */
  async take(op: ReadOpName | RowOpName, signal: AbortSignal): Promise<Loan> {
    signal.throwIfAborted();
    if (this.#isClosed) throw closing();
    const loan = Promise.withResolvers<Loan>();
    const turn: Turn = { isLong: LONG_READS.has(op), loan, signal };
    const leave = () => {
      this.#waiting.delete(turn);
      loan.reject(signal.reason);
    };
    signal.addEventListener('abort', leave, { once: true });
    this.#waiting.add(turn);
    this.#serve();
    try {
      return await loan.promise;
    } finally {
      signal.removeEventListener('abort', leave);
    }
  }

  /** Makes a reader free for the next read. One that has ended leaves its place to a new one. */
  giveBack({ reader, signal }: Loan): void {
    signal.removeEventListener('abort', this.#serve);
    if (reader.hasEnded) {
      this.#retire(reader);
      return;
    }
    this.#loans.delete(reader);
    this.#free.push(reader);
    this.#serve();
  }

  async close(): Promise<void> {
    this.#isClosed = true;
    for (const { loan } of this.#waiting) loan.reject(closing());
    this.#waiting.clear();
    await Promise.all(Array.from(this.#readers, (reader) => reader.end(closing())));
  }

  /** Serves the reads that can be served, and sees to it that there will be readers for the rest. */
  readonly #serve = (): void => {
    for (let turn = this.#nextTurn(); turn; turn = this.#nextTurn()) {
      try {
        const reader = this.#nextFree();
        if (!reader) break;
        const loan = new Loan(turn, reader);
        this.#loans.set(reader, loan);
        loan.signal.addEventListener('abort', this.#serve, { once: true });
        turn.loan.resolve(loan);
      } catch (error) {
        turn.loan.reject(error);
      }
      this.#waiting.delete(turn);
    }
    this.#endAbandoned();
  };

  /** The first read that waits for nothing but a reader. */
  #nextTurn(): Turn | undefined {
    return [...this.#waiting].find((turn) => this.#mayRun(turn));
  }

  #mayRun({ isLong }: Turn): boolean {
    if (!isLong) return true;
    const long = Array.from(this.#loans.values()).filter((loan) => loan.isLong);
    return long.length < this.#mostLong;
  }

  /**
   * The free reader used last, whose pages are most likely still in memory, or a new one. Null when
   * all are busy. Throws when a new one cannot be started.
   */
  #nextFree(): Reader | null {
    for (let reader = this.#free.pop(); reader; reader = this.#free.pop()) {
      if (!reader.hasEnded) return reader;
      this.#retire(reader);
    }
    if (this.#readers.size >= this.#size) return null;
    const reader = this.#start();
    this.#readers.add(reader);
    return reader;
  }

  /** Ends readers at work for callers who have left, one for each read that can have its place. */
  #endAbandoned(): void {
    const ending = Array.from(this.#readers).filter(({ hasEnded }) => hasEnded);
    const unserved = [...this.#waiting].slice(ending.length);
    for (const { isAbandoned, isLong, reader } of this.#loans.values()) {
      if (!isAbandoned) continue;
      // The end of a short read is of no use to a long one that waits for another long one to end.
      const next = unserved.findIndex((turn) => isLong || this.#mayRun(turn));
      if (next < 0) continue;
      unserved.splice(next, 1);
      this.#retire(reader);
    }
  }

  /** Ends a reader, if it has not ended by itself, and leaves its place to a new one when it is gone. */
  #retire(reader: Reader): void {
    reader.end(requestCancelled('Nobody waits for this read any more.')).then(() => {
      this.#loans.delete(reader);
      this.#readers.delete(reader);
      this.#serve();
    });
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
  request: Extract<ReadRequest, { kind: 'rows' }>,
  signal: AbortSignal,
): AsyncGenerator<Row[], void, undefined> {
  const loan = await queue.take(request.op, signal);
  let asked = loan.ask(request) as Promise<Row[] | null>;
  let freed: Promise<void> | null = null;
  const free = () => {
    freed ??= stopReading(loan, asked).finally(() => queue.giveBack(loan));
    return freed;
  };
  signal.addEventListener('abort', free, { once: true });
  try {
    for (;;) {
      const rows = await untilAborted(asked, signal);
      if (!rows) return;
      yield rows;
      signal.throwIfAborted();
      asked = loan.ask({ kind: 'next' }) as Promise<Row[] | null>;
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
async function stopReading(loan: Loan, asked: Promise<unknown>): Promise<void> {
  const [last] = await Promise.allSettled([asked]);
  if (last.status === 'fulfilled' && last.value !== null) {
    await Promise.allSettled([loan.ask({ kind: 'stop' })]);
  }
}
