/**
 * @fileoverview Checks a source for changes and downloads it to disk, resuming a partial file where
 * the source allows it.
 *
 * The two hosts differ. CORDIS answers a conditional request and sends parts of a file. The portal's
 * compressed answers, the only small ones, carry no validator, so the version of the call list comes
 * from a `HEAD` request before the download, and a second one tells whether it changed meanwhile.
 * @module services/mirror/download
 */

import { mkdir, open } from 'node:fs/promises';
import { type McpError, serializationError } from '@cyanheads/mcp-ts-core/errors';
import { type DownloadFiles, filesOfDataset, type KeptFile } from './download-files.js';
import type { Dataset } from './programmes.js';
import {
  isSameVersion,
  requestSource,
  type SourceAnswer,
  type SourceRequest,
  versionOf,
} from './source-request.js';
import type { SourceVersion } from './types.js';

export interface DownloadRequest {
  /** A dataset with a single source file. */
  readonly dataset: Dataset;
  /** Directory for finished and partial files. */
  readonly directory: string;
  /** Validators of the loaded copy, or null to download in any case. */
  readonly loaded: SourceVersion | null;
  /** Called when the check is over and a file starts to arrive. */
  readonly onTransfer?: () => void | Promise<void>;
  readonly signal: AbortSignal;
}

export interface Download {
  /** Path of the finished file. */
  path: string;
  /** Validators to store with the data loaded from it. */
  version: SourceVersion;
}

/** A request with everything that its steps need. */
interface Source extends DownloadRequest {
  readonly files: DownloadFiles;
  readonly maxBytes: number;
  readonly url: string;
}

function ask(
  { signal, url }: Source,
  request: Pick<SourceRequest, 'expected' | 'headers' | 'method'>,
): Promise<SourceAnswer> {
  return requestSource({ ...request, url, signal });
}

/** What to write, and behind what. */
interface Transfer {
  /** The partial file that the body continues. Without one, the body is the whole file. */
  readonly behind?: KeptFile;
  /** Size of the whole file, or null when the source does not say. */
  readonly length: number | null;
  readonly version: SourceVersion;
}

/** Deletes what there is of a file above the limit, and returns the error to throw. */
async function refuseTooLarge({ files, maxBytes, url }: Source): Promise<McpError> {
  await files.discard();
  return serializationError(
    `The file from ${new URL(url).host} is larger than ${maxBytes / 1_000_000} MB, the most that is loaded.`,
    { reason: 'unexpected_format' },
  );
}

/**
 * Writes a body to disk. What has arrived stays there when the source stops sending, and a file of
 * the wrong size or above the limit is deleted.
 */
async function store(source: Source, answer: SourceAnswer, transfer: Transfer): Promise<Download> {
  const { files, maxBytes, onTransfer, url } = source;
  const { behind, length, version } = transfer;
  if (length !== null && length > maxBytes) {
    await answer.discard();
    throw await refuseTooLarge(source);
  }
  await onTransfer?.();
  if (!behind) await files.startOver({ ...version, length });
  const file = await open(files.partialPath, behind ? 'a' : 'w');
  let size = behind?.size ?? 0;
  try {
    for await (const chunk of answer.body()) {
      size += chunk.length;
      if (size > maxBytes) break;
      await file.appendFile(chunk);
    }
  } finally {
    await file.close();
  }
  if (size > maxBytes) throw await refuseTooLarge(source);
  if (length !== null && size !== length) {
    await files.discard();
    throw serializationError(
      `The file from ${new URL(url).host} has ${size} bytes instead of ${length}.`,
      { reason: 'corrupt_download' },
    );
  }
  await files.finish({ ...version, length: size });
  return { path: files.finishedPath, version };
}

// --- CORDIS bundles ---

/** Asks for the bytes as they are, so that sizes and ranges count bytes of the file. */
const UNCOMPRESSED = { 'accept-encoding': 'identity' };

function askForBundle(source: Source, known: SourceVersion | null): Promise<SourceAnswer> {
  const since = known?.last_modified;
  return ask(source, {
    method: 'GET',
    expected: since ? [200, 304] : [200],
    headers: { ...UNCOMPRESSED, ...(since && { 'if-modified-since': since }) },
  });
}

/** Size of the whole file in an answer that holds all of it. */
function wholeLength(headers: Headers): number | null {
  const length = headers.get('content-length');
  return length === null || headers.has('content-encoding') ? null : Number(length);
}

/** Asks for the rest of a partial file. Null when the source does not send exactly that. */
async function askForRest(source: Source, partial: KeptFile): Promise<SourceAnswer | null> {
  const { length, size, version } = partial;
  if (version.last_modified === null) return null;
  const answer = await ask(source, {
    method: 'GET',
    expected: [200, 206, 416],
    headers: { ...UNCOMPRESSED, range: `bytes=${size}-`, 'if-range': version.last_modified },
  });
  const isRest =
    answer.status === 206 &&
    answer.headers.get('content-range') === `bytes ${size}-${length - 1}/${length}`;
  if (isRest || answer.status === 200) return answer;
  await answer.discard();
  return null;
}

async function downloadBundle(source: Source): Promise<Download | null> {
  const { files, loaded } = source;

  /** Stores an answer that holds the whole file, unless it is the version `known`. */
  const storeUnless = async (known: SourceVersion | null, answer: SourceAnswer) => {
    const version = versionOf(answer.headers);
    if (answer.status === 200 && !(known && isSameVersion(version, known))) {
      return store(source, answer, { version, length: wholeLength(answer.headers) });
    }
    await answer.discard();
    return null;
  };

  const finished = await files.finished();
  if (finished && !(loaded && isSameVersion(finished.version, loaded))) {
    const { version } = finished;
    const newer = await storeUnless(version, await askForBundle(source, version));
    return newer ?? { path: files.finishedPath, version };
  }

  const partial = await files.partial();
  const rest = partial && (await askForRest(source, partial));
  if (partial && rest?.status === 206) {
    const { length, version } = partial;
    return store(source, rest, { version, length, behind: partial });
  }
  const download = await storeUnless(loaded, rest ?? (await askForBundle(source, loaded)));
  if (!download) await files.discard();
  return download;
}

// --- The call list ---

async function callListVersion(source: Source): Promise<SourceVersion> {
  const { headers } = await ask(source, {
    method: 'HEAD',
    expected: [200],
    headers: UNCOMPRESSED,
  });
  return versionOf(headers);
}

async function downloadCallList(source: Source): Promise<Download | null> {
  const { files, loaded } = source;
  let version = await callListVersion(source);
  if (loaded && isSameVersion(version, loaded)) {
    await files.discard();
    return null;
  }
  const finished = await files.finished();
  if (finished && isSameVersion(finished.version, version)) {
    return { path: files.finishedPath, version };
  }

  const download = async () => {
    const answer = await ask(source, {
      method: 'GET',
      expected: [200],
      headers: { 'accept-encoding': 'gzip' },
    });
    return store(source, answer, { version, length: wholeLength(answer.headers) });
  };
  const first = await download();
  const after = await callListVersion(source);
  if (after.etag === version.etag && after.last_modified === version.last_modified) return first;
  // The file is one of the two versions. Should it change again, the next check sees another one.
  version = after;
  return download();
}

/**
 * Downloads the source when it differs from the loaded copy, or returns null when it does not. A
 * finished file left by an earlier attempt is used again while the source is unchanged.
 *
 * Rejects with `ServiceUnavailable`, reason `source_unreachable`, when the source cannot be read or
 * stops sending, with `SerializationError`, reason `corrupt_download`, when the finished size is
 * wrong, or `unexpected_format`, when it is above the limit of the dataset, and with the signal's
 * reason when it aborts.
 */
export async function downloadSource(request: DownloadRequest): Promise<Download | null> {
  const { dataset, directory } = request;
  const files = filesOfDataset(dataset, directory);
  if (dataset.url === null || dataset.maxBytes === null || files === null) {
    throw new Error(`${dataset.id} is not read from a single file.`);
  }
  await mkdir(directory, { recursive: true });
  const source: Source = { ...request, files, maxBytes: dataset.maxBytes, url: dataset.url };
  return dataset.kind === 'calls' ? downloadCallList(source) : downloadBundle(source);
}

/** Deletes a dataset's finished and partial files. Does nothing when there are none. */
export async function removeDownload(dataset: Dataset, directory: string): Promise<void> {
  await filesOfDataset(dataset, directory)?.discard();
}
