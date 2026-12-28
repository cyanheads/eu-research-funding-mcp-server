/**
 * @fileoverview Reads live project and report records from CORDIS.
 * @module services/cordis/cordis-client
 */

import { JsonRpcErrorCode, McpError, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { fetchWithTimeout, withExtra, withRetry } from '@cyanheads/mcp-ts-core/utils';
import { ExpiringCache } from '@/services/expiring-cache.js';
import { readAnswer } from '@/services/mirror/live-answer.js';
import { cordisProjectUrl, cordisResultUrl } from '@/services/mirror/programmes.js';
import {
  LIVE_REQUEST_BUDGET_MS,
  LIVE_REQUEST_RETRIES,
  type LiveRequest,
} from '@/services/mirror/types.js';
import { mapCordisRecord, mapCordisReport } from './cordis-record.js';
import type { CordisClient, LiveProject } from './types.js';

const REPORT_ATTEMPT_MS = 12_000;
const PROJECT_TTL_MS = 10 * 60_000;

function unavailable(message: string, cause: unknown, data?: { retryable: false }) {
  return serviceUnavailable(message, { reason: 'cordis_unavailable', ...data }, { cause });
}

/** The parsed JSON body of one CORDIS endpoint, or null when CORDIS answers 404. */
async function fetchJson(
  url: string,
  endpoint: string,
  request: LiveRequest,
  signal: AbortSignal,
  timeMs: number,
): Promise<unknown> {
  let text: string;
  try {
    const response = await fetchWithTimeout(
      url,
      endpoint === 'cordis-report' ? Math.min(REPORT_ATTEMPT_MS, timeMs) : timeMs,
      withExtra(request.context, { endpoint }),
      {
        headers: { accept: 'application/json' },
        signal,
        expectedStatuses: [404],
        errorBodyLimit: 0,
      },
    );
    text = await readAnswer(response);
  } catch (error) {
    if (error instanceof McpError && error.code === JsonRpcErrorCode.NotFound) return null;
    throw error;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (cause) {
    // An HTML page with status 200 is how CORDIS shows trouble of its own, so it is worth another try.
    throw serviceUnavailable('CORDIS answered with a page instead of a record.', undefined, {
      cause,
    });
  }
}

/** Fetches one CORDIS JSON record with retries and the shared deadline. */
async function readLiveJson(
  url: string,
  endpoint: 'cordis-project' | 'cordis-report',
  operation: string,
  request: LiveRequest,
): Promise<unknown> {
  const { signal, context } = request;
  signal.throwIfAborted();
  const remainingMs = request.deadlineAt - Date.now();
  const deadlineMs =
    endpoint === 'cordis-project' ? remainingMs : Math.min(LIVE_REQUEST_BUDGET_MS, remainingMs);
  try {
    if (deadlineMs <= 0) throw new Error('The call has no time left.');
    return await withRetry(
      (attempt) => fetchJson(url, endpoint, request, attempt.signal, attempt.remainingMs),
      {
        maxRetries: LIVE_REQUEST_RETRIES,
        deadlineMs,
        signal,
        context,
        operation,
      },
    );
  } catch (cause) {
    signal.throwIfAborted();
    throw unavailable('CORDIS could not be read.', cause);
  }
}

/** Keep the last ten mapped records so paging a large grant does not download it again. */
export function createCordisClient(): CordisClient {
  const projects = new ExpiringCache<LiveProject>(10);
  return {
    async getProject(id, request) {
      request.signal.throwIfAborted();
      const cached = projects.get(id);
      if (cached) return cached;
      const record = await readLiveJson(
        `${cordisProjectUrl(id)}?format=json`,
        'cordis-project',
        'CORDIS project record',
        request,
      );
      if (record === null) return null;
      try {
        const project = mapCordisRecord(record);
        if (project && project.results !== null) projects.set(id, project, PROJECT_TTL_MS);
        return project;
      } catch (cause) {
        throw unavailable('CORDIS answered with a record in an unknown form.', cause, {
          retryable: false,
        });
      }
    },

    async getReport(reportId, projectId, request) {
      const record = await readLiveJson(
        `${cordisResultUrl(reportId)}?format=json`,
        'cordis-report',
        'CORDIS project report',
        request,
      );
      if (record === null) return null;
      try {
        return mapCordisReport(record, projectId);
      } catch (cause) {
        throw unavailable('CORDIS answered with a report in an unknown form.', cause, {
          retryable: false,
        });
      }
    },
  };
}
