/**
 * @fileoverview The two ways a downloaded CORDIS file fails to load. Messages name the archive entry
 * and the line, never the path of the file on disk.
 * @module services/cordis/load-errors
 */

import { type McpError, serializationError } from '@cyanheads/mcp-ts-core/errors';

/** The file itself is damaged and has to be fetched again. */
export function corruptDownload(message: string, cause?: unknown): McpError {
  return serializationError(message, { reason: 'corrupt_download' }, { cause });
}

/** The file is intact, and its content is not what the loader knows. Fetching it again changes nothing. */
export function unexpectedFormat(message: string, cause?: unknown): McpError {
  return serializationError(message, { reason: 'unexpected_format' }, { cause });
}
