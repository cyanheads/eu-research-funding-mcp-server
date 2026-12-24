/**
 * @fileoverview Tests for answers that take several reads and have to see one copy of the data.
 * @module tests/services/mirror/one-copy.test
 */

import { conflict, JsonRpcErrorCode, notFound } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it, vi } from 'vitest';
import { assertSameCopy, onOneCopy } from '@/services/mirror/one-copy.js';

/** An answer from two reads that see the given copies, in the order they are asked. */
function answerFrom(...revisions: number[]) {
  const read = vi.fn(async () => ({ revision: revisions.shift() ?? Number.NaN }));
  const answer = async () => {
    const first = await read();
    assertSameCopy(await read(), first.revision);
    return first.revision;
  };
  return { answer, read };
}

describe('assertSameCopy', () => {
  it('accepts a read of the expected copy and refuses any other, older ones included', () => {
    expect(() => assertSameCopy({ revision: 7 }, 7)).not.toThrow();
    for (const revision of [6, 8]) {
      expect(() => assertSameCopy({ revision }, 7)).toThrow(
        expect.objectContaining({
          code: JsonRpcErrorCode.Conflict,
          data: { reason: 'mirror_changed' },
        }),
      );
    }
  });
});

describe('onOneCopy', () => {
  it('answers once when both reads see one copy', async () => {
    const { answer, read } = answerFrom(3, 3);
    await expect(onOneCopy(answer)).resolves.toBe(3);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('starts over when the copy is replaced between two reads', async () => {
    const { answer, read } = answerFrom(3, 4, 4, 4);
    await expect(onOneCopy(answer)).resolves.toBe(4);
    expect(read).toHaveBeenCalledTimes(4);
  });

  it('asks the caller to come back when the copy is replaced again', async () => {
    const { answer, read } = answerFrom(3, 4, 4, 5);
    await expect(onOneCopy(answer)).rejects.toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: { reason: 'mirror_building' },
    });
    expect(read).toHaveBeenCalledTimes(4);
  });

  it.each([
    ['a missing record', () => notFound('No such project.', { reason: 'project_not_found' })],
    ['another conflict', () => conflict('Taken.', { reason: 'name_taken' })],
    ['a plain error', () => new Error('disk I/O error')],
  ])('passes on %s from the first run without a second', async (_, makeError) => {
    const error = makeError();
    const answer = vi.fn(async () => {
      throw error;
    });
    await expect(onOneCopy(answer)).rejects.toBe(error);
    expect(answer).toHaveBeenCalledTimes(1);
  });

  it('passes on what goes wrong in the second run', async () => {
    const gone = notFound('No such project.', { reason: 'project_not_found' });
    const answer = vi
      .fn<() => Promise<never>>()
      .mockRejectedValueOnce(conflict('Replaced.', { reason: 'mirror_changed' }))
      .mockRejectedValueOnce(gone);
    await expect(onOneCopy(answer)).rejects.toBe(gone);
  });
});
