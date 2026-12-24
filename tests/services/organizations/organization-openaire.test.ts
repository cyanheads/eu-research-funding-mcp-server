/**
 * @fileoverview Tests for finding an organization through the names and identifiers that OpenAIRE
 * holds: when it is asked, which of its records count, and what an answer without it says.
 * @module tests/services/organizations/organization-openaire.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import type { FetchMockResponder } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrganizationResolution } from '@/services/organizations/types.js';
import { errorAnswer, organizationRecord } from '../../fixtures/openaire.js';
import { loadProgramme } from '../../helpers/cohort-answers.js';
import type { SourceParticipant } from '../../helpers/cordis-bundle.js';
import { organizationsOver } from '../../helpers/fake-openaire.js';
import { callScope } from '../../helpers/live-request.js';
import {
  projectsWith,
  type TypedFiltersResolver,
  typedFiltersOver,
} from '../../helpers/typed-filters.js';
import { noAnswer } from '../../helpers/upstream.js';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-06-15T12:00:00Z') });
});

afterEach(() => {
  vi.useRealTimers();
});

const ROR = '0abcdef12';
const ROR_URL = `https://ror.org/${ROR}`;

const YLIOPISTO: SourceParticipant = {
  organisationID: '900000001',
  name: 'ESIMERKIN YLIOPISTO',
  country: 'FI',
};
const YRITYS: SourceParticipant = {
  organisationID: '900000002',
  name: 'ESIMERKKI OY',
  country: 'FI',
};
const EARLY: SourceParticipant = { name: 'University of Example', country: 'FI' };

/** A record of OpenAIRE that stands for {@link YLIOPISTO}, by its PIC unless `overrides` say otherwise. */
const record = (overrides: Record<string, unknown> = {}) =>
  organizationRecord({
    legalName: 'University of Example',
    legalShortName: 'UEX',
    alternativeNames: ['Esimerkin yliopisto', 'Exempels universitet', 'Beispiel-Universität'],
    country: { code: 'FI', label: 'Finland' },
    pids: [
      { scheme: 'ROR', value: ROR_URL },
      { scheme: 'PIC', value: '900000001' },
    ],
    ...overrides,
  });

const WITHOUT_PIC = { pids: [{ scheme: 'ROR', value: ROR_URL }] };

/** The two organizations with a PIC, with 30 projects and 1, and OpenAIRE as it answers. */
function over(openaire: FetchMockResponder, early = 0): Promise<TypedFiltersResolver> {
  return typedFiltersOver(
    {
      ...(early > 0 && { FP5: projectsWith('FP5', [EARLY, early]) }),
      H2020: projectsWith('H2020', [YLIOPISTO, 30], [YRITYS, 1]),
    },
    { openaire },
  );
}

async function resolveOne(
  resolver: TypedFiltersResolver,
  input: string,
): Promise<OrganizationResolution> {
  const [resolution] = await resolver.organizations([input]);
  if (!resolution) throw new Error('There is no resolution.');
  return resolution;
}

/** What was found as `select`, or the outcome with the `select` of each candidate. */
function summaryOf(resolution: OrganizationResolution): string {
  if (resolution.outcome === 'found') return `found ${resolution.identity.select}`;
  if (resolution.outcome === 'not_found') return resolution.outcome;
  return `one of ${resolution.candidates.map(({ select }) => select).join(', ')}`;
}

describe('a name that only OpenAIRE knows', () => {
  it.each([
    ['the legal name', 'University of Example'],
    ['the short name', 'uex'],
    ['another name', 'Exempels Universitet'],
    ['another name with curly quotes', '“Exempels universitet”'],
  ])('leads to the organization with the PIC of the record, as %s', async (_, input) => {
    const resolver = await over(organizationsOver([record()]));
    const resolution = await resolveOne(resolver, input);
    expect(resolution.openaire).toBe('used');
    expect(summaryOf(resolution)).toBe('found 900000001');
  });

  it('leads to the organization that a record without a PIC has a name of', async () => {
    const resolver = await over(organizationsOver([record(WITHOUT_PIC)]));
    expect(summaryOf(await resolveOne(resolver, 'University of Example'))).toBe('found 900000001');
  });

  it('is asked for as typed, then without accents', async () => {
    const plain = record({ alternativeNames: ['Beispiel-Universitat'] });
    const resolver = await over(organizationsOver([plain]));
    expect(summaryOf(await resolveOne(resolver, 'Beispiel-Universität'))).toBe('found 900000001');
    expect(resolver.asked).toEqual(['Beispiel-Universität', 'Beispiel-Universitat']);
  });

  it('is asked for once when the record has it as typed', async () => {
    const resolver = await over(organizationsOver([record()]));
    expect(summaryOf(await resolveOne(resolver, 'Beispiel-Universität'))).toBe('found 900000001');
    expect(resolver.asked).toEqual(['Beispiel-Universität']);
  });

  it.each([
    ['that OpenAIRE has not curated', { id: 'pending_org_::0000000000000000000000000000000a' }],
    ['that only has the words of the name', { legalName: 'Alumni of the University of Example' }],
    [
      'of an organization in another country without a PIC',
      { ...WITHOUT_PIC, country: { code: 'SE' } },
    ],
    [
      'with a PIC that no project has',
      { pids: [{ scheme: 'PIC', value: '900000009' }], alternativeNames: [] },
    ],
  ])('is not found through a record %s', async (_, overrides) => {
    const resolver = await over(organizationsOver([record(overrides)]));
    expect(await resolveOne(resolver, 'University of Example')).toMatchObject({
      outcome: 'not_found',
      openaire: 'used',
    });
  });

  it('is unclear when records with it lead to different organizations', async () => {
    const other = record({
      id: 'openorgs____::0000000000000000000000000000000b',
      alternativeNames: [],
      pids: [{ scheme: 'PIC', value: '900000002' }],
    });
    const resolver = await over(organizationsOver([other, record()]));
    expect(summaryOf(await resolveOne(resolver, 'University of Example'))).toBe(
      'one of 900000001, 900000002',
    );
  });

  it('means one in the country named, whatever OpenAIRE has elsewhere', async () => {
    const resolver = await over(organizationsOver([record()]));
    expect(summaryOf(await resolveOne(resolver, 'University of Example [Finland]'))).toBe(
      'found 900000001',
    );
    expect(summaryOf(await resolveOne(resolver, 'University of Example [SE]'))).toBe('not_found');
    // The country is not part of the name that OpenAIRE is asked for.
    expect(new Set(resolver.asked)).toEqual(new Set(['University of Example']));
  });

  it('compares countries by the code that CORDIS uses', async () => {
    const greek = { ...YLIOPISTO, name: 'PANEPISTIMIO PARADEIGMATOS', country: 'EL' };
    const openaire = organizationsOver([
      record({
        ...WITHOUT_PIC,
        alternativeNames: ['Panepistimio Paradeigmatos'],
        country: { code: 'GR' },
      }),
    ]);
    const resolver = await typedFiltersOver(
      { H2020: projectsWith('H2020', [greek, 1]) },
      { openaire },
    );
    expect(summaryOf(await resolveOne(resolver, 'University of Example'))).toBe('found 900000001');
  });
});

describe('an exact name of an early record', () => {
  it('means the main record that OpenAIRE knows, when that is far larger', async () => {
    const resolver = await over(organizationsOver([record()]), 2);
    const resolution = await resolveOne(resolver, 'University of Example');
    expect(resolution).toMatchObject({
      outcome: 'found',
      openaire: 'used',
      identity: {
        select: '900000001',
        joined_org_ids: [],
        left_out: [{ select: 'University of Example [FI]', project_count: 2 }],
      },
    });
  });

  it('is unclear when the main record that OpenAIRE knows is not far larger', async () => {
    const resolver = await over(organizationsOver([record()]), 3);
    expect(summaryOf(await resolveOne(resolver, 'University of Example'))).toBe(
      'one of 900000001, University of Example [FI]',
    );
  });

  it('is that record when OpenAIRE knows it in another country only', async () => {
    const namesake = record({
      country: { code: 'NZ' },
      pids: [{ scheme: 'PIC', value: '900000003' }],
    });
    const resolver = await typedFiltersOver(
      {
        FP5: projectsWith('FP5', [EARLY, 2]),
        H2020: projectsWith('H2020', [
          { ...YRITYS, organisationID: '900000003', country: 'NZ' },
          30,
        ]),
      },
      { openaire: organizationsOver([namesake]) },
    );
    expect(summaryOf(await resolveOne(resolver, 'University of Example'))).toBe(
      'found University of Example [FI]',
    );
  });
});

describe('a ROR ID', () => {
  it.each([
    ['a PIC', {}],
    ['a name and no PIC', WITHOUT_PIC],
  ])('leads to the organization that its record has %s of', async (_, overrides) => {
    const resolver = await over(organizationsOver([record(overrides)]));
    const resolution = await resolveOne(resolver, ROR);
    expect(resolution.openaire).toBe('used');
    expect(summaryOf(resolution)).toBe('found 900000001');
    expect(resolver.asked).toEqual([ROR_URL]);
  });

  it('names the early record under a name of its own as left out', async () => {
    const resolver = await over(organizationsOver([record()]), 2);
    expect(await resolveOne(resolver, ROR_URL)).toMatchObject({
      identity: { select: '900000001', left_out: [{ select: 'University of Example [FI]' }] },
    });
  });

  it('is unclear when its record leads to several, and neither is a leftover', async () => {
    const merged = record({
      pids: [ROR_URL, '900000001', '900000003'].map((value, index) => ({
        scheme: index === 0 ? 'ROR' : 'PIC',
        value,
      })),
    });
    const second = { ...YRITYS, organisationID: '900000003', name: 'EXAMPLE POLYTECHNIC' };
    const resolver = await typedFiltersOver(
      { H2020: projectsWith('H2020', [YLIOPISTO, 30], [second, 3]) },
      { openaire: organizationsOver([merged]) },
    );
    expect(summaryOf(await resolveOne(resolver, ROR))).toBe('one of 900000001, 900000003');
  });

  it('is unclear when it leads to an early record beside one that may be the main one', async () => {
    const resolver = await typedFiltersOver(
      {
        FP5: projectsWith('FP5', [{ ...EARLY, shortName: 'UEX' }, 2]),
        H2020: projectsWith('H2020', [{ ...YLIOPISTO, shortName: 'UEX' }, 30]),
      },
      { openaire: organizationsOver([record({ ...WITHOUT_PIC, alternativeNames: [] })]) },
    );
    expect(summaryOf(await resolveOne(resolver, ROR))).toBe(
      'one of 900000001, University of Example [FI]',
    );
  });

  it.each([
    ['OpenAIRE does not know', []],
    ['OpenAIRE has in a record that is not curated', [record({ id: 'ror_________::0a' })]],
    ['belongs to no participant', [record({ ...WITHOUT_PIC, alternativeNames: [] })]],
  ])('is not found when it is one that %s', async (_, records) => {
    const resolver = await over(organizationsOver(records));
    expect(await resolveOne(resolver, ROR)).toEqual({
      outcome: 'not_found',
      requested: ROR,
      openaire: 'used',
    });
  });
});

const failing: FetchMockResponder = () => errorAnswer(500, 'Down', '/graph/v3/organizations');

describe('without OpenAIRE', () => {
  it.each([
    ['fails', failing],
    ['answers in an unknown form', () => Response.json({ hits: [] })],
    ['has no quota left', () => new Response(null, { status: 429 })],
  ])('a name is resolved from the local copy, and says so, when it %s', async (_, openaire) => {
    const resolver = await over(openaire, 2);
    expect(await resolveOne(resolver, 'University of Example')).toMatchObject({
      outcome: 'found',
      openaire: 'unavailable',
      identity: { select: 'University of Example [FI]' },
    });
    expect(await resolveOne(resolver, 'Exempels universitet')).toMatchObject({
      outcome: 'not_found',
      openaire: 'unavailable',
    });
    expect(await resolveOne(resolver, 'Oy Esimerkki')).toMatchObject({
      outcome: 'ambiguous',
      openaire: 'unavailable',
      candidates: [{ select: '900000002' }],
    });
  });

  it('a name that the local copy settles does not ask for it', async () => {
    const resolver = await over(failing);
    expect(summaryOf(await resolveOne(resolver, 'Esimerkin yliopisto'))).toBe('found 900000001');
    expect(resolver.asked).toEqual([]);
  });

  it('a ROR ID fails, and says what to name instead', async () => {
    const resolver = await over(failing);
    await expect(resolver.organizations([ROR])).rejects.toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      message: expect.stringContaining('only it knows which organization a ROR ID names'),
      data: {
        reason: 'openaire_unavailable',
        recovery: { hint: 'Name the organization by its legal name or PIC instead of the ROR ID.' },
      },
    });
  });

  it('a ROR ID fails with the wait that a spent quota asks for', async () => {
    const resolver = await over(
      () => new Response(null, { status: 429, headers: { 'retry-after': '90' } }),
    );
    await expect(resolver.organizations([ROR])).rejects.toMatchObject({
      data: { reason: 'openaire_unavailable', retryAfter: 90 },
    });
  });
});

/** Answers as OpenAIRE does, after this much time, unless the caller gives up before that. */
function late(delayMs: number, answer: (request: Request) => Response): FetchMockResponder {
  const answered = (request: Request) =>
    new Promise<Response>((resolve) => {
      setTimeout(() => resolve(answer(request)), delayMs);
    });
  return (request) => Promise.race([answered(request), noAnswer(request)]);
}

describe('a slow OpenAIRE', () => {
  it('is waited for up to 8 seconds for a name', async () => {
    const answer = organizationsOver([record()]);
    const inTime = await over(late(7900, answer));
    expect(summaryOf(await resolveOne(inTime, 'University of Example'))).toBe('found 900000001');

    const tooLate = await over(late(8100, answer));
    expect(await resolveOne(tooLate, 'University of Example')).toMatchObject({
      outcome: 'not_found',
      openaire: 'unavailable',
    });
  });

  it('has 8 seconds for both spellings of a name together', async () => {
    const resolver = await over(late(4500, organizationsOver([])));
    const startedAt = Date.now();
    expect(await resolveOne(resolver, 'Beispiel-Universität')).toMatchObject({
      outcome: 'not_found',
      openaire: 'unavailable',
    });
    expect(resolver.asked).toHaveLength(2);
    expect(Date.now() - startedAt).toBeLessThanOrEqual(8100);
  });

  it('leaves 5 seconds of the call to read the local copy', async () => {
    const resolver = await over(noAnswer, 2);
    const startedAt = Date.now();
    const [resolution] = await resolver.organizations(
      ['University of Example'],
      callScope({ budgetMs: 7000 }),
    );
    expect(resolution).toMatchObject({ outcome: 'found', openaire: 'unavailable' });
    expect(Date.now() - startedAt).toBeLessThanOrEqual(2100);
  });

  it('is not asked when the call has less time than that', async () => {
    const resolver = await over(failing, 2);
    const [resolution] = await resolver.organizations(
      ['University of Example'],
      callScope({ budgetMs: 5000 }),
    );
    expect(resolution).toMatchObject({ outcome: 'found', openaire: 'unavailable' });
    expect(resolver.asked).toEqual([]);
  });

  it('is waited for longer for a ROR ID, which nothing else knows', async () => {
    const resolver = await over(late(9000, organizationsOver([record()])));
    expect(summaryOf(await resolveOne(resolver, ROR))).toBe('found 900000001');
  });

  it.each(['University of Example', ROR])(
    'is no longer waited for once the call is cancelled, for %s',
    async (input) => {
      const controller = new AbortController();
      const resolver = await over(noAnswer, 2);
      setTimeout(() => controller.abort(new Error('The caller left.')), 1000);
      await expect(
        resolver.organizations([input], callScope({ signal: controller.signal })),
      ).rejects.toThrow('The caller left.');
    },
  );
});

describe('a file that is replaced while names are looked up', () => {
  /** Loads the late programme anew after each of these lookups, counted from 1. */
  const replacedAfter = (lookups: readonly number[], openaire: FetchMockResponder) => {
    let count = 0;
    return typedFiltersOver(
      {
        FP5: projectsWith('FP5', [EARLY, 2]),
        H2020: projectsWith('H2020', [YLIOPISTO, 30], [YRITYS, 1]),
      },
      {
        openaire,
        whenRead: (file, op) => {
          if (op !== 'cordis.lookupOrganizations') return;
          count += 1;
          if (!lookups.includes(count)) return;
          const added = { organisationID: '900000003', name: 'NEW EXAMPLE', country: 'FI' };
          loadProgramme(
            file,
            'H2020',
            projectsWith('H2020', [added, 1], [YLIOPISTO, 30], [YRITYS, 1]),
          );
        },
      },
    );
  };

  it('is read again from the start, for keys of one copy', async () => {
    const resolver = await replacedAfter([1], organizationsOver([record()]));
    expect(await resolveOne(resolver, 'University of Example')).toMatchObject({
      outcome: 'found',
      identity: {
        select: '900000001',
        org_ids: [resolver.file.value("SELECT org_id FROM org WHERE pic = '900000001'")],
      },
    });
  });

  it('does not make a call wait a second time for an OpenAIRE that failed', async () => {
    const askedWhen = async (lookups: readonly number[]) => {
      const resolver = await replacedAfter(lookups, failing);
      expect(await resolveOne(resolver, 'University of Example')).toMatchObject({
        outcome: 'found',
        openaire: 'unavailable',
      });
      return resolver.asked;
    };
    const unchanged = await askedWhen([]);
    expect(unchanged).toContain('University of Example');
    // The second lookup is the last one before OpenAIRE is asked.
    expect(await askedWhen([2])).toEqual(unchanged);
  });

  it('fails when that happens again', async () => {
    const always = Array.from({ length: 9 }, (_, index) => index + 1);
    const resolver = await replacedAfter(always, organizationsOver([record()]));
    await expect(resolver.organizations(['University of Example'])).rejects.toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: { reason: 'mirror_building' },
    });
  });
});
