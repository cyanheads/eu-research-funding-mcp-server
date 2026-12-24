/**
 * @fileoverview Tests for how the server starts a build job, hears from it, and ends it, with the
 * process and the thread replaced.
 * @module tests/services/mirror/build-runner.test
 */

import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { type BuildRunner, createBuildRunner } from '@/services/mirror/build-runner.js';
import { delayBegun, FAKED } from '../../helpers/fake-delay.js';
import { FakeWorker } from '../../helpers/fake-worker.js';
import { type RecordedLog, recordedLog } from '../../helpers/mirror.js';

vi.mock('node:timers/promises', () => import('../../helpers/fake-delay.js'));
vi.mock('node:child_process', () => ({ spawn: vi.fn() }));
vi.mock('node:worker_threads', async () => ({
  Worker: (await import('../../helpers/fake-worker.js')).FakeWorker,
}));

/** A process that does what the test has it do. */
class FakeChild extends EventEmitter {
  readonly pid: number | undefined;
  readonly signals: string[] = [];
  readonly stderr = new PassThrough();
  readonly stdin = new PassThrough();

  constructor(pid: number | undefined = 4711) {
    super();
    this.pid = pid;
    vi.mocked(spawn).mockReturnValueOnce(this as never);
  }

  kill(signal: string): boolean {
    this.signals.push(signal);
    return true;
  }

  /** Writes to stderr and ends, as the system reports it: the streams first, then `close`. */
  async close(code: number | null, signal: string | null = null, output = ''): Promise<void> {
    this.stderr.end(output);
    await new Promise((resolve) => this.stderr.once('end', resolve));
    this.emit('close', code, signal);
  }
}

let log: RecordedLog;
let runner: BuildRunner;

beforeEach(() => {
  vi.useFakeTimers({ toFake: [...FAKED] });
  log = recordedLog();
  runner = createBuildRunner({ log });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.mocked(spawn).mockReset();
});

describe('a job process', () => {
  it('runs the job file of this build with the options of this process, and without the OpenAIRE credentials', async () => {
    vi.stubEnv('EURESEARCH_MIRROR_DIR', '/srv/mirror');
    vi.stubEnv('OPENAIRE_CLIENT_ID', 'client-value');
    vi.stubEnv('OPENAIRE_CLIENT_SECRET', 'secret-value');
    const child = new FakeChild();
    const exit = runner.run('projects:HORIZON');
    const [command, args, options] = vi.mocked(spawn).mock.calls[0] ?? [];
    expect(command).toBe(process.execPath);
    expect(args?.slice(0, -2)).toEqual(process.execArgv);
    expect(args?.at(-2)).toMatch(/[\\/]jobs[\\/]build-dataset\.[jt]s$/);
    expect(args?.at(-1)).toBe('projects:HORIZON');
    expect(options).toMatchObject({ stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
    // Blank and not absent, since a job fills in what is absent from `.env`.
    expect(options?.env).toEqual({
      ...process.env,
      EURESEARCH_MIRROR_DIR: '/srv/mirror',
      OPENAIRE_CLIENT_ID: '',
      OPENAIRE_CLIENT_SECRET: '',
    });
    await child.close(0);
    expect(await exit).toBe('finished');
    expect(log.records).toEqual([]);
  });

  it.each([
    [0, null, 'finished', []],
    [1, null, 'failed', []],
    [75, null, 'lock_busy', []],
    [134, null, 'failed', [{ dataset: 'calls', code: 134, signal: null }]],
    [null, 'SIGKILL', 'failed', [{ dataset: 'calls', code: null, signal: 'SIGKILL' }]],
  ])('that ends with code %s and signal %s is %s', async (code, signal, exit, warnings) => {
    const child = new FakeChild();
    const run = runner.run('calls');
    await child.close(code, signal);
    expect(await run).toBe(exit);
    expect(log.records).toEqual(
      warnings.map((data) => ({
        level: 'warning',
        message: 'The build job ended without a result.',
        data,
      })),
    );
  });

  it('is heard line by line, its own records at their level and anything else as a warning', async () => {
    const child = new FakeChild();
    const run = runner.run('calls');
    const record = { level: 'info', message: 'Loaded a dataset.', data: { rows: 2 } };
    const text = `${JSON.stringify(record)}\n${JSON.stringify({ level: 'error', message: 'No.' })}\n`;
    child.stderr.write(text.slice(0, 20));
    child.stderr.write(text.slice(20));
    await child.close(1, null, 'panic: out of memory\n\n{"level":"loud","message":"Hm."}\n{"cut');
    await run;
    expect(log.records).toEqual([
      record,
      { level: 'error', message: 'No.' },
      ...['panic: out of memory', '{"level":"loud","message":"Hm."}', '{"cut'].map((line) => ({
        level: 'warning',
        message: 'The build job wrote to stderr.',
        data: { line },
      })),
    ]);
  });

  it('that cannot be started has failed', async () => {
    const child = new FakeChild(undefined);
    // `undefined` stands for the default in the constructor, so it is taken away here.
    Object.defineProperty(child, 'pid', { value: undefined });
    const run = runner.run('calls');
    child.emit('error', new Error('spawn EAGAIN'));
    expect(await run).toBe('failed');
    expect(log.records).toEqual([
      {
        level: 'error',
        message: 'The build job could not be started.',
        data: { dataset: 'calls', problem: 'spawn EAGAIN' },
      },
    ]);
  });

  it('is the only one at a time', async () => {
    const first = new FakeChild();
    const run = runner.run('calls');
    expect(() => runner.run('call_details')).toThrow('already running');
    await first.close(0);
    await run;
    const second = new FakeChild();
    const next = runner.run('call_details');
    await second.close(0);
    expect(await next).toBe('finished');
  });
});

describe('a job that gives no sign of life', () => {
  const MINUTE = 60_000;
  const sign = `${JSON.stringify({ alive: true })}\n`;

  /** Writes to stderr and waits until the runner has read it. */
  async function write(child: FakeChild, text: string): Promise<void> {
    child.stderr.write(text);
    await new Promise((resolve) => setImmediate(resolve));
  }

  it('for 30 minutes is asked to end, then ended by force, and is overdue', async () => {
    const child = new FakeChild();
    const run = runner.run('projects:HORIZON');
    await vi.advanceTimersByTimeAsync(29 * MINUTE);
    await write(child, sign);
    await vi.advanceTimersByTimeAsync(29 * MINUTE);
    expect(child.stdin.writableEnded).toBe(false);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(child.stdin.writableEnded).toBe(true);
    expect(child.signals).toEqual([]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(child.signals).toEqual(['SIGTERM']);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(child.signals).toEqual(['SIGTERM', 'SIGKILL']);
    await child.close(null, 'SIGKILL');
    expect(await run).toBe('overdue');
    expect(vi.getTimerCount()).toBe(0);
    expect(log.records).toEqual([
      {
        level: 'warning',
        message: 'A build job is being ended after 30 minutes without a sign of life.',
        data: { dataset: 'projects:HORIZON' },
      },
    ]);
  });

  it('goes on for hours while it gives one now and then, which the log leaves out', async () => {
    const child = new FakeChild();
    const run = runner.run('projects:HORIZON');
    for (let hour = 0; hour < 5; hour++) {
      await vi.advanceTimersByTimeAsync(29 * MINUTE);
      await write(child, sign);
    }
    expect(child.stdin.writableEnded).toBe(false);
    await child.close(0);
    expect(await run).toBe('finished');
    expect(log.records).toEqual([]);
  });

  it('is not overdue when it finished in the end', async () => {
    const child = new FakeChild();
    const run = runner.run('calls');
    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    await child.close(0);
    expect(await run).toBe('finished');
  });

  it('is ended once when the server stops meanwhile', async () => {
    const child = new FakeChild();
    const run = runner.run('calls');
    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    const stopped = runner.stop();
    await vi.advanceTimersByTimeAsync(6_000);
    expect(child.signals).toEqual(['SIGTERM', 'SIGKILL']);
    await child.close(null, 'SIGKILL');
    await stopped;
    await run;
  });
});

describe('stop', () => {
  it('has nothing to do when no job runs', async () => {
    await runner.stop();
    const child = new FakeChild();
    const run = runner.run('calls');
    await child.close(0);
    await run;
    await runner.stop();
    expect(child.stdin.writableEnded).toBe(false);
  });

  it('closes the input of the job and waits for its end, which is not odd then', async () => {
    const child = new FakeChild();
    const run = runner.run('calls');
    let isStopped = false;
    const stopped = runner.stop().then(() => {
      isStopped = true;
    });
    await delayBegun();
    expect(child.stdin.writableEnded).toBe(true);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(isStopped).toBe(false);
    expect(child.signals).toEqual([]);
    await child.close(null, 'SIGTERM');
    await stopped;
    expect(await run).toBe('failed');
    expect(log.records).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ends a job by force after 5 seconds, kills it a second later, and still waits for its end', async () => {
    const child = new FakeChild();
    const run = runner.run('calls');
    let isStopped = false;
    const stopped = runner.stop().then(() => {
      isStopped = true;
    });
    await delayBegun();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(child.signals).toEqual(['SIGTERM']);
    await vi.advanceTimersByTimeAsync(999);
    expect(child.signals).toEqual(['SIGTERM']);
    await vi.advanceTimersByTimeAsync(1);
    expect(child.signals).toEqual(['SIGTERM', 'SIGKILL']);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(isStopped).toBe(false);
    await child.close(null, 'SIGKILL');
    await stopped;
    expect(await run).toBe('failed');
  });
});

describe('a job inside an Electron app', () => {
  beforeEach(() => {
    const { versions } = process;
    Object.defineProperty(process, 'versions', { value: { ...versions, electron: '39.0.0' } });
    onTestFinished(() => {
      Object.defineProperty(process, 'versions', { value: versions });
    });
  });

  it('runs in a thread, since the program of this process is the app', async () => {
    vi.stubEnv('OPENAIRE_CLIENT_ID', 'client-value');
    vi.stubEnv('OPENAIRE_CLIENT_SECRET', 'secret-value');
    const run = runner.run('calls');
    expect(spawn).not.toHaveBeenCalled();
    const thread = FakeWorker.last;
    const { file, options } = thread;
    expect(file).toMatch(/[\\/]jobs[\\/]build-dataset\.[jt]s$/);
    expect(options.workerData).toEqual({ job: 'build-dataset', dataset: 'calls' });
    expect(options.env).toMatchObject({ OPENAIRE_CLIENT_ID: '', OPENAIRE_CLIENT_SECRET: '' });

    const record = { level: 'info', message: 'Loaded a dataset.', data: { rows: 2 } };
    thread.say({ log: record });
    thread.say({ exit: 'finished' });
    expect(thread.isTerminated).toBe(true);
    let isOver = false;
    run.then(() => {
      isOver = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(isOver).toBe(false);
    thread.exit();
    expect(await run).toBe('finished');
    expect(log.records).toEqual([record]);
  });

  it('that crashes has failed', async () => {
    const run = runner.run('calls');
    const thread = FakeWorker.last;
    thread.emit('error', new RangeError('Out of memory.'));
    thread.exit();
    expect(await run).toBe('failed');
    expect(log.records).toEqual([
      {
        level: 'error',
        message: 'The build job stopped on an error.',
        data: { dataset: 'calls', problem: 'RangeError: Out of memory.' },
      },
    ]);
  });

  it('is overdue after 30 minutes without a sign of life', async () => {
    const run = runner.run('calls');
    const thread = FakeWorker.last;
    await vi.advanceTimersByTimeAsync(29 * 60_000);
    thread.say({ alive: true });
    await vi.advanceTimersByTimeAsync(29 * 60_000);
    expect(thread.received).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(thread.received).toEqual(['stop']);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(thread.isTerminated).toBe(true);
    thread.exit();
    expect(await run).toBe('overdue');
  });

  it('is asked to stop, and ended by force after 5 seconds', async () => {
    const run = runner.run('calls');
    const thread = FakeWorker.last;
    const stopped = runner.stop();
    await delayBegun();
    expect(thread.received).toEqual(['stop']);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(thread.isTerminated).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(thread.isTerminated).toBe(true);
    thread.exit();
    await stopped;
    expect(await run).toBe('failed');
  });
});
