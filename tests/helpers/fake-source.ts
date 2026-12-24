/**
 * @fileoverview Answers of the hosts that the source files come from: whole and partial files, and
 * bodies that break off or fall silent on the way.
 * @module tests/helpers/fake-source
 */

import type { FetchMockHarness, FetchMockResponder } from '@cyanheads/mcp-ts-core/testing';

/** A place in a body from where on nothing more is sent. */
export class Silence {
  readonly #reached = Promise.withResolvers<void>();
  /** Resolves when the reader has everything before it and waits for more. */
  readonly begun = this.#reached.promise;

  begin(): void {
    this.#reached.resolve();
  }
}

/**
 * What a body consists of: text or bytes that arrive, an error that breaks the connection, a
 * silence, or something to do when the reader gets there.
 */
export type BodyPart = string | Uint8Array | Error | Silence | (() => unknown);

/** What a request rejects with when the other side closes the connection. */
export function connectionLost(): Error {
  const cause = Object.assign(new Error('other side closed'), { code: 'ECONNRESET' });
  return new TypeError('terminated', { cause });
}

/**
 * A body whose parts arrive one by one, each when the reader asks for more. It fails when its request
 * is given up, as one that `fetch` reads from the network does.
 */
export function bodyOf(request: Request, ...parts: readonly BodyPart[]): ReadableStream {
  const rest = parts.values();
  return new ReadableStream(
    {
      start(controller) {
        const fail = () => {
          try {
            controller.error(request.signal.reason);
          } catch {
            // The body was read to its end.
          }
        };
        request.signal.addEventListener('abort', fail, { once: true });
      },
      async pull(controller) {
        for (const part of rest) {
          if (part instanceof Error) return controller.error(part);
          if (part instanceof Silence) {
            part.begin();
            return new Promise(() => {});
          }
          if (typeof part !== 'function') return controller.enqueue(Buffer.from(part));
          await part();
        }
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
}

/** `Last-Modified` and other headers of an answer. Those that are undefined are left out. */
export type SourceHeaders = Readonly<Record<string, string | number | undefined>>;

/** An answer with a body in parts. */
export function sourceAnswer(
  request: Request,
  headers: SourceHeaders,
  parts: readonly BodyPart[],
  status = 200,
): Response {
  const known = Object.entries(headers).filter(([, value]) => value !== undefined);
  return new Response(bodyOf(request, ...parts), {
    status,
    headers: known.map(([name, value]) => [name, String(value)]),
  });
}

/** A whole file with its length and version, as CORDIS sends it. */
export function wholeFile(
  content: string | Uint8Array,
  modified: string,
  ...before: readonly BodyPart[]
): (request: Request) => Response {
  const headers = { 'content-length': content.length, 'last-modified': modified };
  return (request) => sourceAnswer(request, headers, [...before, content]);
}

/** The answer of CORDIS when a file is still the version that the request names. */
export const notModified: FetchMockResponder = () => new Response(null, { status: 304 });

/** Method and those headers of each request that decide what a source sends. */
export function requestsTo(upstream: FetchMockHarness): Record<string, string>[] {
  const NAMES = ['accept-encoding', 'if-modified-since', 'if-range', 'range'];
  return upstream.calls.map(({ request }) => {
    const headers = NAMES.flatMap((name) => {
      const value = request.headers.get(name);
      return value === null ? [] : [[name, value]];
    });
    return { method: request.method, ...Object.fromEntries(headers) };
  });
}
