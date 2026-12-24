/**
 * @fileoverview A server on this machine that sends files as CORDIS does, for build jobs in processes
 * and threads of their own, where `fetch` cannot be replaced from the test.
 *
 * Such a job loads `tests/fixtures/redirect-fetch.ts` first, which sends every request here. A
 * request for something else than the files of the test makes the test fail.
 * @module tests/helpers/source-server
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, onTestFinished, vi } from 'vitest';

export interface ServedFile {
  content: Buffer;
  /** `Last-Modified`, which is also what a condition is compared with. */
  modified: string;
  /** Sends this many bytes and then nothing more. */
  silentAfter?: number;
}

/** A request, and what the job that sent it says about itself. */
export interface ServedRequest {
  /** `OPENAIRE_CLIENT_ID` and `OPENAIRE_CLIENT_SECRET` as the job has them. */
  credentials: unknown;
  /** Resolves when the connection of the request is gone. */
  gone: Promise<void>;
  pid: number;
  range: string | undefined;
  status: number;
}

export interface SourceServer {
  /** What to send, by host and path, such as `cordis.europa.eu/data/file.zip`. */
  readonly files: Map<string, ServedFile>;
  readonly requests: ServedRequest[];
}

function send(file: ServedFile, request: IncomingMessage, response: ServerResponse): number {
  const { content, modified, silentAfter } = file;
  const headers = { 'last-modified': modified };
  if (request.headers['if-modified-since'] === modified) {
    response.writeHead(304, headers).end();
    return 304;
  }
  const from = Number(/^bytes=(\d+)-$/.exec(request.headers.range ?? '')?.[1] ?? 0);
  const isPart = from > 0 && request.headers['if-range'] === modified;
  const body = isPart ? content.subarray(from) : content;
  const status = isPart ? 206 : 200;
  response.writeHead(status, {
    ...headers,
    'content-length': body.length,
    ...(isPart && {
      'content-range': `bytes ${from}-${content.length - 1}/${content.length}`,
    }),
  });
  if (silentAfter === undefined) response.end(body);
  else response.write(body.subarray(0, silentAfter));
  return status;
}

/** Starts the server until the test ends, and tells jobs that this process starts where it is. */
export async function startSourceServer(): Promise<SourceServer> {
  const files: SourceServer['files'] = new Map();
  const requests: ServedRequest[] = [];
  const unexpected: string[] = [];
  const server = createServer((request, response) => {
    const file = files.get(request.url?.slice(1) ?? '');
    if (!file) {
      unexpected.push(`${request.method} ${request.url}`);
      response.writeHead(404).end();
      return;
    }
    requests.push({
      credentials: JSON.parse(String(request.headers['x-job-credentials'])),
      gone: new Promise((resolve) => response.once('close', resolve)),
      pid: Number(request.headers['x-job-pid']),
      range: request.headers.range,
      status: send(file, request, response),
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  vi.stubEnv('TEST_SOURCE', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  onTestFinished(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    expect(unexpected, 'requests that this test does not expect').toEqual([]);
  });
  return { files, requests };
}
