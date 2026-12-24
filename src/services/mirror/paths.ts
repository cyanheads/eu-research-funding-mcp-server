/**
 * @fileoverview Where the local copy lives on disk.
 * @module services/mirror/paths
 */

import { homedir } from 'node:os';
import path from 'node:path';
import { MIRROR_SCHEMA_VERSION } from './schema.js';

const APP_NAME = 'eu-research-funding-mcp-server';

/** Absolute paths of everything in the mirror directory. */
export interface MirrorPaths {
  buildLock: string;
  calls: string;
  cordis: string;
  /**
   * Finished and partial downloads of the current schema version. Builds of two versions hold
   * different locks, so they can run at the same time and must not share files.
   */
  downloads: string;
  /** The mirror directory itself. */
  root: string;
  state: string;
  /** Directory of the current schema version, which holds the four SQLite files. */
  version: string;
}

/** What the default location depends on. */
export interface HostEnvironment {
  env: Readonly<Record<string, string | undefined>>;
  home: string;
  platform: NodeJS.Platform;
}

/** The user cache directory for this app: under `~/Library/Caches`, `%LOCALAPPDATA%`, or `~/.cache`. */
export function defaultMirrorDir(
  host: HostEnvironment = { env: process.env, home: homedir(), platform: process.platform },
): string {
  const { env, home, platform } = host;
  if (platform === 'darwin') return path.posix.join(home, 'Library', 'Caches', APP_NAME);
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || path.win32.join(home, 'AppData', 'Local');
    return path.win32.join(local, APP_NAME, 'Cache');
  }
  // The XDG specification has relative values ignored.
  const cache = env.XDG_CACHE_HOME;
  return path.posix.join(
    cache && path.posix.isAbsolute(cache) ? cache : path.posix.join(home, '.cache'),
    APP_NAME,
  );
}

/** Name of a schema version's directory. */
export function versionDirName(version: number): string {
  return `v${version}`;
}

/** Schema version a directory name stands for, or null when it is not one. */
export function versionOfDirName(name: string): number | null {
  const digits = /^v([1-9]\d*)$/.exec(name)?.[1];
  return digits ? Number(digits) : null;
}

/**
 * Paths under the configured directory, or under the user cache directory when none is configured.
 * Creates nothing.
 */
export function mirrorPaths(mirrorDir?: string, version = MIRROR_SCHEMA_VERSION): MirrorPaths {
  const root = path.resolve(mirrorDir ?? defaultMirrorDir());
  const versionDir = path.join(root, versionDirName(version));
  return {
    root,
    downloads: path.join(root, 'downloads', versionDirName(version)),
    version: versionDir,
    calls: path.join(versionDir, 'calls.sqlite'),
    cordis: path.join(versionDir, 'cordis.sqlite'),
    state: path.join(versionDir, 'state.sqlite'),
    buildLock: path.join(versionDir, 'build.lock.sqlite'),
  };
}
