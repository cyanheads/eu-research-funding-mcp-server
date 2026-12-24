/**
 * @fileoverview What a staged canvas holds, kept beside it in `ctx.state` for its description. A
 * canvas lives in the memory of one process, so the entry of a canvas that can still be reached was
 * written by the same version that reads it.
 * @module services/canvas/staged-context
 */

import type { Context } from '@cyanheads/mcp-ts-core';
import type { ResolvedCohort } from '@/services/cohort/types.js';

/** The part of a cohort that says what its tables cover. */
export interface StagedContext
  extends Pick<ResolvedCohort, 'applied_filters' | 'loaded' | 'programmes'> {
  /** Whether `participations` holds only the rows that met a filter on participants. */
  participations_filtered: boolean;
}

/** Seven days, the longest a canvas lives. */
const TTL_SECONDS = 7 * 24 * 60 * 60;

function keyOf(canvasId: string): string {
  return `canvas/${canvasId}`;
}

export async function keepStagedContext(
  canvasId: string,
  { applied_filters, loaded, participant, programmes }: ResolvedCohort,
  { state }: Context,
): Promise<void> {
  const context: StagedContext = {
    applied_filters,
    loaded,
    participations_filtered: participant !== null,
    programmes,
  };
  await state.set(keyOf(canvasId), context, { ttl: TTL_SECONDS });
}

/** Null when no whole cohort is staged on the canvas. */
export async function readStagedContext(
  canvasId: string,
  { state }: Context,
): Promise<StagedContext | null> {
  return await state.get<StagedContext>(keyOf(canvasId));
}

export async function forgetStagedContext(canvasId: string, { state }: Context): Promise<void> {
  await state.delete(keyOf(canvasId));
}
