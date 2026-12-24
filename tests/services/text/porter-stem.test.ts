/**
 * @fileoverview Tests for the stemmer against the tokenizer it repeats: the words that a real
 * full-text index holds.
 * @module tests/services/text/porter-stem.test
 */

import { describe, expect, it } from 'vitest';
import { searchForm } from '@/services/text/normalize.js';
import { porterStem } from '@/services/text/porter-stem.js';
import { useFullText } from '../../helpers/full-text.js';

const index = useFullText('doc_fts');

describe('porterStem', () => {
  it.each([
    ['batteries', 'batteri'],
    ['battery', 'batteri'],
    ['recycling', 'recycl'],
    ['relational', 'relat'],
    ['hopping', 'hop'],
    ['falling', 'fall'],
    ['filing', 'file'],
    ['agreed', 'agre'],
    ['feed', 'feed'],
    ['sky', 'sky'],
    ['happy', 'happi'],
    ['controllable', 'control'],
    ['ion', 'ion'],
    ['yying', 'y'],
    ['as', 'as'],
  ])('gives %s the stem %s', (word, stem) => {
    expect(porterStem(word)).toBe(stem);
  });

  it('gives the words of the research vocabulary the stems of the index', () => {
    const words =
      `caresses ponies ties caress cats plastered bled motoring sing conflated troubled sized
      tanned hissing fizzed failing sees conditional valenci hesitanci digitizer conformabli
      radicalli differentli vileli analogousli vietnamization predication operator feudalism
      decisiveness hopefulness callousness formaliti sensitiviti sensibiliti triplicate formative
      formalize electriciti electrical hopeful goodness revival allowance inference airliner
      gyroscopic adjustable defensible irritant replacement adjustment dependent adoption homologou
      communism activate angulariti homologous effective bowdlerize probate rate cease controll roll
      photovoltaics geothermal nanomaterials catalysis catalyses sustainability biodiversity
      decarbonisation decarbonization electrolysers hydrogen renewables cybersecurity genomics
      yeast eyes dying oxygen why syzygy ss oed ing sses ies eed logi bli flying axes
      straße größe œuvre æon ångstrom`.split(/\s+/);
    for (const word of words) {
      const folded = searchForm(word).toLowerCase();
      expect([word, porterStem(folded)]).toEqual([word, index.indexed(word)[0]]);
    }
  });

  it('leaves words of 65 bytes and more as they are, as the index does', () => {
    for (const length of [61, 62, 63, 64, 65]) {
      const word = `${'b'.repeat(length - 3)}ing`.replace('b', 'a');
      expect(porterStem(word)).toBe(index.indexed(word)[0]);
    }
    expect(porterStem(`a${'b'.repeat(60)}ing`)).toBe(`a${'b'.repeat(59)}`);
    expect(porterStem(`a${'b'.repeat(61)}ing`)).toBe(`a${'b'.repeat(61)}ing`);
  });
});
