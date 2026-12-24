/**
 * @fileoverview Stands in for `Worker` of `node:worker_threads`: a thread that says and does what the
 * test has it do.
 *
 * ```ts
 * vi.mock('node:worker_threads', async () => ({
 *   Worker: (await import('../../helpers/fake-worker.js')).FakeWorker,
 * }));
 * ```
 * @module tests/helpers/fake-worker
 */

import { EventEmitter } from 'node:events';
import type { WorkerOptions } from 'node:worker_threads';

export class FakeWorker extends EventEmitter {
  /** The thread that was started last. */
  static last: FakeWorker;

  readonly file: string;
  /** Whether the process waits for the thread before it ends. */
  isReferenced = true;
  /** Whether it was told to end. It ends when the test calls {@link exit}. */
  isTerminated = false;
  readonly options: WorkerOptions;
  /** What was posted to it. */
  readonly received: unknown[] = [];

  constructor(file: string | URL, options: WorkerOptions) {
    super();
    this.file = String(file);
    this.options = { ...options, workerData: structuredClone(options.workerData) };
    FakeWorker.last = this;
  }

  exit(): void {
    this.emit('exit', 1);
  }

  postMessage(message: unknown): void {
    this.received.push(structuredClone(message));
  }

  ref(): void {
    this.isReferenced = true;
  }

  /** Posts a message from the thread. */
  say(message: unknown): void {
    this.emit('message', structuredClone(message));
  }

  async terminate(): Promise<number> {
    this.isTerminated = true;
    return new Promise((resolve) => this.once('exit', resolve));
  }

  unref(): void {
    this.isReferenced = false;
  }
}
