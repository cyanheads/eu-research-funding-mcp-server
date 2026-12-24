/**
 * @fileoverview Turns an error into the cause that `state.sqlite` keeps and callers read. The text
 * holds no path: messages of the file system name files, so only their code is passed on.
 * @module services/mirror/build-failure
 */

import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import type { BuildFailure } from './types.js';

/** Codes of a full disk, from the file system and from SQLite. */
const DISK_FULL_CODES = ['ENOSPC', 'EDQUOT', 'SQLITE_FULL'];

/** Codes of a file that SQLite cannot make sense of. */
const DAMAGED_CODES = ['SQLITE_CORRUPT', 'SQLITE_NOTADB'];

/** What to do about a data file that is damaged. The startup log names the directory. */
export const DAMAGED_COPY =
  'The local copy is damaged. Stop the server and delete its mirror directory, and it loads everything again.';

/** Codes of a driver whose native part does not load on this machine. */
const DRIVER_CODES = ['ERR_DLOPEN_FAILED', 'MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND'];

/**
 * Code that a driver or the system gave an error, such as `SQLITE_BUSY` or `EACCES`. Looks through
 * the causes, since `openSqliteHandle` and `fetch` wrap the error that has it.
 */
export function errorCode(error: unknown): string | null {
  if (!(error instanceof Error)) return null;
  if ('code' in error && typeof error.code === 'string') return error.code;
  return errorCode(error.cause);
}

/** Whether SQLite found a file locked by another connection, by the plain code or an extended one. */
export function isBusy(error: unknown): boolean {
  return errorCode(error)?.startsWith('SQLITE_BUSY') ?? false;
}

/** Whether SQLite found a file damaged. Its extended codes start with the plain one. */
export function isDamaged(error: unknown): boolean {
  const code = errorCode(error);
  return code !== null && DAMAGED_CODES.some((damaged) => code.startsWith(damaged));
}

/** Cause of a failed build, or of a mirror directory that cannot be used. */
export function describeFailure(error: unknown): Pick<BuildFailure, 'code' | 'message'> {
  if (error instanceof McpError) {
    const { data, message } = error;
    if (typeof data?.reason === 'string') return { code: data.reason, message };
    // How `openSqliteHandle` says that there is no driver, and what to install.
    if (error.code === JsonRpcErrorCode.ConfigurationError) return { code: 'no_driver', message };
  }
  const code = errorCode(error);
  if (code !== null) {
    if (DISK_FULL_CODES.includes(code)) {
      return { code: 'disk_full', message: 'The disk that holds the local copy is full.' };
    }
    if (DRIVER_CODES.includes(code)) {
      return { code: 'no_driver', message: `The SQLite driver could not be loaded (${code}).` };
    }
    if (isDamaged(error)) return { code: 'damaged_copy', message: DAMAGED_COPY };
    if (code.startsWith('SQLITE_')) {
      const message = `SQLite could not read or write the local copy (${code}).`;
      return { code: 'database_error', message };
    }
    // The system's own codes, such as EACCES. Those of the runtime have an underscore.
    if (/^E[A-Z0-9]+$/.test(code)) {
      return { code: 'storage_error', message: `The mirror directory cannot be used (${code}).` };
    }
  }
  return { code: 'unexpected_error', message: 'An unexpected error, which the server log shows.' };
}
