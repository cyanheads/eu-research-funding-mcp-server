/**
 * @fileoverview Makes room for new canvases. When a caller has as many as there can be, the one
 * unused for longest goes, unless a call is using it at that moment.
 * @module services/canvas/canvas-room
 */

import type { Context } from '@cyanheads/mcp-ts-core';
import type { CanvasInstance } from '@cyanheads/mcp-ts-core/canvas';
import { McpError } from '@cyanheads/mcp-ts-core/errors';
import { getCanvas, leaveHintToTool } from './canvas-accessor.js';
import { forgetStagedContext } from './staged-context.js';

interface Use {
  /** Calls that are using the canvas. */
  calls: number;
  /** Time in milliseconds after which the canvas is gone, unless it is used before. */
  expiresAt: number;
  tenantId: string | undefined;
}

/** The canvases by ID, the one unused for longest first. */
const uses = new Map<string, Use>();

/** Takes the canvas of this tenant that is unused for longest off the list. */
function takeIdle(tenantId: string | undefined): string | undefined {
  for (const [id, use] of uses) {
    if (use.calls > 0 || use.tenantId !== tenantId) continue;
    uses.delete(id);
    return id;
  }
  return;
}

/** A new canvas, in place of others when there is no room. */
async function createCanvas(context: Context, signal: AbortSignal): Promise<CanvasInstance> {
  for (const [id, { calls, expiresAt }] of uses) {
    if (calls === 0 && expiresAt <= Date.now()) uses.delete(id);
  }
  for (;;) {
    try {
      return await getCanvas().acquire(undefined, context, { signal });
    } catch (error) {
      const isFull =
        error instanceof McpError && error.data?.reason === 'canvas_capacity_exhausted';
      const idle = isFull ? takeIdle(context.tenantId) : undefined;
      if (idle === undefined) throw error;
      await dropCanvas(idle, context);
    }
  }
}

/**
 * Runs `work` on the canvas with this ID, or on a new one for null. The canvas is not dropped for
 * another one meanwhile.
 *
 * Rejects with the errors of `work`, and with:
 * - `NotFound`, reason `canvas_not_found`, for an ID that does not exist, or whose canvas has
 *   expired or made room for another.
 * - `RateLimited`, reason `canvas_capacity_exhausted`, when calls are using every canvas.
 */
export async function useCanvas<T>(
  id: string | null,
  context: Context,
  signal: AbortSignal,
  work: (canvas: CanvasInstance) => Promise<T>,
): Promise<T> {
  const canvas = await (id === null
    ? createCanvas(context, signal)
    : getCanvas().acquire(id, context, { signal })
  ).catch(leaveHintToTool);
  const { canvasId } = canvas;
  const use = uses.get(canvasId) ?? { calls: 0, expiresAt: 0, tenantId: context.tenantId };
  /** Moves the canvas to the end of the list, as the one used last. */
  const touch = () => {
    use.expiresAt = Date.parse(canvas.expiresAt);
    uses.delete(canvasId);
    uses.set(canvasId, use);
  };
  use.calls += 1;
  touch();
  try {
    return await work(canvas);
  } finally {
    use.calls -= 1;
    // Unless it was dropped meanwhile.
    if (uses.has(canvasId)) touch();
  }
}

/** Drops a canvas with what is known of it. False when there was none. */
export async function dropCanvas(id: string, context: Context): Promise<boolean> {
  uses.delete(id);
  const wasThere = await getCanvas().drop(id, context);
  if (wasThere) await forgetStagedContext(id, context);
  return wasThere;
}
