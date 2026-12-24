/**
 * @fileoverview Settings of this server, read from the environment once.
 * @module config/server-config
 */

import { z } from '@cyanheads/mcp-ts-core';
import { parseEnvConfig } from '@cyanheads/mcp-ts-core/config';

const ServerConfigSchema = z
  .object({
    canvasesPerTenant: z.coerce
      .number()
      .int()
      .min(1)
      .default(10)
      .describe(
        'Most staged canvases at a time. A new one takes the place of the one unused longest.',
      ),
    canvasMemoryMb: z.coerce
      .number()
      .int()
      .min(64)
      .default(256)
      .describe('Memory limit of the SQL engine for each canvas, in MB.'),
    canvasProvider: z
      .enum(['duckdb', 'none'])
      .default('duckdb')
      .describe('Engine for SQL over staged tables. `none` turns staging off.'),
    canvasTtlMs: z.coerce
      .number()
      .int()
      .min(1_000)
      .default(3_600_000)
      .describe('How long staged tables are kept after their last use, in milliseconds.'),
    clampLimits: z
      .stringbool()
      .default(true)
      .describe('Serve a count above its cap at the cap. When false, such a count is an error.'),
    dataframeDropEnabled: z
      .stringbool()
      .default(false)
      .describe('Register the tool that deletes a staged canvas.'),
    mirrorDir: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe('Directory of the local copy. The user cache directory when unset.'),
    openaireClientId: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe('Client ID of an OpenAIRE service account.'),
    openaireClientSecret: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe('Client secret of the same OpenAIRE service account.'),
  })
  .superRefine((config, ctx) => {
    const pair = ['openaireClientId', 'openaireClientSecret'] as const;
    const missing = pair.filter((key) => config[key] === undefined);
    if (missing.length === 1) {
      ctx.addIssue({
        code: 'custom',
        path: missing,
        message: 'OPENAIRE_CLIENT_ID and OPENAIRE_CLIENT_SECRET must be set together',
      });
    }
  });

export type ServerConfig = z.infer<typeof ServerConfigSchema>;

let config: ServerConfig | undefined;

/**
 * The settings, parsed on the first call and kept. The first call also loads `.env`. Blank values
 * and unsubstituted `${...}` placeholders read as unset.
 *
 * Throws `ConfigurationError` naming the variables at fault.
 */
export function getServerConfig(): ServerConfig {
  config ??= parseEnvConfig(ServerConfigSchema, {
    canvasesPerTenant: 'CANVAS_MAX_CANVASES_PER_TENANT',
    canvasMemoryMb: 'CANVAS_DEFAULT_MEMORY_LIMIT_MB',
    canvasProvider: 'CANVAS_PROVIDER_TYPE',
    canvasTtlMs: 'CANVAS_TTL_MS',
    clampLimits: 'EURESEARCH_CLAMP_LIMITS',
    dataframeDropEnabled: 'EURESEARCH_DATAFRAME_DROP_ENABLED',
    mirrorDir: 'EURESEARCH_MIRROR_DIR',
    openaireClientId: 'OPENAIRE_CLIENT_ID',
    openaireClientSecret: 'OPENAIRE_CLIENT_SECRET',
  });
  return config;
}
