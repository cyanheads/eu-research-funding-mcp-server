/**
 * @fileoverview Writes the projects and participations of a cohort to a canvas for SQL.
 * @module services/canvas/stage-cohort
 */

import type { CanvasInstance } from '@cyanheads/mcp-ts-core/canvas';
import { configurationError, validationError } from '@cyanheads/mcp-ts-core/errors';
import type { RowOpName } from '@/services/mirror/read-ops.js';
import type { CallScope } from '@/services/mirror/types.js';
import { getServices } from '@/services/services.js';
import { getCanvas, leaveHintToTool } from './canvas-accessor.js';
import { forgetStagedContext, keepStagedContext } from './staged-context.js';
import {
  STAGED_NEXT_STEP,
  STAGED_TABLES,
  STAGING_LIMITS,
  type StageCohortRequest,
  type StagedCohort,
  type StagedTableName,
} from './types.js';

/** The read that gives the rows of each table. */
const ROW_OPS = {
  projects: 'cordis.projectRows',
  participations: 'cordis.participationRows',
} as const satisfies Record<StagedTableName, RowOpName>;

/** The staging asked for last on each canvas that a caller named, until it ends. */
const lastTurns = new Map<string, Promise<StagedCohort>>();

function assertWithinLimits({ participations, projects }: StageCohortRequest['counts']): void {
  if (projects <= STAGING_LIMITS.projects && participations <= STAGING_LIMITS.participations) {
    return;
  }
  const inWords = (counts: StageCohortRequest['counts']) =>
    `${counts.projects.toLocaleString('en')} projects and ${counts.participations.toLocaleString('en')} participations`;
  throw validationError(
    `These filters select ${inWords({ participations, projects })}. At most ${inWords(STAGING_LIMITS)} can be staged.`,
    { reason: 'cohort_too_large_to_stage', projects, participations, limits: STAGING_LIMITS },
  );
}

/** Copies one table from the local data, batch by batch as the reader sends them. */
async function stageTable(
  instance: CanvasInstance,
  name: StagedTableName,
  { cohort }: StageCohortRequest,
  { signal }: CallScope,
): Promise<StagedCohort['tables'][number]> {
  const batches = getServices().reader.readRows(ROW_OPS[name], { cohort }, signal);
  async function* rows() {
    for await (const batch of batches) {
      for (const row of batch) yield { ...row };
    }
  }
  const { rowCount } = await instance.registerTable(name, rows(), {
    schema: [...STAGED_TABLES[name]],
    signal,
  });
  return { name, row_count: rowCount };
}

async function stageOnCanvas(request: StageCohortRequest, call: CallScope): Promise<StagedCohort> {
  const canvas = getCanvas();
  const { context, signal } = call;
  const instance = await canvas
    .acquire(request.canvas_id ?? undefined, context, { signal })
    .catch(leaveHintToTool);
  const { canvasId, isNew } = instance;
  try {
    // Earlier tables go first, so that no query can join the tables of two cohorts.
    if (!isNew) {
      await forgetStagedContext(canvasId, context);
      await instance.clear();
    }
    const tables = [
      await stageTable(instance, 'projects', request, call),
      await stageTable(instance, 'participations', request, call),
    ];
    await keepStagedContext(canvasId, request.cohort, context);
    return {
      canvas_id: canvasId,
      expires_at: instance.expiresAt,
      next_step: STAGED_NEXT_STEP,
      tables,
    };
  } catch (error) {
    // Settled, so that a canvas that is gone by now does not hide why staging failed.
    await Promise.allSettled([isNew ? canvas.drop(canvasId, context) : instance.clear()]);
    throw error;
  }
}

/**
 * Stages the cohort as the tables `projects` and `participations` of `STAGED_TABLES`, and keeps its
 * filters, programmes, and dates under `canvas/<canvas_id>` in `ctx.state` for
 * `euresearch_dataframe_describe`. A canvas holds the tables of one whole cohort or none: when
 * staging fails, a canvas it created is dropped, and one that the caller named is left empty. Calls
 * that name the same canvas run one after another.
 *
 * Rejects with:
 * - `ValidationError`, reason `cohort_too_large_to_stage`, above `STAGING_LIMITS`, before any row is
 *   read or any canvas is created.
 * - `ConfigurationError`, reason `staging_unavailable`, when the SQL engine cannot load.
 * - `NotFound`, reason `canvas_not_found`, for a `canvas_id` that does not exist or has expired.
 * - `RateLimited`, reason `canvas_capacity_exhausted`, when no further canvas can be created.
 * - `Conflict`, reason `mirror_changed`, when the data was replaced after the cohort was resolved.
 *   Resolve the filters again and repeat once.
 * - the errors of `ReaderPool.readRows()`.
 */
export async function stageCohort(
  request: StageCohortRequest,
  call: CallScope,
): Promise<StagedCohort> {
  assertWithinLimits(request.counts);
  if (!(await getCanvas().healthCheck())) {
    throw configurationError('The SQL engine of this server cannot load.', {
      reason: 'staging_unavailable',
    });
  }
  const { canvas_id } = request;
  if (canvas_id === null) return await stageOnCanvas(request, call);
  const turn = Promise.allSettled([lastTurns.get(canvas_id)]).then(() =>
    stageOnCanvas(request, call),
  );
  lastTurns.set(canvas_id, turn);
  try {
    return await turn;
  } finally {
    if (lastTurns.get(canvas_id) === turn) lastTurns.delete(canvas_id);
  }
}
