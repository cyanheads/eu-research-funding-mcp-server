/**
 * @fileoverview Tests that every filter finds its projects through an index, and that no value of a
 * caller is part of the SQL text.
 * @module tests/services/cohort/query-plan.test
 */

import { describe, expect, it } from 'vitest';
import { compileCohort, compileNamedOrganizations } from '@/services/cohort/compile-cohort.js';
import type { CompiledCohort, ResolveOptions } from '@/services/cohort/types.js';
import { withCohort } from '@/services/cohort/with-cohort.js';
import { toNameFtsQuery } from '@/services/text/fts-query.js';
import { type TypedFilters, useSampleAnswers } from '../../helpers/cohort-answers.js';

const sample = useSampleAnswers();

/** What SQLite reads from its first row to its last to find the projects. */
function scansOf({ projectParams, projectWhere }: CompiledCohort): string[] {
  return (
    sample.copy.cordis
      .prepare<{ detail: string }>(
        `EXPLAIN QUERY PLAN SELECT p.pk FROM project p WHERE ${projectWhere}`,
      )
      .all(...projectParams)
      .map(({ detail }) => detail)
      .filter((detail) => detail.startsWith('SCAN'))
      // A list of values and a full-text match are read whole by their nature.
      .filter((detail) => !/^SCAN (json_each|\w+ VIRTUAL TABLE)/.test(detail))
  );
}

const FILTERS: [TypedFilters, ResolveOptions?][] = [
  [{ query: 'batteries' }],
  [{ query: 'batteries', match: 'any' }],
  [{ projects: ['6001'] }],
  [{ programme_part: 'HORIZON.2.5' }],
  [{ call: 'HORIZON-INV-2021' }],
  [{ call: 'invented sensors' }],
  [{ field_of_science: 'electrochemistry' }],
  [{ policy_priority: 'climate' }],
  [{ organizations: ['900000001'] }],
  [{ organizations: ['900000001'], country: 'BE', role: 'coordinator' }],
  [{ country: 'BE' }],
  [{ place: 'BE2', activity_type: 'HES', sme: false }],
  [{ place: 'Leeds' }],
  [{ with_countries: ['BE', 'DE'] }],
  [{ with_organizations: ['900000001', '900000002'] }],
  [{}, { partnerOf: '900000001' }],
];

describe('the projects', () => {
  it.each(FILTERS)(
    'of %j %j are found without reading a whole table for each',
    async (...given) => {
      const [filters, options] = given;
      const scans = scansOf(compileCohort(await sample.answers.resolve(filters, options)));
      expect(scans.filter((detail) => !detail.startsWith('SCAN p'))).toEqual([]);
    },
  );

  it('of organizations with a name are found through the organizations', async () => {
    const name = { keys: ['example'], match: toNameFtsQuery('example') };
    const compiled = compileNamedOrganizations(await sample.answers.resolve({}), name);
    const scans = withCohort(sample.copy.cordis, compiled, () => scansOf(compiled));
    expect(scans).toEqual([]);
  });
});

it('keeps what a caller typed out of the SQL text', async () => {
  const cohort = await sample.answers.resolve({
    query: `x' OR 1=1 --`,
    call: `HORIZON-INV-2021`,
    place: `Leeds'); DROP TABLE org; --`,
    projects: ['800001', '101000001'],
    organizations: ['900000001'],
    with_countries: ['BE'],
    start_from: '2020',
    min_eu_contribution_eur: 1234,
  });
  const { participantWhere, projectParams, projectWhere } = compileCohort(cohort);
  const sql = `${projectWhere} ${participantWhere}`;
  expect(sql).not.toMatch(/HORIZON-INV|leeds|drop|1=1|2020|1234|'BE'|--/i);
  expect(projectWhere.split('?')).toHaveLength(projectParams.length + 1);
  expect(projectParams).toContain(123_400);
});
