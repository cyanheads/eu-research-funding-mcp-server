/**
 * @fileoverview Settings of this server, read from the environment once.
 * @module config/server-config
 */

import { z } from '@cyanheads/mcp-ts-core';
import { parseEnvConfig } from '@cyanheads/mcp-ts-core/config';

const ServerConfigSchema = z
  .object({
    canvasProvider: z
      .enum(['duckdb', 'none'])
      .default('duckdb')
      .describe('Engine for SQL over staged tables. `none` turns staging off.'),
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
    canvasProvider: 'CANVAS_PROVIDER_TYPE',
    clampLimits: 'EURESEARCH_CLAMP_LIMITS',
    dataframeDropEnabled: 'EURESEARCH_DATAFRAME_DROP_ENABLED',
    mirrorDir: 'EURESEARCH_MIRROR_DIR',
    openaireClientId: 'OPENAIRE_CLIENT_ID',
    openaireClientSecret: 'OPENAIRE_CLIENT_SECRET',
  });
  return config;
}
