/**
 * @fileoverview Tests for the programme and the type of action of a call search: which codes a
 * caller's words stand for, and what a word that stands for none is told.
 * @module tests/services/calls/call-vocabulary.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import type { CallSearchArgs } from '@/services/calls/types.js';
import { coded, listedGrant } from '../../fixtures/portal.js';
import { callsOf, type Read } from '../../helpers/reads.js';
import { SAMPLE_DAY } from '../../helpers/sample-copy.js';

const search = (read: Read, args: Partial<CallSearchArgs>) =>
  read('calls.search', {
    action_type: null,
    call: null,
    deadline_from: null,
    deadline_to: null,
    limit: 20,
    max_grant_eur: null,
    min_grant_eur: null,
    offset: 0,
    programmes: null,
    query: null,
    sort: 'deadline',
    statuses: ['open', 'upcoming', 'closed'],
    today: SAMPLE_DAY,
    ...args,
  });

describe('a programme', () => {
  /** Programmes as the portal names them, with the topics of each and whether they are open. */
  const PROGRAMMES = [
    ['HORIZON', 'Horizon Europe (HORIZON)', 'Open', 'Forthcoming', 'Closed'],
    ['H2020', 'Horizon 2020 Framework Programme', 'Closed', 'Closed', 'Closed', 'Closed'],
    ['ERASMUS2027', 'Erasmus+ (ERASMUS+)', 'Open'],
    ['EPLUS', 'Erasmus+ Programme', 'Closed'],
    ['CREA2027', 'Creative Europe Programme (CREA)', 'Open', 'Closed'],
    ['DIGITAL', 'Digital Europe Programme (DIGITAL)', 'Open'],
    ['ISF', 'Internal Security Fund (ISF)', 'Closed'],
    ['ISFP', 'Internal Security Fund Police', 'Closed'],
    ['EU4H', 'EU4Health Programme (EU4H)', 'Open'],
  ] as const;

  const listed = (programmes: readonly (readonly string[])[]) =>
    programmes.flatMap(([code = '', name, ...statuses]) =>
      statuses.map((status, index) =>
        listedGrant({
          identifier: `${code}-INV-${index}`,
          frameworkProgramme: coded(code, name),
          status: coded(status),
        }),
      ),
    );

  const resolved = async (programmes: string[], list = listed(PROGRAMMES)) =>
    (await search(await callsOf(list), { programmes })).applied.programmes;

  it.each([
    ['HORIZON', 'HORIZON'],
    ['horizon', 'HORIZON'],
    ['Horizon Europe', 'HORIZON'],
    ['Horizon Europe (HORIZON)', 'HORIZON'],
    [' “horizon–europe” ', 'HORIZON'],
    ['HORIZON2027', 'HORIZON'],
    ['HORIZON-2027', 'HORIZON'],
    ['H2020', 'H2020'],
    ['h2020', 'H2020'],
    ['Horizon 2020', 'H2020'],
    ['horizon2020', 'H2020'],
    ['HORIZON-2020', 'H2020'],
    ['Horizon 2020 Framework Programme', 'H2020'],
    ['ERASMUS', 'ERASMUS'],
    ['ERASMUS2027', 'ERASMUS'],
    ['CREA', 'CREA'],
    ['crea 2027', 'CREA'],
    ['Creative Europe', 'CREA'],
    ['créative europe', 'CREA'],
    ['Internal Security Fund', 'ISF'],
    ['ISFP', 'ISFP'],
    ['EU4Health', 'EU4H'],
    ['HE', 'HORIZON'],
    ['FP9', 'HORIZON'],
    ['Horizon Europe programme', 'HORIZON'],
    ['Horizon Europe 2027', 'HORIZON'],
    ['H 2020', 'H2020'],
    ['Horizon 2020 programme', 'H2020'],
    ['CREA programme', 'CREA'],
    ['Digital Europe program', 'DIGITAL'],
  ])('given as %j is %s', async (value, code) => {
    expect(await resolved([value])).toEqual([code]);
  });

  it('selects the calls of its code, and none of the others', async () => {
    const read = await callsOf(listed(PROGRAMMES));
    const { calls, total } = await search(read, { programmes: ['Horizon 2020'] });
    expect(calls.map(({ programme }) => programme)).toEqual(['H2020', 'H2020', 'H2020', 'H2020']);
    expect(total).toBe(4);
  });

  it.each(['Erasmus+', 'Erasmus Plus', 'Erasmus+ Programme', 'erasmus programme'])(
    'given as %j is both programmes that go by the name',
    async (value) => {
      expect(await resolved([value])).toEqual(['ERASMUS', 'EPLUS']);
    },
  );

  it('given by the code of one of two with the same name is that one', async () => {
    expect(await resolved(['EPLUS'])).toEqual(['EPLUS']);
  });

  it('given twice counts once, in the order asked', async () => {
    expect(await resolved(['crea', 'HE', 'Creative Europe'])).toEqual(['CREA', 'HORIZON']);
  });

  it.each([
    ['a word that several names have', 'Europe', ['HORIZON', 'CREA', 'DIGITAL']],
    ['a name that shares a word with some', 'Erasmus Mundus', ['ERASMUS', 'EPLUS']],
    [
      'no name at all',
      'Widgets',
      ['HORIZON', 'CREA', 'DIGITAL', 'ERASMUS', 'EU4H', 'H2020', 'EPLUS', 'ISF', 'ISFP'],
    ],
  ])(
    'given as %s is refused, and those with most coming calls are suggested',
    async (_, value, suggestions) => {
      await expect(resolved(['HORIZON', value])).rejects.toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        data: { parameter: 'programmes', reason: 'unknown_code', suggestions },
        message: expect.stringContaining('Value 2 of programmes'),
      });
    },
  );

  it.each([
    'Horizon 2020',
    'horizon2020',
    'HORIZON-2020',
    'H2020',
    'H 2020',
    'Horizon 2020 programme',
  ])('given as %j is never Horizon Europe, even without a call of Horizon 2020', async (value) => {
    const others = PROGRAMMES.filter(([code]) => code !== 'H2020');
    await expect(resolved([value], listed(others))).rejects.toMatchObject({
      data: { parameter: 'programmes', reason: 'unknown_code' },
    });
  });
});

describe('a type of action', () => {
  /** Codes and labels that the portal uses, one topic each, with a grant agreement for some. */
  const ACTIONS = {
    RIA: ['Research and Innovation action'],
    'RIA-LS': ['Research and Innovation action Lump Sum'],
    'HORIZON-RIA': ['HORIZON Research and Innovation Actions', 'HORIZON-AG'],
    'HORIZON-JU-RIA': ['HORIZON JU Research and Innovation Actions', 'HORIZON-AG-LS'],
    IA: ['Innovation action'],
    'BBI-IA-DEMO': ['Bio-based Industries Innovation action - Demonstration'],
    'HORIZON-IA': ['HORIZON Innovation Actions', 'HORIZON-AG'],
    'I3-PJG': ['I3 Project Grants', 'I3-AG'],
    'CSA-LSP': ['Coordination and support action Lump sum'],
    'ERA-NET-Cofund': ['ERA-NET Cofund'],
    'HORIZON-TMA-MSCA-Cofund-D': ['HORIZON TMA MSCA Cofund Doctoral programme'],
    'MSCA-RISE': ['RISE'],
    'ERC-SyG': ['Synergy grant'],
    'HORIZON-ERC': ['HORIZON ERC Grants'],
    'HORIZON-EIC-ACC': ['HORIZON EIC Accelerator'],
  } as const;

  const listed = Object.entries(ACTIONS).map(([code, [label, agreement]]) =>
    listedGrant({
      identifier: `INV-${code}`,
      topicActions: [coded(code, label)],
      topicMGAs: agreement ? [coded(agreement)] : [],
    }),
  );

  /** Codes that a value stands for, and the topics it selects by their own type of action. */
  async function selected(action_type: string) {
    const { applied, calls } = await search(await callsOf(listed), { action_type });
    return {
      codes: applied.action_types,
      topics: calls.map(({ topic }) => topic.replace('INV-', '')).sort(),
    };
  }

  it.each([
    ['RIA', ['HORIZON-JU-RIA', 'HORIZON-RIA', 'RIA', 'RIA-LS']],
    ['ria', ['HORIZON-JU-RIA', 'HORIZON-RIA', 'RIA', 'RIA-LS']],
    ['IA', ['BBI-IA-DEMO', 'HORIZON-IA', 'IA']],
    ['CSA', ['CSA-LSP']],
    ['COFUND', ['ERA-NET-Cofund', 'HORIZON-TMA-MSCA-Cofund-D']],
    ['MSCA', ['HORIZON-TMA-MSCA-Cofund-D', 'MSCA-RISE']],
    ['ERC', ['ERC-SyG', 'HORIZON-ERC']],
    ['EIC', ['HORIZON-EIC-ACC']],
    ['HORIZON-RIA', ['HORIZON-RIA']],
    [' “horizon–ria” ', ['HORIZON-RIA']],
    ['horizon ria', ['HORIZON-RIA']],
    ['Synergy Grant', ['ERC-SyG']],
    ['HORIZON Innovation Actions', ['HORIZON-IA']],
    ['Innovation action', ['BBI-IA-DEMO', 'HORIZON-IA', 'IA']],
    ['innovation actions', ['BBI-IA-DEMO', 'HORIZON-IA', 'IA']],
    ['Research and Innovation Actions', ['HORIZON-JU-RIA', 'HORIZON-RIA', 'RIA', 'RIA-LS']],
    ['research & innovation action', ['HORIZON-JU-RIA', 'HORIZON-RIA', 'RIA', 'RIA-LS']],
    ['Coordination & Support Action', ['CSA-LSP']],
    ['Marie Skłodowska–Curie Actions', ['HORIZON-TMA-MSCA-Cofund-D', 'MSCA-RISE']],
    ['European Research Council', ['ERC-SyG', 'HORIZON-ERC']],
    ['EIC Accelerator', ['HORIZON-EIC-ACC']],
    ['ERC grants', ['HORIZON-ERC']],
    ['cofund doctoral', ['HORIZON-TMA-MSCA-Cofund-D']],
  ])('given as %j is %j', async (value, codes) => {
    expect(await selected(value)).toEqual({ codes, topics: codes });
  });

  it.each([
    ['HORIZON-AG', ['HORIZON-AG'], ['HORIZON-IA', 'HORIZON-RIA']],
    ['HORIZON-AG-LS', ['HORIZON-AG-LS'], ['HORIZON-JU-RIA']],
    ['I3', ['I3-AG', 'I3-PJG'], ['I3-PJG']],
  ])('can be the grant agreement %s, and no longer code', async (value, codes, topics) => {
    expect(await selected(value)).toEqual({ codes, topics });
  });

  it.each(['lump sum', 'Lump-Sum', 'LUMP SUM'])(
    'given as %j is every type and agreement that is one',
    async (value) => {
      expect(await selected(value)).toEqual({
        codes: ['CSA-LSP', 'HORIZON-AG-LS', 'RIA-LS'],
        topics: ['CSA-LSP', 'HORIZON-JU-RIA', 'RIA-LS'],
      });
    },
  );

  it.each(['RI', 'HORIZON-R', 'grants', 'Research', 'ERC gr', '--', 'R%A'])(
    'given as %j is refused with the usual names',
    async (value) => {
      const names = ['RIA', 'IA', 'CSA', 'COFUND', 'ERC', 'MSCA', 'EIC', 'lump sum'];
      await expect(selected(value)).rejects.toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        data: { parameter: 'action_type', reason: 'unknown_code', suggestions: names },
        message: expect.stringContaining('Topic action_types lists the codes.'),
      });
    },
  );
});
