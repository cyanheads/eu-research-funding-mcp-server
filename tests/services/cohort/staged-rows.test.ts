/**
 * @fileoverview Tests for the rows that staging writes: their columns, batches, and order, readers
 * that stop early, and a file that is replaced between resolving the filters and reading.
 * @module tests/services/cohort/staged-rows.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import { STAGING_BATCH_ROWS } from '@/services/canvas/types.js';
import { participationRows, projectRows, searchProjects } from '@/services/cohort/cohort-reads.js';
import { compileCohort } from '@/services/cohort/compile-cohort.js';
import { analyseCohort } from '@/services/cohort/funding-groups.js';
import type { ResolvedCohort } from '@/services/cohort/types.js';
import { withCohort } from '@/services/cohort/with-cohort.js';
import {
  answersOf,
  type CohortAnswers,
  loadProgramme,
  useSampleAnswers,
} from '../../helpers/cohort-answers.js';
import type { SourceParticipant, SourceProject } from '../../helpers/cordis-bundle.js';

const sample = useSampleAnswers();
const { signal } = new AbortController();

describe('a row', () => {
  it('filters both tables by the earlier termination and keeps the planned end', async () => {
    const cohort = await sample.answers.resolve({ end_from: '2020', end_to: '2020-01' });
    expect(await sample.answers.stagedProjects(cohort)).toMatchObject([
      { project_id: '800002', end_date: '2022-01-31', termination_date: '2020-01-15' },
    ]);
    expect(await sample.answers.stagedParticipations(cohort)).toMatchObject([
      { project_id: '800002' },
    ]);
  });

  it('stages projects and participations selected by a secondary topic', async () => {
    const cohort = await sample.answers.resolve({ topic: 'ENERGY.1' });
    expect(await sample.answers.stagedProjects(cohort)).toMatchObject([{ project_id: '700001' }]);
    const rows = await sample.answers.stagedParticipations(cohort);
    expect(rows.map(({ project_id }) => project_id)).toEqual(['700001', '700001', '700001']);
  });

  it('of a project has its facts, with the whole grant', async () => {
    const cohort = await sample.answers.resolve({ projects: ['800002', '101000001', '1001'] });
    expect(await sample.answers.stagedProjects(cohort)).toEqual([
      {
        project_id: '1001',
        acronym: null,
        title: 'Early project 1001',
        programme: 'FP1',
        programme_part: 'FP1-ENERGY 3C',
        call: null,
        topic: null,
        funding_scheme: null,
        status: null,
        start_date: null,
        end_date: null,
        termination_date: null,
        signed_date: null,
        start_year: null,
        never_started: false,
        max_eu_contribution_eur: null,
        total_cost_eur: null,
        organization_count: 1,
      },
      {
        project_id: '800002',
        acronym: 'NOSTART',
        title: 'Quiet engines',
        programme: 'H2020',
        programme_part: 'H2020-EU.3.4.',
        call: null,
        topic: null,
        funding_scheme: 'SME-1',
        status: 'TERMINATED',
        start_date: '2020-02-01',
        end_date: '2022-01-31',
        termination_date: '2020-01-15',
        signed_date: '2019-11-20',
        start_year: 2020,
        never_started: true,
        max_eu_contribution_eur: 100_000,
        total_cost_eur: null,
        organization_count: 1,
      },
      {
        project_id: '101000001',
        acronym: 'SEACELL',
        title: 'Solid batteries for ships',
        programme: 'HORIZON',
        programme_part: 'HORIZON.2.5',
        call: 'HORIZON-INV-2021-01',
        topic: 'HORIZON-INV-2021-01-01',
        funding_scheme: 'HORIZON-RIA',
        status: 'SIGNED',
        start_date: '2022-09-01',
        end_date: '2025-08-31',
        termination_date: null,
        signed_date: '2022-05-12',
        start_year: 2022,
        never_started: false,
        max_eu_contribution_eur: 5_000_000.5,
        total_cost_eur: 6_000_000,
        organization_count: 2,
      },
    ]);
  });

  it('of a participation has both published amounts, and the one that totals count', async () => {
    const cohort = await sample.answers.resolve({ projects: ['6001', '700001', '800001'] });
    const rows = await sample.answers.stagedParticipations(cohort);
    expect(rows[0]).toEqual({
      project_id: '6001',
      // The project has the record without a PIC of an organization that has one elsewhere.
      pic: '900000001',
      organization: 'EXAMPLE UNIVERSITY',
      organization_id: expect.any(Number),
      country: 'BE',
      city: 'ANTWERPEN',
      nuts: null,
      role: 'coordinator',
      activity_type: null,
      sme: null,
      eu_contribution_eur: 600_000,
      money_basis: 'gross',
      net_eu_contribution_eur: null,
      gross_eu_contribution_eur: 600_000,
      participation_ended: null,
    });
    expect(rows[4]).toEqual({
      project_id: '700001',
      pic: '900000003',
      organization: 'INVENTED MOTORS LTD',
      organization_id: expect.any(Number),
      country: 'UK',
      city: 'Leeds',
      nuts: 'UKE42',
      role: 'participant',
      activity_type: 'PRC',
      sme: true,
      eu_contribution_eur: null,
      money_basis: 'not_published',
      net_eu_contribution_eur: null,
      gross_eu_contribution_eur: null,
      participation_ended: true,
    });
    const amounts = rows.map((row) => [
      row.eu_contribution_eur,
      row.money_basis,
      row.net_eu_contribution_eur,
      row.gross_eu_contribution_eur,
    ]);
    expect(amounts.slice(5)).toEqual([
      [2_500_000, 'net', 2_500_000, 3_000_000],
      [1_000_000, 'net', 1_000_000, 1_000_000],
      [500_000, 'net', 500_000, 0],
      [0, 'net', 0, 0],
    ]);
  });
});

/** Projects of H2020 with this many participants each, whose names say where they belong. */
function crowded(...sizes: number[]): SourceProject[] {
  const participant = (project: number, index: number): SourceParticipant => ({
    organisationID: String(900_000_000 + project * 10_000 + index),
    name: `PARTNER ${project} ${index}`,
    country: index % 2 === 0 ? 'BE' : 'DE',
    netEcContribution: '1.01',
  });
  return sizes.map((size, project) => ({
    id: String(800_001 + project),
    participants: Array.from({ length: size }, (_, index) => participant(project, index)),
  }));
}

async function batchesOf(
  answers: CohortAnswers,
  op: 'cordis.participationRows' | 'cordis.projectRows',
  cohort: ResolvedCohort,
) {
  const batches: { organization?: string; project_id: string }[][] = [];
  for await (const batch of answers.reader.readRows(op, { cohort }, signal)) batches.push(batch);
  return batches;
}

describe('batches', () => {
  const names = (project: number, size: number) =>
    Array.from({ length: size }, (_, index) => `PARTNER ${project} ${index}`);

  it('go on inside a project, and hold every participation once and in order', async () => {
    const { answers } = await answersOf({ H2020: crowded(1999, 2003, 1) });
    const batches = await batchesOf(answers, 'cordis.participationRows', await answers.resolve({}));
    expect(batches.map(({ length }) => length)).toEqual([2000, 2000, 3]);
    expect(batches.flat().map(({ organization }) => organization)).toEqual([
      ...names(0, 1999),
      ...names(1, 2003),
      ...names(2, 1),
    ]);
  });

  it('hold only the participations that count', async () => {
    const { answers } = await answersOf({ H2020: crowded(3000, 3000) });
    const cohort = await answers.resolve({ country: 'DE' });
    const batches = await batchesOf(answers, 'cordis.participationRows', cohort);
    expect(batches.map(({ length }) => length)).toEqual([2000, 1000]);
    const rows = await answers.stagedParticipations(cohort);
    expect(new Set(rows.map(({ country }) => country))).toEqual(new Set(['DE']));
    expect(new Set(rows.map(({ pic }) => pic)).size).toBe(3000);
  });

  it('are none after a last one that is full', async () => {
    const { answers } = await answersOf({ H2020: crowded(STAGING_BATCH_ROWS) });
    const cohort = await answers.resolve({});
    const batches = await batchesOf(answers, 'cordis.participationRows', cohort);
    expect(batches.map(({ length }) => length)).toEqual([STAGING_BATCH_ROWS]);
  });

  it('are none for an empty selection', async () => {
    const cohort = await sample.answers.resolve({ query: 'zeppelin' });
    expect(await batchesOf(sample.answers, 'cordis.projectRows', cohort)).toEqual([]);
    expect(await batchesOf(sample.answers, 'cordis.participationRows', cohort)).toEqual([]);
  });

  it('of projects are in the order of the programmes, oldest first', async () => {
    const project = (id: string): SourceProject => ({ id });
    const many = Array.from({ length: 2001 }, (_, index) => project(String(101_000_000 + index)));
    // The newest programme is loaded first, as a build does it.
    const { answers } = await answersOf({ HORIZON: many, FP6: [project('6001')] });
    const batches = await batchesOf(answers, 'cordis.projectRows', await answers.resolve({}));
    expect(batches.map(({ length }) => length)).toEqual([2000, 2]);
    expect(batches.flat().map(({ project_id }) => project_id)).toEqual([
      '6001',
      ...many.map(({ id }) => id),
    ]);
  });
});

describe('a reader that stops early', () => {
  it('leaves the file as it was for the next read', async () => {
    const { answers } = await answersOf({ H2020: crowded(2500, 10) });
    const cohort = await answers.resolve({});
    const before = await answers.analyze({}, { group_by: ['country'] });
    for await (const batch of answers.reader.readRows(
      'cordis.participationRows',
      { cohort },
      signal,
    )) {
      expect(batch).toHaveLength(2000);
      break;
    }
    expect(await answers.analyze({}, { group_by: ['country'] })).toEqual(before);
    expect((await answers.list({ projects: ['800002'] })).total).toBe(1);
    expect(await answers.stagedParticipations(cohort)).toHaveLength(2510);
  });

  it('that fails lets the next read run too', async () => {
    const { answers } = await answersOf({ H2020: crowded(2500) });
    const cohort = await answers.resolve({});
    const consume = async () => {
      for await (const _ of answers.reader.readRows('cordis.projectRows', { cohort }, signal)) {
        throw new Error('The canvas is full.');
      }
    };
    await expect(consume()).rejects.toThrow('The canvas is full.');
    expect(await answers.stagedParticipations(cohort)).toHaveLength(2500);
  });
});

describe('one connection', () => {
  it('has one batch read at a time, which a second one does not disturb', async () => {
    const { answers, file } = await answersOf({ H2020: crowded(2500) });
    const cohort = await answers.resolve({});
    const first = participationRows(file.db, { cohort });
    expect(first.next().value).toHaveLength(2000);

    const second = projectRows(file.db, { cohort });
    expect(() => second.next()).toThrow(/transaction/);
    expect(first.next().value).toHaveLength(500);
    expect(first.next().done).toBe(true);
    expect([...projectRows(file.db, { cohort })].flat()).toHaveLength(1);
  });

  it('keeps nothing of a read that fails', async () => {
    const { answers, file } = await answersOf({ H2020: crowded(3, 2) });
    const compiled = compileCohort(await answers.resolve({}));
    const fail = () =>
      withCohort(file.db, compiled, (): never => {
        throw new Error('The read failed.');
      });
    expect(fail).toThrow('The read failed.');
    const count = () => analyseCohort(file.db, compiled, []).total.projects;
    expect(withCohort(file.db, compiled, count)).toBe(2);
  });

  it('is free again once a batch read is given back', async () => {
    const { answers, file } = await answersOf({ H2020: crowded(2500, 3) });
    const cohort = await answers.resolve({});
    const rows = participationRows(file.db, { cohort });
    rows.next();
    rows.return?.(undefined);
    const page = { limit: 10, offset: 0, sort: 'start_date' as const };
    expect(searchProjects(file.db, { cohort, ...page }).total).toBe(2);
    expect(participationRows(file.db, { cohort }).next().value).toHaveLength(2000);
  });
});

describe('a file that is replaced', () => {
  it('after the filters were resolved gives no rows, and says so', async () => {
    const { answers, file } = await answersOf({ H2020: crowded(3), HORIZON: [{ id: '101' }] });
    const old = await answers.resolve({});
    loadProgramme(file, 'H2020', crowded(4));
    const isReplaced = { code: JsonRpcErrorCode.Conflict, data: { reason: 'mirror_changed' } };
    await expect(answers.stagedProjects(old)).rejects.toMatchObject(isReplaced);
    await expect(answers.stagedParticipations(old)).rejects.toMatchObject(isReplaced);

    expect(await answers.stagedParticipations(await answers.resolve({}))).toHaveLength(5);
  });

  it('gives a total that says which revision it is of', async () => {
    const { answers, file } = await answersOf({ H2020: crowded(3) });
    const cohort = await answers.resolve({});
    loadProgramme(file, 'H2020', crowded(4));
    const args = { cohort, group_by: [], limit: 1, offset: 0 };
    const { revision, total } = await answers.reader.read('cordis.analyzeFunding', args, signal);
    expect(total.participations).toBe(4);
    expect(revision).toBe(cohort.revision + 1);
  });

  it('while batches are read does not change the rows of that read', async () => {
    const { answers, file } = await answersOf({ H2020: crowded(2500) });
    const cohort = await answers.resolve({});
    let rows = 0;
    for await (const batch of answers.reader.readRows(
      'cordis.participationRows',
      { cohort },
      signal,
    )) {
      if (rows === 0) loadProgramme(file, 'H2020', crowded(1));
      rows += batch.length;
    }
    expect(rows).toBe(2500);
    expect((await answers.analyze({})).total.participations).toBe(1);
  });
});
