/**
 * @fileoverview Creates the services at startup, from the settings, and ends them at shutdown.
 * @module services/start-services
 */

import type { CoreServices } from '@cyanheads/mcp-ts-core';
import { requestContextService } from '@cyanheads/mcp-ts-core/utils';
import type { ServerConfig } from '@/config/server-config.js';
import { createPortalClient } from './calls/portal-client.js';
import { setCanvas } from './canvas/canvas-accessor.js';
import { createResultCache } from './cohort/result-cache.js';
import { createCordisClient } from './cordis/cordis-client.js';
import { createBuildRunner } from './mirror/build-runner.js';
import { createMirrorManager } from './mirror/mirror-manager.js';
import { mirrorPaths } from './mirror/paths.js';
import { createReaderPool } from './mirror/reader-pool.js';
import type { BuildLog } from './mirror/types.js';
import { createOpenAireAuth } from './openaire/openaire-auth.js';
import { createOpenAireClient } from './openaire/openaire-client.js';
import { createOrganizationResolver } from './organizations/organization-resolver.js';
import { initServices } from './services.js';

/** Reader threads: one caller at a time on stdio, several over HTTP. */
const READERS = { stdio: 1, http: 3 } as const;

/** What the services take from the framework. */
type Core = Pick<CoreServices, 'canvas' | 'config' | 'logger'>;

/** Writes what builds and refreshes report to the server's log. */
function mirrorLog(logger: Core['logger']): BuildLog {
  const about = (data: Record<string, unknown> = {}) =>
    requestContextService.createRequestContext({ operation: 'LocalCopy', additionalContext: data });
  return {
    error: (message, data) => logger.error(message, about(data)),
    info: (message, data) => logger.info(message, about(data)),
    warning: (message, data) => logger.warning(message, about(data)),
  };
}

/**
 * Creates the services, puts them in place for the tools, and prepares the local copy. It waits
 * for no build. Returns the function that ends them: a running build first, then the readers.
 */
export async function startServices(
  { canvas, config: { mcpTransportType }, logger }: Core,
  { mirrorDir, openaireClientId, openaireClientSecret }: ServerConfig,
): Promise<() => Promise<void>> {
  const log = mirrorLog(logger);
  const paths = mirrorPaths(mirrorDir);
  const reader = createReaderPool({ paths, workers: READERS[mcpTransportType] });
  const mirror = createMirrorManager({
    eager: mcpTransportType === 'http',
    log,
    paths,
    reader,
    runner: createBuildRunner({ log }),
  });
  const openaire = createOpenAireClient({
    auth:
      openaireClientId && openaireClientSecret
        ? createOpenAireAuth({ clientId: openaireClientId, clientSecret: openaireClientSecret })
        : null,
  });

  setCanvas(canvas);
  initServices({
    cordis: createCordisClient(),
    mirror,
    openaire,
    organizations: createOrganizationResolver({ openaire, reader }),
    portal: createPortalClient(),
    reader,
    results: createResultCache(),
  });
  await mirror.start();

  return async () => {
    await mirror.stop();
    await reader.close();
  };
}
