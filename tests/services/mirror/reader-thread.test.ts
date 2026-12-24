/**
 * @fileoverview Tests for a reader in a worker thread, with the thread itself replaced: its deadline,
 * its end by a crash, and when it keeps the process alive.
 * @module tests/services/mirror/reader-thread.test
 */

import { JsonRpcErrorCode, notFound, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { packError, type ReadRequest } from '@/services/mirror/read-protocol.js';
import { type Reader, startReaderThread } from '@/services/mirror/reader-thread.js';
import { allText } from '../../helpers/captured-text.js';
import { FakeWorker } from '../../helpers/fake-worker.js';
import { tempMirror } from '../../helpers/mirror.js';

vi.mock('node:worker_threads', async () => ({
  Worker: (await import('../../helpers/fake-worker.js')).FakeWorker,
}));

const REQUEST: ReadRequest = { kind: 'read', op: 'cordis.loaded', args: {} };
const STOPPED = {
  code: JsonRpcErrorCode.InternalError,
  message: 'The reader of the local copy stopped before it had an answer.',
};

const paths = { calls: '/mirror/v1/calls.sqlite', cordis: '/mirror/v1/cordis.sqlite' };
let reader: Reader;
let worker: FakeWorker;

beforeEach(() => {
  vi.useFakeTimers();
  reader = startReaderThread(paths);
  worker = FakeWorker.last;
});

afterEach(() => {
  vi.useRealTimers();
});

/** The error of a request, which may come later. */
const failureOf = (reply: Promise<unknown>): Promise<unknown> =>
  reply.then(
    () => new Error('Expected a rejection.'),
    (error: unknown) => error,
  );

describe('a request', () => {
  it('goes to a thread that knows the two data files and nothing else of the directory', async () => {
    const { calls, cordis, ...others } = tempMirror();
    startReaderThread({ calls, cordis, ...others });
    expect(FakeWorker.last.options.workerData).toEqual({ readerPaths: { calls, cordis } });
    expect(worker.file).toMatch(/\/services\/mirror\/read-worker\.js$/);
  });

  it('resolves with the value of its reply, or rejects with its error', async () => {
    const value = reader.ask(REQUEST);
    expect(worker.received).toEqual([REQUEST]);
    worker.say('ready');
    worker.say({ value: { datasets: [], revision: 3 } });
    expect(await value).toEqual({ datasets: [], revision: 3 });

    const failure = failureOf(reader.ask({ kind: 'next' }));
    worker.say({ error: packError(notFound('No such call.', { reason: 'no_match' })) });
    expect(await failure).toMatchObject({
      code: JsonRpcErrorCode.NotFound,
      message: 'No such call.',
      data: { reason: 'no_match' },
    });
    expect(reader.hasEnded).toBe(false);
  });

  it('keeps the process alive until its reply, and an idle reader does not', async () => {
    expect(worker.isReferenced).toBe(false);
    const reply = reader.ask(REQUEST);
    expect(worker.isReferenced).toBe(true);
    worker.say({ value: 1 });
    await reply;
    expect(worker.isReferenced).toBe(false);
  });

  it('that cannot be sent rejects, and leaves the reader as it was', async () => {
    const odd = { kind: 'read', op: 'cordis.loaded', args: { projects: () => {} } };
    expect(await failureOf(reader.ask(odd as never))).toMatchObject({ name: 'DataCloneError' });
    expect(vi.getTimerCount()).toBe(0);
    expect(worker.isReferenced).toBe(false);
    const reply = reader.ask(REQUEST);
    worker.say({ value: 1 });
    expect(await reply).toBe(1);
  });
});

describe('the deadline', () => {
  it('ends a reader 30 seconds after it was asked', async () => {
    worker.say('ready');
    let isOver = false;
    const failure = failureOf(reader.ask(REQUEST)).finally(() => {
      isOver = true;
    });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(isOver).toBe(false);
    expect(worker.isTerminated).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await failure).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      message: 'Reading the local copy took longer than 30 seconds.',
    });
    expect(worker.isTerminated).toBe(true);
    expect(reader.hasEnded).toBe(true);
    expect(await failureOf(reader.ask(REQUEST))).toMatchObject({ code: JsonRpcErrorCode.Timeout });
    expect(worker.received).toHaveLength(1);
  });

  it('is counted for each request alone, and not between them', async () => {
    for (let request = 0; request < 3; request += 1) {
      const reply = reader.ask(REQUEST);
      await vi.advanceTimersByTimeAsync(29_000);
      worker.say({ value: request });
      expect(await reply).toBe(request);
      await vi.advanceTimersByTimeAsync(60_000);
    }
    expect(reader.hasEnded).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('a thread that ends by itself', () => {
  it('fails the request it was asked, and says nothing of the crash but in the cause', async () => {
    worker.say('ready');
    const failure = failureOf(reader.ask(REQUEST));
    worker.emit('error', new RangeError('Out of memory in /mirror/v1'));
    worker.exit();
    const error = (await failure) as { data: unknown; message: string };
    expect(error).toMatchObject({ ...STOPPED, cause: { name: 'RangeError' } });
    expect(allText({ data: error.data, message: error.message })).not.toContain('/mirror');
    expect(reader.hasEnded).toBe(true);
    expect(worker.isReferenced).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('fails the request also when it gives no error', async () => {
    worker.say('ready');
    const failure = failureOf(reader.ask(REQUEST));
    worker.exit();
    expect(await failure).toMatchObject(STOPPED);
  });

  it('while nobody waits is known to have ended', async () => {
    worker.say('ready');
    worker.exit();
    expect(reader.hasEnded).toBe(true);
    expect(await failureOf(reader.ask(REQUEST))).toMatchObject(STOPPED);
  });

  it('before it was ready means that this machine cannot read the copy', async () => {
    const failure = failureOf(reader.ask(REQUEST));
    worker.emit('error', new Error("Cannot find module '/app/dist/read-worker.js'"));
    expect(await failure).toMatchObject({
      code: JsonRpcErrorCode.ConfigurationError,
      data: { reason: 'mirror_unavailable' },
      message: 'The reader of the local copy cannot start on this server.',
    });
  });
});

describe('end', () => {
  it('fails the request with its reason, waits for the thread, and hears no late reply', async () => {
    worker.say('ready');
    const reason = serviceUnavailable('The server is shutting down.');
    const failure = failureOf(reader.ask(REQUEST));
    let isGone = false;
    const ended = reader.end(reason).then(() => {
      isGone = true;
    });
    // Whoever waits for the end needs the process to last until then.
    expect(worker.isReferenced).toBe(true);
    expect(await failure).toBe(reason);
    expect(worker.isTerminated).toBe(true);
    expect(isGone).toBe(false);
    worker.exit();
    await ended;
    worker.say({ value: 'late' });
    expect(await failureOf(reader.ask(REQUEST))).toBe(reason);
    expect(vi.getTimerCount()).toBe(0);
  });
});
