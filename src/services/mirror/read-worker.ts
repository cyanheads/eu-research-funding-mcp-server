/**
 * @fileoverview Entry point of a reader worker, and the table of which function answers each read.
 *
 * Every worker loads this file and all it imports, so nothing here may import the main entry of the
 * framework, which brings the whole server with it.
 * @module services/mirror/read-worker
 */

import { type MessagePort, parentPort, workerData } from 'node:worker_threads';
import { type McpError, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { createCallsStore } from '@/services/calls/calls-store.js';
import {
  analyzeFunding,
  participationRows,
  projectRows,
  rankOrganizations,
  searchProjects,
} from '@/services/cohort/cohort-reads.js';
import { createCordisStore } from '@/services/cordis/cordis-store.js';
import { lookupOrganizations } from '@/services/organizations/organization-resolver.js';
import { lookupFilterValues } from '@/services/reference/vocabulary.js';
import { DataFiles } from './data-files.js';
import type {
  ReadArgs,
  ReadOpName,
  ReadResult,
  ReadValue,
  RowArgs,
  RowOf,
  RowOpName,
} from './read-ops.js';
import {
  packError,
  type ReaderMessage,
  type ReaderWorkerData,
  type ReadReply,
  type ReadRequest,
} from './read-protocol.js';
import { fileRevision } from './schema.js';
import type { MirrorFile } from './types.js';

type ReadHandlers = {
  readonly [Op in ReadOpName]: (db: SqliteHandle, args: ReadArgs<Op>) => ReadValue<Op>;
};

type RowHandlers = {
  readonly [Op in RowOpName]: (db: SqliteHandle, args: RowArgs<Op>) => Iterable<RowOf<Op>[]>;
};

/** The function behind each read. `db` is an open handle on the file that the operation's name starts with. */
export const READ_HANDLERS: ReadHandlers = {
  'calls.get': (db, args) => createCallsStore(db).get(args),
  'calls.loaded': (db) => createCallsStore(db).loaded(),
  'calls.reference': (db, args) => createCallsStore(db).reference(args),
  'calls.search': (db, args) => createCallsStore(db).search(args),
  'cordis.analyzeFunding': analyzeFunding,
  'cordis.documents': (db, args) => createCordisStore(db).documents(args),
  'cordis.fundedByTopic': (db, args) => createCordisStore(db).fundedByTopic(args),
  'cordis.getProjects': (db, args) => createCordisStore(db).getProjects(args),
  'cordis.identifyProjects': (db, args) => createCordisStore(db).identifyProjects(args),
  'cordis.loaded': (db) => createCordisStore(db).loaded(),
  'cordis.lookupFilters': lookupFilterValues,
  'cordis.lookupOrganizations': lookupOrganizations,
  'cordis.organizationProfile': (db, args) => createCordisStore(db).organizationProfile(args),
  'cordis.rankOrganizations': rankOrganizations,
  'cordis.reference': (db, args) => createCordisStore(db).reference(args),
  'cordis.searchDocuments': (db, args) => createCordisStore(db).searchDocuments(args),
  'cordis.searchProjects': searchProjects,
};

/** The function behind each read that yields rows in batches. */
export const ROW_HANDLERS: RowHandlers = {
  'cordis.participationRows': participationRows,
  'cordis.projectRows': projectRows,
};

/** The file that an operation reads. */
function fileOf(op: ReadOpName | RowOpName): MirrorFile {
  return op.startsWith('calls.') ? 'calls' : 'cordis';
}

/**
 * Revision of a file, or 0 for one that no load has finished in. A load creates the tables in its own
 * transaction, so until the first one commits there are none.
 */
function loadedRevision(db: SqliteHandle): number {
  const table = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'loaded'")
    .get();
  return table ? fileRevision(db) : 0;
}

/** The error of a read of a file that no load has finished in. */
function notLoaded(): McpError {
  return serviceUnavailable('The data for this has not been loaded yet.', {
    reason: 'mirror_building',
  });
}

/**
 * What a read of a file without data answers. Asking what is loaded has an answer, which is nothing.
 * Every other read throws `ServiceUnavailable`, reason `mirror_building`.
 */
function answerWithoutData<Op extends ReadOpName>(op: Op): ReadResult<Op> {
  if (op !== 'calls.loaded' && op !== 'cordis.loaded') throw notLoaded();
  const nothing: ReadResult<'calls.loaded' | 'cordis.loaded'> = { datasets: [], revision: 0 };
  return nothing as ReadResult<Op>;
}

/**
 * Runs one read in one transaction and adds the file's revision to its value. Throws what the
 * operation throws, and `ServiceUnavailable`, reason `mirror_building`, for a file that no load has
 * finished in.
 */
export function runRead<Op extends ReadOpName>(
  db: SqliteHandle,
  op: Op,
  args: ReadArgs<Op>,
): ReadResult<Op> {
  return db.transaction(() => {
    const revision = loadedRevision(db);
    return revision === 0 ? answerWithoutData(op) : { ...READ_HANDLERS[op](db, args), revision };
  });
}

/** Answers what a pool asks, over connections of its own. */
export interface ReadServer {
  /** The reply to one request. The next one may only come after it. Never rejects. */
  answer(request: ReadRequest): Promise<ReadReply>;
  /** Closes the connections. */
  close(): void;
}

/** Creates a server that opens each file when it is first read. */
export function createReadServer(paths: ReaderWorkerData['readerPaths']): ReadServer {
  const files = new DataFiles(paths);
  /** The batch read under way. */
  let rows: Iterator<object[]> | null = null;

  const read = async (op: ReadOpName, args: ReadArgs<ReadOpName>) => {
    const db = await files.connect(fileOf(op));
    return db ? runRead(db, op, args) : answerWithoutData(op);
  };

  const startRows = async (op: RowOpName, args: RowArgs<RowOpName>) => {
    const db = await files.connect(fileOf(op));
    if (!db || loadedRevision(db) === 0) throw notLoaded();
    rows = ROW_HANDLERS[op](db, args)[Symbol.iterator]();
    return nextRows();
  };

  const nextRows = () => {
    const step = rows?.next();
    return step?.done === false ? step.value : null;
  };

  const stopRows = () => {
    rows?.return?.();
    return null;
  };

  const handle = (request: ReadRequest) => {
    switch (request.kind) {
      case 'read':
        return read(request.op, request.args);
      case 'rows':
        return startRows(request.op, request.args);
      case 'next':
        return nextRows();
      case 'stop':
        return stopRows();
    }
  };

  return {
    answer: async (request) => {
      try {
        return { value: await handle(request) };
      } catch (error) {
        return { error: packError(error) };
      }
    },
    close: () => files.close(),
  };
}

function serve(port: MessagePort, paths: ReaderWorkerData['readerPaths']): void {
  const server = createReadServer(paths);
  const send = (message: ReaderMessage) => port.postMessage(message);
  port.on('message', async (request: ReadRequest) => send(await server.answer(request)));
  send('ready');
}

const started = workerData as Partial<ReaderWorkerData> | null;
if (parentPort && started?.readerPaths) serve(parentPort, started.readerPaths);
