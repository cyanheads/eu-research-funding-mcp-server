/**
 * @fileoverview Tests for the lock that lets one build run at a time.
 * @module tests/services/mirror/build-lock.test
 */

import { existsSync, mkdirSync } from 'node:fs';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { acquireBuildLock, type BuildLock, isBuildLockHeld } from '@/services/mirror/build-lock.js';
import { tempMirror } from '../../helpers/mirror.js';

let lockPath: string;

beforeEach(() => {
  lockPath = tempMirror().buildLock;
});

/** Takes the lock until the test ends. */
async function acquire(): Promise<BuildLock | null> {
  const lock = await acquireBuildLock(lockPath);
  onTestFinished(() => lock?.release());
  return lock;
}

/** Runs the garbage collector of either runtime. */
function collectGarbage(): void {
  if (process.versions.bun) {
    (globalThis as unknown as { Bun: { gc(force: boolean): void } }).Bun.gc(true);
    return;
  }
  setFlagsFromString('--expose-gc');
  (runInNewContext('gc') as () => void)();
}

describe('acquireBuildLock', () => {
  it('has one holder at a time', async () => {
    const first = await acquire();
    expect(first).not.toBeNull();
    expect(await acquire()).toBeNull();
    first?.release();
    expect(await acquire()).not.toBeNull();
  });

  it('goes to one of several that start together on a file that does not exist yet', async () => {
    const locks = await Promise.all(Array.from({ length: 5 }, acquire));
    expect(locks.filter((lock) => lock !== null)).toHaveLength(1);
  });

  it('lets a holder release it twice without taking it from the next one', async () => {
    const first = await acquire();
    first?.release();
    expect(await acquire()).not.toBeNull();
    first?.release();
    expect(await isBuildLockHeld(lockPath)).toBe(true);
  });

  it('stays taken when nothing but the lock itself refers to it and garbage is collected', async () => {
    // Taken in a function of its own, so that no variable of this one keeps the result.
    const takeAndForget = async () => (await acquireBuildLock(lockPath)) !== null;
    expect(await takeAndForget()).toBe(true);
    for (let round = 0; round < 5; round += 1) {
      collectGarbage();
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(await isBuildLockHeld(lockPath)).toBe(true);
  });

  it('rejects when its file cannot be opened, instead of taking that for a busy one', async () => {
    mkdirSync(lockPath, { recursive: true });
    await expect(acquireBuildLock(lockPath)).rejects.toThrow();
    await expect(isBuildLockHeld(lockPath)).rejects.toThrow();
  });
});

describe('isBuildLockHeld', () => {
  it('is false without a file, and creates none', async () => {
    expect(await isBuildLockHeld(lockPath)).toBe(false);
    expect(existsSync(lockPath)).toBe(false);
  });

  it('follows the holder, and leaves a free lock free', async () => {
    const lock = await acquire();
    expect(await isBuildLockHeld(lockPath)).toBe(true);
    lock?.release();
    expect(await isBuildLockHeld(lockPath)).toBe(false);
    expect(await acquire()).not.toBeNull();
  });
});
