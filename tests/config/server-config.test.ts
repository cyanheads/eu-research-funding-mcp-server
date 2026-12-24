/**
 * @fileoverview Tests for the settings read from the environment.
 * @module tests/config/server-config.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerConfig } from '@/config/server-config.js';

const VARIABLES = [
  'CANVAS_PROVIDER_TYPE',
  'EURESEARCH_CLAMP_LIMITS',
  'EURESEARCH_DATAFRAME_DROP_ENABLED',
  'EURESEARCH_MIRROR_DIR',
  'OPENAIRE_CLIENT_ID',
  'OPENAIRE_CLIENT_SECRET',
] as const;
type Environment = Partial<Record<(typeof VARIABLES)[number], string>>;

/** What a host passes on for an option that was left blank. */
const PLACEHOLDER = `\${user_config.value}`;

const DEFAULTS: ServerConfig = {
  canvasProvider: 'duckdb',
  clampLimits: true,
  dataframeDropEnabled: false,
};

beforeEach(() => {
  // Settings are read once per module instance. A blank also keeps a local `.env` out.
  vi.resetModules();
  for (const name of VARIABLES) vi.stubEnv(name, '');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function configFrom(environment: Environment): Promise<ServerConfig> {
  for (const [name, value] of Object.entries(environment)) vi.stubEnv(name, value);
  const { getServerConfig } = await import('@/config/server-config.js');
  return getServerConfig();
}

describe('getServerConfig', () => {
  it.each(['', '   ', PLACEHOLDER])('takes every default for %j', async (value) => {
    const environment = Object.fromEntries(VARIABLES.map((name) => [name, value]));
    expect(await configFrom(environment)).toEqual(DEFAULTS);
  });

  it.each(['false', 'FALSE', '0', 'no', 'off'])('reads %s as off', async (value) => {
    expect((await configFrom({ EURESEARCH_CLAMP_LIMITS: value })).clampLimits).toBe(false);
  });

  it.each(['true', '1', 'yes', 'on'])('reads %s as on', async (value) => {
    const config = await configFrom({ EURESEARCH_DATAFRAME_DROP_ENABLED: value });
    expect(config.dataframeDropEnabled).toBe(true);
  });

  it('reads each setting from its own variable, without white space around it', async () => {
    expect(
      await configFrom({
        CANVAS_PROVIDER_TYPE: 'none',
        EURESEARCH_MIRROR_DIR: ' /srv/mirror ',
        OPENAIRE_CLIENT_ID: ' an-id ',
        OPENAIRE_CLIENT_SECRET: ' a-secret\n',
      }),
    ).toEqual({
      ...DEFAULTS,
      canvasProvider: 'none',
      mirrorDir: '/srv/mirror',
      openaireClientId: 'an-id',
      openaireClientSecret: 'a-secret',
    });
  });

  it('keeps the settings of the first call', async () => {
    const first = await configFrom({ EURESEARCH_CLAMP_LIMITS: 'false' });
    expect(await configFrom({ EURESEARCH_CLAMP_LIMITS: 'true' })).toBe(first);
  });

  it.each<[string, Environment, string]>([
    ['an unknown canvas engine', { CANVAS_PROVIDER_TYPE: 'sqlite' }, 'CANVAS_PROVIDER_TYPE'],
    ['a flag that is no flag', { EURESEARCH_CLAMP_LIMITS: 'maybe' }, 'EURESEARCH_CLAMP_LIMITS'],
    ['an ID without its secret', { OPENAIRE_CLIENT_ID: 'an-id' }, 'OPENAIRE_CLIENT_SECRET'],
    ['a secret without its ID', { OPENAIRE_CLIENT_SECRET: 'hush-hush' }, 'OPENAIRE_CLIENT_ID'],
    [
      'an ID beside a placeholder',
      { OPENAIRE_CLIENT_ID: 'an-id', OPENAIRE_CLIENT_SECRET: PLACEHOLDER },
      'OPENAIRE_CLIENT_SECRET',
    ],
  ])('refuses %s and names the variable, never a credential', async (_, environment, name) => {
    const error: unknown = await configFrom(environment).catch((thrown: unknown) => thrown);
    expect(error).toMatchObject({ code: JsonRpcErrorCode.ConfigurationError });
    expect(String(error)).toContain(name);
    expect(JSON.stringify(error) + String(error)).not.toMatch(/hush-hush|an-id/);
  });
});
