/**
 * @fileoverview Holds the framework's canvas for the tools that stage and query tables.
 * @module services/canvas/canvas-accessor
 */

import type { DataCanvas } from '@cyanheads/mcp-ts-core/canvas';
import { configurationError } from '@cyanheads/mcp-ts-core/errors';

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
