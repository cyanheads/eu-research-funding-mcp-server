/**
 * @fileoverview Everything a tool works with, for tests of tools: the real services over the sample
 * copy, with a faked network. A test says which datasets are there and what each upstream answers,
 * and calls tools as a client does, through their schemas, handler, enrichment, and `format()`.
 *
 * ```ts
 * const servers = useToolServers();
 *
 * it('finds a call', async () => {
 *   const server = await servers.start();
 *   const { data, text } = await server.answer(searchCalls, { query: 'hydrogen' });
 *   expect(data.calls.map(({ topic }) => topic)).toEqual(['HORIZON-INV-2026-01-02']);
 *   expect(unsaid(data, text)).toEqual([]); // from ./unsaid.ts
 * });
 *
 * it('says what is loading', async () => {
 *   const server = await servers.start({ loaded: ['calls'], building: 'call_details' });
 *   const { hint, reason } = await server.failure(searchProjects, { query: 'hydrogen' });
 * });
 * ```
 *
 * - **Data.** All of `sample-copy.ts` is loaded unless `loaded` says otherwise. The files then hold
 *   those datasets only, so counts are those of what is loaded. The manager is the real one, and only
 *   its waiting is left out: a call that needs a dataset that is not there fails at once. A test that
 *   needs other projects, organizations, or documents gives its own in `records`.
 * - **Network.** `portal`, `portalSearch`, `cordis`, and `openaire` set each host's answers. A request without an
 *   answer fails the test at its end. `requests()` lists what was sent.
 * - **Time.** It is `now`, by default ten in the morning of `SAMPLE_DAY`, and stands still except for
 *   the pauses between retries, which take no real time. With `staging` they do, since the canvas
 *   needs real timers, so let no upstream fail there.
 * - **Staging.** `staging: true` gives the tools a real canvas. Calls to one server share `ctx.state`,
 *   as the calls of one client do.
 * - **Log.** `logged()` is everything that handlers and services logged, as one text.
 *
 * One server is in use at a time. It ends with its test.
 * @module tests/helpers/tool-server
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { z } from '@cyanheads/mcp-ts-core';
import { createCanvasService } from '@cyanheads/mcp-ts-core/canvas';
import { parseConfig } from '@cyanheads/mcp-ts-core/config';
import {
  createMockContext,
  type FetchMockRoute,
  type MockContextLogger,
  runToolContract,
} from '@cyanheads/mcp-ts-core/testing';
import { requestContextService } from '@cyanheads/mcp-ts-core/utils';
import { afterAll, onTestFinished, vi } from 'vitest';
import { getServerConfig } from '@/config/server-config.js';
import { createPortalClient } from '@/services/calls/portal-client.js';
import { setCanvas } from '@/services/canvas/canvas-accessor.js';
import { createResultCache } from '@/services/cohort/result-cache.js';
import { createCordisClient } from '@/services/cordis/cordis-client.js';
import { acquireBuildLock } from '@/services/mirror/build-lock.js';
import type { BuildExit, BuildRunner } from '@/services/mirror/build-runner.js';
import { createMirrorManager } from '@/services/mirror/mirror-manager.js';
import { type MirrorPaths, mirrorPaths } from '@/services/mirror/paths.js';
import { cordisProjectUrl, cordisResultUrl, DATASETS } from '@/services/mirror/programmes.js';
import type { ReaderPool, ReadOpName, RowOpName } from '@/services/mirror/read-ops.js';
import { withStateStore } from '@/services/mirror/state-store.js';
import type { DatasetId, MirrorFile, MirrorManager } from '@/services/mirror/types.js';
import { createOpenAireClient } from '@/services/openaire/openaire-client.js';
import { createOrganizationResolver } from '@/services/organizations/organization-resolver.js';
import { initServices } from '@/services/services.js';
import { allText, captureLog } from './captured-text.js';
import { answerTopic, type PortalTopic, topicAddress } from './fake-portal.js';
import { createInProcessReaderPool } from './in-process-reader-pool.js';
import { recordedLog, withFile } from './mirror.js';
import { type CordisContent, cordisFileOf } from './reads.js';
import { SAMPLE_DAY, useSampleCopy, writeSampleCopy } from './sample-copy.js';
import { htmlPage, installRoutes } from './upstream.js';

const OPENAIRE = 'https://api.openaire.eu/graph/v3';
const PORTAL = 'https://ec.europa.eu/info/funding-tenders/opportunities/data/topicDetails/';
const CORDIS = 'https://cordis.europa.eu/project/id/';
const CORDIS_RESULT = 'https://cordis.europa.eu/result/id/';

/** Fake time that passes in one step while a call waits for a retry. */
const STEP_MS = 50;

/** Longest fake time that one call may take. */
const MAX_MS = 120_000;

type Tool = Parameters<typeof runToolContract>[0];

/** What a tool returned, with the fields of its enrichment, as `structuredContent` holds both. */
type DataOf<T extends Tool> = z.output<T['output']> &
  z.output<z.ZodObject<Extract<T['enrichment'], z.ZodRawShape>>>;

export interface Answer<T extends Tool> {
  /** `structuredContent`. */
  data: DataOf<T>;
  /** The text of `content`. */
  text: string;
}

export interface Failure {
  /** JSON-RPC code. */
  code: number;
  /** `data` of the error, with what the tool added to its reason. */
  data: Record<string, unknown>;
  /** What the caller is told to do next. */
  hint: string | undefined;
  message: string;
  /** One of the reasons that the tool declares. */
  reason: string | undefined;
  /** The text of `content`. */
  text: string;
}

export interface Outcome {
  /** JSON-RPC code of the error, or null for an answer. */
  code: number | null;
  /** The text of `content`. */
  text: string;
}

type RequestResponder = (request: Request) => Promise<Response> | Response;
type CordisEntry = Record<string, unknown> | 'down' | null | RequestResponder;

export interface ServerSetup {
  /** Runs before every read of the local copy. With `replaceCopy()` it can change the data in between. */
  beforeRead?: (op: ReadOpName | RowOpName) => Promise<void> | void;
  /** The dataset that is loading right now. */
  building?: DatasetId;
  /** `EURESEARCH_CLAMP_LIMITS`. On unless this says otherwise. */
  clampLimits?: boolean;
  /** Live records of projects by grant number. Null is a project that CORDIS does not know. */
  cordis?: 'down' | Readonly<Record<string, CordisEntry>>;
  /** Live report records by result ID (`/result/id/<id>?format=json`). Null is 404. */
  cordisReports?: 'down' | Readonly<Record<string, CordisEntry>>;
  /** Datasets whose last build failed a moment ago. */
  failed?: readonly DatasetId[];
  /** Datasets with a copy. All of them unless this says otherwise. */
  loaded?: readonly DatasetId[];
  /** The time in UTC, such as `2026-07-02T10:00:00Z`. */
  now?: string;
  openaire?: 'down' | ((request: Request) => Promise<Response> | Response);
  /** Files of topics by code. `{ file: null }` is a topic that the portal does not know. */
  portal?: 'down' | Readonly<Record<string, PortalTopic | 'down'>>;
  /** Portal searches and facets, separate from topic files. */
  portalSearch?: RequestResponder;
  /** Datasets that wait for their turn to load. */
  queued?: readonly DatasetId[];
  /**
   * What `cordis.sqlite` holds in place of the sample copy, for one test. The datasets named here are
   * then the only ones of CORDIS that are loaded, and `loaded` has no say over them.
   */
  records?: CordisContent;
  staging?: boolean;
  /** Nothing can be kept on this machine. Goes with `loaded: []`. */
  unusable?: boolean;
}

export interface ToolServer {
  /** Calls a tool that has to succeed. */
  answer<T extends Tool>(
    tool: T,
    input: z.input<T['input']>,
    options?: { signal?: AbortSignal },
  ): Promise<Answer<T>>;
  /** Calls a tool that has to fail. The input can be one that its schema refuses. */
  failure(tool: Tool, input: object, options?: { signal?: AbortSignal }): Promise<Failure>;
  logged(): string;
  /** Calls a tool that may do either. */
  outcome(tool: Tool, input: object): Promise<Outcome>;
  /** Files of this server. Its state is its own, and other tests read the same data. */
  readonly paths: MirrorPaths;
  /** Raises the revision of a data file as a new load does. What the file holds stays the same. */
  replaceCopy(file: MirrorFile): Promise<void>;
  /** Outgoing requests so far, such as `GET https://cordis.europa.eu/project/id/1?format=json`. */
  requests(): string[];
}

/** Every dataset except these, for `loaded`. */
export function everyDatasetBut(...missing: DatasetId[]): DatasetId[] {
  return DATASETS.map(({ id }) => id).filter((id) => !missing.includes(id));
}

const isDown = () => htmlPage(503);

/** Answers for a host whose every address is known or down, and none for an address that is neither. */
function hostRoutes(
  start: string,
  answers: 'down' | ((url: string) => RequestResponder | undefined),
): FetchMockRoute {
  const find = (url: string) => (answers === 'down' ? isDown : answers(url));
  return {
    match: ({ url }) => url.startsWith(start) && find(url) !== undefined,
    respond: (request) => (find(request.url) ?? isDown)(request),
  };
}

function upstreamRoutes({
  cordis = {},
  cordisReports,
  openaire,
  portal = {},
  portalSearch,
}: ServerSetup): FetchMockRoute[] {
  const portalAnswer = (url: string) => {
    if (portal === 'down') return isDown;
    const topic = Object.entries(portal).find(([code]) => topicAddress(code) === url)?.[1];
    if (topic === undefined) return;
    return topic === 'down' ? isDown : ({ method }: Request) => answerTopic(topic, method);
  };
  const cordisJsonAnswer =
    (
      entries: 'down' | Readonly<Record<string, CordisEntry>>,
      toUrl: (id: string) => string,
    ): ((url: string) => RequestResponder | undefined) =>
    (url) => {
      if (entries === 'down') return isDown;
      const record = Object.entries(entries).find(
        ([id]) => `${toUrl(id)}?format=json` === url,
      )?.[1];
      if (record === undefined) return;
      if (record === 'down') return isDown;
      if (typeof record === 'function') return record;
      return () => (record === null ? htmlPage(404, 'Not found') : Response.json(record));
    };
  const reports = cordisReports ?? (cordis === 'down' ? 'down' : {});
  return [
    hostRoutes(PORTAL, portalAnswer),
    ...(portalSearch
      ? [hostRoutes('https://api.tech.ec.europa.eu/search-api/', () => portalSearch)]
      : []),
    hostRoutes(CORDIS, cordisJsonAnswer(cordis, cordisProjectUrl)),
    hostRoutes(CORDIS_RESULT, cordisJsonAnswer(reports, cordisResultUrl)),
    ...(openaire
      ? [
          {
            match: ({ url }: Request) => url.startsWith(OPENAIRE),
            respond: openaire === 'down' ? isDown : openaire,
          },
        ]
      : []),
  ];
}

/** Puts the build queue in the state that the setup asks for, before anything looks at it. */
async function prepareState(
  paths: MirrorPaths,
  { building, failed = [], queued = [] }: ServerSetup,
): Promise<void> {
  if (!building && failed.length === 0 && queued.length === 0) return;
  await withStateStore(paths.state, (state) => {
    if (building) state.setStep(building, 'load');
    for (const dataset of failed) {
      const message = 'cordis.europa.eu could not be read: it answered with status 503.';
      state.recordFailure(dataset, 'download', 'source_unreachable', message);
    }
    state.request(queued);
  });
  if (!building) return;
  const lock = await acquireBuildLock(paths.buildLock);
  if (!lock) throw new Error('Another build holds the lock.');
  onTestFinished(() => lock.release());
}

function startCanvas(): void {
  const { canvas, ...config } = parseConfig();
  const service = createCanvasService({
    ...config,
    canvas: { ...canvas, providerType: 'duckdb', sweeperIntervalMs: 3_600_000 },
  });
  setCanvas(service);
  onTestFinished(async () => {
    setCanvas(undefined);
    await service?.shutdown(requestContextService.createRequestContext({ operation: 'Test' }));
  });
}

/** A runner that loads nothing, so what a call asks for stays queued. */
function idleRunner(): BuildRunner {
  const { promise, resolve } = Promise.withResolvers<BuildExit>();
  return { run: () => promise, stop: async () => resolve('failed') };
}

/** Servers for the tests of a file. Call it once, outside of hooks and tests. */
export function useToolServers(): { start(setup?: ServerSetup): Promise<ToolServer> } {
  const sample = useSampleCopy();
  const parent = mkdtempSync(path.join(tmpdir(), 'tool-servers-'));
  /** Data files with some of the datasets, by the names of those. Tests share them too. */
  const copies = new Map<string, Promise<MirrorPaths>>();
  afterAll(() => rmSync(parent, { recursive: true, force: true }));

  function dataWith(loaded: ServerSetup['loaded']): Promise<MirrorPaths> | MirrorPaths {
    if (!loaded || loaded.length === DATASETS.length) return sample.paths;
    const key = [...loaded].sort().join();
    const copy =
      copies.get(key) ?? writeSampleCopy(mkdtempSync(path.join(parent, 'copy-')), loaded);
    copies.set(key, copy);
    return copy;
  }

  return {
    async start(setup = {}) {
      const { beforeRead, clampLimits = true, now, staging = false, unusable = false } = setup;
      // Written with real timers, which the loaders use.
      const { calls, ...shared } = await dataWith(setup.loaded);
      const cordis = setup.records ? (await cordisFileOf(setup.records)).path : shared.cordis;
      const root = path.join(mkdtempSync(path.join(parent, 'server-')), 'mirror');
      const paths = { ...mirrorPaths(root), calls, cordis };

      vi.useFakeTimers({
        now: Date.parse(now ?? `${SAMPLE_DAY}T08:00:00Z`),
        toFake: staging ? ['Date'] : ['Date', 'setTimeout', 'clearTimeout'],
      });
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const serverLog = captureLog();
      const upstream = installRoutes(...upstreamRoutes(setup));
      const settings = getServerConfig();
      settings.clampLimits = clampLimits;
      if (staging) startCanvas();

      if (unusable) writeFileSync(root, 'A file where the directory should be.');
      else await prepareState(paths, setup);
      const pool = createInProcessReaderPool(paths);
      /** Work on files under way. Fake time stands still meanwhile, however long it takes. */
      let busy = 0;
      const whileBusy = async <T>(work: () => Promise<T>): Promise<T> => {
        busy += 1;
        try {
          return await work();
        } finally {
          busy -= 1;
        }
      };
      const reader: ReaderPool = {
        close: () => pool.close(),
        read: (op, args, signal) =>
          whileBusy(async () => {
            await beforeRead?.(op);
            return pool.read(op, args, signal);
          }),
        async *readRows(op, args, signal) {
          await beforeRead?.(op);
          yield* pool.readRows(op, args, signal);
        },
      };
      const log = recordedLog();
      const runner = idleRunner();
      const manager = createMirrorManager({ eager: false, log, paths, reader, runner });
      onTestFinished(async () => {
        await manager.stop();
        await pool.close();
      });
      await manager.start();
      const mirror: MirrorManager = {
        ...manager,
        // The deadline of a call bounds its wait, so one that has passed leaves a single look.
        ensure: (need, call) =>
          whileBusy(() => manager.ensure(need, { ...call, deadlineAt: Date.now() })),
        status: (signal) => whileBusy(() => manager.status(signal)),
      };
      const openaire = createOpenAireClient({ auth: null });
      initServices({
        cordis: createCordisClient(),
        mirror,
        openaire,
        organizations: createOrganizationResolver({ openaire, reader }),
        portal: createPortalClient(),
        reader,
        results: createResultCache(),
      });

      const handlerLogs: MockContextLogger[] = [];
      const { state } = createMockContext();

      /** Lets fake time pass while a call waits for it, and settles as the call does. */
      async function settle<T>(call: Promise<T>): Promise<T> {
        if (staging) return call;
        let isSettled = false;
        const settled = () => {
          isSettled = true;
        };
        call.then(settled, settled);
        for (let passed = 0; !isSettled; ) {
          await new Promise((resolve) => setImmediate(resolve));
          if (isSettled || busy > 0) continue;
          if (passed > MAX_MS) throw new Error(`The call did not settle within ${MAX_MS} ms.`);
          await vi.advanceTimersByTimeAsync(STEP_MS);
          passed += STEP_MS;
        }
        return call;
      }

      async function call(tool: Tool, input: object, { signal }: { signal?: AbortSignal } = {}) {
        const watched: Tool = {
          ...tool,
          handler(given, ctx) {
            handlerLogs.push(ctx.log as MockContextLogger);
            Object.defineProperty(ctx, 'state', { value: state });
            return tool.handler(given, ctx);
          },
        };
        const context = signal ? { signal } : {};
        const result = await settle(
          runToolContract(watched, input as z.input<Tool['input']>, { context }),
        );
        const text = result.content
          .map((block) => (block.type === 'text' ? block.text : `[${block.type}]`))
          .join('\n\n');
        return { result, text };
      }

      return {
        paths,
        async answer<T extends Tool>(tool: T, input: z.input<T['input']>, options = {}) {
          const { result, text } = await call(tool, input, options);
          if (result.isError) throw new Error(`${tool.name} failed: ${text}`);
          // As it is sent, without the fields that are undefined.
          const sent = JSON.stringify(result.structuredContent);
          return { data: JSON.parse(sent) as DataOf<T>, text };
        },
        async outcome(tool, input) {
          const { result, text } = await call(tool, input);
          if (!result.isError) return { code: null, text };
          const { error } = result.structuredContent as { error: { code: number } };
          return { code: error.code, text };
        },
        async failure(tool, input, options) {
          const { result, text } = await call(tool, input, options);
          if (!result.isError) throw new Error(`${tool.name} succeeded: ${text}`);
          const { error } = result.structuredContent as {
            error: { code: number; data?: Record<string, unknown>; message: string };
          };
          const data = error.data ?? {};
          const { reason, recovery } = data as { reason?: string; recovery?: { hint: string } };
          return {
            code: error.code,
            data,
            hint: recovery?.hint,
            message: error.message,
            reason,
            text,
          };
        },
        logged: () =>
          [allText(handlerLogs.map(({ calls }) => calls)), allText(log.records), serverLog()].join(
            '\n',
          ),
        replaceCopy: (file) =>
          withFile(paths[file], (db) => {
            db.exec('UPDATE loaded SET revision = revision + 1');
          }),
        requests: () => upstream.calls.map(({ request }) => `${request.method} ${request.url}`),
      };
    },
  };
}
