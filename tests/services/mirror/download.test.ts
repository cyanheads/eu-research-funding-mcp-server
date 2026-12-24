/**
 * @fileoverview Tests for getting a source file to disk: whether it changed, what a cut transfer
 * leaves, how it goes on, and which files are used again.
 * @module tests/services/mirror/download.test
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import type { FetchMockResponder } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type DownloadRequest,
  downloadSource,
  removeDownload,
} from '@/services/mirror/download.js';
import { type Dataset, findDataset } from '@/services/mirror/programmes.js';
import type { SourceVersion } from '@/services/mirror/types.js';
import {
  type BodyPart,
  connectionLost,
  requestsTo,
  Silence,
  type SourceHeaders,
  sourceAnswer,
} from '../../helpers/fake-source.js';
import { tempMirror } from '../../helpers/mirror.js';
import { answerRequests, htmlPage } from '../../helpers/upstream.js';

const MONDAY = 'Mon, 14 Dec 2026 16:56:42 GMT';
const TUESDAY = 'Tue, 15 Dec 2026 10:00:00 GMT';

/** 30 bytes, and another file of the same length. */
const FILE = 'The first content of a bundle.';
const NEWER_FILE = 'What it holds since yesterday.';

const BUNDLE = 'cordis-HORIZONprojects-csv.zip';
const LIST = 'grantsTenders.json';

const of = (last_modified: string | null, etag: string | null = null): SourceVersion => ({
  etag,
  last_modified,
});

function dataset(id: string): Dataset {
  const found = findDataset(id);
  if (!found) throw new Error(`There is no dataset ${id}.`);
  return found;
}

let directory: string;

beforeEach(() => {
  directory = tempMirror().downloads;
});

const download = (id: string, overrides: Partial<DownloadRequest> = {}) =>
  downloadSource({
    dataset: dataset(id),
    directory,
    loaded: null,
    signal: new AbortController().signal,
    ...overrides,
  });

const downloadBundle = (overrides?: Partial<DownloadRequest>) =>
  download('projects:HORIZON', overrides);

const downloadList = (overrides?: Partial<DownloadRequest>) => download('calls', overrides);

/** The content of every file in the directory, by its name. */
const filesThere = () =>
  Object.fromEntries(
    readdirSync(directory).map((name) => [name, readFileSync(path.join(directory, name), 'utf8')]),
  );

const noteOf = (last_modified: string | null, length: number | null, etag: string | null = null) =>
  JSON.stringify({ etag, last_modified, length });

/** Leaves files as an earlier attempt would. */
function leave(files: Readonly<Record<string, string>>): void {
  mkdirSync(directory, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(directory, name), content);
  }
}

/** The whole file, as CORDIS sends it. */
const whole =
  (
    content: string,
    modified: string | undefined,
    headers: SourceHeaders = {},
  ): FetchMockResponder =>
  (request) =>
    sourceAnswer(
      request,
      { 'content-length': content.length, 'last-modified': modified, ...headers },
      [content.slice(0, 7), content.slice(7)],
    );

/** An answer that says how long the file is and sends something else. */
const odd =
  (parts: readonly BodyPart[], headers: SourceHeaders, status = 200): FetchMockResponder =>
  (request) =>
    sourceAnswer(request, headers, parts, status);

/** The bytes from `from` on, as an answer to a range. */
const rest =
  (
    content: string,
    from: number,
    parts: readonly BodyPart[] = [content.slice(from)],
  ): FetchMockResponder =>
  (request) =>
    sourceAnswer(
      request,
      {
        'content-length': content.length - from,
        'content-range': `bytes ${from}-${content.length - 1}/${content.length}`,
        'last-modified': MONDAY,
      },
      parts,
      206,
    );

const unchanged: FetchMockResponder = () => new Response(null, { status: 304 });

const UNREACHABLE = {
  code: JsonRpcErrorCode.ServiceUnavailable,
  data: { reason: 'source_unreachable' },
};
const CORRUPT = {
  code: JsonRpcErrorCode.SerializationError,
  data: { reason: 'corrupt_download' },
};

/** The first 10 bytes of the file, left by a transfer that was cut. */
const PARTIAL = { [`${BUNDLE}.part`]: FILE.slice(0, 10), [`${BUNDLE}.note`]: noteOf(MONDAY, 30) };
const FINISHED = { [BUNDLE]: FILE, [`${BUNDLE}.note`]: noteOf(MONDAY, 30) };
const FINISHED_NEWER = { [BUNDLE]: NEWER_FILE, [`${BUNDLE}.note`]: noteOf(TUESDAY, 30) };

const PLAIN_GET = { method: 'GET', 'accept-encoding': 'identity' };
const RESUMING_GET = { ...PLAIN_GET, range: 'bytes=10-', 'if-range': MONDAY };

describe('a bundle of CORDIS', () => {
  it('is stored whole, with its version, when nothing is loaded', async () => {
    const upstream = answerRequests(whole(FILE, MONDAY));
    const onTransfer = vi.fn();
    expect(await downloadBundle({ onTransfer })).toEqual({
      path: path.join(directory, BUNDLE),
      version: of(MONDAY),
    });
    expect(filesThere()).toEqual(FINISHED);
    expect(onTransfer).toHaveBeenCalledTimes(1);
    expect(requestsTo(upstream)).toEqual([PLAIN_GET]);
    expect(upstream.calls[0]?.request.url).toBe(`https://cordis.europa.eu/data/${BUNDLE}`);
  });

  it('is not sent again when the loaded copy is of the same version', async () => {
    leave({ [`${BUNDLE}.part`]: 'Of a version that nobody noted.' });
    const upstream = answerRequests(unchanged);
    const onTransfer = vi.fn();
    expect(await downloadBundle({ loaded: of(MONDAY), onTransfer })).toBeNull();
    expect(requestsTo(upstream)).toEqual([{ ...PLAIN_GET, 'if-modified-since': MONDAY }]);
    expect(onTransfer).not.toHaveBeenCalled();
    expect(filesThere()).toEqual({});
  });

  it('is not stored when the source ignores the condition and sends the loaded version', async () => {
    answerRequests(whole(FILE, MONDAY));
    expect(await downloadBundle({ loaded: of(MONDAY) })).toBeNull();
    expect(filesThere()).toEqual({});
  });

  it('is stored when it is newer than the loaded copy', async () => {
    answerRequests(whole(NEWER_FILE, TUESDAY));
    expect(await downloadBundle({ loaded: of(MONDAY) })).toMatchObject({ version: of(TUESDAY) });
    expect(filesThere()).toEqual(FINISHED_NEWER);
  });

  it('is stored without validators or a length, and asked for without a condition', async () => {
    const upstream = answerRequests(odd([FILE], {}), odd([NEWER_FILE], {}));
    expect(await downloadBundle()).toMatchObject({ version: of(null) });
    expect(filesThere()).toEqual({ [BUNDLE]: FILE, [`${BUNDLE}.note`]: noteOf(null, 30) });
    expect(await downloadBundle({ loaded: of(null) })).toMatchObject({ version: of(null) });
    expect(filesThere()).toMatchObject({ [BUNDLE]: NEWER_FILE });
    expect(requestsTo(upstream)).toEqual([PLAIN_GET, PLAIN_GET]);
  });

  it('is not measured against the length of a compressed answer', async () => {
    answerRequests(odd([FILE], { 'content-length': 12, 'content-encoding': 'gzip' }));
    await downloadBundle();
    expect(filesThere()).toMatchObject({ [BUNDLE]: FILE });
  });

  it.each([
    ['shorter', FILE.slice(0, 29)],
    ['longer', `${FILE}!`],
  ])('is deleted when it is %s than announced', async (_, content) => {
    answerRequests(odd([content], { 'content-length': 30, 'last-modified': MONDAY }));
    await expect(downloadBundle()).rejects.toMatchObject({
      ...CORRUPT,
      message: `The file from cordis.europa.eu has ${content.length} bytes instead of 30.`,
    });
    expect(filesThere()).toEqual({});
  });

  it.each<[string, FetchMockResponder]>([
    ['a web page with status 200', htmlPage()],
    ['status 404', htmlPage(404)],
    ['status 500', () => new Response('No.', { status: 500 })],
    ['a 304 that nobody asked for', unchanged],
  ])('cannot be read from %s', async (_, answer) => {
    answerRequests(answer);
    await expect(downloadBundle()).rejects.toMatchObject(UNREACHABLE);
    expect(filesThere()).toEqual({});
  });
});

describe('a transfer of a bundle that was cut', () => {
  it('leaves what arrived, and the next attempt asks for the rest', async () => {
    const upstream = answerRequests(
      odd([FILE.slice(0, 4), FILE.slice(4, 10), connectionLost()], {
        'content-length': 30,
        'last-modified': MONDAY,
      }),
      rest(FILE, 10),
    );
    await expect(downloadBundle()).rejects.toMatchObject(UNREACHABLE);
    expect(filesThere()).toEqual(PARTIAL);

    const onTransfer = vi.fn();
    expect(await downloadBundle({ onTransfer })).toMatchObject({ version: of(MONDAY) });
    expect(filesThere()).toEqual(FINISHED);
    expect(onTransfer).toHaveBeenCalledTimes(1);
    expect(requestsTo(upstream)).toEqual([PLAIN_GET, RESUMING_GET]);
  });

  it('is continued from where the second cut left it', async () => {
    leave(PARTIAL);
    const upstream = answerRequests(
      rest(FILE, 10, [FILE.slice(10, 25), connectionLost()]),
      rest(FILE, 25),
    );
    await expect(downloadBundle()).rejects.toMatchObject(UNREACHABLE);
    await downloadBundle();
    expect(filesThere()).toEqual(FINISHED);
    expect(requestsTo(upstream)[1]).toEqual({ ...RESUMING_GET, range: 'bytes=25-' });
  });

  it('starts over when the source ignores the range', async () => {
    leave(PARTIAL);
    const upstream = answerRequests(whole(FILE, MONDAY));
    await downloadBundle();
    expect(filesThere()).toEqual(FINISHED);
    expect(requestsTo(upstream)).toEqual([RESUMING_GET]);
  });

  it('starts over when the source has a newer file', async () => {
    leave(PARTIAL);
    answerRequests(whole(NEWER_FILE, TUESDAY));
    expect(await downloadBundle({ loaded: of('Sun, 13 Dec 2026 10:00:00 GMT') })).toMatchObject({
      version: of(TUESDAY),
    });
    expect(filesThere()).toEqual(FINISHED_NEWER);
  });

  it('is dropped when the source is back at the loaded version', async () => {
    leave(PARTIAL);
    answerRequests(whole(NEWER_FILE, TUESDAY));
    expect(await downloadBundle({ loaded: of(TUESDAY) })).toBeNull();
    expect(filesThere()).toEqual({});
  });

  it.each<[string, FetchMockResponder]>([
    ['refuses the range with a web page', htmlPage(416)],
    ['sends another part than asked for', rest(FILE, 0)],
    [
      'sends a part of a file of another length',
      odd(['x'], { 'content-range': 'bytes 10-10/11', 'content-length': 1 }, 206),
    ],
    ['sends a part without saying which', odd([FILE.slice(10)], {}, 206)],
  ])('is asked for whole when the source %s', async (_, answer) => {
    leave(PARTIAL);
    const upstream = answerRequests(answer, whole(FILE, MONDAY));
    await downloadBundle({ loaded: of(TUESDAY) });
    expect(filesThere()).toEqual(FINISHED);
    expect(requestsTo(upstream)).toEqual([
      RESUMING_GET,
      { ...PLAIN_GET, 'if-modified-since': TUESDAY },
    ]);
  });

  it('is deleted when the rest has the wrong size', async () => {
    leave(PARTIAL);
    answerRequests(rest(FILE, 10, [FILE.slice(10), '!']));
    await expect(downloadBundle()).rejects.toMatchObject(CORRUPT);
    expect(filesThere()).toEqual({});
  });

  it.each<[string, Record<string, string>]>([
    ['its note was cut short', { [`${BUNDLE}.note`]: noteOf(MONDAY, 30).slice(0, 20) }],
    ['its note is of another form', { [`${BUNDLE}.note`]: '{"length":"30"}' }],
    ['the source gave no date', { [`${BUNDLE}.note`]: noteOf(null, 30) }],
    ['the source gave no length', { [`${BUNDLE}.note`]: noteOf(MONDAY, null) }],
    ['nothing had arrived', { [`${BUNDLE}.part`]: '' }],
    ['more had arrived than the file has', { [`${BUNDLE}.part`]: `${FILE}!` }],
  ])('is not continued when %s', async (_, files) => {
    leave({ ...PARTIAL, ...files });
    const upstream = answerRequests(whole(FILE, MONDAY));
    await downloadBundle();
    expect(filesThere()).toEqual(FINISHED);
    expect(requestsTo(upstream)).toEqual([PLAIN_GET]);
  });

  it('is not continued without its note', async () => {
    leave({ [`${BUNDLE}.part`]: FILE.slice(0, 10) });
    const upstream = answerRequests(whole(FILE, MONDAY));
    await downloadBundle();
    expect(filesThere()).toEqual(FINISHED);
    expect(requestsTo(upstream)).toEqual([PLAIN_GET]);
  });
});

describe('a transfer that stops', () => {
  const headers = { 'content-length': 30, 'last-modified': MONDAY };

  afterEach(() => {
    vi.useRealTimers();
  });

  it('because the source falls silent is a failure after 60 seconds, and keeps what arrived', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const silence = new Silence();
    answerRequests(odd([FILE.slice(0, 10), silence], headers));
    const failed = expect(downloadBundle()).rejects.toMatchObject({
      ...UNREACHABLE,
      message: 'cordis.europa.eu could not be read: it sent nothing for 60 seconds.',
    });
    await silence.begun;
    vi.advanceTimersByTime(60_000);
    await failed;
    expect(filesThere()).toEqual(PARTIAL);
  });

  it('because it is cancelled rejects with the reason, and keeps what arrived', async () => {
    const silence = new Silence();
    const stop = new AbortController();
    const reason = new Error('Not needed any more.');
    answerRequests(odd([FILE.slice(0, 10), silence], headers));
    const failed = expect(downloadBundle({ signal: stop.signal })).rejects.toBe(reason);
    await silence.begun;
    stop.abort(reason);
    await failed;
    expect(filesThere()).toEqual(PARTIAL);
  });
});

describe('a finished bundle left by an earlier attempt', () => {
  it('is used again when the source is unchanged', async () => {
    leave(FINISHED);
    const upstream = answerRequests(unchanged);
    const onTransfer = vi.fn();
    expect(await downloadBundle({ loaded: of(TUESDAY), onTransfer })).toEqual({
      path: path.join(directory, BUNDLE),
      version: of(MONDAY),
    });
    // Asked with the version of the file, not with that of the loaded copy.
    expect(requestsTo(upstream)).toEqual([{ ...PLAIN_GET, 'if-modified-since': MONDAY }]);
    expect(onTransfer).not.toHaveBeenCalled();
    expect(filesThere()).toEqual(FINISHED);
  });

  it('is replaced when the source has changed', async () => {
    leave(FINISHED);
    answerRequests(whole(NEWER_FILE, TUESDAY));
    expect(await downloadBundle()).toMatchObject({ version: of(TUESDAY) });
    expect(filesThere()).toEqual(FINISHED_NEWER);
  });

  it('stays when the source cannot be asked', async () => {
    leave(FINISHED);
    answerRequests(htmlPage(503));
    await expect(downloadBundle()).rejects.toMatchObject(UNREACHABLE);
    expect(filesThere()).toEqual(FINISHED);
  });

  it('is deleted when it is what is loaded', async () => {
    leave(FINISHED);
    const upstream = answerRequests(unchanged);
    expect(await downloadBundle({ loaded: of(MONDAY) })).toBeNull();
    expect(requestsTo(upstream)).toEqual([{ ...PLAIN_GET, 'if-modified-since': MONDAY }]);
    expect(filesThere()).toEqual({});
  });

  it.each<[string, Record<string, string>]>([
    ['its size is not the one noted', { [BUNDLE]: FILE.slice(1) }],
    ['its note was cut short', { [`${BUNDLE}.note`]: '{"etag":null,"last_mo' }],
    ['the source gives no validator', { [`${BUNDLE}.note`]: noteOf(null, 30) }],
  ])('is downloaded again when %s', async (_, files) => {
    leave({ ...FINISHED, ...files });
    const upstream = answerRequests(whole(FILE, MONDAY));
    await downloadBundle();
    expect(filesThere()).toEqual(FINISHED);
    expect(requestsTo(upstream)).toEqual([PLAIN_GET]);
  });
});

describe('the call list', () => {
  const HEAD = { method: 'HEAD', 'accept-encoding': 'identity' };
  const GET = { method: 'GET', 'accept-encoding': 'gzip' };

  const head =
    (etag: string, modified = MONDAY): FetchMockResponder =>
    (request) =>
      sourceAnswer(request, { etag, 'last-modified': modified }, []);

  /** A compressed answer: no validators, and the length of what was sent instead of the file's. */
  const list =
    (content: string, ...more: BodyPart[]): FetchMockResponder =>
    (request) =>
      sourceAnswer(request, { 'content-encoding': 'gzip', 'content-length': 9 }, [
        content,
        ...more,
      ]);

  const finished = (content: string, etag: string | null, modified: string | null = MONDAY) => ({
    [LIST]: content,
    [`${LIST}.note`]: noteOf(modified, content.length, etag),
  });

  it('has the version that a HEAD request gives before and after the download', async () => {
    const upstream = answerRequests(head('"1"'), list('[1]'), head('"1"'));
    const onTransfer = vi.fn();
    expect(await downloadList({ loaded: of(MONDAY, '"0"'), onTransfer })).toEqual({
      path: path.join(directory, LIST),
      version: of(MONDAY, '"1"'),
    });
    expect(filesThere()).toEqual(finished('[1]', '"1"'));
    expect(requestsTo(upstream)).toEqual([HEAD, GET, HEAD]);
    expect(onTransfer).toHaveBeenCalledTimes(1);
  });

  it('is not downloaded when its version is the loaded one', async () => {
    leave(finished('[1]', '"1"'));
    const upstream = answerRequests(head('"1"'));
    expect(await downloadList({ loaded: of(MONDAY, '"1"') })).toBeNull();
    expect(requestsTo(upstream)).toEqual([HEAD]);
    expect(filesThere()).toEqual({});
  });

  it.each<[string, FetchMockResponder, SourceVersion]>([
    ['ETag', head('"2"'), of(MONDAY, '"2"')],
    ['date', head('"1"', TUESDAY), of(TUESDAY, '"1"')],
  ])('is downloaded once more when its %s moves meanwhile', async (_, after, version) => {
    const upstream = answerRequests(head('"1"'), list('[1]'), after, list('[2]'));
    expect(await downloadList()).toEqual({ path: path.join(directory, LIST), version });
    expect(filesThere()).toEqual(finished('[2]', version.etag, version.last_modified));
    expect(requestsTo(upstream)).toEqual([HEAD, GET, HEAD, GET]);
  });

  it('is used again when it was left finished and has not changed', async () => {
    leave(finished('[1]', '"1"'));
    const upstream = answerRequests(head('"1"'));
    expect(await downloadList({ loaded: of(MONDAY, '"0"') })).toMatchObject({
      version: of(MONDAY, '"1"'),
    });
    expect(requestsTo(upstream)).toEqual([HEAD]);
    expect(filesThere()).toEqual(finished('[1]', '"1"'));
  });

  it('is downloaded again when it was left finished and has changed', async () => {
    leave(finished('[1]', '"1"'));
    answerRequests(head('"2"'), list('[2]'), head('"2"'));
    expect(await downloadList()).toMatchObject({ version: of(MONDAY, '"2"') });
    expect(filesThere()).toEqual(finished('[2]', '"2"'));
  });

  it('is downloaded every time when the source gives no validators', async () => {
    const noVersion = odd([], {});
    answerRequests(...[noVersion, list('[1]'), noVersion], ...[noVersion, list('[2]'), noVersion]);
    expect(await downloadList()).toMatchObject({ version: of(null) });
    expect(await downloadList({ loaded: of(null) })).toMatchObject({ version: of(null) });
    expect(filesThere()).toEqual(finished('[2]', null, null));
  });

  it('starts over after a cut, since only its uncompressed form comes in parts', async () => {
    const upstream = answerRequests(
      head('"1"'),
      list('[1', connectionLost()),
      ...[head('"1"'), list('[1]'), head('"1"')],
    );
    await expect(downloadList()).rejects.toMatchObject({
      ...UNREACHABLE,
      message: 'ec.europa.eu could not be read: the connection failed (ECONNRESET).',
    });
    await downloadList();
    expect(filesThere()).toEqual(finished('[1]', '"1"'));
    expect(requestsTo(upstream)).toEqual([HEAD, GET, HEAD, GET, HEAD]);
  });

  it('cannot be read from a web page, and what is there stays', async () => {
    leave(finished('[1]', '"1"'));
    answerRequests(htmlPage());
    await expect(downloadList()).rejects.toMatchObject(UNREACHABLE);
    expect(filesThere()).toEqual(finished('[1]', '"1"'));
  });
});

describe('a dataset without a file of its own', () => {
  it('cannot be downloaded, and has nothing to remove', async () => {
    answerRequests();
    await expect(download('call_details')).rejects.toThrow('call_details');
    await removeDownload(dataset('call_details'), directory);
    expect(existsSync(directory)).toBe(false);
  });
});

describe('removeDownload', () => {
  it('deletes the files of one dataset only', async () => {
    leave({ ...FINISHED, ...PARTIAL, 'cordis-h2020projects-csv.zip': 'Another one.' });
    await removeDownload(dataset('projects:HORIZON'), directory);
    expect(filesThere()).toEqual({ 'cordis-h2020projects-csv.zip': 'Another one.' });
  });
});

describe('a file above the size limit of its dataset', () => {
  const TOO_LARGE = {
    code: JsonRpcErrorCode.SerializationError,
    data: { reason: 'unexpected_format' },
  };
  const limited = (id: string, maxBytes: number) => ({ dataset: { ...dataset(id), maxBytes } });

  it('is not fetched when the source says how large it is', async () => {
    let isRead = false;
    const read = () => {
      isRead = true;
    };
    answerRequests(odd([read, FILE], { 'content-length': 700_000_000, 'last-modified': MONDAY }));
    await expect(downloadBundle()).rejects.toMatchObject({
      ...TOO_LARGE,
      message: 'The file from cordis.europa.eu is larger than 600 MB, the most that is loaded.',
    });
    expect(isRead).toBe(false);
    expect(filesThere()).toEqual({});
  });

  it('is fetched no further than that when the source does not say', async () => {
    let isReadOn = false;
    const readOn = () => {
      isReadOn = true;
    };
    const parts = [FILE.slice(0, 20), FILE.slice(20), readOn, 'And more.'];
    answerRequests(odd(parts, { 'last-modified': MONDAY }));
    await expect(downloadBundle(limited('projects:HORIZON', 29))).rejects.toMatchObject(TOO_LARGE);
    expect(isReadOn).toBe(false);
    expect(filesThere()).toEqual({});
  });

  it('is fetched whole when it has exactly that size', async () => {
    answerRequests(odd([FILE], { 'last-modified': MONDAY }));
    await downloadBundle(limited('projects:HORIZON', 30));
    expect(filesThere()[BUNDLE]).toBe(FILE);
  });
});
