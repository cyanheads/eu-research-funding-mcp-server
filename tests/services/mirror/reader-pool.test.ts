/**
 * @fileoverview Tests for how reads share the readers: their order, what happens to one that is given
 * up, and which reader comes after one that ended.
 * @module tests/services/mirror/reader-pool.test
 */

import { internalError, JsonRpcErrorCode, type McpError } from '@cyanheads/mcp-ts-core/errors';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ReaderPool } from '@/services/mirror/read-ops.js';
import type { ReadRequest } from '@/services/mirror/read-protocol.js';
import { poolOfReaders } from '@/services/mirror/reader-pool.js';
import type { Reader } from '@/services/mirror/reader-thread.js';

/** A reader whose replies the test gives. Like a real one it takes one request at a time. */
class FakeReader implements Reader {
  #endedBy: McpError | null = null;
  #owed: PromiseWithResolvers<unknown> | null = null;
  /** What it was asked: the first project of a read, or the kind of any other request. */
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

  async end(reason: McpError): Promise<void> {
    this.#endedBy ??= reason;
    this.#take()?.reject(this.#endedBy);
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
  return 'projects' in args && args.projects ? (args.projects[0] ?? '') : '';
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
    const reader = new FakeReader();
    readers.push(reader);
    return reader;
  });
}

const read = (pool: ReaderPool, name: string, signal = patient): Promise<unknown> =>
  pool.read('cordis.identifyProjects', { projects: [name] }, signal);

const readRows = (pool: ReaderPool, signal = patient) =>
  pool.readRows('cordis.projectRows', { cohort: {} as never }, signal)[Symbol.asyncIterator]();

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

  it('while it runs rejects at once, and the reader is free when it has replied', async () => {
    const pool = poolOf(1);
    const stop = new AbortController();
    const given = read(pool, 'a', stop.signal);
    const next = read(pool, 'b');
    await turn();
    stop.abort(reason);
    await expect(given).rejects.toBe(reason);
    await turn();
    expect(asked()).toEqual([['a']]);
    readers[0]?.fail(new Error('Nobody hears this.'));
    await turn();
    readers[0]?.reply('B');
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
      const waiting = read(pool, 'after');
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
      readers[0]?.reply('done');
      expect(await waiting).toBe('done');
      expect(asked()).toEqual([all]);
    },
  );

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

  it('under a read fails that read only, and the next one gets a new reader', async () => {
    const pool = poolOf(1);
    const first = read(pool, 'a');
    const second = read(pool, 'b');
    await turn();
    await readers[0]?.end(crashed);
    await expect(first).rejects.toBe(crashed);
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
    await readers[0]?.end(crashed);
    await expect(rows.next()).rejects.toBe(crashed);
    await turn();
    readers[1]?.reply('done');
    expect(await waiting).toBe('done');
  });

  it('while nobody uses it is replaced at the next read', async () => {
    const pool = poolOf(1);
    const first = read(pool, 'a');
    await turn();
    readers[0]?.reply('A');
    await first;
    await turn();
    await readers[0]?.end(crashed);
    const second = read(pool, 'b');
    await turn();
    readers[1]?.reply('B');
    expect(await second).toBe('B');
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
    await pool.close();
    for (const outcome of await outcomes) {
      expect(outcome).toMatchObject({ status: 'rejected', reason: SHUTTING_DOWN });
    }
    expect(readers.every(({ hasEnded }) => hasEnded)).toBe(true);
    await expect(rows.next()).rejects.toMatchObject(SHUTTING_DOWN);
    await expect(read(pool, 'c')).rejects.toMatchObject(SHUTTING_DOWN);
    await expect(readRows(pool).next()).rejects.toMatchObject(SHUTTING_DOWN);
    expect(readers).toHaveLength(2);
  });
});
