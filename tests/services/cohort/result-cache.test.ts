/**
 * @fileoverview Tests for the memory of recent rankings and totals: which questions are the same one,
 * and which answer makes room for a new one.
 * @module tests/services/cohort/result-cache.test
 */

import { describe, expect, it } from 'vitest';
import { createResultCache, RESULT_CACHE_ENTRIES } from '@/services/cohort/result-cache.js';
import type { FundingAnalysisArgs, OrganizationRankingArgs } from '@/services/cohort/types.js';
import type { ReadResult } from '@/services/mirror/read-ops.js';
import { wholeProgrammes } from '../../helpers/cohort.js';
import { type TypedFilters, useSampleAnswers } from '../../helpers/cohort-answers.js';

const sample = useSampleAnswers();

const REVISION = 7;

const question = (change: Partial<FundingAnalysisArgs> = {}): FundingAnalysisArgs => ({
  cohort: wholeProgrammes(REVISION, 'FP7', 'H2020'),
  group_by: ['programme', 'country'],
  limit: 50,
  offset: 0,
  ...change,
});

/** An answer that can be told from others by its number of groups. */
const answer = (
  groups_total: number,
  revision = REVISION,
  undated_projects = 0,
): ReadResult<'cordis.analyzeFunding'> => ({
  coverage: [],
  groups: [],
  groups_overlap: false,
  groups_total,
  groups_with_sub_parts: [],
  joined_projects: 0,
  revision,
  undated_projects,
  total: {
    funding: { kind: 'grant', grant_cents: null, in_scope: 0, published: 0 },
    organizations: 0,
    participations: 0,
    projects: 0,
    terminated: {
      funding: { kind: 'grant', grant_cents: null, in_scope: 0, published: 0 },
      never_started: 0,
      projects: 0,
    },
    total_cost: null,
  },
});

describe('the same question', () => {
  it.each<[string, TypedFilters, TypedFilters]>([
    [
      'with its lists in another order',
      {
        projects: ['6001', '700001', '101000001'],
        organizations: ['900000001', '900000002'],
        with_countries: ['BE', 'FR'],
        programmes: ['HORIZON', 'FP6'],
      },
      {
        projects: ['101000001', '6001', '700001'],
        organizations: ['900000002', '900000001'],
        with_countries: ['FR', 'BE'],
        programmes: ['FP6', 'HORIZON'],
      },
    ],
    [
      'with the organizations that must take part in another order',
      { with_organizations: ['900000001', '900000003'] },
      { with_organizations: ['900000003', '900000001'] },
    ],
    [
      'with a value written another way',
      { country: 'Greece', programmes: ['Horizon Europe'], start_from: '2024' },
      { country: 'EL', programmes: ['horizon'], start_from: '2024-01-01' },
    ],
    ['with blanks', { query: 'cells', country: '', call: ' ' }, { query: 'cells' }],
  ])('%s has the same answer', async (_, first, second) => {
    const cache = createResultCache();
    const kept = answer(1);
    const before = question({ cohort: await sample.answers.resolve(first) });
    cache.set('cordis.analyzeFunding', before, kept);
    const again = question({ cohort: await sample.answers.resolve(second) });
    expect(cache.get('cordis.analyzeFunding', again, REVISION)).toBe(kept);
  });

  it('with its fields in another order has the same answer', () => {
    const cache = createResultCache();
    const kept = answer(1);
    cache.set('cordis.analyzeFunding', question(), kept);
    const { cohort, ...page } = question();
    const turned = Object.fromEntries(Object.entries(cohort).toReversed());
    const args = { ...page, cohort: turned } as unknown as FundingAnalysisArgs;
    expect(cache.get('cordis.analyzeFunding', args, REVISION)).toBe(kept);
  });
});

describe('another question', () => {
  it.each<[string, Partial<FundingAnalysisArgs>]>([
    ['with the keys the other way round', { group_by: ['country', 'programme'] }],
    ['with one of the keys', { group_by: ['programme'] }],
    ['for another page', { offset: 50 }],
    ['for a longer page', { limit: 51 }],
    ['about other programmes', { cohort: wholeProgrammes(REVISION, 'FP7') }],
  ])('%s has no answer yet', (_, change) => {
    const cache = createResultCache();
    cache.set('cordis.analyzeFunding', question(), answer(1));
    expect(cache.get('cordis.analyzeFunding', question(change), REVISION)).toBeUndefined();
  });

  it.each<[string, TypedFilters, TypedFilters]>([
    ['scope of the query', { query: 'cells' }, { query: 'cells', match: 'any' }],
    ['side of a date', { start_from: '2022-09-01' }, { start_to: '2022-09-01' }],
    ['side of an amount', { min_eu_contribution_eur: 1 }, { max_eu_contribution_eur: 1 }],
    ['kind of country filter', { country: 'BE' }, { with_countries: ['BE'] }],
    [
      'kind of organization filter',
      { organizations: ['900000001'] },
      { with_organizations: ['900000001'] },
    ],
    ['size of the participant', { sme: true }, { sme: false }],
  ])('with another %s has no answer yet', async (_, first, second) => {
    const cache = createResultCache();
    const ask = async (filters: TypedFilters) =>
      question({ cohort: await sample.answers.resolve(filters) });
    cache.set('cordis.analyzeFunding', await ask(first), answer(1));
    expect(cache.get('cordis.analyzeFunding', await ask(second), REVISION)).toBeUndefined();
  });

  it('to the other read has no answer yet, with the same filters', () => {
    const cache = createResultCache();
    const { cohort } = question();
    const ranking: OrganizationRankingArgs = {
      cohort,
      limit: 50,
      name: null,
      offset: 0,
      sort: 'projects',
    };
    const kept = {
      coverage: [],
      joined_projects: 0,
      organizations: [],
      revision: REVISION,
      total: 0,
      undated_projects: 5,
    };
    cache.set('cordis.rankOrganizations', ranking, kept);
    expect(cache.get('cordis.analyzeFunding', question(), REVISION)).toBeUndefined();
    expect(cache.get('cordis.rankOrganizations', ranking, REVISION)).toBe(kept);
    expect(cache.get('cordis.rankOrganizations', ranking, REVISION)?.undated_projects).toBe(5);
    const byName = { ...ranking, name: { keys: ['a'], match: '"a"' } };
    expect(cache.get('cordis.rankOrganizations', byName, REVISION)).toBeUndefined();

    const fundingWithUndated = answer(2, REVISION, 8);
    cache.set('cordis.analyzeFunding', question(), fundingWithUndated);
    expect(cache.get('cordis.analyzeFunding', question(), REVISION)?.undated_projects).toBe(8);
  });
});

it('has no answer of another revision of the file', () => {
  const cache = createResultCache();
  cache.set('cordis.analyzeFunding', question(), answer(1));
  expect(cache.get('cordis.analyzeFunding', question(), REVISION + 1)).toBeUndefined();
  cache.set('cordis.analyzeFunding', question(), answer(2, REVISION + 1));
  expect(cache.get('cordis.analyzeFunding', question(), REVISION)?.groups_total).toBe(1);
  expect(cache.get('cordis.analyzeFunding', question(), REVISION + 1)?.groups_total).toBe(2);
});

describe('a full memory', () => {
  const kept = (cache: ReturnType<typeof createResultCache>, offset: number) =>
    cache.get('cordis.analyzeFunding', question({ offset }), REVISION)?.groups_total;
  const keep = (cache: ReturnType<typeof createResultCache>, offset: number, value = offset) =>
    cache.set('cordis.analyzeFunding', question({ offset }), answer(value));

  it('drops the answer that was used longest ago', () => {
    const cache = createResultCache(3);
    for (const offset of [1, 2, 3]) keep(cache, offset);
    expect(kept(cache, 1)).toBe(1);
    keep(cache, 4);
    expect([1, 2, 3, 4].map((offset) => kept(cache, offset))).toEqual([1, undefined, 3, 4]);
  });

  it('keeps the others when an answer is replaced', () => {
    const cache = createResultCache(2);
    keep(cache, 1);
    keep(cache, 2);
    keep(cache, 1, 9);
    expect([kept(cache, 1), kept(cache, 2)]).toEqual([9, 2]);
  });

  it('holds a hundred answers', () => {
    const cache = createResultCache();
    for (let offset = 0; offset <= RESULT_CACHE_ENTRIES; offset += 1) keep(cache, offset);
    expect(RESULT_CACHE_ENTRIES).toBe(100);
    expect(kept(cache, 0)).toBeUndefined();
    expect(kept(cache, 1)).toBe(1);
    expect(kept(cache, 100)).toBe(100);
  });
});
