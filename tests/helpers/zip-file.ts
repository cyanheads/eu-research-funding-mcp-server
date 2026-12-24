/**
 * @fileoverview Writes ZIP archives as CORDIS does, whole or damaged.
 * @module tests/helpers/zip-file
 */

import { crc32, deflateRawSync } from 'node:zlib';

/** Content of the files of an archive, by their path in it. */
export type ArchiveFiles = Readonly<Record<string, string | Uint8Array>>;

/** What the directory of an archive says about one file, in place of what is true. */
export interface DirectoryLie {
  crc?: number;
  /** Bit 0 marks an encrypted file. */
  flags?: number;
  /** Position of the file's own header in the archive. */
  headerOffset?: number;
  /** 0 is stored and 8 deflated, the two that a reader has to know. */
  method?: number;
  /** Decompressed size. */
  size?: number;
}

export interface ZipOptions {
  /** Text after the end of the archive's directory. */
  comment?: string;
  /** Replaces what the directory says about files, by their path. */
  directory?: Readonly<Record<string, DirectoryLie>>;
  /** Paths of files to store without compression. */
  stored?: readonly string[];
  /** Adds the records of the format for large archives. */
  zip64?: boolean;
}

/** UTF-8 names, and sizes that follow the data instead of preceding it. */
const FLAGS = 0x808;
const VERSION = 20;

function record(...fields: (readonly [bytes: 2 | 4 | 8, value: number])[]): Buffer {
  const bytes = Buffer.alloc(fields.reduce((length, [size]) => length + size, 0));
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 8) bytes.writeBigUInt64LE(BigInt(value), at);
    else bytes.writeUIntLE(value, at, size);
    at += size;
  }
  return bytes;
}

/**
 * The bytes of an archive. Like the archives of CORDIS, it gives the sizes and the checksum of a file
 * only after its data and in the directory, not in the header before it.
 */
export function zipOf(
  files: ArchiveFiles,
  { comment = '', directory = {}, stored = [], zip64 = false }: ZipOptions = {},
): Buffer {
  const contents: Buffer[] = [];
  const entries: Buffer[] = [];
  let offset = 0;
  for (const [path, content] of Object.entries(files)) {
    const bytes = Buffer.from(content);
    const method = stored.includes(path) ? 0 : 8;
    const packed = method === 0 ? bytes : deflateRawSync(bytes);
    const name = Buffer.from(path);
    const crc = crc32(bytes);
    const lie = directory[path] ?? {};
    const local = Buffer.concat([
      record([4, 0x04034b50], [2, VERSION], [2, FLAGS], [2, method], [4, 0], [4, 0], [4, 0]),
      record([4, 0], [2, name.length], [2, 0]),
      name,
      packed,
      record([4, 0x08074b50], [4, crc], [4, packed.length], [4, bytes.length]),
    ]);
    contents.push(local);
    entries.push(
      record([4, 0x02014b50], [2, VERSION], [2, VERSION], [2, lie.flags ?? FLAGS]),
      record([2, lie.method ?? method], [4, 0], [4, lie.crc ?? crc], [4, packed.length]),
      record([4, lie.size ?? bytes.length], [2, name.length], [2, 0], [2, 0], [2, 0], [2, 0]),
      record([4, 0], [4, lie.headerOffset ?? offset]),
      name,
    );
    offset += local.length;
  }
  const list = Buffer.concat(entries);
  const count = Object.keys(files).length;
  const end = record(
    [4, 0x06054b50],
    [2, 0],
    [2, 0],
    [2, count],
    [2, count],
    [4, list.length],
    [4, offset],
    [2, Buffer.byteLength(comment)],
  );
  const large = zip64 ? [zip64End(count, list.length, offset)] : [];
  return Buffer.concat([...contents, list, ...large, end, Buffer.from(comment)]);
}

/** The end record of the format for large archives, and the record that says where it is. */
function zip64End(count: number, listBytes: number, listOffset: number): Buffer {
  return Buffer.concat([
    record([4, 0x06064b50], [8, 44], [2, 45], [2, 45], [4, 0], [4, 0], [8, count], [8, count]),
    record([8, listBytes], [8, listOffset]),
    record([4, 0x07064b50], [4, 0], [8, listOffset + listBytes], [4, 1]),
  ]);
}

/** An archive with the bits of one byte turned over, a third of the way into a file's data. */
export function withFlippedByte(archive: Buffer, path: string): Buffer {
  const name = Buffer.from(path);
  const start = archive.indexOf(name) + name.length;
  const end = archive.indexOf(Buffer.from([0x50, 0x4b, 0x07, 0x08]), start);
  if (start < name.length || end === -1) throw new Error(`The archive has no ${path}.`);
  const at = start + Math.floor((end - start) / 3);
  const damaged = Buffer.from(archive);
  damaged.writeUInt8((damaged[at] ?? 0) ^ 0xff, at);
  return damaged;
}
