/**
 * @fileoverview Reads ZIP archives by their central directory, one entry at a time.
 * @module services/cordis/zip-reader
 */

import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { crc32, inflateRawSync } from 'node:zlib';
import { notFound } from '@cyanheads/mcp-ts-core/errors';
import { corruptDownload, unexpectedFormat } from './load-errors.js';

/**
 * Largest archive this reader accepts. Sizes are decompressed bytes. Of the real ones, the largest
 * table has 79 MB, the largest archive 567 MB, and the one with most files 33,909.
 */
const ZIP_LIMITS = {
  archiveBytes: 2 * 1024 ** 3,
  entries: 65_535,
  entryBytes: 320 * 1024 ** 2,
} as const;

export interface ZipEntry {
  /** Path inside the archive. */
  name: string;
  /** Decompressed size in bytes. */
  size: number;
}

export interface ZipArchive {
  close(): void;
  /** Files in the archive, in the order of its directory. Folders are left out. */
  readonly entries: readonly ZipEntry[];
  /**
   * Decompresses one entry and checks its CRC-32. Throws `SerializationError`, reason
   * `corrupt_download`, when either fails, or `NotFound` for a name the archive does not have.
   */
  read(name: string): Buffer;
}

/** Record lengths and signatures of the ZIP format, without the variable parts. */
const END_RECORD = { signature: 0x06054b50, bytes: 22 } as const;
const ZIP64_LOCATOR = { signature: 0x07064b50, bytes: 20 } as const;
const DIRECTORY_RECORD = { signature: 0x02014b50, bytes: 46 } as const;
const LOCAL_HEADER = { signature: 0x04034b50, bytes: 30 } as const;

/** The end record is last in the file, followed only by a comment of up to this length. */
const MAX_COMMENT_BYTES = 0xffff;

const STORED = 0;
const DEFLATED = 8;
const ENCRYPTED_FLAG = 1;

/** What the central directory says about an entry. Local headers can leave sizes and CRC blank. */
interface DirectoryRecord extends ZipEntry {
  compressedSize: number;
  crc: number;
  headerOffset: number;
  method: number;
}

interface ArchiveFile {
  fd: number;
  size: number;
}

function readAt(file: ArchiveFile, offset: number, length: number): Buffer {
  if (offset + length > file.size) {
    throw corruptDownload('The archive ends before the data its directory lists.');
  }
  const bytes = Buffer.allocUnsafe(length);
  let done = 0;
  while (done < length) {
    const count = readSync(file.fd, bytes, done, length - done, offset + done);
    if (count === 0) throw corruptDownload('The archive ended while it was being read.');
    done += count;
  }
  return bytes;
}

/** Finds the end record and returns the central directory, whose records it counts. */
function readDirectory(file: ArchiveFile): { bytes: Buffer; count: number } {
  const tailBytes = Math.min(file.size, ZIP64_LOCATOR.bytes + END_RECORD.bytes + MAX_COMMENT_BYTES);
  const tailOffset = file.size - tailBytes;
  const tail = readAt(file, tailOffset, tailBytes);
  let end = tailBytes - END_RECORD.bytes;
  while (
    end >= 0 &&
    !(
      tail.readUInt32LE(end) === END_RECORD.signature &&
      end + END_RECORD.bytes + tail.readUInt16LE(end + 20) === tailBytes
    )
  ) {
    end--;
  }
  if (end < 0) throw corruptDownload('The file is not a complete ZIP archive.');

  // The end record counts entries in 16 bits, so only a ZIP64 archive can hold more than the limit.
  const locator = end - ZIP64_LOCATOR.bytes;
  if (locator >= 0 && tail.readUInt32LE(locator) === ZIP64_LOCATOR.signature) {
    throw unexpectedFormat('The archive is in ZIP64 format, for archives above the size limits.');
  }
  const count = tail.readUInt16LE(end + 10);
  const size = tail.readUInt32LE(end + 12);
  const offset = tail.readUInt32LE(end + 16);
  if (offset + size > tailOffset + end) {
    throw corruptDownload('The directory of the archive lies outside the file.');
  }
  return { bytes: readAt(file, offset, size), count };
}

function parseDirectory({ bytes, count }: { bytes: Buffer; count: number }): DirectoryRecord[] {
  const records: DirectoryRecord[] = [];
  let at = 0;
  for (let n = 0; n < count; n++) {
    if (
      at + DIRECTORY_RECORD.bytes > bytes.length ||
      bytes.readUInt32LE(at) !== DIRECTORY_RECORD.signature
    ) {
      throw corruptDownload(`The directory of the archive is damaged at entry ${n + 1}.`);
    }
    const nameEnd = at + DIRECTORY_RECORD.bytes + bytes.readUInt16LE(at + 28);
    const name = bytes.toString('utf8', at + DIRECTORY_RECORD.bytes, nameEnd);
    const method = bytes.readUInt16LE(at + 10);
    if (method !== STORED && method !== DEFLATED) {
      throw unexpectedFormat(`${name} is compressed with unknown method ${method}.`);
    }
    if (bytes.readUInt16LE(at + 8) & ENCRYPTED_FLAG) {
      throw unexpectedFormat(`${name} is encrypted.`);
    }
    records.push({
      name,
      method,
      crc: bytes.readUInt32LE(at + 16),
      compressedSize: bytes.readUInt32LE(at + 20),
      size: bytes.readUInt32LE(at + 24),
      headerOffset: bytes.readUInt32LE(at + 42),
    });
    at = nameEnd + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
  }
  return records;
}

/** Files by name, after checking the directory against {@link ZIP_LIMITS}. */
function indexFiles(records: readonly DirectoryRecord[]): Map<string, DirectoryRecord> {
  const files = new Map<string, DirectoryRecord>();
  let total = 0;
  for (const record of records) {
    if (record.size > ZIP_LIMITS.entryBytes) {
      throw unexpectedFormat(`${record.name} has ${record.size} bytes, above the limit.`);
    }
    total += record.size;
    if (record.name.endsWith('/')) continue;
    if (files.has(record.name)) {
      throw unexpectedFormat(`The archive has two entries named ${record.name}.`);
    }
    files.set(record.name, record);
  }
  if (total > ZIP_LIMITS.archiveBytes) {
    throw unexpectedFormat(`The archive decompresses to ${total} bytes, above the limit.`);
  }
  return files;
}

function readEntry(file: ArchiveFile, record: DirectoryRecord): Buffer {
  const header = readAt(file, record.headerOffset, LOCAL_HEADER.bytes);
  if (header.readUInt32LE(0) !== LOCAL_HEADER.signature) {
    throw corruptDownload(`${record.name} does not start where the directory says.`);
  }
  const dataOffset =
    record.headerOffset + LOCAL_HEADER.bytes + header.readUInt16LE(26) + header.readUInt16LE(28);
  const packed = readAt(file, dataOffset, record.compressedSize);
  const bytes = record.method === STORED ? packed : inflate(packed, record);
  if (bytes.length !== record.size || crc32(bytes) !== record.crc) {
    throw corruptDownload(`${record.name} does not match its checksum.`);
  }
  return bytes;
}

function inflate(packed: Buffer, record: DirectoryRecord): Buffer {
  try {
    // The size in the directory bounds the output, and zlib takes no bound below 1.
    return inflateRawSync(packed, { maxOutputLength: Math.max(record.size, 1) });
  } catch (cause) {
    throw corruptDownload(`${record.name} cannot be decompressed.`, cause);
  }
}

/**
 * Opens an archive and reads its directory. Synchronous, for use inside a load transaction.
 *
 * Throws `SerializationError`: reason `corrupt_download` for a file that is not a complete ZIP
 * archive, or `unexpected_format` for one above {@link ZIP_LIMITS} or with an unknown compression
 * method.
 */
export function openZip(filePath: string): ZipArchive {
  const fd = openSync(filePath, 'r');
  try {
    const file: ArchiveFile = { fd, size: fstatSync(fd).size };
    const files = indexFiles(parseDirectory(readDirectory(file)));
    return {
      entries: Array.from(files.values(), ({ name, size }) => ({ name, size })),
      read(name) {
        const record = files.get(name);
        if (!record) throw notFound(`The archive has no entry named ${name}.`);
        return readEntry(file, record);
      },
      close: () => closeSync(fd),
    };
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}
