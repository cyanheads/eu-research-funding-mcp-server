/**
 * @fileoverview Tests for the reference lists that come from the local copy of CORDIS: their codes,
 * labels, and order, and how many projects each code counts.
 * @module tests/services/cordis/cordis-reference.test
 */

import { describe, expect, it } from 'vitest';
import type { CordisReferenceTopic, ReferenceArgs } from '@/services/reference/types.js';
import type { SourcePart, SourceProject } from '../../helpers/cordis-bundle.js';
import { cordisOf, type Read, useSampleReads } from '../../helpers/reads.js';

const { read } = useSampleReads();

const list = (
  topic: CordisReferenceTopic,
  args: Partial<ReferenceArgs<string>> = {},
  reads: Read = read,
) => reads('cordis.reference', { filter: null, limit: 500, offset: 0, ...args, topic });

/** Projects counted for each code. */
async function counts(topic: CordisReferenceTopic, reads: Read) {
  const { entries } = await list(topic, {}, reads);
  return Object.fromEntries(entries.map(({ code, count }) => [code, count]));
}

const entry = (code: string, label: string, count: number | null, rest = {}) => ({
  code,
  label,
  count,
  meaning: null,
  parent: null,
  ...rest,
});

describe('programmes', () => {
  it('are all nine, oldest first', async () => {
    expect(await list('programmes')).toEqual({
      entries: [
        entry('FP1', 'First Framework Programme', 1),
        entry('FP2', 'Second Framework Programme', 2),
        entry('FP3', 'Third Framework Programme', 1),
        entry('FP4', 'Fourth Framework Programme', 1),
        entry('FP5', 'Fifth Framework Programme', 1),
        entry('FP6', 'Sixth Framework Programme', 3),
        entry('FP7', 'Seventh Framework Programme', 2),
        entry('H2020', 'Horizon 2020', 2),
        entry('HORIZON', 'Horizon Europe', 2),
      ],
      revision: 15,
      total: 9,
    });
  });

  it('have no count while they are not loaded', async () => {
    const reads = await cordisOf({ projects: { FP7: [{ id: '700001' }, { id: '700002' }] } });
    expect(await counts('programmes', reads)).toEqual({
      FP1: null,
      FP2: null,
      FP3: null,
      FP4: null,
      FP5: null,
      FP6: null,
      FP7: 2,
      H2020: null,
      HORIZON: null,
    });
  });
});

describe('programme parts', () => {
  const filed = (id: string, ...codes: string[]): SourceProject => ({
    id,
    parts: codes.map((code, index): SourcePart => [code, `Part ${code}`, index === 0]),
  });

  it('come by code with the part above, and count what is below them', async () => {
    const { entries } = await list('programme_parts', { filter: 'horizon.2' });
    expect(entries).toEqual([
      entry('HORIZON.2.5', 'Climate, Energy and Mobility', 2),
      entry('HORIZON.2.5.1', 'Climate science and solutions', 1, { parent: 'HORIZON.2.5' }),
    ]);
  });

  it('count a project once, and not where it is only cross-listed', async () => {
    const { entries } = await list('programme_parts', { filter: 'h2020-eu' });
    expect(entries).toEqual([
      entry('H2020-EU.2.1.', 'Leadership in industrial technologies', 0),
      entry('H2020-EU.3.3.', 'Secure, clean and efficient energy', 1),
      entry('H2020-EU.3.3.1.', 'Reducing energy consumption', 1, { parent: 'H2020-EU.3.3.' }),
      entry('H2020-EU.3.4.', 'Smart, green and integrated transport', 1),
    ]);
  });

  it('count nothing of a part whose code only starts the same', async () => {
    const reads = await cordisOf({
      projects: {
        HORIZON: [
          filed('101000001', 'HORIZON.2.1'),
          filed('101000002', 'HORIZON.2.1.3'),
          filed('101000003', 'HORIZON.2.10'),
          filed('101000004', 'HORIZON.2.10.3'),
          filed('101000005', 'HORIZON.2.10.3.1'),
        ],
      },
    });
    const { entries } = await list('programme_parts', {}, reads);
    expect(entries.map(({ code, count, parent }) => [code, parent, count])).toEqual([
      ['HORIZON.2.1', null, 2],
      ['HORIZON.2.1.3', 'HORIZON.2.1', 1],
      ['HORIZON.2.10', null, 3],
      ['HORIZON.2.10.3', 'HORIZON.2.10', 2],
      ['HORIZON.2.10.3.1', 'HORIZON.2.10.3', 1],
    ]);
  });

  it('lie below the nearest part that exists, with or without a final dot', async () => {
    const reads = await cordisOf({
      projects: {
        HORIZON: [
          filed('101000001', 'EURATOM2027'),
          filed('101000002', 'EURATOM.1.1'),
          filed('101000003', 'EURATOM.1'),
        ],
        H2020: [
          filed('800001', 'H2020-EU.'),
          filed('800002', 'H2020-EU.1.3.2.'),
          filed('800003', 'H2020-Euratom'),
          filed('800004', 'H2020-Euratom-1.1.'),
        ],
      },
    });
    const { entries } = await list('programme_parts', {}, reads);
    expect(
      Object.fromEntries(entries.map(({ code, count, parent }) => [code, [parent, count]])),
    ).toEqual({
      EURATOM2027: [null, 3],
      'EURATOM.1': ['EURATOM2027', 2],
      'EURATOM.1.1': ['EURATOM.1', 1],
      'H2020-EU.': [null, 2],
      'H2020-EU.1.3.2.': ['H2020-EU.', 1],
      'H2020-Euratom': [null, 2],
      'H2020-Euratom-1.1.': ['H2020-Euratom', 1],
    });
  });

  it('go by their code when they have no title', async () => {
    const reads = await cordisOf({
      projects: { FP3: [{ id: 'R3001', parts: [['FP3-RACE 2', '']] }] },
    });
    expect((await list('programme_parts', {}, reads)).entries).toEqual([
      entry('FP3-RACE 2', 'FP3-RACE 2', 1),
    ]);
  });
});

describe('fields of science', () => {
  it('come by code with their path and the field above, and count what is below them', async () => {
    const { entries } = await list('fields_of_science');
    expect(entries).toEqual([
      entry('/23', 'natural sciences', 3, { meaning: 'natural sciences' }),
      entry('/23/53', 'chemical sciences', 3, {
        meaning: 'natural sciences/chemical sciences',
        parent: '/23',
      }),
      entry('/23/53/373', 'electrochemistry', 3, {
        meaning: 'natural sciences/chemical sciences/electrochemistry',
        parent: '/23/53',
      }),
      entry('/25', 'engineering and technology', 1, { meaning: 'engineering and technology' }),
      entry('/25/67', 'environmental engineering', 1, {
        meaning: 'engineering and technology/environmental engineering',
        parent: '/25',
      }),
      entry('/25/67/429', 'recycling', 1, {
        meaning: 'engineering and technology/environmental engineering/recycling',
        parent: '/25/67',
      }),
    ]);
  });

  it('count a project once, however many of its fields are below, and no lookalike code', async () => {
    const reads = await cordisOf({
      projects: {
        HORIZON: [
          {
            id: '101000001',
            fields: [
              ['/2/5/1', 'sciences/chemistry/salts'],
              ['/2/5/2', 'sciences/chemistry/acids'],
              ['/2/5', 'sciences/chemistry'],
              ['/2/50', 'sciences/optics'],
            ],
          },
          { id: '101000002', fields: [['/2/5/2', 'sciences/chemistry/acids']] },
          { id: '101000003', fields: [['/20', 'arts']] },
        ],
      },
    });
    expect(await counts('fields_of_science', reads)).toEqual({
      '/2': 2,
      '/2/5': 2,
      '/2/5/1': 1,
      '/2/5/2': 2,
      '/2/50': 1,
      '/20': 1,
    });
  });
});

describe('calls and topics', () => {
  it('come with most projects first, each named as what it is', async () => {
    const { entries, total } = await list('calls_and_topics');
    expect(total).toBe(11);
    expect(entries).toEqual([
      // Two topics have this code, so it has no title of its own.
      entry('1.1', '1.1', 2, { meaning: 'Topic in FP2' }),
      entry('ENERGY.1', 'Hydrogen storage', 1, { meaning: 'Topic in FP7' }),
      entry('ENERGY.2', 'Fuel cells', 1, { meaning: 'Topic in FP7' }),
      entry('FP7-ENERGY-2009-1', 'FP7-ENERGY-2009-1', 1, { meaning: 'Call in FP7' }),
      entry('H2020-INV-2019', 'H2020-INV-2019', 1, { meaning: 'Call in H2020' }),
      entry('H2020-INV-2019-1', 'Invented recycling', 1, { meaning: 'Topic in H2020' }),
      entry('HORIZON-INV-2021-01', 'HORIZON-INV-2021-01', 1, { meaning: 'Call in HORIZON' }),
      entry('HORIZON-INV-2021-01-01', 'Invented cells', 1, { meaning: 'Topic in HORIZON' }),
      entry('HORIZON-INV-2022-01', 'HORIZON-INV-2022-01', 1, { meaning: 'Call in HORIZON' }),
      entry('HORIZON-INV-2022-01-02', 'Invented sensors', 1, { meaning: 'Topic in HORIZON' }),
      entry('SUSTDEV-1', 'Clean transport', 1, { meaning: 'Topic in FP6' }),
    ]);
  });

  it('count a code of two programmes for each', async () => {
    const topics = [['INV-1', 'Invented cells']] as const;
    const reads = await cordisOf({
      projects: {
        FP7: [{ id: '700001', topics }],
        FP6: [
          { id: '6001', topics },
          { id: '6002', topics },
        ],
      },
    });
    const { entries } = await list('calls_and_topics', {}, reads);
    expect(entries.map(({ code, count, meaning }) => [code, meaning, count])).toEqual([
      ['INV-1', 'Topic in FP6', 2],
      ['INV-1', 'Topic in FP7', 1],
    ]);
  });
});

it('funding schemes come by code, which is their label too', async () => {
  const { entries } = await list('funding_schemes');
  expect(entries).toEqual([
    entry('CP', 'CP', 1),
    entry('HORIZON-EIC', 'HORIZON-EIC', 1),
    entry('HORIZON-RIA', 'HORIZON-RIA', 1),
    entry('JTI-CS', 'JTI-CS', 1),
    entry('RIA', 'RIA', 1),
    entry('SME-1', 'SME-1', 1),
  ]);
});

describe('a page of a list', () => {
  const page = async (args: Partial<ReferenceArgs<string>>) => {
    const { entries, total } = await list('fields_of_science', args);
    return [entries.map(({ code }) => code), total];
  };

  it('holds the rows that pass the filter, from the offset on', async () => {
    expect(await page({ limit: 2, offset: 1 })).toEqual([['/23/53', '/23/53/373'], 6]);
    expect(await page({ filter: 'sciences', limit: 1, offset: 1 })).toEqual([['/23/53'], 2]);
    expect(await page({ limit: 500, offset: 5 })).toEqual([['/25/67/429'], 6]);
    expect(await page({ offset: 6 })).toEqual([[], 6]);
    expect(await page({ offset: 5000 })).toEqual([[], 6]);
  });
});

it('has no rows of what no loaded programme publishes', async () => {
  const reads = await cordisOf({ projects: { FP1: [{ id: '1001' }] } });
  for (const topic of ['calls_and_topics', 'fields_of_science', 'funding_schemes'] as const) {
    expect(await list(topic, {}, reads), topic).toEqual({ entries: [], revision: 1, total: 0 });
  }
});
