/**
 * @fileoverview The services a tool handler works with. The entry point creates them once at
 * startup, and a test can put its own in their place.
 * @module services/services
 */

import type { Context } from '@cyanheads/mcp-ts-core';
import type { PortalClient } from './calls/types.js';
import type { CordisClient } from './cordis/types.js';
import type { ReaderPool, ResultCache } from './mirror/read-ops.js';
import { CALL_DEADLINE_MS, type CallScope, type MirrorManager } from './mirror/types.js';
import type { OpenAireClient } from './openaire/types.js';
import type { OrganizationResolver } from './organizations/types.js';

export interface Services {
  readonly cordis: CordisClient;
  readonly mirror: MirrorManager;
  readonly openaire: OpenAireClient;
  readonly organizations: OrganizationResolver;
  readonly portal: PortalClient;
  readonly reader: ReaderPool;
  readonly results: ResultCache;
}

let services: Services | undefined;

/** Sets the services every later {@link getServices} returns. */
export function initServices(instances: Services): void {
  services = instances;
}

/** The services in use. Throws when {@link initServices} has not run, which only a missing setup causes. */
export function getServices(): Services {
  if (!services) throw new Error('Services are not initialized. Call initServices() in setup().');
  return services;
}

/** Starts the clock of one tool call. A handler calls it first and passes the result to every service. */
export function startCall(ctx: Context): CallScope {
  return { context: ctx, signal: ctx.signal, deadlineAt: Date.now() + CALL_DEADLINE_MS };
}
