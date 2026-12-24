/**
 * @fileoverview Stands in for the processes that build datasets. A test says step by step what a build
 * does. It holds the real lock and writes to the real files what the build job writes there.
 * @module tests/helpers/fake-builds
 */

import { acquireBuildLock, type BuildLock } from '@/services/mirror/build-lock.js';
import type { BuildExit, BuildRunner } from '@/services/mirror/build-runner.js';
import type { MirrorPaths } from '@/services/mirror/paths.js';
import { type StateStore, withStateStore } from '@/services/mirror/state-store.js';
import type { BuildStep, DatasetId } from '@/services/mirror/types.js';
import { putCopy } from './mirror.js';

/** A build under way. It ends with `exit()`, or when its runner is stopped. */
export class FakeBuild {
  readonly dataset: DatasetId;
  readonly #ended = Promise.withResolvers<BuildExit>();
  readonly ended = this.#ended.promise;
  readonly #lock: BuildLock;
  readonly #paths: MirrorPaths;

  constructor(dataset: DatasetId, paths: MirrorPaths, lock: BuildLock) {
    this.dataset = dataset;
    this.#paths = paths;
    this.#lock = lock;
  }

  #write(change: (state: StateStore) => void): Promise<void> {
    return withStateStore(this.#paths.state, change);
  }

  /** Writes that the build is at a step. */
  at(step: BuildStep): Promise<void> {
    return this.#write((state) => state.setStep(this.dataset, step));
  }

  /** Commits a copy of the dataset. */
  load(rows = 1): Promise<void> {
    return putCopy(this.#paths, this.dataset, { rows });
  }

  /** Marks the dataset as done, which is the last thing that a build writes. */
  finish(): Promise<void> {
    return this.#write((state) => state.finish(this.dataset));
  }

  /** Records a failure at the step `check`, which is the last thing that a failed build writes. */
  recordFailure(): Promise<void> {
    return this.#write((state) =>
      state.recordFailure(this.dataset, 'check', 'source_unreachable', 'It is down.'),
    );
  }

  /** Ends the process, which frees the lock. */
  exit(how: BuildExit): void {
    this.#lock.release();
    this.#ended.resolve(how);
  }

  /** Does all that a build does which loads its dataset. */
  async succeed(rows?: number): Promise<void> {
    await this.at('check');
    await this.at('load');
    await this.load(rows);
    await this.finish();
    this.exit('finished');
  }

  /** Does all that a build does whose source is down. */
  async fail(): Promise<void> {
    await this.at('check');
    await this.recordFailure();
    this.exit('failed');
  }
}

/** A runner whose builds do what the test has them do. */
export class FakeRunner implements BuildRunner {
  readonly #arrived: FakeBuild[] = [];
  readonly #paths: MirrorPaths;
  #isStopped = false;
  #running: FakeBuild | undefined;
  #waiting: PromiseWithResolvers<FakeBuild> | undefined;
  /** Datasets of the builds that got the lock, in the order they started. */
  readonly started: DatasetId[] = [];

  constructor(paths: MirrorPaths) {
    this.#paths = paths;
  }

  async run(dataset: DatasetId): Promise<BuildExit> {
    if (this.#running) throw new Error('A build is already running.');
    const lock = await acquireBuildLock(this.#paths.buildLock);
    if (!lock) return 'lock_busy';
    if (this.#isStopped) {
      lock.release();
      return 'failed';
    }
    const build = new FakeBuild(dataset, this.#paths, lock);
    this.#running = build;
    this.started.push(dataset);
    if (this.#waiting) this.#waiting.resolve(build);
    else this.#arrived.push(build);
    this.#waiting = undefined;
    const exit = await build.ended;
    this.#running = undefined;
    return exit;
  }

  async stop(): Promise<void> {
    this.#isStopped = true;
    this.#running?.exit('failed');
  }

  /** The next build that the test has not seen yet, once it has started. */
  async next(): Promise<FakeBuild> {
    const build = this.#arrived.shift();
    if (build) return build;
    this.#waiting = Promise.withResolvers();
    return this.#waiting.promise;
  }
}

/** Waits for something that happens by itself and takes no fake time, such as a write to a file. */
export async function until(isSo: () => boolean | Promise<boolean>): Promise<void> {
  while (!(await isSo())) await new Promise((resolve) => setImmediate(resolve));
}
