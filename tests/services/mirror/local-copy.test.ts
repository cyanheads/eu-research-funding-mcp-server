/**
 * @fileoverview Tests for the local copy as a whole, in one process: manager, queue, lock, build job,
 * loaders, and reads are the real ones, and only the hosts of the sources are replaced.
 * @module tests/services/mirror/local-copy.test
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { buildDataset } from '@/jobs/build-dataset.js';
import type { BuildExit, BuildRunner } from '@/services/mirror/build-runner.js';
import { createMirrorManager } from '@/services/mirror/mirror-manager.js';
import { mirrorPaths } from '@/services/mirror/paths.js';
import type { BuildLog, MirrorManager } from '@/services/mirror/types.js';
import { callList, listedGrant, topicFile } from '../../fixtures/portal.js';
import { deliverableBundle, projectBundle } from '../../helpers/cordis-bundle.js';
import { until } from '../../helpers/fake-builds.js';
import { portalRoutes } from '../../helpers/fake-portal.js';
import {
  notModified,
  requestsTo,
  Silence,
  sourceAnswer,
  wholeFile,
} from '../../helpers/fake-source.js';
import { createInProcessReaderPool } from '../../helpers/in-process-reader-pool.js';
import { callScope } from '../../helpers/live-request.js';
import { recordedLog, stateOf, withFile } from '../../helpers/mirror.js';
import { installRoutes } from '../../helpers/upstream.js';
import { zipOf } from '../../helpers/zip-file.js';

// Pauses between two looks are short here, and the clock is the real one.
vi.mock('node:timers/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:timers/promises')>();
  const pause: typeof actual.setTimeout = (delayMs, value, options) =>
    actual.setTimeout(Math.min(delayMs ?? 0, 5), value, options);
  return { ...actual, setTimeout: pause };
});

const MONDAY = 'Mon, 14 Dec 2026 16:56:42 GMT';
const TUESDAY = 'Tue, 15 Dec 2026 10:00:00 GMT';

const DATA = 'https://cordis.europa.eu/data/';
const PROJECTS = `${DATA}cordis-HORIZONprojects-csv.zip`;
const PLANS = `${DATA}cordis-HORIZONprojectDeliverables-csv.zip`;

// The settings are read once per process, so every server of this file has the same directory.
const root = mkdtempSync(path.join(tmpdir(), 'local-copy-'));
vi.stubEnv('EURESEARCH_MIRROR_DIR', root);
const paths = mirrorPaths(root);

beforeEach(() => {
  // Registered first, so that it runs after the servers of the test have stopped.
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
});

afterAll(() => {
  vi.unstubAllEnvs();
});

/** Runs the build job in this process. */
function jobsHere(log: BuildLog): BuildRunner {
  let stopping: AbortController | undefined;
  let running: Promise<BuildExit> | undefined;
  return {
    run(dataset) {
      stopping = new AbortController();
      running = buildDataset(dataset, { log, signal: stopping.signal });
      return running;
    },
    async stop() {
      stopping?.abort();
      await running;
    },
  };
}

async function server() {
  const log = recordedLog();
  const reader = createInProcessReaderPool(paths);
  const manager = createMirrorManager({ eager: false, log, paths, reader, runner: jobsHere(log) });
  onTestFinished(async () => {
    await manager.stop();
    await reader.close();
  });
  await manager.start();
  return { log, manager, reader };
}

const projects = (...acronyms: string[]) =>
  zipOf(
    projectBundle(acronyms.map((acronym, index) => ({ id: String(101000001 + index), acronym }))),
  );

const plans = zipOf(deliverableBundle([{ projectID: '101000001', description: 'A plan' }]));

const loadedIds = async (manager: MirrorManager) =>
  (await manager.loaded(callScope().signal)).map(({ dataset }) => dataset);

describe('the first question', () => {
  it('about calls is answered from the list, and the details follow', async () => {
    const topic = 'HORIZON-INV-2026-01-01';
    installRoutes(
      {
        match: /\/referenceData\/grantsTenders\.json$/,
        respond: (request) =>
          request.method === 'HEAD'
            ? sourceAnswer(request, { etag: '"1"' }, [])
            : sourceAnswer(request, {}, [callList([listedGrant({ identifier: topic })])]),
      },
      portalRoutes({ [topic]: { file: topicFile(), etag: '"2"' } }),
    );
    const { manager, reader } = await server();
    const need = { all: ['calls'], also: ['call_details'] } as const;
    const { loaded, pending } = await manager.ensure(need, callScope());
    expect(loaded.map(({ dataset, rows }) => [dataset, rows])).toEqual([['calls', 1]]);
    expect(pending).toEqual(['call_details']);

    await until(async () => (await loadedIds(manager)).length === 2);
    const { lookups, revision } = await reader.read(
      'calls.get',
      { today: '2026-06-15', topics: [topic] },
      callScope().signal,
    );
    expect(revision).toBe(2);
    expect(lookups).toMatchObject([{ call: { topic, budget_eur: 10_000_000 } }]);
  });
});

describe('a refresh', () => {
  it('replaces the copy that calls go on reading until then', async () => {
    let answer = wholeFile(projects('OLD', 'SAME'), MONDAY);
    installRoutes({ match: PROJECTS, respond: (request) => answer(request) });
    const { manager, reader } = await server();
    const need = { all: ['projects:HORIZON'] } as const;
    await manager.ensure(need, callScope());
    await until(async () => (await stateOf(paths, 'projects:HORIZON'))?.state === 'done');

    const acronyms = async () => {
      const args = { projects: ['101000001', '101000002'] };
      const answers = await reader.read('cordis.identifyProjects', args, callScope().signal);
      return answers.projects.map(({ project }) => project?.acronym ?? null);
    };
    const yesterday = Date.now() - 25 * 60 * 60_000;
    await withFile(paths.state, (db) =>
      db.prepare('UPDATE build SET checked_at = ?').run(yesterday),
    );
    const goOn = Promise.withResolvers<void>();
    answer = wholeFile(projects('NEW'), TUESDAY, () => goOn.promise);
    expect((await manager.ensure(need, callScope())).revisions.cordis).toBe(1);
    await until(async () => (await stateOf(paths, 'projects:HORIZON'))?.step === 'download');
    expect((await manager.ensure(need, callScope())).revisions.cordis).toBe(1);
    expect(await acronyms()).toEqual(['OLD', 'SAME']);

    goOn.resolve();
    await until(async () => (await manager.ensure(need, callScope())).revisions.cordis === 2);
    expect(await acronyms()).toEqual(['NEW', null]);
  });
});

describe('two servers on one directory', () => {
  /** Answers with a whole file, or that it is unchanged when the request names its version. */
  const asCordis = (content: Buffer) => (request: Request) =>
    request.headers.get('if-modified-since') === MONDAY
      ? (notModified as (request: Request) => Response)(request)
      : wholeFile(content, MONDAY)(request);

  it('answer both callers, and send for each file once', async () => {
    const upstream = installRoutes(
      { match: PROJECTS, respond: asCordis(projects('WIND')) },
      { match: PLANS, respond: asCordis(plans) },
    );
    const [a, b] = [await server(), await server()];
    const need = { all: ['projects:HORIZON', 'deliverables:HORIZON'] } as const;
    const answers = await Promise.all(
      [a, b].map(({ manager }) => manager.ensure(need, callScope())),
    );
    for (const { loaded } of answers) expect(loaded).toHaveLength(2);
    const whole = requestsTo(upstream).filter((request) => !('if-modified-since' in request));
    expect(whole).toHaveLength(2);
    const problems = [...a.log.records, ...b.log.records].filter(({ level }) => level !== 'info');
    expect(problems).toEqual([]);
  });

  it('hand over a build when one stops, and the other goes on where its download ended', async () => {
    const content = projects('WIND');
    const silence = new Silence();
    const headers = { 'last-modified': MONDAY };
    const rest = {
      'content-length': content.length - 50,
      'content-range': `bytes 50-${content.length - 1}/${content.length}`,
    };
    const upstream = installRoutes(
      {
        match: PROJECTS,
        once: true,
        respond: (request) =>
          sourceAnswer(request, { ...headers, 'content-length': content.length }, [
            content.subarray(0, 50),
            silence,
          ]),
      },
      {
        match: PROJECTS,
        once: true,
        respond: (request) =>
          sourceAnswer(request, { ...headers, ...rest }, [content.subarray(50)], 206),
      },
    );
    const [a, b] = [await server(), await server()];
    const need = { all: ['projects:HORIZON'] } as const;
    const first = expect(a.manager.ensure(need, callScope())).rejects.toThrow('stopping');
    await silence.begun;
    const second = b.manager.ensure(need, callScope());
    await a.manager.stop();
    await first;
    expect((await second).loaded).toMatchObject([{ dataset: 'projects:HORIZON', rows: 1 }]);
    expect(requestsTo(upstream)[1]).toMatchObject({ range: 'bytes=50-', 'if-range': MONDAY });
  });
});
