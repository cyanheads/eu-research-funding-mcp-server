/**
 * @fileoverview Tests for looking organization records up by a key: each way to look, the order, and
 * the record that makes up one identity with each.
 * @module tests/services/organizations/organization-lookup.test
 */

import { describe, expect, it } from 'vitest';
import type { OrganizationLookup } from '@/services/organizations/types.js';
import { toNameFtsQuery } from '@/services/text/fts-query.js';
import { cordisOf, useSampleReads } from '../../helpers/reads.js';
import { projectsWith } from '../../helpers/typed-filters.js';

const sample = useSampleReads();

/** Names of the records of each lookup, each with the names of the records joined to it. */
async function lookUp(...lookups: OrganizationLookup[]): Promise<string[][]> {
  const { matches } = await sample.read('cordis.lookupOrganizations', { lookups });
  return matches.map((records) =>
    records.map(({ joined, record }) => [record, ...joined].map(({ name }) => name).join(' + ')),
  );
}

const EXU = 'EXAMPLE UNIVERSITY + Example University';
const EARLY_EXU = 'Example University + EXAMPLE UNIVERSITY';

describe('looking records up', () => {
  it('answers every lookup in its place, with nothing for one that finds nothing', async () => {
    expect(
      await lookUp(
        { by: 'pic', pics: ['900000009'] },
        { by: 'pic', pics: ['900000004', '900000001', '900000009'] },
        { by: 'vat', vat_key: 'BE0999999999' },
        { by: 'short_name', short_keys: ['sam', 'exu'] },
      ),
    ).toEqual([
      [],
      [EXU, "Université d'Essai"],
      [EXU],
      [EXU, 'SAMPLE INSTITUTE + Sample Institute'],
    ]);
    expect(await lookUp()).toEqual([]);
  });

  it('gives every column of both records of an organization', async () => {
    const { matches, revision } = await sample.read('cordis.lookupOrganizations', {
      lookups: [{ by: 'name', country: 'BE', name_keys: ['example university'] }],
    });
    const idOf = (key: string) =>
      sample.copy.cordis
        .prepare<{ org_id: number }>('SELECT org_id FROM org WHERE org_key = ?')
        .get(key)?.org_id;
    const early = {
      org_id: idOf('n:example university|BE'),
      pic: null,
      name: 'Example University',
      name_key: 'example university',
      short_key: null,
      country: 'BE',
      project_count: 8,
    };
    const main = {
      ...early,
      org_id: idOf('900000001'),
      pic: '900000001',
      name: 'EXAMPLE UNIVERSITY',
      short_key: 'exu',
      project_count: 3,
    };
    // The one with more projects of its own comes first.
    expect(matches).toEqual([
      [
        { record: early, joined: [main] },
        { record: main, joined: [early] },
      ],
    ]);
    expect(revision).toBeGreaterThan(0);
  });

  it('finds a name in every country, or in one', async () => {
    const byName = (country: string | null): OrganizationLookup => ({
      by: 'name',
      country,
      name_keys: ['example university', 'field station north'],
    });
    expect(await lookUp(byName(null), byName('NO'), byName('SE'))).toEqual([
      [EARLY_EXU, EXU, 'FIELD STATION NORTH'],
      ['FIELD STATION NORTH'],
      [],
    ]);
  });

  it('finds words of a legal or a short name in any order, up to the limit', async () => {
    const byWords = (text: string, limit = 50): OrganizationLookup => ({
      by: 'words',
      limit,
      match: toNameFtsQuery(text),
    });
    expect(
      await lookUp(
        byWords('university example'),
        byWords('university example', 1),
        byWords('exu'),
        byWords('example exu'),
        byWords('univers'),
      ),
    ).toEqual([[EARLY_EXU, EXU], [EARLY_EXU], [EXU], [EXU], []]);
  });

  it('finds nobody by an empty key, though some participants have no name', async () => {
    expect(
      await lookUp(
        { by: 'name', country: null, name_keys: [''] },
        { by: 'name', country: 'IT', name_keys: ['', 'not available', 'n a'] },
        { by: 'short_name', short_keys: [''] },
        { by: 'vat', vat_key: '' },
        { by: 'pic', pics: [] },
      ),
    ).toEqual([[], [], [], [], []]);
  });

  it('puts records with as many projects in the order they were loaded', async () => {
    const names = ['ZETA EXAMPLE', 'ALPHA EXAMPLE', 'MU EXAMPLE'];
    const read = await cordisOf({
      projects: { FP5: projectsWith('FP5', ...names.map((name) => [{ name }, 2] as const)) },
    });
    const { matches } = await read('cordis.lookupOrganizations', {
      lookups: [{ by: 'words', limit: 10, match: toNameFtsQuery('example') }],
    });
    expect(matches[0]?.map(({ record }) => record.name)).toEqual(names);
  });
});
