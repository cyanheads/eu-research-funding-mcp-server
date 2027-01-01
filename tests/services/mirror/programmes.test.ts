/**
 * @fileoverview Tests for the programme and dataset tables: row keys, money columns, source files,
 * and what each programme publishes.
 * @module tests/services/mirror/programmes.test
 */

import { describe, expect, it } from 'vitest';
import {
  cordisArticleUrl,
  cordisProjectUrl,
  cordisResultUrl,
  DATASETS,
  documentKey,
  documentKeyRange,
  documentsDataset,
  findDataset,
  PROGRAMMES,
  portalTopicUrl,
  programmeKey,
  programmeKeyRange,
  programmeOfKey,
  programmesWithout,
  projectProgrammes,
  shareBasis,
  shareOf,
  topicDetailsUrl,
} from '@/services/mirror/programmes.js';
import { DOC_KINDS, PROGRAMME_CODES } from '@/services/mirror/types.js';

describe('row keys', () => {
  it('give every programme and every kind of document a block of its own', () => {
    const blocks = [
      PROGRAMME_CODES.map(programmeKeyRange),
      PROGRAMME_CODES.flatMap((code) => DOC_KINDS.map((kind) => documentKeyRange(code, kind))),
    ];
    for (const ranges of blocks) {
      const sorted = ranges.toSorted((a, b) => a.first - b.first);
      for (const [index, { first, last }] of sorted.entries()) {
        expect(last).toBeGreaterThan(first);
        expect(first).toBeGreaterThan(sorted[index - 1]?.last ?? 0);
      }
    }
  });

  it('lead back to their programme from both ends of its block', () => {
    for (const code of PROGRAMME_CODES) {
      const { first, last } = programmeKeyRange(code);
      expect([programmeOfKey(first), programmeOfKey(last)]).toEqual([code, code]);
      expect(programmeKey(code, 0)).toBe(first);
      expect(programmeKey(code, last - first)).toBe(last);
    }
  });

  it('refuse a number outside the block', () => {
    for (const n of [-1, 0.5, 10_000_000, Number.NaN]) {
      expect(() => programmeKey('FP7', n)).toThrow(RangeError);
      expect(() => documentKey('H2020', 'report', n)).toThrow(RangeError);
    }
    for (const key of [0, 9_999_999, 100_000_000]) {
      expect(() => programmeOfKey(key)).toThrow(RangeError);
    }
  });
});

describe('the share of a participant', () => {
  it.each([
    ['FP1', null, 'not_published'],
    ['FP5', null, 'not_published'],
    ['FP6', 700, 'gross'],
    ['FP7', 700, 'gross'],
    ['H2020', 500, 'net'],
    ['HORIZON', 500, 'net'],
  ] as const)('in %s is %j, as %s', (programme, share, basis) => {
    expect(shareOf(programme, 700, 500)).toBe(share);
    expect(shareBasis(programme, share)).toBe(basis);
  });

  it('is never taken from the other column, and 0 is a share', () => {
    expect(shareOf('FP7', null, 500)).toBeNull();
    expect(shareOf('HORIZON', 700, null)).toBeNull();
    expect(shareBasis('HORIZON', null)).toBe('not_published');
    expect(shareBasis('HORIZON', 0)).toBe('net');
  });
});

describe('the datasets', () => {
  it('load calls first, then projects from the latest programme, then documents', () => {
    expect(DATASETS.map(({ id }) => id)).toEqual([
      'calls',
      'call_details',
      'project_calls',
      ...['HORIZON', 'H2020', 'FP7', 'FP6', 'FP5', 'FP4', 'FP3', 'FP2', 'FP1'].map(
        (code) => `projects:${code}`,
      ),
      'deliverables:HORIZON',
      'deliverables:H2020',
      'reports:HORIZON',
      'reports:H2020',
      'reports:FP7',
      'reports:FP6',
    ]);
  });

  it('come from the files that CORDIS and the portal publish', () => {
    expect(findDataset('projects:HORIZON')?.url).toBe(
      'https://cordis.europa.eu/data/cordis-HORIZONprojects-csv.zip',
    );
    expect(findDataset('deliverables:H2020')?.url).toBe(
      'https://cordis.europa.eu/data/cordis-h2020projectDeliverables-csv.zip',
    );
    expect(findDataset('reports:FP7')?.url).toBe(
      'https://cordis.europa.eu/data/cordis-fp7reports-json.zip',
    );
    expect(findDataset('call_details')?.url).toBeNull();
    expect(findDataset('projects:FP8')).toBeUndefined();
  });

  it('hold documents for the programmes that publish them', () => {
    expect(documentsDataset('deliverable', 'H2020')).toBe('deliverables:H2020');
    expect(documentsDataset('deliverable', 'FP7')).toBeNull();
    expect(documentsDataset('report', 'FP6')).toBe('reports:FP6');
    expect(documentsDataset('report', 'FP5')).toBeNull();
    expect(projectProgrammes(['reports:FP6', 'projects:HORIZON', 'calls', 'projects:FP2'])).toEqual(
      ['FP2', 'HORIZON'],
    );
  });
});

describe('what each programme publishes', () => {
  it.each([
    ['status', ['FP5', 'FP6']],
    ['signature_date', ['FP5', 'FP6', 'FP7']],
    ['policy_priority', ['H2020', 'FP5', 'FP6', 'FP7']],
  ] as const)('leaves %s to later programmes than %j', (value, without) => {
    const scope = PROGRAMME_CODES.filter((code) => (without as readonly string[]).includes(code));
    expect(programmesWithout(value, [...scope, 'HORIZON'])).toEqual(scope);
  });

  it('has OpenAIRE streams from FP7 on', () => {
    expect(
      Object.fromEntries(PROGRAMME_CODES.map((code) => [code, PROGRAMMES[code].openAireStream])),
    ).toEqual({
      FP1: null,
      FP2: null,
      FP3: null,
      FP4: null,
      FP5: null,
      FP6: null,
      FP7: 'ec__________::EC::FP7',
      H2020: 'ec__________::EC::H2020',
      HORIZON: 'ec__________::EC::HE',
    });
  });
});

describe('addresses', () => {
  it('keep a code one part of the path', () => {
    expect(cordisProjectUrl('a/b?c')).toBe('https://cordis.europa.eu/project/id/a%2Fb%3Fc');
    expect(cordisResultUrl('a/b?c')).toBe('https://cordis.europa.eu/result/id/a%2Fb%3Fc');
    expect(cordisResultUrl('101136257_PSHORIZON')).toBe(
      'https://cordis.europa.eu/result/id/101136257_PSHORIZON',
    );
    expect(cordisArticleUrl('a/b?c')).toBe('https://cordis.europa.eu/article/id/a%2Fb%3Fc');
    expect(cordisArticleUrl('450496-establishing-leadership')).toBe(
      'https://cordis.europa.eu/article/id/450496-establishing-leadership',
    );
    expect(topicDetailsUrl('HORIZON-X/1')).toMatch(/\/topicDetails\/horizon-x%2F1\.json$/);
    expect(portalTopicUrl('HORIZON-X/1')).toMatch(/\/topic-details\/HORIZON-X%2F1$/);
  });
});
