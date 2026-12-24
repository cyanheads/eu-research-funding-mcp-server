/**
 * @fileoverview Tests for finding a framework programme by a code or a name.
 * @module tests/services/reference/aliases.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import { findProgramme, resolveProgrammes } from '@/services/reference/aliases.js';

describe('a programme', () => {
  it.each([
    ['HORIZON', ['HORIZON', 'horizon', 'Horizon Europe', 'HorizonEurope', 'HE', 'FP9', 'fp 9']],
    ['HORIZON', ['Horizon Europe Framework Programme', '9th Framework Programme', 'HEU']],
    ['H2020', ['H2020', 'h2020', 'Horizon 2020', 'Horizon2020', 'HORIZON-2020', 'FP8', 'H 2020']],
    ['FP7', ['FP7', 'fp-7', 'FP 7', '7th Framework Programme', 'Seventh Framework Program']],
    ['FP6', ['Sixth Framework Programme', 'Framework Programme 6', ' FP6 ', '“FP6”']],
    ['FP1', ['FP1', 'First Framework Programme', '1st framework programme']],
  ])('%s is found by every usual way to write it', (code, texts) => {
    expect(texts.map((text) => [text, findProgramme(text)])).toEqual(
      texts.map((text) => [text, code]),
    );
  });

  it.each(['FP0', 'FP10', 'FP', '7', '2020', 'Erasmus+', '', 'HORIZON.2.5'])(
    'is not found by %j',
    (text) => {
      expect(findProgramme(text)).toBeNull();
    },
  );
});

describe('several programmes', () => {
  it('are each given once, oldest first, whatever their order and names', () => {
    expect(
      resolveProgrammes(['Horizon Europe', 'FP7', ' ', 'HORIZON', 'fp9', 'H2020', '']),
    ).toEqual(['FP7', 'H2020', 'HORIZON']);
    expect(resolveProgrammes(['  '])).toEqual([]);
  });

  it('fail for the first text that is none, by its place in the list', () => {
    expect(() => resolveProgrammes(['FP7', ' ', 'my secret text', 'FP12'])).toThrow(
      expect.objectContaining({
        code: JsonRpcErrorCode.ValidationError,
        message:
          'Value 3 of programmes is not a framework programme. Topic programmes lists them. Accepted values include: HORIZON; H2020; FP7; FP6; FP5; FP4; FP3; FP2; FP1.',
        data: expect.objectContaining({
          reason: 'unknown_code',
          parameter: 'programmes',
          suggestions: ['HORIZON', 'H2020', 'FP7', 'FP6', 'FP5', 'FP4', 'FP3', 'FP2', 'FP1'],
        }),
      }),
    );
  });

  it.each(['ERC', 'Marie Skłodowska-Curie Actions', 'EIC', 'Euratom'])(
    'say where %s belongs, which is a part of several',
    (text) => {
      expect(() => resolveProgrammes([text], { hasPartInput: true })).toThrow(
        /is a part of several programmes\. Pass it as programme_part\./,
      );
      // Not every tool has that input.
      expect(() => resolveProgrammes([text])).toThrow(
        /is a part of several programmes\. Topic programmes lists the programmes\./,
      );
    },
  );
});
