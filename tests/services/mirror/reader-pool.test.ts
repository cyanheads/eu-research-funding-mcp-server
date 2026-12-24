/**
 * @fileoverview Tests for how reads share the readers: their order, the reader that long ones leave to
 * the others, what happens to one that is given up, and which reader comes after one that ended.
 * @module tests/services/mirror/reader-pool.test
 */

import { internalError, JsonRpcErrorCode, type McpError } from '@cyanheads/mcp-ts-core/errors';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ReaderPool, ReadOpName, RowOpName } from '@/services/mirror/read-ops.js';
import type { ReadRequest } from '@/services/mirror/read-protocol.js';
import { poolOfReaders } from '@/services/mirror/reader-pool.js';
import type { Reader } from '@/services/mirror/reader-thread.js';

/**
 * A reader whose replies the test gives. Like a real one it takes one request at a time, and is there
 * for some time after it has ended.
 */
class FakeReader implements Reader {
  #endedBy: McpError | null = null;
  readonly #gone = Promise.withResolvers<void>();
  isGone = false;
  #owed: PromiseWithResolvers<unknown> | null = null;
  /** What it was asked: the name of a read, or the kind of any other request. */
  readonly asked: string[] = [];

  get hasEnded(): boolean {
    return this.#endedBy !== null;
  }

  async ask(request: ReadRequest): Promise<unknown> {
    if (this.#endedBy) throw this.#endedBy;
    if (this.#owed) throw new Error('This reader still owes a reply.');
    this.asked.push(request.kind === 'read' ? nameOf(request) : request.kind);
    this.#owed = Promise.withResolvers();
    return this.#owed.promise;
  }

  end(reason: McpError): Promise<void> {
    this.#endedBy ??= reason;
    this.#take()?.reject(this.#endedBy);
    return this.#gone.promise;
  }

  /** Is gone for good, after it has ended. */
  leave(): void {
    if (!this.#endedBy) throw new Error('This reader has not ended.');
    this.isGone = true;
    this.#gone.resolve();
  }

  #take(): PromiseWithResolvers<unknown> | null {
    const owed = this.#owed;
    this.#owed = null;
    return owed;
  }

  /** Replies to the request it was asked last. */
  reply(value: unknown): void {
    this.#take()?.resolve(value);
  }

  /** Fails the request it was asked last. */
  fail(error: Error): void {
    this.#take()?.reject(error);
  }
}

function nameOf({ args }: Extract<ReadRequest, { kind: 'read' }>): string {
  return 'name' in args ? String(args.name) : '';
}

let readers: FakeReader[];
/** Signal of a caller who never gives up. */
const patient = new AbortController().signal;
const reason = new Error('Not needed any more.');

beforeEach(() => {
  readers = [];
});

function poolOf(size: number): ReaderPool {
  return poolOfReaders(size, () => {
    if (readers.filter(({ isGone }) => !isGone).length >= size) {
      throw new Error('There are already as many readers as the pool has places.');
    }
    const reader = new FakeReader();
    readers.push(reader);
    return reader;
  });
}

const readAs = (pool: ReaderPool, op: ReadOpName, name: string, signal = patient) =>
  pool.read(op, { name } as never, signal) as Promise<unknown>;

const read = (pool: ReaderPool, name: string, signal = patient) =>
  readAs(pool, 'cordis.identifyProjects', name, signal);

/** A read of a kind that can take long. */
const search = (pool: ReaderPool, name: string, signal = patient) =>
  readAs(pool, 'cordis.searchProjects', name, signal);

const readRows = (pool: ReaderPool, signal = patient, op: RowOpName = 'cordis.projectRows') =>
  pool.readRows(op, { cohort: {} as never }, signal)[Symbol.asyncIterator]();

/** Lets everything happen that waits for nothing but its turn. */
const turn = () => new Promise((resolve) => setImmediate(resolve));

const asked = () => readers.map((reader) => reader.asked);

const SHUTTING_DOWN = {
  code: JsonRpcErrorCode.ServiceUnavailable,
  message: 'The server is shutting down.',
};

describe('reads', () => {
  it('go to one reader in the order they came, each after the reply to the one before', async () => {
    const pool = poolOf(1);
    expect(readers).toHaveLength(0);
    const results = ['a', 'b', 'c'].map((name) => read(pool, name));
    await turn();
    expect(asked()).toEqual([['a']]);
    for (const [index, name] of ['a', 'b', 'c'].entries()) {
      readers[0]?.reply(`answer ${name}`);
      expect(await results[index]).toBe(`answer ${name}`);
      await turn();
    }
    expect(asked()).toEqual([['a', 'b', 'c']]);
  });

  it('start a reader each until there are enough, and then wait for the first free one', async () => {
    const pool = poolOf(3);
    const results = ['a', 'b', 'c', 'd', 'e'].map((name) => read(pool, name));
    await turn();
    expect(asked()).toEqual([['a'], ['b'], ['c']]);
    readers[1]?.reply('B');
    await turn();
    readers[2]?.reply('C');
    await turn();
    expect(asked()).toEqual([['a'], ['b', 'd'], ['c', 'e']]);
    for (const reader of readers) reader.reply('done');
    expect(await Promise.all(results)).toEqual(['done', 'B', 'C', 'done', 'done']);
  });

  it('use a reader again that is free, instead of a new one', async () => {
    const pool = poolOf(3);
    for (const name of ['a', 'b']) {
      const result = read(pool, name);
      await turn();
      readers[0]?.reply(name);
      await result;
    }
    expect(asked()).toEqual([['a', 'b']]);
  });

  it('that fail reject with the error, and leave the reader to the next one', async () => {
    const pool = poolOf(1);
    const error = new Error('No such thing.');
    const first = read(pool, 'a');
    const second = read(pool, 'b');
    await turn();
    readers[0]?.fail(error);
    await expect(first).rejects.toBe(error);
    await turn();
    readers[0]?.reply('B');
    expect(await second).toBe('B');
  });
});

describe('long reads', () => {
  it('leave one reader of several to the others, and wait in their own order', async () => {
    const pool = poolOf(3);
    const long = ['A', 'B', 'C', 'D'].map((name) => search(pool, name));
    const short = ['a', 'b'].map((name) => read(pool, name));
    await turn();
    expect(asked()).toEqual([['A'], ['B'], ['a']]);
    readers[2]?.reply('done');
    await turn();
    expect(asked()).toEqual([['A'], ['B'], ['a', 'b']]);
    readers[2]?.reply('done');
    await Promise.all(short);
    await turn();
    expect(asked()).toEqual([['A'], ['B'], ['a', 'b']]);
    readers[1]?.reply('done');
    await turn();
    readers[0]?.reply('done');
    await turn();
    expect(asked()).toEqual([
      ['A', 'D'],
      ['B', 'C'],
      ['a', 'b'],
    ]);
    for (const reader of readers) reader.reply('done');
    await Promise.all(long);
  });

  it('go before others that came later, once they may run', async () => {
    const pool = poolOf(2);
    const results = [search(pool, 'A'), read(pool, 'a'), search(pool, 'B'), read(pool, 'b')];
    await turn();
    expect(asked()).toEqual([['A'], ['a']]);
    readers[0]?.reply('done');
    await turn();
    expect(asked()).toEqual([['A', 'B'], ['a']]);
    readers[1]?.reply('done');
    await turn();
    expect(asked()).toEqual([
      ['A', 'B'],
      ['a', 'b'],
    ]);
    for (const reader of readers) reader.reply('done');
    await Promise.all(results);
  });

  it('do not keep the others from using every reader', async () => {
    const pool = poolOf(3);
    const results = ['a', 'b', 'c'].map((name) => read(pool, name));
    await turn();
    expect(asked()).toEqual([['a'], ['b'], ['c']]);
    for (const reader of readers) reader.reply('done');
    await Promise.all(results);
  });

  it('have the reader of a pool of one, in turn with the others', async () => {
    const pool = poolOf(1);
    const results = [search(pool, 'A'), read(pool, 'a'), search(pool, 'B')];
    for (const _ of results) {
      await turn();
      readers[0]?.reply('done');
    }
    await Promise.all(results);
    expect(asked()).toEqual([['A', 'a', 'B']]);
  });

  it.each<ReadOpName>([
    'cordis.analyzeFunding',
    'cordis.rankOrganizations',
    'cordis.searchDocuments',
    'cordis.searchProjects',
  ])('are those of %s', async (op) => {
    const pool = poolOf(2);
    const results = [readAs(pool, op, 'A'), readAs(pool, op, 'B'), read(pool, 'a')];
    await turn();
    expect(asked()).toEqual([['A'], ['a']]);
    for (const _ of results) {
      for (const reader of readers) reader.reply('done');
      await turn();
    }
    await Promise.all(results);
  });

  it.each<RowOpName>(['cordis.participationRows', 'cordis.projectRows'])(
    'are those of %s, for as long as the caller takes the batches',
    async (op) => {
      const pool = poolOf(2);
      const rows = readRows(pool, patient, op);
      const first = rows.next();
      const next = search(pool, 'B');
      await turn();
      readers[0]?.reply([1]);
      await first;
      const short = read(pool, 'a');
      await turn();
      expect(asked()).toEqual([['rows'], ['a']]);
      readers[1]?.reply('done');
      await short;
      const end = rows.next();
      await turn();
      readers[0]?.reply(null);
      await end;
      await turn();
      expect(asked()).toEqual([['rows', 'next', 'B'], ['a']]);
      readers[0]?.reply('done');
      await next;
    },
  );

  it.each<ReadOpName>([
    'calls.get',
    'calls.loaded',
    'calls.reference',
    'calls.search',
    'cordis.documents',
    'cordis.fundedByTopic',
    'cordis.getProjects',
    'cordis.identifyProjects',
    'cordis.loaded',
    'cordis.lookupFilters',
    'cordis.lookupOrganizations',
    'cordis.organizationProfile',
    'cordis.reference',
  ])('are not those of %s', async (op) => {
    const pool = poolOf(2);
    const results = [search(pool, 'A'), search(pool, 'B'), readAs(pool, op, 'a')];
    await turn();
    expect(asked()).toEqual([['A'], ['a']]);
    for (const _ of results) {
      for (const reader of readers) reader.reply('done');
      await turn();
    }
    await Promise.all(results);
  });
});

describe('a read that is given up', () => {
  it('before it began starts no reader', async () => {
    const pool = poolOf(1);
    await expect(read(pool, 'a', AbortSignal.abort(reason))).rejects.toBe(reason);
    await expect(readRows(pool, AbortSignal.abort(reason)).next()).rejects.toBe(reason);
    expect(readers).toHaveLength(0);
  });

  it('while it waits leaves the queue at once, and the others keep their order', async () => {
    const pool = poolOf(1);
    const stop = new AbortController();
    const first = read(pool, 'a');
    const given = read(pool, 'b', stop.signal);
    const last = read(pool, 'c');
    await turn();
    stop.abort(reason);
    await expect(given).rejects.toBe(reason);
    readers[0]?.reply('A');
    await first;
    await turn();
    readers[0]?.reply('C');
    expect(await last).toBe('C');
    expect(asked()).toEqual([['a', 'c']]);
  });

  it('while it runs rejects at once, and finishes when no other read waits', async () => {
    const pool = poolOf(1);
    const stop = new AbortController();
    const given = read(pool, 'a', stop.signal);
    await turn();
    stop.abort(reason);
    await expect(given).rejects.toBe(reason);
    expect(readers[0]?.hasEnded).toBe(false);
    readers[0]?.fail(new Error('Nobody hears this.'));
    await turn();
    const next = read(pool, 'b');
    await turn();
    readers[0]?.reply('B');
    expect(await next).toBe('B');
    expect(asked()).toEqual([['a', 'b']]);
  });

  it.each<[string, boolean]>([
    ['already waits', true],
    ['comes', false],
  ])('while it runs ends the reader when another %s, which gets a new one', async (_, waits) => {
    const pool = poolOf(1);
    const stop = new AbortController();
    const given = read(pool, 'a', stop.signal);
    const early = waits ? read(pool, 'b') : null;
    await turn();
    expect(readers[0]?.hasEnded).toBe(false);
    stop.abort(reason);
    await expect(given).rejects.toBe(reason);
    const next = early ?? read(pool, 'b');
    await turn();
    expect(readers[0]?.hasEnded).toBe(true);
    // The new reader takes the place of the old one, and not one beside it.
    expect(readers).toHaveLength(1);
    readers[0]?.leave();
    await turn();
    expect(asked()).toEqual([['a'], ['b']]);
    readers[1]?.reply('B');
    expect(await next).toBe('B');
  });

  it('is one of several ends no more readers than there are reads waiting', async () => {
    const pool = poolOf(3);
    const stop = new AbortController();
    const given = ['a', 'b', 'c'].map((name) => read(pool, name, stop.signal));
    await turn();
    stop.abort(reason);
    await Promise.allSettled(given);
    const ended = () => readers.filter(({ hasEnded }) => hasEnded).length;
    expect(ended()).toBe(0);
    const first = read(pool, 'd');
    await turn();
    expect(ended()).toBe(1);
    const second = read(pool, 'e');
    await turn();
    expect(ended()).toBe(2);
    // The third is done by itself, and serves the one that has waited longest.
    readers[2]?.reply('Nobody hears this.');
    await turn();
    expect(asked()).toEqual([['a'], ['b'], ['c', 'd']]);
    for (const reader of readers.slice(0, 2)) reader.leave();
    await turn();
    expect(asked()).toEqual([['a'], ['b'], ['c', 'd'], ['e']]);
    for (const reader of readers.slice(2)) reader.reply('done');
    expect(await Promise.all([first, second])).toEqual(['done', 'done']);
  });

  it('leaves the reader of a caller who still waits alone', async () => {
    const pool = poolOf(2);
    const stop = new AbortController();
    const kept = read(pool, 'a');
    const given = read(pool, 'b', stop.signal);
    const waiting = ['c', 'd', 'e'].map((name) => read(pool, name));
    await turn();
    stop.abort(reason);
    await expect(given).rejects.toBe(reason);
    expect(readers.map(({ hasEnded }) => hasEnded)).toEqual([false, true]);
    readers[0]?.reply('A');
    expect(await kept).toBe('A');
    readers[1]?.leave();
    for (const _ of waiting) {
      await turn();
      for (const reader of readers) reader.reply('done');
    }
    expect(await Promise.all(waiting)).toEqual(['done', 'done', 'done']);
    expect(asked()).toEqual([['a', 'c', 'e'], ['b'], ['d']]);
  });

  it('and is long counts as one until its reader is gone', async () => {
    const pool = poolOf(3);
    const stop = new AbortController();
    const short = read(pool, 'a');
    await turn();
    readers[0]?.reply('done');
    await short;
    const given = search(pool, 'A', stop.signal);
    const others = [search(pool, 'B'), search(pool, 'C')];
    await turn();
    // A reader is free, and not for a third long read.
    expect(asked()).toEqual([['a', 'A'], ['B']]);
    stop.abort(reason);
    await expect(given).rejects.toBe(reason);
    await turn();
    expect(readers[0]?.hasEnded).toBe(true);
    expect(asked()).toEqual([['a', 'A'], ['B']]);
    readers[0]?.leave();
    await turn();
    expect(asked()).toEqual([['a', 'A'], ['B'], ['C']]);
    for (const reader of readers) reader.reply('done');
    await Promise.all(others);
  });

  it('and is short makes no room for a long one that waits for another long one', async () => {
    const pool = poolOf(2);
    const stop = new AbortController();
    const long = [search(pool, 'A'), search(pool, 'B')];
    const given = read(pool, 'a', stop.signal);
    await turn();
    stop.abort(reason);
    await expect(given).rejects.toBe(reason);
    await turn();
    expect(readers.map(({ hasEnded }) => hasEnded)).toEqual([false, false]);
    const short = read(pool, 'b');
    await turn();
    expect(readers.map(({ hasEnded }) => hasEnded)).toEqual([false, true]);
    readers[1]?.leave();
    await turn();
    expect(asked()).toEqual([['A'], ['a'], ['b']]);
    for (const _ of long) {
      for (const reader of readers) reader.reply('done');
      await turn();
    }
    await Promise.all([...long, short]);
  });

  it.each<[string, (stop: AbortController) => void]>([
    [
      'before its reply',
      (stop) => {
        stop.abort(reason);
        readers[0]?.reply('A');
      },
    ],
    [
      'after its reply',
      (stop) => {
        readers[0]?.reply('A');
        stop.abort(reason);
      },
    ],
  ])('just %s rejects, and the next read is served all the same', async (_, happens) => {
    const pool = poolOf(1);
    const stop = new AbortController();
    const given = read(pool, 'a', stop.signal);
    const next = read(pool, 'b');
    await turn();
    happens(stop);
    await expect(given).rejects.toBe(reason);
    if (readers[0]?.hasEnded) readers[0].leave();
    await turn();
    expect(asked().flat()).toEqual(['a', 'b']);
    readers.at(-1)?.reply('B');
    expect(await next).toBe('B');
  });
});

describe('a batch read', () => {
  it('gives the batches one by one, asks for each when the caller does, and then frees the reader', async () => {
    const pool = poolOf(1);
    const rows = readRows(pool);
    expect(readers).toHaveLength(0);
    const first = rows.next();
    const waiting = read(pool, 'after');
    await turn();
    readers[0]?.reply([1, 2]);
    expect(await first).toEqual({ done: false, value: [1, 2] });
    await turn();
    expect(asked()).toEqual([['rows']]);
    const second = rows.next();
    await turn();
    readers[0]?.reply([3]);
    expect(await second).toEqual({ done: false, value: [3] });
    const end = rows.next();
    await turn();
    readers[0]?.reply(null);
    expect(await end).toEqual({ done: true, value: undefined });
    await turn();
    expect(asked()).toEqual([['rows', 'next', 'next', 'after']]);
    readers[0]?.reply('done');
    expect(await waiting).toBe('done');
  });

  it('that the caller leaves early is stopped before the reader goes to the next read', async () => {
    const pool = poolOf(1);
    const rows = readRows(pool);
    const first = rows.next();
    const waiting = read(pool, 'after');
    await turn();
    readers[0]?.reply([1]);
    await first;
    const left = rows.return?.();
    await turn();
    expect(asked()).toEqual([['rows', 'stop']]);
    readers[0]?.reply(null);
    expect(await left).toEqual({ done: true, value: undefined });
    await turn();
    expect(asked()).toEqual([['rows', 'stop', 'after']]);
    readers[0]?.reply('done');
    expect(await waiting).toBe('done');
  });

  it('that is given up while the caller holds a batch frees the reader without the caller', async () => {
    const pool = poolOf(1);
    const stop = new AbortController();
    const rows = readRows(pool, stop.signal);
    const first = rows.next();
    const waiting = read(pool, 'after');
    await turn();
    readers[0]?.reply([1]);
    await first;
    stop.abort(reason);
    await turn();
    expect(asked()).toEqual([['rows', 'stop']]);
    readers[0]?.reply(null);
    await turn();
    readers[0]?.reply('done');
    expect(await waiting).toBe('done');
    await expect(rows.next()).rejects.toBe(reason);
    await turn();
    expect(asked()).toEqual([['rows', 'stop', 'after']]);
  });

  it.each<[string, unknown, string[]]>([
    ['a batch, which is dropped, and stopped then', [2], ['rows', 'next', 'stop', 'after']],
    ['the end, and not stopped any more', null, ['rows', 'next', 'after']],
  ])(
    'that is given up while it waits rejects at once, and is read up to %s',
    async (_, reply, all) => {
      const pool = poolOf(1);
      const stop = new AbortController();
      const rows = readRows(pool, stop.signal);
      const first = rows.next();
      await turn();
      readers[0]?.reply([1]);
      await first;
      const second = rows.next();
      await turn();
      stop.abort(reason);
      await expect(second).rejects.toBe(reason);
      expect(asked()).toEqual([['rows', 'next']]);
      readers[0]?.reply(reply);
      await turn();
      if (reply) readers[0]?.reply(null);
      await turn();
      const after = read(pool, 'after');
      await turn();
      readers[0]?.reply('done');
      expect(await after).toBe('done');
      expect(asked()).toEqual([all]);
    },
  );

  it('that is given up while it waits ends the reader when another read waits too', async () => {
    const pool = poolOf(1);
    const stop = new AbortController();
    const rows = readRows(pool, stop.signal);
    const first = rows.next();
    const waiting = read(pool, 'after');
    await turn();
    stop.abort(reason);
    await expect(first).rejects.toBe(reason);
    await turn();
    expect(readers).toHaveLength(1);
    readers[0]?.leave();
    await turn();
    expect(asked()).toEqual([['rows'], ['after']]);
    readers[1]?.reply('done');
    expect(await waiting).toBe('done');
  });

  it('that is given up and already stops is left to do so when another read comes', async () => {
    const pool = poolOf(1);
    const stop = new AbortController();
    const rows = readRows(pool, stop.signal);
    const first = rows.next();
    await turn();
    readers[0]?.reply([1]);
    await first;
    stop.abort(reason);
    await turn();
    const waiting = read(pool, 'after');
    await turn();
    expect(readers[0]?.hasEnded).toBe(false);
    readers[0]?.reply(null);
    await turn();
    readers[0]?.reply('done');
    expect(await waiting).toBe('done');
    expect(asked()).toEqual([['rows', 'stop', 'after']]);
  });

  it('that fails rejects, and is not stopped', async () => {
    const pool = poolOf(1);
    const rows = readRows(pool);
    const first = rows.next();
    const waiting = read(pool, 'after');
    await turn();
    const error = new Error('The copy was replaced.');
    readers[0]?.fail(error);
    await expect(first).rejects.toBe(error);
    await turn();
    readers[0]?.reply('done');
    expect(await waiting).toBe('done');
    expect(asked()).toEqual([['rows', 'after']]);
  });
});

describe('a reader that ends', () => {
  const crashed = internalError('It crashed.');

  it('under a read fails that read only, and once it is gone the next one gets a new reader', async () => {
    const pool = poolOf(1);
    const first = read(pool, 'a');
    const second = read(pool, 'b');
    await turn();
    readers[0]?.end(crashed);
    await expect(first).rejects.toBe(crashed);
    await turn();
    expect(asked()).toEqual([['a']]);
    readers[0]?.leave();
    await turn();
    expect(asked()).toEqual([['a'], ['b']]);
    readers[1]?.reply('B');
    expect(await second).toBe('B');
  });

  it('under a batch read lets the next read have a new one', async () => {
    const pool = poolOf(1);
    const rows = readRows(pool);
    const first = rows.next();
    const waiting = read(pool, 'after');
    await turn();
    readers[0]?.reply([1]);
    await first;
    readers[0]?.end(crashed);
    await expect(rows.next()).rejects.toBe(crashed);
    readers[0]?.leave();
    await turn();
    readers[1]?.reply('done');
    expect(await waiting).toBe('done');
  });

  it('while nobody uses it is replaced at the next read, once it is gone', async () => {
    const pool = poolOf(1);
    const first = read(pool, 'a');
    await turn();
    readers[0]?.reply('A');
    await first;
    await turn();
    readers[0]?.end(crashed);
    const second = read(pool, 'b');
    await turn();
    expect(readers).toHaveLength(1);
    readers[0]?.leave();
    await turn();
    readers[1]?.reply('B');
    expect(await second).toBe('B');
  });

  it('is counted among those that make room for the reads that wait', async () => {
    const pool = poolOf(2);
    const stop = new AbortController();
    const given = read(pool, 'a', stop.signal);
    const lost = read(pool, 'b');
    await turn();
    stop.abort(reason);
    await expect(given).rejects.toBe(reason);
    readers[1]?.end(crashed);
    await expect(lost).rejects.toBe(crashed);
    const next = read(pool, 'c');
    await turn();
    expect(readers[0]?.hasEnded).toBe(false);
    readers[1]?.leave();
    await turn();
    readers[2]?.reply('C');
    expect(await next).toBe('C');
  });

  it('is started anew for each read when it could not start before', async () => {
    const cannotStart = new Error('No threads left.');
    let attempts = 0;
    const pool = poolOfReaders(1, () => {
      attempts += 1;
      if (attempts <= 2) throw cannotStart;
      const reader = new FakeReader();
      readers.push(reader);
      return reader;
    });
    const results = ['a', 'b', 'c'].map((name) => read(pool, name));
    await expect(results[0]).rejects.toBe(cannotStart);
    await expect(results[1]).rejects.toBe(cannotStart);
    await turn();
    readers[0]?.reply('C');
    expect(await results[2]).toBe('C');
  });

  it('and has none to follow it fails the reads that waited for its place, one by one', async () => {
    const cannotStart = new Error('No threads left.');
    const pool = poolOfReaders(1, () => {
      if (readers.length > 0) throw cannotStart;
      const reader = new FakeReader();
      readers.push(reader);
      return reader;
    });
    const stop = new AbortController();
    const given = read(pool, 'a', stop.signal);
    const waiting = [read(pool, 'b'), search(pool, 'C')];
    await turn();
    stop.abort(reason);
    await expect(given).rejects.toBe(reason);
    readers[0]?.leave();
    for (const result of waiting) await expect(result).rejects.toBe(cannotStart);
  });
});

describe('close', () => {
  it('rejects the reads that wait and that run, ends every reader, and takes no more', async () => {
    const pool = poolOf(2);
    const rows = readRows(pool);
    const batch = rows.next();
    const running = read(pool, 'a');
    const waiting = read(pool, 'b');
    await turn();
    readers[0]?.reply([1]);
    await batch;
    const outcomes = Promise.allSettled([running, waiting]);
    const closed = pool.close();
    for (const outcome of await outcomes) {
      expect(outcome).toMatchObject({ status: 'rejected', reason: SHUTTING_DOWN });
    }
    expect(readers.every(({ hasEnded }) => hasEnded)).toBe(true);
    await expect(rows.next()).rejects.toMatchObject(SHUTTING_DOWN);
    await expect(read(pool, 'c')).rejects.toMatchObject(SHUTTING_DOWN);
    await expect(readRows(pool).next()).rejects.toMatchObject(SHUTTING_DOWN);
    for (const reader of readers) reader.leave();
    await closed;
    expect(readers).toHaveLength(2);
  });

  it('waits for readers that already end, and starts none in their place', async () => {
    const pool = poolOf(1);
    const stop = new AbortController();
    const given = read(pool, 'a', stop.signal);
    const waiting = read(pool, 'b');
    await turn();
    stop.abort(reason);
    await expect(given).rejects.toBe(reason);
    expect(readers[0]?.hasEnded).toBe(true);
    let isClosed = false;
    const closed = pool.close().then(() => {
      isClosed = true;
    });
    await expect(waiting).rejects.toMatchObject(SHUTTING_DOWN);
    await turn();
    expect(isClosed).toBe(false);
    readers[0]?.leave();
    await closed;
    await turn();
    expect(readers).toHaveLength(1);
  });
});
