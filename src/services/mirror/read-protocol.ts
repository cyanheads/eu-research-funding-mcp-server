/**
 * @fileoverview What a reader pool and its workers say to each other, and how an error crosses
 * between threads. A structured clone keeps neither the class of an error nor its own fields, so an
 * error travels as plain values and is rebuilt on the other side.
 * @module services/mirror/read-protocol
 */

import {
  databaseError,
  internalError,
  type JsonRpcErrorCode,
  McpError,
} from '@cyanheads/mcp-ts-core/errors';
import { DAMAGED_COPY, errorCode, isDamaged } from './build-failure.js';
import type { MirrorPaths } from './paths.js';
import type { ReadArgs, ReadOpName, RowArgs, RowOpName } from './read-ops.js';

/** What a reader worker is started with. No other thread that loads its file has this field. */
export interface ReaderWorkerData {
  readerPaths: Pick<MirrorPaths, 'calls' | 'cordis'>;
}

/** What a reader can be asked, one request at a time. */
export type ReadRequest =
  | { args: ReadArgs<ReadOpName>; kind: 'read'; op: ReadOpName }
  /** Starts a batch read, and asks for its first batch. */
  | { args: RowArgs<RowOpName>; kind: 'rows'; op: RowOpName }
  /** Asks for the next batch of the read that was started last. */
  | { kind: 'next' }
  /** Ends that read before its last batch. */
  | { kind: 'stop' };

/**
 * The reply to one request. `value` is the result of a read, a batch of rows, or null after the last
 * batch and to a `stop`.
 */
export type ReadReply = { value: unknown } | { error: PackedError };

/** What a worker sends: `ready` once it has started, then one reply per request. */
export type ReaderMessage = 'ready' | ReadReply;

/** Why an error was thrown, for the log. */
interface PackedCause {
  cause?: PackedCause;
  message: string;
  stack: string;
}

/** An error as plain values. */
export interface PackedError {
  cause?: PackedCause;
  code: JsonRpcErrorCode;
  data?: Record<string, unknown>;
  literals?: readonly string[];
  message: string;
}

/** The places in the code that a stack names, without the directories they are in. */
function stackFrames(stack: string | undefined): string {
  return (stack ?? '')
    .split('\n')
    .filter((line) => /^\s*at /.test(line))
    .map((line) => line.replace(/(?:file:\/\/)?[^\s()]*[\\/]/g, ''))
    .join('\n');
}

/**
 * An error without its message, which can hold a path or what a caller typed. Its class, its code,
 * and where it was thrown say what went wrong.
 */
function packCause(error: unknown): PackedCause | undefined {
  if (!(error instanceof Error)) return;
  const code = 'code' in error ? ` ${error.code}` : '';
  const message = `${error.name}${code}`;
  const cause = packCause(error.cause);
  return {
    message,
    stack: `${message}\n${stackFrames(error.stack)}`,
    ...(cause && { cause }),
  };
}

function unpackCause(packed: PackedCause | undefined): Error | undefined {
  if (!packed) return;
  const error = new Error(packed.message, { cause: unpackCause(packed.cause) });
  error.stack = packed.stack;
  return error;
}

/**
 * An error as the caller of a read may see it. An `McpError` was written for the caller and stays as
 * it is. Any other becomes a `DatabaseError` when SQLite raised it, else an `InternalError`, with a
 * message of its own.
 */
function presentable(error: unknown): McpError {
  if (error instanceof McpError) return error;
  if (isDamaged(error)) return databaseError(DAMAGED_COPY, undefined, { cause: error });
  const create = errorCode(error)?.startsWith('SQLITE_') ? databaseError : internalError;
  return create('The local copy could not be read.', undefined, { cause: error });
}

export function packError(error: unknown): PackedError {
  const { cause, code, data, literals, message } = presentable(error);
  const packed = packCause(cause);
  return {
    code,
    message,
    ...(data && { data }),
    ...(literals && { literals }),
    ...(packed && { cause: packed }),
  };
}

export function unpackError({ cause, code, data, literals, message }: PackedError): McpError {
  return new McpError(code, message, data, {
    ...(cause && { cause: unpackCause(cause) }),
    ...(literals && { literals }),
  });
}

/** The value of a reply. Throws the error of one that failed. */
export function resultOf(reply: ReadReply): unknown {
  if ('error' in reply) throw unpackError(reply.error);
  return reply.value;
}
