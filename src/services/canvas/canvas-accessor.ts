/**
 * @fileoverview Holds the framework's canvas for the tools that stage and query tables.
 * @module services/canvas/canvas-accessor
 */

import type { DataCanvas } from '@cyanheads/mcp-ts-core/canvas';
import { configurationError, McpError } from '@cyanheads/mcp-ts-core/errors';

let canvas: DataCanvas | undefined;

/** Stores `core.canvas` at startup. It is undefined when staging is off. */
export function setCanvas(instance: DataCanvas | undefined): void {
  canvas = instance;
}

/** The canvas. Throws `ConfigurationError` with reason `staging_unavailable` when staging is off. */
export function getCanvas(): DataCanvas {
  if (!canvas) {
    throw configurationError('SQL staging is not available on this server.', {
      reason: 'staging_unavailable',
    });
  }
  return canvas;
}

/** Failures whose remedy is another call to a tool of this server, which the framework cannot name. */
const TOOL_HAS_REMEDY = new Set<unknown>([
  'canvas_capacity_exhausted',
  'canvas_not_found',
  'missing_table',
]);

/**
 * For `.catch()` on work with a canvas. Throws the error again, without the framework's hint where
 * the tool that is called declares a better one for the reason.
 */
export function leaveHintToTool(error: unknown): never {
  if (!(error instanceof McpError) || !TOOL_HAS_REMEDY.has(error.data?.reason)) throw error;
  const { recovery: _, ...data } = error.data ?? {};
  throw new McpError(error.code, error.message, data, { cause: error });
}
