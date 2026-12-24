/**
 * @fileoverview The errors a caller gets when the local copy cannot answer.
 * @module services/mirror/mirror-errors
 */

import {
  configurationError,
  type McpError,
  serviceUnavailable,
} from '@cyanheads/mcp-ts-core/errors';
import type { BuildFailure, DatasetId, ProgrammeCode } from './types.js';

/** The local copy cannot be used on this machine, whatever is asked. The message may hold no path. */
export function mirrorUnavailable(message: string, cause: unknown): McpError {
  return configurationError(message, { reason: 'mirror_unavailable' }, { cause });
}

/** The last build of a needed dataset failed, and there is no earlier copy. */
export function mirrorFailed(dataset: DatasetId, failure: BuildFailure): McpError {
  const { code, message, next_attempt_at } = failure;
  return serviceUnavailable(
    `The last build of ${dataset} failed: ${message} The next attempt is at ${next_attempt_at}.`,
    { reason: 'mirror_failed', dataset, cause: code, next_attempt_at },
  );
}

export interface BuildingDetails {
  /** Needed datasets that are loaded. */
  readonly loaded: readonly DatasetId[];
  /** Needed datasets that are not. */
  readonly loading: readonly DatasetId[];
  /** Programmes the caller could name to get an answer now. */
  readonly programmes: readonly ProgrammeCode[];
}

/** A needed dataset is still not loaded after the wait. */
export function mirrorBuilding({ loaded, loading, programmes }: BuildingDetails): McpError {
  const alternative = programmes.length > 0 && {
    recovery: {
      hint: `Repeat this call in 30 seconds, or set programmes to ${programmes.join(', ')} to get an answer now.`,
    },
  };
  return serviceUnavailable(
    `Still loading: ${loading.join(', ')}. Loaded: ${loaded.join(', ') || 'none'}.`,
    { reason: 'mirror_building', loaded: [...loaded], loading: [...loading], ...alternative },
  );
}
