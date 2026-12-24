/**
 * @fileoverview Tests for how an error gets from a reader's thread to the caller of a read: what of it
 * stays, and what only the log may see.
 * @module tests/services/mirror/read-protocol.test
 */

import {
  databaseError,
  JsonRpcErrorCode,
  McpError,
  validationError,
} from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import { packError, resultOf, unpackError } from '@/services/mirror/read-protocol.js';
import { allText } from '../../helpers/captured-text.js';
import { tempMirror, withFile } from '../../helpers/mirror.js';

/** The error as the other thread rebuilds it. */
const across = (error: unknown): McpError => unpackError(structuredClone(packError(error)));

const withCode = (message: string, code: string) => Object.assign(new Error(message), { code });

describe('an McpError', () => {
  it('keeps its code, message, data, and literals', () => {
    const error = new McpError(
      JsonRpcErrorCode.ValidationError,
      'No programme has the code LIVE.',
      { reason: 'unknown_code', parameter: 'programme', suggestions: ['LIFE', 'EDF'] },
      { literals: ['LIVE'] },
    );
    const received = across(error);
    expect(received).toBeInstanceOf(McpError);
    expect(received).toMatchObject({
      name: 'McpError',
      code: JsonRpcErrorCode.ValidationError,
      message: 'No programme has the code LIVE.',
      data: { reason: 'unknown_code', parameter: 'programme', suggestions: ['LIFE', 'EDF'] },
      literals: ['LIVE'],
    });
    expect(received.cause).toBeUndefined();
  });

  it('has neither data nor literals when it had none', () => {
    const received = across(validationError('Not like this.'));
    expect(received.data).toBeUndefined();
    expect(received).not.toHaveProperty('literals');
  });

  it('keeps of its causes their class, their code, and where they were thrown', () => {
    const inner = withCode("near 'secret words': syntax error", 'SQLITE_ERROR');
    const outer = new TypeError('The search for secret words failed.', { cause: inner });
    const received = across(databaseError('The search failed.', undefined, { cause: outer }));
    expect(received).toMatchObject({
      message: 'The search failed.',
      cause: { message: 'TypeError', cause: { message: 'Error SQLITE_ERROR' } },
    });
    const { stack } = received.cause as Error;
    expect(stack).toMatch(/^TypeError\n\s*at /);
    expect(stack).toContain('read-protocol.test.ts:');
    expect(allText(received.cause)).not.toMatch(/secret|\/tests\/|\/Users\/|\/home\//);
  });
});

describe('any other error', () => {
  it('crosses with a message of its own, and without its own message or a path', () => {
    const received = across(new Error('No row for "secret words" in /mirror/v1/cordis.sqlite'));
    expect(received).toMatchObject({
      code: JsonRpcErrorCode.InternalError,
      message: 'The local copy could not be read.',
    });
    expect(received.data).toBeUndefined();
    expect(allText(received.cause)).not.toMatch(/secret|\/mirror/);
  });

  it('is an error of the database when SQLite raised it', async () => {
    const error = await withFile(tempMirror().cordis, (db) =>
      db.exec('SELECT * FROM nothing'),
    ).catch((thrown: unknown) => thrown);
    expect(across(error)).toMatchObject({
      code: JsonRpcErrorCode.DatabaseError,
      message: 'The local copy could not be read.',
      cause: { message: expect.stringContaining('SQLITE_ERROR') },
    });
  });

  it('says what to do when a file is damaged', () => {
    expect(across(withCode('malformed', 'SQLITE_CORRUPT_VTAB'))).toMatchObject({
      code: JsonRpcErrorCode.DatabaseError,
      message:
        'The local copy is damaged. Stop the server and delete its mirror directory, and it loads everything again.',
    });
  });

  it('may be no error at all', () => {
    expect(across('secret words')).toMatchObject({
      code: JsonRpcErrorCode.InternalError,
      message: 'The local copy could not be read.',
    });
    expect(across('secret words').cause).toBeUndefined();
  });
});

describe('resultOf', () => {
  it('gives the value of a reply, nothing included, and throws the error of one that failed', () => {
    expect(resultOf({ value: null })).toBeNull();
    expect(resultOf({ value: undefined })).toBeUndefined();
    expect(() => resultOf({ error: packError(validationError('Not like this.')) })).toThrow(
      expect.objectContaining({ message: 'Not like this.' }),
    );
  });
});
