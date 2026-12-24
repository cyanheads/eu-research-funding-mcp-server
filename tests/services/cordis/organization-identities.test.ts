/**
 * @fileoverview Tests for joining the records of one organization: which record without a PIC is
 * joined to which one with a PIC, and that every load works it out again.
 * @module tests/services/cordis/organization-identities.test
 */

import { beforeEach, describe, expect, it } from 'vitest';
import type { ProgrammeCode } from '@/services/mirror/types.js';
import type { SourceParticipant, SourceProject } from '../../helpers/cordis-bundle.js';
import { type CordisFile, createCordisFile } from '../../helpers/cordis-file.js';

let file: CordisFile;

beforeEach(async () => {
  file = await createCordisFile();
});

const NAME = 'EXAMPLE UNIVERSITY';
/** A record without a PIC, with another spelling that has the same key. */
const EARLY: SourceParticipant = { name: 'Example-University', country: 'BE' };
const withPic = (last: number): SourceParticipant => ({
  name: NAME,
  country: 'BE',
  organisationID: `90000000${last}`,
});

/** Projects of one participant each: `counts` pairs a participant with its number of projects. */
function projectsOf(
  programme: ProgrammeCode,
  ...counts: [participant: SourceParticipant, count: number][]
): SourceProject[] {
  return counts.flatMap(([participant, count], group) =>
    Array.from({ length: count }, (_, n) => ({
      id: `${programme}-${group}-${n}`,
      participants: [participant],
    })),
  );
}

function load(programme: ProgrammeCode, ...counts: [SourceParticipant, number][]): void {
  file.loadProjects(programme, projectsOf(programme, ...counts));
}

/** For each record, by its key, the key of the record that stands for it. */
function identities(): Record<string, string> {
  const rows = file.rows<{ main: string; org_key: string }>(
    'SELECT o.org_key, m.org_key AS main FROM org o JOIN org m ON m.org_id = o.identity_id',
  );
  return Object.fromEntries(rows.map(({ main, org_key }) => [org_key, main]));
}

const EARLY_KEY = 'n:example university|BE';

describe('a project with thousands of participants', () => {
  it('is loaded into an empty file, and joins the records of one organization', () => {
    const others = Array.from({ length: 12_000 }, (_, n) => ({
      name: `ORGANIZATION ${n}`,
      country: 'BE',
    }));
    file.loadProjects('HORIZON', [
      { id: '101000001', participants: [EARLY, ...others, withPic(1)] },
    ]);
    expect(file.rows('SELECT n_part, n_org FROM project')).toEqual([
      { n_part: 12_002, n_org: 12_001 },
    ]);
  });
});

describe('a record without a PIC', () => {
  it('is joined to the one with a PIC of its name and country, which stands for itself', () => {
    load('FP5', [EARLY, 1]);
    expect(identities()).toEqual({ [EARLY_KEY]: EARLY_KEY });
    load('H2020', [withPic(1), 1]);
    expect(identities()).toEqual({ [EARLY_KEY]: '900000001', '900000001': '900000001' });
  });

  it('is joined however its umlauts and legal form are written, and several are one', () => {
    const main = { ...withPic(1), name: 'HOCHSCHULE FUR BRUCKEN EV', country: 'DE' };
    const spellings = [
      'HOCHSCHULE FUER BRUECKEN E.V.',
      'Hochschule für Brücken e.V.',
      'Hochschule fuer Brücken EV',
    ].map((name) => ({ name, country: 'DE' }));
    file.loadProjects('FP5', [{ id: 'ALL', participants: spellings }]);
    expect(Object.keys(identities())).toHaveLength(3);
    expect(file.rows('SELECT n_part, n_org FROM project')).toEqual([{ n_part: 3, n_org: 3 }]);
    load('H2020', [main, 1]);
    expect(new Set(Object.values(identities()))).toEqual(new Set(['900000001']));
    expect(file.rows("SELECT n_part, n_org FROM project WHERE id = 'ALL'")).toEqual([
      { n_part: 3, n_org: 1 },
    ]);
  });

  it('is joined to the one with most projects of several', () => {
    load('FP5', [EARLY, 3]);
    load('H2020', [withPic(1), 1], [withPic(2), 2], [withPic(3), 1]);
    expect(identities()).toEqual({
      [EARLY_KEY]: '900000002',
      '900000001': '900000001',
      '900000002': '900000002',
      '900000003': '900000003',
    });
  });

  it('is joined to none when two are level at the top', () => {
    load('FP5', [EARLY, 3]);
    load('H2020', [withPic(1), 2], [withPic(2), 2], [withPic(3), 1]);
    expect(identities()[EARLY_KEY]).toBe(EARLY_KEY);
  });

  it.each([
    [10, 1, true],
    [11, 1, false],
    [20, 2, true],
    [21, 2, false],
  ])('with %i projects beside a PIC with %i is joined: %s', (early, main, isJoined) => {
    load('FP5', [EARLY, early]);
    load('H2020', [withPic(1), main]);
    expect(identities()[EARLY_KEY]).toBe(isJoined ? '900000001' : EARLY_KEY);
  });

  it('counts once in a project in which both records take part, for as long as they are joined', () => {
    const organizations = () =>
      file.rows<{ id: string; n_org: number }>("SELECT id, n_org FROM project WHERE id = 'BOTH'");
    file.loadProjects('FP7', [{ id: 'BOTH', participants: [withPic(1), EARLY] }]);
    expect(organizations()).toEqual([{ id: 'BOTH', n_org: 1 }]);
    // Now the early record belongs to an organization that is not in this project.
    load('H2020', [withPic(2), 2]);
    expect(identities()[EARLY_KEY]).toBe('900000002');
    expect(organizations()).toEqual([{ id: 'BOTH', n_org: 2 }]);
    load('H2020', [{ name: 'OTHER INSTITUTE', country: 'BE' }, 1]);
    expect(organizations()).toEqual([{ id: 'BOTH', n_org: 1 }]);
  });

  it('is not joined across countries, or to a name that only resembles its own', () => {
    load('FP5', [EARLY, 1], [{ name: NAME, country: '' }, 1]);
    load(
      'H2020',
      [{ ...withPic(1), country: 'NL' }, 1],
      [{ ...withPic(2), name: 'EXAMPLE UNIVERSITY LTD' }, 1],
    );
    expect(identities()).toMatchObject({
      [EARLY_KEY]: EARLY_KEY,
      'n:example university|': 'n:example university|',
    });
  });

  it('and without a name is joined to nothing', () => {
    const unnamed = { name: 'N/A', country: 'BE' };
    load('FP5', [unnamed, 2]);
    load('H2020', [{ ...withPic(1), name: '' }, 5], [{ ...withPic(2), name: 'N/A' }, 5]);
    expect(identities()).toMatchObject({ 'u:50000000': 'u:50000000', 'u:50000001': 'u:50000001' });
  });
});

describe('a record with a PIC', () => {
  it('is never joined to another, also one of the same name', () => {
    load('H2020', [withPic(1), 5], [withPic(2), 1]);
    expect(identities()).toEqual({ '900000001': '900000001', '900000002': '900000002' });
  });

  it('counts the projects of its own participations, one for each project', () => {
    file.loadProjects('FP5', [{ id: '1', participants: [EARLY, EARLY] }]);
    file.loadProjects('H2020', [
      { id: '2', participants: [withPic(1), { ...withPic(1), role: 'thirdParty' }] },
      { id: '3', participants: [withPic(1)] },
    ]);
    expect(file.rows('SELECT org_key, project_count FROM org ORDER BY org_id')).toEqual([
      { org_key: EARLY_KEY, project_count: 1 },
      { org_key: '900000001', project_count: 2 },
    ]);
  });
});

describe('every load', () => {
  it('works the identities out again over all programmes', () => {
    load('FP5', [EARLY, 11]);
    load('H2020', [withPic(1), 1]);
    expect(identities()[EARLY_KEY]).toBe(EARLY_KEY);

    // A second project under the PIC brings it within ten times.
    load('HORIZON', [withPic(1), 1]);
    expect(identities()[EARLY_KEY]).toBe('900000001');

    // Another PIC of the name draws level.
    load('FP7', [withPic(2), 2]);
    expect(identities()[EARLY_KEY]).toBe(EARLY_KEY);

    // And leaves again.
    load('FP7', [{ name: 'SAMPLE INSTITUTE', country: 'DE' }, 1]);
    expect(identities()[EARLY_KEY]).toBe('900000001');
  });

  it('separates a record whose PIC is gone', () => {
    load('FP5', [EARLY, 1]);
    load('H2020', [withPic(1), 1]);
    load('H2020', [{ name: 'SAMPLE INSTITUTE', country: 'DE' }, 1]);
    expect(identities()).toEqual({
      [EARLY_KEY]: EARLY_KEY,
      'n:sample institute|DE': 'n:sample institute|DE',
    });
  });
});
