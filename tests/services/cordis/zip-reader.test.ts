/**
 * @fileoverview Tests for reading ZIP archives: whole ones, and which of two reasons each kind of
 * damage gives. `corrupt_download` has the file fetched again, `unexpected_format` does not.
 * @module tests/services/cordis/zip-reader.test
 */

import { mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { openZip, type ZipArchive } from '@/services/cordis/zip-reader.js';
import { htmlPage } from '../../helpers/upstream.js';
import { withFlippedByte, type ZipOptions, zipOf } from '../../helpers/zip-file.js';

let directory: string;

beforeAll(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'zip-reader-'));
});

afterAll(() => rm(directory, { recursive: true, force: true }));

function open(archive: Uint8Array): ZipArchive {
  const file = path.join(directory, 'archive.zip');
  writeFileSync(file, archive);
  const zip = openZip(file);
  onTestFinished(() => zip.close());
  return zip;
}

/** What reading one file of an archive throws. Opening it can already fail. */
function failure(archive: Uint8Array, name = 'project.csv'): unknown {
  try {
    open(archive).read(name);
  } catch (error) {
    return error;
  }
  throw new Error('The archive was read without an error.');
}

const reason = (name: string) => ({
  code: JsonRpcErrorCode.SerializationError,
  data: { reason: name },
});
const CORRUPT = reason('corrupt_download');
const UNEXPECTED = reason('unexpected_format');

/** Long enough for its compressed form to have a middle. */
const TABLE = Array.from({ length: 200 }, (_, n) => `"${n}";"${(n * 7919) % 1000}"\n`).join('');
const FILES = { 'project.csv': TABLE, 'empty.csv': '', 'texts/é.json': '{"a":"ü"}' };

describe('a whole archive', () => {
  it('lists its files in order and gives their content', () => {
    const zip = open(zipOf(FILES));
    expect(zip.entries).toEqual([
      { name: 'project.csv', size: Buffer.byteLength(TABLE) },
      { name: 'empty.csv', size: 0 },
      { name: 'texts/é.json', size: 10 },
    ]);
    expect(zip.read('project.csv').toString()).toBe(TABLE);
    expect(zip.read('empty.csv')).toHaveLength(0);
    expect(zip.read('texts/é.json').toString()).toBe('{"a":"ü"}');
  });

  it('can hold files that are not compressed', () => {
    const zip = open(zipOf(FILES, { stored: ['project.csv', 'empty.csv'] }));
    expect(zip.read('project.csv').toString()).toBe(TABLE);
    expect(zip.read('empty.csv')).toHaveLength(0);
  });

  it('leaves folders out of the list', () => {
    const zip = open(zipOf({ 'texts/': '', ...FILES }));
    expect(zip.entries.map(({ name }) => name)).toEqual(Object.keys(FILES));
  });

  it('can have a comment after its end, also one that looks like an end', () => {
    const comment = `PK\u0005\u0006${'x'.repeat(30)}`;
    expect(open(zipOf(FILES, { comment })).read('project.csv').toString()).toBe(TABLE);
    expect(open(zipOf(FILES, { comment: 'x'.repeat(65_535) })).entries).toHaveLength(3);
  });

  it('can be empty', () => {
    expect(open(zipOf({})).entries).toEqual([]);
  });

  it('has no file under a name that only resembles one of its own', () => {
    const zip = open(zipOf({ 'csv/project.csv': TABLE }));
    for (const name of ['project.csv', 'CSV/PROJECT.CSV', './csv/project.csv', '__proto__']) {
      expect(() => zip.read(name)).toThrow(
        expect.objectContaining({ code: JsonRpcErrorCode.NotFound }),
      );
    }
  });
});

describe('a damaged archive', () => {
  const whole = zipOf(FILES);

  it.each<[string, Uint8Array]>([
    ['is empty', new Uint8Array()],
    ['is cut in the data', whole.subarray(0, 200)],
    ['is cut in the directory', whole.subarray(0, whole.length - 60)],
    ['lacks its last byte', whole.subarray(0, whole.length - 1)],
    ['lacks its first bytes', whole.subarray(40)],
    ['has a flipped byte in its data', withFlippedByte(whole, 'project.csv')],
    [
      'has a flipped byte in data that is not compressed',
      withFlippedByte(zipOf(FILES, { stored: ['project.csv'] }), 'project.csv'),
    ],
  ])('that %s has to be fetched again', (_, archive) => {
    expect(failure(archive)).toMatchObject(CORRUPT);
  });

  it('that is a page of HTML has to be fetched again', async () => {
    expect(failure(await htmlPage().bytes())).toMatchObject(CORRUPT);
  });

  it.each<[string, NonNullable<ZipOptions['directory']>[string]]>([
    ['a smaller size', { size: 10 }],
    ['a larger size', { size: 100_000 }],
    ['no size', { size: 0 }],
    ['another checksum', { crc: 1 }],
    ['another place', { headerOffset: 7 }],
    ['a place after the end', { headerOffset: 1_000_000 }],
    ['that it is not compressed', { method: 0 }],
  ])('whose directory gives a file %s has to be fetched again', (_, lie) => {
    const archive = zipOf(FILES, { directory: { 'project.csv': lie } });
    expect(failure(archive)).toMatchObject(CORRUPT);
    expect(open(archive).read('texts/é.json').toString()).toBe('{"a":"ü"}');
  });

  it('that has a damaged directory has to be fetched again', () => {
    const archive = Buffer.from(whole);
    archive.writeUInt8(0, archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])));
    expect(failure(archive)).toMatchObject(CORRUPT);
  });
});

describe('an archive in a form that the reader does not know', () => {
  const twice = Buffer.from(zipOf({ 'project.csv': TABLE, 'project.CSV': TABLE }));
  twice.write('project.csv', twice.lastIndexOf('project.CSV'));

  it.each<[string, Buffer]>([
    ['has the form for large archives', zipOf(FILES, { zip64: true })],
    ['is encrypted', zipOf(FILES, { directory: { 'project.csv': { flags: 0x809 } } })],
    ['is compressed another way', zipOf(FILES, { directory: { 'project.csv': { method: 14 } } })],
    ['has two files of one name', twice],
  ])('is not fetched again when it %s', (_, archive) => {
    expect(failure(archive)).toMatchObject(UNEXPECTED);
  });

  it('is not fetched again when a file or all of them are above the size limits', () => {
    const MB = 1024 ** 2;
    const sizes = (...all: number[]) =>
      zipOf(Object.fromEntries(all.map((_, n) => [`${n}.csv`, 'x'])), {
        directory: Object.fromEntries(all.map((size, n) => [`${n}.csv`, { size }])),
      });
    expect(open(sizes(320 * MB, 320 * MB)).entries).toHaveLength(2);
    expect(failure(sizes(320 * MB + 1))).toMatchObject(UNEXPECTED);
    const eight = Array.from({ length: 8 }, () => 256 * MB);
    expect(open(sizes(...eight)).entries).toHaveLength(8);
    expect(failure(sizes(...eight, 1))).toMatchObject(UNEXPECTED);
  });
});

it('names the file in the archive in its message, and not the archive on disk', () => {
  const error = failure(withFlippedByte(zipOf(FILES), 'project.csv'));
  expect(String(error)).toContain('project.csv');
  expect(String(error)).not.toContain(directory);
});
