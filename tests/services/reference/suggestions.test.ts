/**
 * @fileoverview Tests for the values that an unknown code or name is answered with.
 * @module tests/services/reference/suggestions.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import { closestValues, type Suggestion, unknownCode } from '@/services/reference/suggestions.js';

const SUGGESTIONS: Suggestion[] = [
  { value: '/1', texts: ['/1', 'electrochemistry'] },
  { value: '/2', texts: ['/2', 'electric energy'] },
  { value: '/3', texts: ['/3', 'energy conversion'] },
  { value: '/4', texts: ['/4', 'arts and crafts'] },
  { value: '/5', texts: ['/5', 'the history of ideas'] },
];

describe('the closest values', () => {
  it.each([
    ['a word that several share, the shorter text first', 'energy', ['/2', '/3']],
    ['a word in another letter case, with an accent', 'ÉNERGY', ['/2', '/3']],
    ['two words of one before one word of another', 'energy conversion', ['/3', '/2']],
    ['a misspelled word', 'electrochemestry', ['/1']],
    ['an ending of its own', 'electrochemical', ['/1']],
  ])('are those with %s', (_, text, values) => {
    expect(closestValues(text, SUGGESTIONS)).toEqual(values);
  });

  it.each([
    ['only a short word in common', 'the and of'],
    ['nothing in common', 'zzzz'],
    ['no letter or digit', '?!'],
    ['no text', ''],
  ])('are the usual ones for a text with %s', (_, text) => {
    expect(closestValues(text, SUGGESTIONS, ['/9', '/8'])).toEqual(['/9', '/8']);
    expect(closestValues(text, SUGGESTIONS)).toEqual([]);
  });

  it('are ten at most, and level ones keep their order', () => {
    const level = Array.from({ length: 12 }, (_, index) => ({
      value: `/${index}`,
      texts: ['energy'],
    }));
    expect(closestValues('energy', level)).toEqual([
      '/0',
      '/1',
      '/2',
      '/3',
      '/4',
      '/5',
      '/6',
      '/7',
      '/8',
      '/9',
    ]);
  });
});

describe('the error for an unknown code', () => {
  it('names the input, and has the accepted values in its data and its message', () => {
    const values = ['HORIZON', 'H2020'];
    const error = unknownCode('programmes', 'Topic programmes lists them.', values);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      message: 'Topic programmes lists them. Accepted values include: HORIZON; H2020.',
      data: { parameter: 'programmes', reason: 'unknown_code', suggestions: ['HORIZON', 'H2020'] },
    });
    expect(error.data?.suggestions).not.toBe(values);
  });

  it('says nothing of accepted values when there are none to give', () => {
    const error = unknownCode('country', 'Topic countries lists them.', []);
    expect(error.message).toBe('Topic countries lists them.');
    expect(error.data).toEqual({ parameter: 'country', reason: 'unknown_code', suggestions: [] });
  });
});
