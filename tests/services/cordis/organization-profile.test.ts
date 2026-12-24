/**
 * @fileoverview Tests for the profile of an organization: whose record speaks for it, its projects
 * and money by programme and role, its latest projects, and the organizations it works with.
 * @module tests/services/cordis/organization-profile.test
 */

import { describe, expect, it } from 'vitest';
import type { OrganizationProfile } from '@/services/cordis/types.js';
import type { ShareSums } from '@/services/mirror/types.js';
import { nameKey } from '@/services/text/normalize.js';
import type { SourceParticipant } from '../../helpers/cordis-bundle.js';
import { cordisOf, type Read, useSampleReads } from '../../helpers/reads.js';

const { read } = useSampleReads();

interface Limits {
  latest?: number;
  partners?: number;
}

/** The profile over every record of the organization with a name. */
async function profileOf(
  name: string,
  { latest = 10, partners = 10 }: Limits = {},
  reads: Read = read,
): Promise<OrganizationProfile> {
  const { matches } = await reads('cordis.lookupOrganizations', {
    lookups: [{ by: 'name', country: null, name_keys: [nameKey(name)] }],
  });
  const [match] = matches.flat();
  if (!match) throw new Error(`No organization is called ${name}.`);
  const records = [match.record, ...match.joined];
  const isMain = ({ pic }: (typeof records)[number]) => pic !== null || records.length === 1;
  const { profile } = await reads('cordis.organizationProfile', {
    latest,
    partners,
    org_ids: records.map(({ org_id }) => org_id),
    joined_org_ids: records.filter((record) => !isMain(record)).map(({ org_id }) => org_id),
  });
  return profile;
}

/** Shares of which only these amounts are published. */
const shares = (in_scope: number, amounts: Partial<ShareSums> = {}): ShareSums => ({
  kind: 'share',
  in_scope,
  published: 0,
  gross_part_cents: null,
  net_part_cents: null,
  ec_contribution_cents: null,
  net_ec_contribution_cents: null,
  ...amounts,
});

describe('an organization with an early record joined to it', () => {
  it('has the projects and money of both records', async () => {
    const { by_role, latest_projects, top_partners, ...profile } =
      await profileOf('EXAMPLE UNIVERSITY');
    expect(profile).toEqual({
      pic: '900000001',
      name: 'EXAMPLE UNIVERSITY',
      short_name: 'EXU',
      country: 'BE',
      city: 'Antwerpen',
      nuts: 'BE211',
      activity_type: 'HES',
      sme: false,
      website: 'https://www.example.org',
      project_count: 11,
      // All of FP1 to FP6, where the bundles have only its name.
      joined_projects: 8,
      coordinated_count: 9,
      funding: shares(11, {
        published: 4,
        gross_part_cents: 260_000_000,
        net_part_cents: 550_000_025,
        ec_contribution_cents: 860_000_025,
        net_ec_contribution_cents: 550_000_025,
      }),
      coverage: [
        { programme: 'FP1', in_scope: 1, published: 0 },
        { programme: 'FP2', in_scope: 2, published: 0 },
        { programme: 'FP3', in_scope: 1, published: 0 },
        { programme: 'FP4', in_scope: 1, published: 0 },
        { programme: 'FP5', in_scope: 1, published: 0 },
        { programme: 'FP6', in_scope: 2, published: 1 },
        { programme: 'FP7', in_scope: 1, published: 1 },
        { programme: 'H2020', in_scope: 1, published: 1 },
        { programme: 'HORIZON', in_scope: 1, published: 1 },
      ],
      by_programme: [
        { programme: 'FP1', projects: 1, coordinated: 1, funding: shares(1) },
        { programme: 'FP2', projects: 2, coordinated: 1, funding: shares(2) },
        { programme: 'FP3', projects: 1, coordinated: 1, funding: shares(1) },
        { programme: 'FP4', projects: 1, coordinated: 1, funding: shares(1) },
        { programme: 'FP5', projects: 1, coordinated: 0, funding: shares(1) },
        {
          programme: 'FP6',
          projects: 2,
          coordinated: 2,
          funding: shares(2, {
            published: 1,
            gross_part_cents: 60_000_000,
            ec_contribution_cents: 60_000_000,
          }),
        },
        {
          programme: 'FP7',
          projects: 1,
          coordinated: 1,
          funding: shares(1, {
            published: 1,
            gross_part_cents: 200_000_000,
            ec_contribution_cents: 200_000_000,
          }),
        },
        {
          programme: 'H2020',
          projects: 1,
          coordinated: 1,
          funding: shares(1, {
            published: 1,
            net_part_cents: 250_000_000,
            ec_contribution_cents: 300_000_000,
            net_ec_contribution_cents: 250_000_000,
          }),
        },
        {
          programme: 'HORIZON',
          projects: 1,
          coordinated: 1,
          funding: shares(1, {
            published: 1,
            net_part_cents: 300_000_025,
            ec_contribution_cents: 300_000_025,
            net_ec_contribution_cents: 300_000_025,
          }),
        },
      ],
    });
  });

  it('counts a zero that says nothing as an amount that is not published', async () => {
    const { funding, project_count } = await profileOf('Sample Institute');
    expect(project_count).toBe(5);
    expect(funding).toEqual(
      shares(5, {
        published: 4,
        gross_part_cents: 190_000_000,
        net_part_cents: 100_000_000,
        ec_contribution_cents: 290_000_000,
        // The net value that one FP7 project publishes beside its gross one is in here too.
        net_ec_contribution_cents: 150_000_000,
      }),
    );
  });

  it('lists its latest projects first, and those without a start last', async () => {
    const { latest_projects } = await profileOf('EXAMPLE UNIVERSITY', { latest: 11 });
    expect(latest_projects.slice(0, 5)).toEqual([
      {
        id: '101000001',
        acronym: 'SEACELL',
        title: 'Solid batteries for ships',
        programme: 'HORIZON',
        start_date: '2022-09-01',
        role: 'coordinator',
        share_cents: 300_000_025,
      },
      {
        id: '800001',
        acronym: 'RECELL',
        title: 'Battery recycling',
        programme: 'H2020',
        start_date: '2020-01-01',
        role: 'coordinator',
        share_cents: 250_000_000,
      },
      {
        id: '700001',
        acronym: 'HYFERRY',
        title: 'Hydrogen ferries',
        programme: 'FP7',
        start_date: '2010-01-01',
        role: 'coordinator',
        share_cents: 200_000_000,
      },
      {
        id: '6001',
        acronym: 'HYBUS',
        title: 'Hydrogen buses',
        programme: 'FP6',
        start_date: '2004-01-01',
        role: 'coordinator',
        share_cents: 60_000_000,
      },
      {
        id: 'ZZK5-CT-2001-00001',
        acronym: null,
        title: 'Early project ZZK5-CT-2001-00001',
        programme: 'FP5',
        start_date: '2001-03-01',
        role: 'participant',
        share_cents: null,
      },
    ]);
    expect(latest_projects.slice(5).map(({ id, start_date }) => [id, start_date])).toEqual([
      ['2002', '1989-01-01'],
      ['2001', '1988-01-01'],
      ['6002', null],
      ['ZZ4*0001', null],
      ['R3001', null],
      ['1001', null],
    ]);
    const { latest_projects: two } = await profileOf('EXAMPLE UNIVERSITY', { latest: 2 });
    expect(two).toEqual(latest_projects.slice(0, 2));
  });

  it('counts a partner once, and leaves out itself and participants without a name', async () => {
    const { top_partners } = await profileOf('EXAMPLE UNIVERSITY');
    expect(top_partners).toEqual([
      { name: 'SAMPLE INSTITUTE', pic: '900000002', country: 'DE', shared_projects: 3 },
      { name: 'FIELD STATION NORTH', pic: null, country: 'NO', shared_projects: 2 },
      { name: 'INVENTED MOTORS LTD', pic: '900000003', country: 'UK', shared_projects: 2 },
      { name: "Université d'Essai", pic: '900000004', country: 'FR', shared_projects: 2 },
    ]);
    const { top_partners: two } = await profileOf('EXAMPLE UNIVERSITY', { partners: 2 });
    expect(two).toEqual(top_partners.slice(0, 2));
  });
});

describe('the roles of an organization', () => {
  it('come with the most projects first, then by name', async () => {
    const { by_role, coordinated_count, project_count } = await profileOf('INVENTED MOTORS LTD');
    expect(by_role).toEqual([
      {
        role: 'coordinator',
        projects: 2,
        coordinated: 2,
        funding: shares(2, {
          published: 2,
          net_part_cents: 160_000_000,
          ec_contribution_cents: 160_000_000,
          net_ec_contribution_cents: 160_000_000,
        }),
      },
      { role: 'participant', projects: 1, coordinated: 0, funding: shares(1) },
      {
        role: 'thirdParty',
        projects: 1,
        coordinated: 0,
        funding: shares(1, {
          published: 1,
          net_part_cents: 50_000_000,
          ec_contribution_cents: 0,
          net_ec_contribution_cents: 50_000_000,
        }),
      },
    ]);
    expect([project_count, coordinated_count]).toEqual([4, 2]);
  });

  it('take in every programme, with gross and net money apart', async () => {
    const { by_role, funding } = await profileOf('EXAMPLE UNIVERSITY');
    expect(by_role).toEqual([
      { role: 'coordinator', projects: 9, coordinated: 9, funding: { ...funding, in_scope: 9 } },
      { role: 'participant', projects: 2, coordinated: 0, funding: shares(2) },
    ]);
  });
});

describe('one organization on several rows of a project', () => {
  const MAIN: SourceParticipant = {
    organisationID: '900000001',
    name: 'EXAMPLE UNIVERSITY',
    country: 'BE',
  };
  /** The same organization by name and country, without its identifier. */
  const EARLY: SourceParticipant = { name: 'Example University', country: 'BE' };
  const PARTNER: SourceParticipant = {
    organisationID: '900000002',
    name: 'SAMPLE INSTITUTE',
    country: 'DE',
  };
  const EARLY_PARTNER: SourceParticipant = { name: 'Sample Institute', country: 'DE' };
  const net = (amount: string) => ({ ecContribution: amount, netEcContribution: amount });

  /** One project that lists both organizations twice, and one that lists each once. */
  const overlapping = () =>
    cordisOf({
      projects: {
        HORIZON: [
          {
            id: '101000001',
            startDate: '2022-01-01',
            participants: [
              { ...EARLY, role: 'participant', ...net('5') },
              { ...MAIN, role: 'coordinator', ...net('100') },
              { ...MAIN, role: 'thirdParty', ecContribution: '0', netEcContribution: '20' },
              { ...PARTNER, role: 'participant', ...net('7') },
              { ...EARLY_PARTNER, role: 'thirdParty' },
            ],
          },
          {
            id: '101000002',
            startDate: '2023-01-01',
            participants: [
              { ...PARTNER, role: 'coordinator', ...net('9') },
              { ...EARLY, role: 'participant', ...net('1') },
            ],
          },
        ],
      },
    });

  it('counts the project once and adds up the money of all its rows', async () => {
    const profile = await profileOf('Example University', {}, await overlapping());
    expect(profile).toMatchObject({
      pic: '900000001',
      name: 'EXAMPLE UNIVERSITY',
      project_count: 2,
      coordinated_count: 1,
      funding: shares(4, {
        published: 4,
        net_part_cents: 12_600,
        ec_contribution_cents: 10_600,
        net_ec_contribution_cents: 12_600,
      }),
      latest_projects: [
        { id: '101000002', role: 'participant', share_cents: 100 },
        { id: '101000001', role: 'coordinator', share_cents: 12_500 },
      ],
    });
  });

  it('counts the project under each role, whose money still adds up', async () => {
    const { by_programme, by_role, funding, project_count } = await profileOf(
      'Example University',
      {},
      await overlapping(),
    );
    const summary = by_role.map(({ coordinated, funding: { net_part_cents }, projects, role }) => ({
      role,
      projects,
      coordinated,
      net_part_cents,
    }));
    // Two projects make four role counts. The participant row is in a project it coordinates too.
    expect(summary).toEqual([
      { role: 'participant', projects: 2, coordinated: 1, net_part_cents: 600 },
      { role: 'coordinator', projects: 1, coordinated: 1, net_part_cents: 10_000 },
      { role: 'thirdParty', projects: 1, coordinated: 1, net_part_cents: 2_000 },
    ]);
    expect(project_count).toBe(2);
    expect(by_programme).toEqual([{ programme: 'HORIZON', projects: 2, coordinated: 1, funding }]);
  });

  it('counts a shared project once, whichever records of the partner are in it', async () => {
    const reads = await overlapping();
    const partnersOf = async (name: string) => (await profileOf(name, {}, reads)).top_partners;
    expect(await partnersOf('Example University')).toEqual([
      { name: 'SAMPLE INSTITUTE', pic: '900000002', country: 'DE', shared_projects: 2 },
    ]);
    expect(await partnersOf('Sample Institute')).toEqual([
      { name: 'EXAMPLE UNIVERSITY', pic: '900000001', country: 'BE', shared_projects: 2 },
    ]);
  });
});

describe('an organization without an identifier', () => {
  it('has what early programmes say of it', async () => {
    expect(await profileOf('Field Station North')).toEqual({
      pic: null,
      name: 'FIELD STATION NORTH',
      short_name: null,
      country: 'NO',
      city: 'Tromsø',
      nuts: null,
      activity_type: null,
      sme: null,
      website: null,
      project_count: 2,
      joined_projects: 0,
      coordinated_count: 2,
      funding: shares(2),
      coverage: [
        { programme: 'FP2', in_scope: 1, published: 0 },
        { programme: 'FP5', in_scope: 1, published: 0 },
      ],
      by_programme: [
        { programme: 'FP2', projects: 1, coordinated: 1, funding: shares(1) },
        { programme: 'FP5', projects: 1, coordinated: 1, funding: shares(1) },
      ],
      by_role: [{ role: 'coordinator', projects: 2, coordinated: 2, funding: shares(2) }],
      latest_projects: [
        {
          id: 'ZZK5-CT-2001-00001',
          acronym: null,
          title: 'Early project ZZK5-CT-2001-00001',
          programme: 'FP5',
          start_date: '2001-03-01',
          role: 'coordinator',
          share_cents: null,
        },
        {
          id: '2001',
          acronym: null,
          title: 'Soil maps',
          programme: 'FP2',
          start_date: '1988-01-01',
          role: 'coordinator',
          share_cents: null,
        },
      ],
      top_partners: [
        { name: 'EXAMPLE UNIVERSITY', pic: '900000001', country: 'BE', shared_projects: 2 },
      ],
    });
  });

  it('that a record with one is joined to adds the projects that only it is in', async () => {
    const registered = { organisationID: '900000011', name: 'INVENTED POLYTECHNIC', country: 'PT' };
    const early = { name: 'Invented Polytechnic', country: 'PT' };
    const reads = await cordisOf({
      projects: {
        FP6: [{ id: '60001', participants: [early] }],
        FP7: [
          { id: '710001', participants: [registered] },
          { id: '710002', participants: [early] },
          { id: '710003', participants: [registered, early] },
        ],
      },
    });
    const { by_programme, joined_projects } = await profileOf('Invented Polytechnic', {}, reads);
    expect(by_programme.map(({ programme, projects }) => [programme, projects])).toEqual([
      ['FP6', 1],
      ['FP7', 3],
    ]);
    expect(joined_projects).toBe(2);
  });

  it('that works alone has no partners', async () => {
    const reads = await cordisOf({ projects: { FP7: [{ id: '700001' }] } });
    const { project_count, top_partners } = await profileOf('Example University', {}, reads);
    expect([project_count, top_partners]).toEqual([1, []]);
  });
});

it('covers the programmes that are loaded, and no others', async () => {
  const both = {
    name: 'EXAMPLE UNIVERSITY',
    country: 'BE',
    ecContribution: '3',
    netEcContribution: '2',
  };
  const reads = await cordisOf({
    projects: {
      H2020: [{ id: '800001', participants: [both] }],
      FP7: [{ id: '700001', participants: [both] }],
    },
  });
  const { by_programme, funding } = await profileOf('Example University', {}, reads);
  expect(by_programme.map(({ programme }) => programme)).toEqual(['FP7', 'H2020']);
  expect(funding).toEqual(
    shares(2, {
      published: 2,
      gross_part_cents: 300,
      net_part_cents: 200,
      ec_contribution_cents: 600,
      net_ec_contribution_cents: 400,
    }),
  );
});
