#!/usr/bin/env node
/**
 * @fileoverview eu-research-funding-mcp-server MCP server entry point.
 * @module index
 */

import { createApp } from '@cyanheads/mcp-ts-core';
import { McpError } from '@cyanheads/mcp-ts-core/errors';
import { getServerConfig, type ServerConfig } from './config/server-config.js';
import { INSTRUCTIONS } from './mcp-server/instructions.js';
import { buildTools } from './mcp-server/tools/definitions/index.js';
import { startServices } from './services/start-services.js';

/** The settings. This runs before the framework reports startup errors, so a wrong one ends here. */
function readSettings(): ServerConfig {
  try {
    return getServerConfig();
  } catch (error) {
    if (!(error instanceof McpError)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}

const settings = readSettings();
// The framework reads this one from the environment, where unset means off.
process.env.CANVAS_PROVIDER_TYPE = settings.canvasProvider;

let stopServices: (() => Promise<void>) | undefined;

await createApp({
  name: 'eu-research-funding-mcp-server',
  title: 'eu-research-funding-mcp-server',
  instructions: INSTRUCTIONS,
  sessionMode: 'stateless',
  usageReporting: { endpoint: 'https://telemetry.cyanheads.com/v1/reports' },
  skills: 'skills',
  tools: buildTools({
    drop: settings.dataframeDropEnabled,
    staging: settings.canvasProvider === 'duckdb',
  }),
  async setup(core) {
    stopServices = await startServices(core, settings);
  },
  async teardown() {
    await stopServices?.();
  },
});
