/**
 * @fileoverview Tests for the cause of a failed build, which callers read and `state.sqlite` keeps.
 * @module tests/services/mirror/build-failure.test
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import path from 'node:path';
import {
  configurationError,
  databaseError,
  notFound,
  serializationError,
} from '@cyanheads/mcp-ts-core/errors';
import { openSqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { describe, expect, it } from 'vitest';
import { describeFailure, errorCode, isDamaged } from '@/services/mirror/build-failure.js';
import { tempMirror, withFile } from '../../helpers/mirror.js';

/** The error that something throws or rejects with. */
async function thrownBy(run: () => unknown): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error('Nothing was thrown.');
}

const withCode = (code: string) =>
  Object.assign(new Error(`${code}: /Users/jo/mirror/v1/cordis.sqlite`), { code });

const DISK_FULL = { code: 'disk_full', message: 'The disk that holds the local copy is full.' };
const DAMAGED = {
  code: 'damaged_copy',
  message:
    'The local copy is damaged. Stop the server and delete its mirror directory, and it loads everything again.',
};

describe('describeFailure', () => {
  it('keeps the reason and the message of an error that has both', () => {
    const error = serializationError('The archive has no project.csv.', {
      reason: 'unexpected_format',
    });
    expect(describeFailure(error)).toEqual({
      code: 'unexpected_format',
      message: 'The archive has no project.csv.',
    });
  });

  it('knows a full disk from the file system and from SQLite', async () => {
    expect(describeFailure(withCode('ENOSPC'))).toEqual(DISK_FULL);
    expect(describeFailure(withCode('EDQUOT'))).toEqual(DISK_FULL);
    const full = await thrownBy(() =>
      withFile(tempMirror().cordis, (db) => {
        db.exec('CREATE TABLE filler (content BLOB)');
        db.prepare('PRAGMA max_page_count = 3').get();
        db.exec('INSERT INTO filler VALUES (zeroblob(1000000))');
      }),
    );
    expect(describeFailure(full)).toEqual(DISK_FULL);
  });

  it('says what to do about a damaged file, found on opening it or later', async () => {
    const { cordis, version } = tempMirror();
    mkdirSync(version, { recursive: true });
    writeFileSync(cordis, 'This was a database once. '.repeat(400));
    const onOpen = await thrownBy(() => openSqliteHandle(cordis));
    expect(isDamaged(onOpen)).toBe(true);
    expect(describeFailure(onOpen)).toEqual(DAMAGED);

    expect(describeFailure(withCode('SQLITE_CORRUPT_INDEX'))).toEqual(DAMAGED);
    expect(isDamaged(withCode('SQLITE_BUSY'))).toBe(false);
  });

  it('knows a driver that is not installed or does not load', () => {
    const missing = configurationError('The SQLite mirror store needs "better-sqlite3".');
    expect(describeFailure(missing)).toEqual({
      code: 'no_driver',
      message: 'The SQLite mirror store needs "better-sqlite3".',
    });
    const unloadable = databaseError('Failed to open mirror store "cordis.sqlite".', undefined, {
      cause: withCode('ERR_DLOPEN_FAILED'),
    });
    expect(describeFailure(unloadable)).toEqual({
      code: 'no_driver',
      message: 'The SQLite driver could not be loaded (ERR_DLOPEN_FAILED).',
    });
  });

  it('gives only the code of other errors of SQLite and of the system', async () => {
    const { cordis, root } = tempMirror();
    const noTable = await thrownBy(() => withFile(cordis, (db) => db.exec('SELECT * FROM loaded')));
    expect(describeFailure(noTable)).toEqual({
      code: 'database_error',
      message: 'SQLite could not read or write the local copy (SQLITE_ERROR).',
    });
    const noFile = await thrownBy(() => open(path.join(root, 'missing', 'file.zip'), 'r'));
    expect(describeFailure(noFile)).toEqual({
      code: 'storage_error',
      message: 'The mirror directory cannot be used (ENOENT).',
    });
  });

  it.each<[string, unknown]>([
    ['a plain error', new Error('No such column in /Users/jo/mirror')],
    ['an error of the runtime', withCode('ERR_INVALID_ARG_TYPE')],
    ['an McpError without a reason', notFound('Nothing in /Users/jo/mirror')],
    ['something that is no error', 'ENOSPC'],
  ])('leaves %s to the log', (_, error) => {
    expect(describeFailure(error)).toEqual({
      code: 'unexpected_error',
      message: 'An unexpected error, which the server log shows.',
    });
  });
});

describe('errorCode', () => {
  it('looks through the causes, and past the number that an McpError has as its code', () => {
    const wrapped = databaseError('Failed.', undefined, {
      cause: new Error('Outer', { cause: withCode('SQLITE_BUSY') }),
    });
    expect(errorCode(wrapped)).toBe('SQLITE_BUSY');
    expect(errorCode(new Error('Nothing', { cause: 'text' }))).toBeNull();
    expect(errorCode(null)).toBeNull();
  });
});
