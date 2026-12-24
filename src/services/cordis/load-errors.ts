/**
 * @fileoverview The two ways a downloaded CORDIS file fails to load. Messages name the archive entry
 * and the line, never the path of the file on disk. They can quote a value of the file, so a long one
 * is cut.
 * @module services/cordis/load-errors
 */

import { type McpError, serializationError } from '@cyanheads/mcp-ts-core/errors';

/** Longest message. A failure is stored, and every caller who needs the data reads it. */
const MAX_MESSAGE_CHARS = 300;

function shortened(message: string): string {
  return message.length > MAX_MESSAGE_CHARS ? `${message.slice(0, MAX_MESSAGE_CHARS)}…` : message;
}

/** The file itself is damaged and has to be fetched again. */
export function corruptDownload(message: string, cause?: unknown): McpError {
  return serializationError(shortened(message), { reason: 'corrupt_download' }, { cause });
}

/** The file is intact, and its content is not what the loader knows. Fetching it again changes nothing. */
export function unexpectedFormat(message: string, cause?: unknown): McpError {
  return serializationError(shortened(message), { reason: 'unexpected_format' }, { cause });
}
