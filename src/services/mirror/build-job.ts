/**
 * @fileoverview What a build job and the server that starts it agree on: exit codes, log lines, and
 * the messages of a job that runs in a worker thread.
 * @module services/mirror/build-job
 */

import { z } from '@cyanheads/mcp-ts-core';
import type { BuildExit } from './build-runner.js';
import type { BuildLog, DatasetId } from './types.js';

/** Exit code of a job process for each way a build ends. */
export const EXIT_CODES = {
  finished: 0,
  failed: 1,
  lock_busy: 75,
} as const satisfies Record<BuildExit, number>;

/** One log record of a job. A job process writes each as a line of JSON to stderr. */
export const JobLogRecord = z.object({
  data: z.record(z.string(), z.unknown()).optional(),
  level: z.enum(['error', 'info', 'warning']),
  message: z.string(),
});

export type JobLogRecord = z.infer<typeof JobLogRecord>;

/** Time between two signs of life. */
const SIGN_OF_LIFE_MS = 10_000;

/** Says that a job is waiting for something, and not busy with a file. */
export const SignOfLife = z.object({ alive: z.literal(true) });

export type SignOfLife = z.infer<typeof SignOfLife>;

/**
 * Sends a sign of life now and every 10 seconds, except while the job reads or loads a file, which
 * it does without a pause. Does not keep the job running.
 */
export function giveSignsOfLife(send: (sign: SignOfLife) => void): void {
  send({ alive: true });
  setInterval(send, SIGN_OF_LIFE_MS, { alive: true }).unref();
}

/** `workerData` of a job in a worker thread. `job` tells it from the data of any other worker. */
export interface JobWorkerData {
  readonly dataset: DatasetId;
  readonly job: 'build-dataset';
}

/** What a job in a worker thread posts. `exit` is the last message. */
export type JobMessage = SignOfLife | { exit: BuildExit } | { log: JobLogRecord };

/** The one message to a job in a worker thread: end soon. */
export const STOP_MESSAGE = 'stop';

/** A log that hands every record on. */
export function relayingLog(send: (record: JobLogRecord) => void): BuildLog {
  const at = (level: JobLogRecord['level']) => (message: string, data?: Record<string, unknown>) =>
    send({ level, message, ...(data && { data }) });
  return { error: at('error'), info: at('info'), warning: at('warning') };
}
