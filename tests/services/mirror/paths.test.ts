/**
 * @fileoverview Tests for where the local copy lives.
 * @module tests/services/mirror/paths.test
 */

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  defaultMirrorDir,
  mirrorPaths,
  versionDirName,
  versionOfDirName,
} from '@/services/mirror/paths.js';

const APP = 'eu-research-funding-mcp-server';

describe('defaultMirrorDir', () => {
  it.each([
    ['darwin', '/Users/jo', {}, `/Users/jo/Library/Caches/${APP}`],
    ['linux', '/home/jo', {}, `/home/jo/.cache/${APP}`],
    ['linux', '/home/jo', { XDG_CACHE_HOME: '/var/cache/jo' }, `/var/cache/jo/${APP}`],
    ['linux', '/home/jo', { XDG_CACHE_HOME: 'relative' }, `/home/jo/.cache/${APP}`],
    ['linux', '/home/jo', { XDG_CACHE_HOME: '' }, `/home/jo/.cache/${APP}`],
    ['win32', 'C:\\Users\\jo', {}, `C:\\Users\\jo\\AppData\\Local\\${APP}\\Cache`],
    ['win32', 'C:\\Users\\jo', { LOCALAPPDATA: 'D:\\Local' }, `D:\\Local\\${APP}\\Cache`],
  ] as const)('is on %s with home %s and %j: %s', (platform, home, env, directory) => {
    expect(defaultMirrorDir({ env, home, platform })).toBe(directory);
  });
});

describe('mirrorPaths', () => {
  it('puts the files of a schema version together, and its downloads in a directory of their own', () => {
    const root = path.resolve('/srv/mirror');
    expect(mirrorPaths('/srv/mirror', 3)).toEqual({
      root,
      downloads: path.join(root, 'downloads', 'v3'),
      version: path.join(root, 'v3'),
      calls: path.join(root, 'v3', 'calls.sqlite'),
      cordis: path.join(root, 'v3', 'cordis.sqlite'),
      state: path.join(root, 'v3', 'state.sqlite'),
      buildLock: path.join(root, 'v3', 'build.lock.sqlite'),
    });
  });

  it('makes a relative directory absolute, and uses the cache directory without one', () => {
    expect(mirrorPaths('mirror').root).toBe(path.join(process.cwd(), 'mirror'));
    expect(mirrorPaths().root).toBe(defaultMirrorDir());
  });

  it('reads back the version of its own directories only', () => {
    expect(versionOfDirName(versionDirName(12))).toBe(12);
    for (const name of ['v0', 'v01', 'v', '1', 'v1.5', 'v-1', 'V1', 'downloads']) {
      expect(versionOfDirName(name)).toBeNull();
    }
  });
});
