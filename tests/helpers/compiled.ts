/**
 * @fileoverview Files of the compiled server, for tests of what only exists once it is compiled: the
 * entry files of its processes and threads.
 * @module tests/helpers/compiled
 */

import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/**
 * Throws when a source file has no compiled one or is newer than it, since a test would then prove
 * something about code that is no longer there.
 */
function assertUpToDate(): void {
  const sources = readdirSync(path.join(ROOT, 'src'), { recursive: true, encoding: 'utf8' });
  for (const source of sources.filter((name) => name.endsWith('.ts'))) {
    const output = path.join(ROOT, 'dist', source.replace(/\.ts$/, '.js'));
    const isThere = existsSync(output);
    if (isThere && statSync(output).mtimeMs >= statSync(path.join(ROOT, 'src', source)).mtimeMs) {
      continue;
    }
    const state = isThere ? 'is older than its source' : 'is missing';
    throw new Error(
      `These tests run the compiled server, and ${path.relative(ROOT, output)} ${state}. Run \`bun run rebuild\` first.`,
    );
  }
}

/** Absolute path of a compiled file, given by its place in `dist/`. */
export function compiled(file: string): string {
  assertUpToDate();
  return path.join(ROOT, 'dist', file);
}
