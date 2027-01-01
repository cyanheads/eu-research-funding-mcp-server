/**
 * @fileoverview Tests for one build from its source to its rows: the real download, loaders, lock,
 * and SQLite files, with the hosts replaced.
 * @module tests/jobs/build-dataset.test
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { open, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openSqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import type { FetchMockResponder } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { buildDataset } from '@/jobs/build-dataset.js';
import { loadCalls } from '@/services/calls/load-calls.js';
import { acquireBuildLock, isBuildLockHeld } from '@/services/mirror/build-lock.js';
import { mirrorPaths } from '@/services/mirror/paths.js';
import { CALLS_DDL } from '@/services/mirror/schema.js';
import type { DatasetId } from '@/services/mirror/types.js';
import { callList, listedGrant, topicFile } from '../fixtures/portal.js';
import {
  projectFacetResponse,
  projectHit,
  projectPageResponse,
} from '../fixtures/project-calls.js';
import { allText } from '../helpers/captured-text.js';
import { deliverableBundle, projectBundle } from '../helpers/cordis-bundle.js';
import { portalRoutes } from '../helpers/fake-portal.js';
import {
  type BodyPart,
  connectionLost,
  notModified,
  requestsTo,
  Silence,
  sourceAnswer,
  wholeFile,
} from '../helpers/fake-source.js';
import {
  damageTable,
  type RecordedLog,
  recordedLog,
  rowsOf,
  stateOf,
  withFile,
} from '../helpers/mirror.js';
import { answerRequests, htmlPage, installRoutes, noAnswer } from '../helpers/upstream.js';
import { withFlippedByte, zipOf } from '../helpers/zip-file.js';

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, open: vi.fn(actual.open), rename: vi.fn(actual.rename) };
});

// The next schema version, so that there can be an older one.
vi.mock('@/services/mirror/schema.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/mirror/schema.js')>()),
  MIRROR_SCHEMA_VERSION: 2,
}));

const NOW = Date.parse('2026-12-20T12:00:00Z');
const MONDAY = 'Mon, 14 Dec 2026 16:56:42 GMT';
const TUESDAY = 'Tue, 15 Dec 2026 10:00:00 GMT';
const SECRET = 'secret-value';

// The settings are read once per process, so every build of this file has the same directory.
const root = mkdtempSync(path.join(tmpdir(), 'build-'));
vi.stubEnv('EURESEARCH_MIRROR_DIR', root);
vi.stubEnv('OPENAIRE_CLIENT_ID', 'client-value');
vi.stubEnv('OPENAIRE_CLIENT_SECRET', SECRET);
const paths = mirrorPaths(root);

let log: RecordedLog;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  log = recordedLog();
});

afterEach(async () => {
  vi.useRealTimers();
  // Whatever a build did, nothing it left for callers names a place, an address, or a credential.
  const isReadable = existsSync(paths.state) && statSync(paths.state).isFile();
  const kept = isReadable ? await rowsOf(paths.state, 'SELECT * FROM build') : [];
  const isHeld = await isBuildLockHeld(paths.buildLock).catch(() => false);
  rmSync(root, { recursive: true, force: true });
  expect(allText(kept)).not.toMatch(/\/|\\|\.zip|\?|-value/);
  expect(isHeld).toBe(false);
});

afterAll(() => {
  vi.unstubAllEnvs();
});

const build = (id: DatasetId, signal = new AbortController().signal) =>
  buildDataset(id, { log, signal });

const DELIVERABLES = 'deliverables:HORIZON';
const PLANS = 'cordis-HORIZONprojectDeliverables-csv.zip';

/** A bundle of deliverables with these titles. */
const plans = (...titles: string[]) =>
  zipOf(deliverableBundle(titles.map((description) => ({ projectID: '101000001', description }))));

const loadedRows = (file: 'calls' | 'cordis' = 'cordis') =>
  rowsOf(paths[file], 'SELECT * FROM loaded ORDER BY revision');

const titles = async () =>
  (await rowsOf<{ title: string }>(paths.cordis, 'SELECT title FROM doc ORDER BY pk')).map(
    ({ title }) => title,
  );

const downloads = () => (existsSync(paths.downloads) ? readdirSync(paths.downloads).sort() : []);

/** Step and code of a failure, which the log gives beside the details. */
const codeAndStep = ({ code, step }: { code?: string; step?: string }) => ({ code, step });

/** Loads the titles as the first version of the dataset, for builds that come after it. */
async function givenACopy(...content: string[]): Promise<void> {
  const upstream = answerRequests(wholeFile(plans(...content), MONDAY));
  expect(await build(DELIVERABLES)).toBe('finished');
  upstream.restore();
  log.records.length = 0;
}

it('replaces project calls with their index only after a complete read, independently of the grant list', async () => {
  const page = projectPageResponse;
  const facets = projectFacetResponse;
  const one = projectHit('1', { description: ['oldcarbon'] });
  const two = projectHit('2', { description: ['newcarbon'] });
  answerRequests(
    facets(),
    page([one]),
    facets(),
    page([two], 2),
    facets(),
    page([two]),
    facets(),
    page([]),
  );
  const topics = () => rowsOf(paths.calls, 'SELECT topic FROM call_topic');
  expect(await build('project_calls')).toBe('finished');
  expect(await loadedRows('calls')).toMatchObject([
    { dataset: 'project_calls', rows: 1, revision: 1 },
  ]);
  expect(await build('project_calls')).toBe('failed');
  expect(await topics()).toEqual([{ topic: '1' }]);
  expect(await loadedRows('calls')).toMatchObject([{ rows: 1, revision: 1 }]);
  expect(await build('project_calls')).toBe('finished');
  expect(await topics()).toEqual([{ topic: '2' }]);
  expect(
    await rowsOf(
      paths.calls,
      "SELECT rowid FROM project_call_fts WHERE project_call_fts MATCH 'oldcarbon'",
    ),
  ).toEqual([]);
  expect(
    await rowsOf(
      paths.calls,
      "SELECT rowid FROM project_call_fts WHERE project_call_fts MATCH 'newcarbon'",
    ),
  ).toHaveLength(1);
  expect(await build('project_calls')).toBe('failed');
  expect(await loadedRows('calls')).toMatchObject([{ rows: 1, revision: 2 }]);
  expect(await topics()).toEqual([{ topic: '2' }]);
  expect(await rowsOf(paths.calls, 'SELECT description FROM call_detail')).toEqual([
    { description: 'newcarbon' },
  ]);
});

describe('a build of a bundle', () => {
  it('loads the rows, says so in both files, and deletes the download', async () => {
    const steps: unknown[] = [];
    const noteStep = async () => {
      steps.push((await stateOf(paths, DELIVERABLES))?.step);
    };
    const answer = wholeFile(plans('Plan A', 'Plan B'), MONDAY, noteStep);
    answerRequests(async (request) => {
      await noteStep();
      return answer(request);
    });

    expect(await build(DELIVERABLES)).toBe('finished');
    expect(steps).toEqual(['check', 'download']);
    expect(await titles()).toEqual(['Plan A', 'Plan B']);
    expect(await loadedRows()).toEqual([
      {
        dataset: DELIVERABLES,
        source_last_modified: MONDAY,
        source_etag: null,
        loaded_at: '2026-12-20T12:00:00.000Z',
        rows: 2,
        revision: 1,
      },
    ]);
    expect(await stateOf(paths, DELIVERABLES)).toEqual({
      dataset: DELIVERABLES,
      state: 'done',
      step: null,
      attempts: 0,
      checked_at: NOW,
      failure: null,
    });
    expect(downloads()).toEqual([]);
    expect(log.records).toEqual([
      {
        level: 'info',
        message: 'Loaded a dataset.',
        data: { dataset: DELIVERABLES, duration_ms: 0, rows: 2 },
      },
    ]);
  });

  it('leaves statistics for the query planner, and an empty write-ahead log', async () => {
    await givenACopy('Plan A');
    // The last connection to a file deletes its log, so another one has to be open to see it.
    const reader = await openSqliteHandle(paths.cordis);
    onTestFinished(() => reader.close());
    answerRequests(wholeFile(plans('Plan B'), TUESDAY));
    expect(await build(DELIVERABLES)).toBe('finished');
    expect(statSync(`${paths.cordis}-wal`).size).toBe(0);
    expect(reader.prepare('SELECT title FROM doc').all()).toEqual([{ title: 'Plan B' }]);
    expect(reader.prepare("SELECT tbl FROM sqlite_stat1 WHERE tbl = 'doc'").all()).not.toEqual([]);
  });

  it('changes nothing but the time of the check when the source is unchanged', async () => {
    await givenACopy('Plan A');
    const before = await loadedRows();
    vi.setSystemTime(NOW + 60_000);
    const upstream = answerRequests(notModified);
    expect(await build(DELIVERABLES)).toBe('finished');
    expect(requestsTo(upstream)).toEqual([
      { method: 'GET', 'accept-encoding': 'identity', 'if-modified-since': MONDAY },
    ]);
    expect(await loadedRows()).toEqual(before);
    expect(await stateOf(paths, DELIVERABLES)).toMatchObject({
      state: 'done',
      checked_at: NOW + 60_000,
    });
    expect(log.records.map(({ message }) => message)).toEqual([
      'The source of a dataset has not changed.',
    ]);
  });

  it('replaces the rows of a changed source, and raises the revision of the file with each load', async () => {
    await givenACopy('Plan A', 'Plan B');
    answerRequests(
      wholeFile(zipOf(projectBundle([{ id: '101000001', acronym: 'WIND' }])), MONDAY),
      wholeFile(plans('Plan C'), TUESDAY),
    );
    expect(await build('projects:HORIZON')).toBe('finished');
    expect(await build(DELIVERABLES)).toBe('finished');
    expect(await titles()).toEqual(['Plan C']);
    expect(await rowsOf(paths.cordis, 'SELECT acronym FROM project')).toEqual([
      { acronym: 'WIND' },
    ]);
    expect(await loadedRows()).toMatchObject([
      { dataset: 'projects:HORIZON', revision: 2, rows: 1 },
      { dataset: DELIVERABLES, revision: 3, rows: 1, source_last_modified: TUESDAY },
    ]);
  });

  it('deletes the unused copy of an older schema version after a load, and not after a check', async () => {
    await givenACopy('Plan A');
    const old = mirrorPaths(root, 1).version;
    mkdirSync(old);
    writeFileSync(path.join(old, 'calls.sqlite'), 'x');
    const longAgo = new Date(NOW - 8 * 86_400_000);
    for (const file of [path.join(old, 'calls.sqlite'), old]) utimesSync(file, longAgo, longAgo);

    answerRequests(notModified, wholeFile(plans('Plan B'), TUESDAY));
    await build(DELIVERABLES);
    expect(existsSync(old)).toBe(true);
    await build(DELIVERABLES);
    expect(existsSync(old)).toBe(false);
  });
});

describe('a build of the calls', () => {
  const TOPIC = 'HORIZON-INV-2026-01-01';
  const LIST =
    'https://ec.europa.eu/info/funding-tenders/opportunities/data/referenceData/grantsTenders.json';

  const listRoute = (content: string) => ({
    match: LIST,
    respond: (request: Request) =>
      request.method === 'HEAD'
        ? sourceAnswer(request, { etag: '"list-1"', 'last-modified': MONDAY }, [])
        : sourceAnswer(request, { 'content-encoding': 'gzip', 'content-length': 5 }, [content]),
  });

  it('loads the list, and then the details of its topics', async () => {
    installRoutes(
      listRoute(callList([listedGrant({ identifier: TOPIC })])),
      portalRoutes({ [TOPIC]: { file: topicFile(), etag: '"topic-1"' } }),
    );
    expect(await build('calls')).toBe('finished');
    vi.setSystemTime(NOW + 60_000);
    expect(await build('call_details')).toBe('finished');
    expect(await loadedRows('calls')).toEqual([
      {
        dataset: 'calls',
        source_etag: '"list-1"',
        source_last_modified: MONDAY,
        loaded_at: '2026-12-20T12:00:00.000Z',
        rows: 1,
        revision: 1,
      },
      {
        dataset: 'call_details',
        source_etag: null,
        source_last_modified: null,
        loaded_at: '2026-12-20T12:01:00.000Z',
        rows: 1,
        revision: 2,
      },
    ]);
    expect(
      await rowsOf(paths.calls, 'SELECT topic, detail_loaded, budget_eur FROM call_topic'),
    ).toEqual([{ topic: TOPIC, detail_loaded: 1, budget_eur: 10_000_000 }]);
    expect(existsSync(paths.cordis)).toBe(false);
    expect(downloads()).toEqual([]);
  });

  it('cannot load details without a list, and creates no file for them', async () => {
    answerRequests();
    expect(await build('call_details')).toBe('failed');
    expect(await stateOf(paths, 'call_details')).toMatchObject({
      state: 'failed',
      failure: {
        step: 'check',
        code: 'calls_not_loaded',
        message: 'The call list, which names the topics to read, is not loaded.',
      },
    });
    expect(existsSync(paths.calls)).toBe(false);
  });

  it('deletes a list that is not whole', async () => {
    const content = callList([listedGrant()]);
    installRoutes(listRoute(content.slice(0, -10)));
    expect(await build('calls')).toBe('failed');
    expect((await stateOf(paths, 'calls'))?.failure).toMatchObject({
      step: 'read',
      code: 'corrupt_download',
    });
    expect(downloads()).toEqual([]);
  });
});

describe('a build that fails', () => {
  /** Fails one build of the dataset, and gives what `state.sqlite` says about it. */
  async function failureOf(answers: readonly FetchMockResponder[]) {
    const upstream = answerRequests(...answers);
    expect(await build(DELIVERABLES)).toBe('failed');
    upstream.restore();
    const record = await stateOf(paths, DELIVERABLES);
    expect(record?.state).toBe('failed');
    return record?.failure;
  }

  const CUT = plans('Plan B');
  const cut: FetchMockResponder = (request) =>
    sourceAnswer(request, { 'content-length': CUT.length, 'last-modified': TUESDAY }, [
      CUT.subarray(0, 100),
      connectionLost(),
    ]);

  it.each<[string, () => FetchMockResponder, object, readonly string[]]>([
    [
      'a source that is down',
      () => htmlPage(503),
      {
        step: 'check',
        code: 'source_unreachable',
        message: 'cordis.europa.eu could not be read: it answered with status 503.',
      },
      [],
    ],
    [
      'a transfer that is cut',
      () => cut,
      {
        step: 'download',
        code: 'source_unreachable',
        message: 'cordis.europa.eu could not be read: the connection failed (ECONNRESET).',
      },
      [`${PLANS}.note`, `${PLANS}.part`],
    ],
    [
      'a file of the wrong size',
      () => (request) =>
        sourceAnswer(request, { 'content-length': 9, 'last-modified': TUESDAY }, ['0123456789']),
      {
        step: 'download',
        code: 'corrupt_download',
        message: 'The file from cordis.europa.eu has 10 bytes instead of 9.',
      },
      [],
    ],
    [
      'a file with a wrong checksum',
      () => wholeFile(withFlippedByte(plans('Plan B'), 'projectDeliverables.csv'), TUESDAY),
      { step: 'read', code: 'corrupt_download' },
      [],
    ],
    [
      'a file of an unknown format',
      () => wholeFile(zipOf({ 'plans.csv': '"other";"columns"\n' }), TUESDAY),
      { step: 'read', code: 'unexpected_format' },
      [PLANS, `${PLANS}.note`],
    ],
  ])('on %s keeps the copy it has, and tries again in a minute', async (_, answer, cause, left) => {
    await givenACopy('Plan A');
    const before = await loadedRows();
    expect(await failureOf([answer()])).toMatchObject({
      ...cause,
      next_attempt_at: '2026-12-20T12:01:00.000Z',
    });
    expect(await loadedRows()).toEqual(before);
    expect(await titles()).toEqual(['Plan A']);
    expect(downloads()).toEqual(left);
    expect(log.records).toMatchObject([
      {
        level: 'error',
        message: 'A build failed.',
        data: { dataset: DELIVERABLES, ...codeAndStep(cause) },
      },
    ]);
  });

  it('keeps a file of an unknown format, and does not download it again while the source is unchanged', async () => {
    const strange = zipOf({ 'plans.csv': '"other";"columns"\n' });
    await failureOf([wholeFile(strange, TUESDAY)]);
    expect(await failureOf([notModified])).toMatchObject({
      step: 'read',
      code: 'unexpected_format',
    });
    expect((await stateOf(paths, DELIVERABLES))?.attempts).toBe(2);

    const upstream = answerRequests(wholeFile(plans('Plan C'), 'Wed, 16 Dec 2026 10:00:00 GMT'));
    expect(await build(DELIVERABLES)).toBe('finished');
    expect(requestsTo(upstream)).toMatchObject([{ 'if-modified-since': TUESDAY }]);
    expect(await titles()).toEqual(['Plan C']);
    expect(await stateOf(paths, DELIVERABLES)).toMatchObject({
      state: 'done',
      attempts: 0,
      failure: null,
    });
  });

  it('gives back the disk space of a load that did not finish, while a reader is open', async () => {
    await givenACopy('Plan A');
    const reader = await openSqliteHandle(paths.cordis);
    onTestFinished(() => reader.close());
    // More than the page cache of 16 MB holds, so that rows are written before the last one fails.
    const long = Array.from({ length: 20_000 }, (_, n) => ({
      projectID: '101000001',
      description: `Plan ${n} ${'for the invented field tests '.repeat(40)}`,
    }));
    const bundle = zipOf(deliverableBundle([...long, { projectID: '', description: 'Plan Z' }]));
    answerRequests(wholeFile(bundle, TUESDAY));
    expect(await build(DELIVERABLES)).toBe('failed');
    expect(await stateOf(paths, DELIVERABLES)).toMatchObject({
      failure: { code: 'unexpected_format' },
    });
    expect(statSync(`${paths.cordis}-wal`).size).toBe(0);
    expect(reader.prepare('SELECT title FROM doc').all()).toEqual([{ title: 'Plan A' }]);
  });

  it('resumes a cut transfer at the next attempt', async () => {
    await failureOf([cut]);
    const upstream = answerRequests((request) =>
      sourceAnswer(
        request,
        {
          'content-length': CUT.length - 100,
          'content-range': `bytes 100-${CUT.length - 1}/${CUT.length}`,
          'last-modified': TUESDAY,
        },
        [CUT.subarray(100)],
        206,
      ),
    );
    expect(await build(DELIVERABLES)).toBe('finished');
    expect(requestsTo(upstream)).toMatchObject([{ range: 'bytes=100-', 'if-range': TUESDAY }]);
    expect(await titles()).toEqual(['Plan B']);
  });

  it('says that the disk is full, and keeps what fitted', async () => {
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
    vi.mocked(open).mockImplementationOnce(async (...args) => {
      const file = await actual.open(...args);
      const append = file.appendFile.bind(file);
      let written = 0;
      file.appendFile = async (content) => {
        written += Buffer.byteLength(content as Uint8Array);
        if (written <= 100) return append(content);
        throw Object.assign(
          new Error(`ENOSPC: no space left on device, write '${paths.downloads}'`),
          {
            code: 'ENOSPC',
          },
        );
      };
      return file;
    });
    const content = plans('Plan A');
    const parts: BodyPart[] = [content.subarray(0, 100), content.subarray(100)];
    const failure = await failureOf([
      (request) =>
        sourceAnswer(request, { 'content-length': content.length, 'last-modified': MONDAY }, parts),
    ]);
    expect(failure).toMatchObject({
      step: 'download',
      code: 'disk_full',
      message: 'The disk that holds the local copy is full.',
    });
    expect(readFileSync(path.join(paths.downloads, `${PLANS}.part`))).toEqual(
      content.subarray(0, 100),
    );
    expect(allText(log.records)).toContain('ENOSPC');
  });

  it('says that the directory cannot be used', async () => {
    mkdirSync(root, { recursive: true });
    writeFileSync(path.join(root, 'downloads'), 'A file where a directory has to be.');
    const failure = await failureOf([]);
    expect(failure).toMatchObject({ step: 'check', code: 'storage_error' });
    expect(failure?.message).toMatch(/^The mirror directory cannot be used \(E[A-Z]+\)\.$/);
  });

  const DAMAGED = {
    code: 'damaged_copy',
    message:
      'The local copy is damaged. Stop the server and delete its mirror directory, and it loads everything again.',
  };

  it('says what to do about a damaged copy, and does not touch it', async () => {
    await givenACopy('Plan A');
    const bytes = readFileSync(paths.cordis).fill(7, 0, 4096);
    writeFileSync(paths.cordis, bytes);
    expect(await failureOf([])).toMatchObject({ step: 'check', ...DAMAGED });
    expect(readFileSync(paths.cordis).equals(bytes)).toBe(true);
  });

  it('says the same about damage that only the load meets, and keeps the download', async () => {
    await givenACopy('Plan A');
    await damageTable(paths.cordis, 'doc');
    const failure = await failureOf([wholeFile(plans('Plan B'), TUESDAY)]);
    expect(failure).toMatchObject({ step: 'load', ...DAMAGED });
    expect(downloads()).toEqual([PLANS, `${PLANS}.note`]);
    expect(await loadedRows()).toMatchObject([{ revision: 1 }]);
  });

  it('names the code of another error of SQLite', async () => {
    await withFile(paths.cordis, (db) => db.exec('CREATE TABLE loaded (dataset TEXT)'));
    expect(await failureOf([])).toMatchObject({
      step: 'check',
      code: 'database_error',
      message: 'SQLite could not read or write the local copy (SQLITE_ERROR).',
    });
  });

  it('leaves the details of an unknown error to the log', async () => {
    vi.mocked(open).mockRejectedValueOnce(new Error(`Odd things happen in ${paths.downloads}`));
    expect(await failureOf([wholeFile(plans('Plan A'), MONDAY)])).toMatchObject({
      step: 'download',
      code: 'unexpected_error',
      message: 'An unexpected error, which the server log shows.',
    });
    expect(allText(log.records)).toContain(`Odd things happen in ${paths.downloads}`);
  });

  it('is only logged when its cause cannot be recorded', async () => {
    mkdirSync(paths.state, { recursive: true });
    answerRequests();
    expect(await build(DELIVERABLES)).toBe('failed');
    expect(log.records.at(-1)).toMatchObject({
      level: 'error',
      message: 'A build failed, and its cause could not be recorded.',
      data: { dataset: DELIVERABLES },
    });
  });

  it('is only logged for a dataset that does not exist', async () => {
    expect(await build('projects:FP10' as DatasetId)).toBe('failed');
    expect(allText(log.records)).toContain('There is no dataset projects:FP10.');
    expect(existsSync(paths.version)).toBe(false);
  });
});

describe('a build that is stopped', () => {
  const stopped = async (step: string) => {
    expect(await stateOf(paths, DELIVERABLES)).toMatchObject({
      state: 'running',
      step,
      attempts: 0,
      failure: null,
    });
    expect(log.records).toEqual([
      { level: 'info', message: 'Stopped a build.', data: { dataset: DELIVERABLES, step } },
    ]);
  };

  it('during the download keeps what arrived, and records no failure', async () => {
    const content = plans('Plan A');
    const silence = new Silence();
    const stop = new AbortController();
    answerRequests((request) =>
      sourceAnswer(request, { 'content-length': content.length, 'last-modified': MONDAY }, [
        content.subarray(0, 100),
        silence,
      ]),
    );
    const exit = build(DELIVERABLES, stop.signal);
    await silence.begun;
    stop.abort();
    expect(await exit).toBe('failed');
    await stopped('download');
    expect(downloads()).toEqual([`${PLANS}.note`, `${PLANS}.part`]);
  });

  it('before the load keeps the file, which the next build uses', async () => {
    const { rename: move } =
      await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
    const stop = new AbortController();
    // The last thing that happens to a download.
    vi.mocked(rename).mockImplementationOnce(async (from, to) => {
      await move(from, to);
      stop.abort();
    });
    const upstream = answerRequests(wholeFile(plans('Plan A'), MONDAY));
    expect(await build(DELIVERABLES, stop.signal)).toBe('failed');
    upstream.restore();
    await stopped('load');
    expect(existsSync(paths.cordis)).toBe(false);

    answerRequests(notModified);
    expect(await build(DELIVERABLES)).toBe('finished');
    expect(await titles()).toEqual(['Plan A']);
  });

  it('after the load is over is finished', async () => {
    const old = mirrorPaths(root, 1).version;
    mkdirSync(old, { recursive: true });
    writeFileSync(path.join(old, 'calls.sqlite'), 'x');
    const longAgo = new Date(NOW - 8 * 86_400_000);
    for (const file of [path.join(old, 'calls.sqlite'), old]) utimesSync(file, longAgo, longAgo);
    const stop = new AbortController();
    log.info = (message) => {
      if (message.includes('older schema version')) stop.abort();
    };
    answerRequests(wholeFile(plans('Plan A'), MONDAY));
    expect(await build(DELIVERABLES, stop.signal)).toBe('finished');
    expect(stop.signal.aborted).toBe(true);
    expect(await stateOf(paths, DELIVERABLES)).toMatchObject({ state: 'done', checked_at: NOW });
  });

  it('while it reads call details keeps the list as it is', async () => {
    const stop = new AbortController();
    await withFile(paths.calls, (db) => {
      db.exec(CALLS_DDL);
      db.exec("INSERT INTO loaded VALUES ('calls', NULL, NULL, '2026-12-20', 1, 1)");
    });
    const file = path.join(root, 'list.json');
    writeFileSync(file, callList([listedGrant()]));
    await withFile(paths.calls, (db) => db.transaction(() => loadCalls(db, file, '2026-12-20')));
    answerRequests((request) => {
      const answer = noAnswer(request);
      stop.abort();
      return answer;
    });
    expect(await build('call_details', stop.signal)).toBe('failed');
    expect(await stateOf(paths, 'call_details')).toMatchObject({
      state: 'running',
      step: 'download',
      failure: null,
    });
    expect(await loadedRows('calls')).toHaveLength(1);
  });
});

describe('the lock', () => {
  it('ends a build at once when another one holds it, before it changes or asks anything', async () => {
    // The lock is tried for a while, by the clock.
    vi.useRealTimers();
    const lock = await acquireBuildLock(paths.buildLock);
    onTestFinished(() => lock?.release());
    answerRequests();
    expect(await build(DELIVERABLES)).toBe('lock_busy');
    expect(await stateOf(paths, DELIVERABLES)).toBeUndefined();
    expect(log.records).toEqual([]);
    lock?.release();
  });

  it('is held from the first request to the last step', async () => {
    const held: boolean[] = [];
    const look = async () => {
      held.push(await isBuildLockHeld(paths.buildLock));
    };
    answerRequests(wholeFile(plans('Plan A'), MONDAY, look));
    await build(DELIVERABLES);
    expect(held).toEqual([true]);
    expect(await isBuildLockHeld(paths.buildLock)).toBe(false);
  });
});
