/**
 * @fileoverview The files of one dataset in the downloads directory: a finished or a partial copy
 * of its source, and a note beside it that says which version it is.
 * @module services/mirror/download-files
 */

import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from '@cyanheads/mcp-ts-core';
import { errorCode } from './build-failure.js';
import type { Dataset } from './programmes.js';
import type { SourceVersion } from './types.js';

const FileNote = z.object({
  etag: z.string().nullable(),
  last_modified: z.string().nullable(),
  /** Size of the whole file in bytes, or null while the source has not said. */
  length: z.number().int().nonnegative().nullable(),
});

type FileNote = z.infer<typeof FileNote>;

/** A copy on disk whose version and whole size are known. */
export interface KeptFile {
  /** Size of the whole file. */
  length: number;
  /** Bytes on disk. */
  size: number;
  version: SourceVersion;
}

export interface DownloadFiles {
  /** Deletes the finished file, the partial one, and the note. */
  discard(): Promise<void>;
  /** Turns the partial file into the finished one. */
  finish(note: FileNote): Promise<void>;
  /** The finished file, or null when there is none or its size is not the one noted. */
  finished(): Promise<KeptFile | null>;
  readonly finishedPath: string;
  /** The partial file, or null when there is none that could be continued. */
  partial(): Promise<KeptFile | null>;
  readonly partialPath: string;
  /** Removes what is there and notes the version of the partial file that comes next. */
  startOver(note: FileNote): Promise<void>;
}

/** Null when the file does not exist. */
export async function unlessMissing<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null;
    throw error;
  }
}

/** Reads a note. One that a crash cut short counts as missing. */
function parseNote(text: string): FileNote | null {
  try {
    return FileNote.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}

/** The files of a dataset with a single source file. */
function downloadFiles(directory: string, url: string): DownloadFiles {
  const finishedPath = path.join(directory, path.posix.basename(new URL(url).pathname));
  const partialPath = `${finishedPath}.part`;
  const notePath = `${finishedPath}.note`;

  const writeNote = (note: FileNote) => writeFile(notePath, JSON.stringify(note));

  async function kept(filePath: string): Promise<KeptFile | null> {
    const file = await unlessMissing(stat(filePath));
    const text = await unlessMissing(readFile(notePath, 'utf8'));
    const note = text === null ? null : parseNote(text);
    if (!file || !note || note.length === null) return null;
    const { length, ...version } = note;
    return { length, size: file.size, version };
  }

  async function discard(): Promise<void> {
    for (const filePath of [partialPath, finishedPath, notePath])
      await rm(filePath, { force: true });
  }

  return {
    discard,
    finishedPath,
    partialPath,

    async finish(note) {
      await writeNote(note);
      await rename(partialPath, finishedPath);
    },

    async finished() {
      const file = await kept(finishedPath);
      return file && file.size === file.length ? file : null;
    },

    async partial() {
      const file = await kept(partialPath);
      return file && file.size > 0 && file.size < file.length ? file : null;
    },

    async startOver(note) {
      await discard();
      await writeNote(note);
    },
  };
}

/** The same for any dataset. Null for one without a single source file. */
export function filesOfDataset(dataset: Dataset, directory: string): DownloadFiles | null {
  return dataset.url === null ? null : downloadFiles(directory, dataset.url);
}
