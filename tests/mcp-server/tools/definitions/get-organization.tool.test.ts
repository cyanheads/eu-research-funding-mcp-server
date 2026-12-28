/**
 * @fileoverview Tests for the profile of one organization, from any way to name it to both surfaces
 * of the answer: its figures, the records they leave out, and what is said when it is not clear who
 * is meant.
 * @module tests/mcp-server/tools/definitions/get-organization.tool.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import { analyzeFunding } from '@/mcp-server/tools/definitions/analyze-funding.tool.js';
import { getOrganization } from '@/mcp-server/tools/definitions/get-organization.tool.js';
import { searchOrganizations } from '@/mcp-server/tools/definitions/search-organizations.tool.js';
import { errorAnswer, organizationRecord } from '../../../fixtures/openaire.js';
import { linesWith } from '../../../helpers/captured-text.js';
import {
  PRIVATE_CELLS,
  type SourceParticipant,
  type SourceProject,
} from '../../../helpers/cordis-bundle.js';
import { until } from '../../../helpers/fake-builds.js';
import { organizationsOver } from '../../../helpers/fake-openaire.js';
import { stateOf } from '../../../helpers/mirror.js';
import { shownText } from '../../../helpers/shown-text.js';
import {
  type Answer,
  everyDatasetBut,
  type ServerSetup,
  type ToolServer,
  useToolServers,
} from '../../../helpers/tool-server.js';
import { unsaid } from '../../../helpers/unsaid.js';
import { noAnswer } from '../../../helpers/upstream.js';

const servers = useToolServers();

type Data = Answer<typeof getOrganization>['data'];
type Profile = NonNullable<Data['organization']>;

const [EXU, INV, ESS] = ['900000001', '900000003', '900000004'];
const FSN = 'FIELD STATION NORTH [NO]';
const EVERY_PROGRAMME = ['FP1', 'FP2', 'FP3', 'FP4', 'FP5', 'FP6', 'FP7', 'H2020', 'HORIZON'];

const MIXED =
  "The gross part counts what each grant booked to the participant, including money for linked third parties. The net part counts each organization's own share. The two are not the same measure.";
/** What is said of a record without a PIC. `lists` are those of the profile that have others in them. */
const noPic = (lists?: string) =>
  `This record has no PIC, so it holds little after FP6. If the organization took part later, that is under another record, often with its name in its own language: ${lists ? `look in ${lists}, or ` : ''}search with euresearch_search_organizations and name set to one distinctive word.`;
const NONE_WITH_PIC =
  'None of these has a PIC, so the main record can be missing here, often since its name is in its own language. euresearch_search_organizations with name set to one distinctive word finds it.';
const OPENAIRE_DOWN =
  'OpenAIRE could not be read, so identifiers are missing, and so can be other PICs and names of the institution. Repeat the call in a minute to get them.';
const CHOOSE = 'Repeat the call with the select value of the organization you mean.';
const TOGETHER =
  'Several can be records of one institution: euresearch_analyze_funding counts them together when it gets all of them in organizations.';
const NAMES_NOT_TRIED = 'OpenAIRE could not be read, so names that only it knows were not tried.';
const FIND_BY_WORD =
  'Search with euresearch_search_organizations and name set to one distinctive word.';

/** The sentence on projects that only a name ties to the organization. */
const matchedByName = (projects: number) =>
  `${projects} ${projects === 1 ? 'project is' : 'projects are'} matched by name and country, since CORDIS lists the organization there without a PIC.`;

const ROR = '0abcdef12';
const ROR_URL = `https://ror.org/${ROR}`;

/** What OpenAIRE holds of EXU, with a ROR ID that has the right form. */
const EXU_RECORD = organizationRecord({
  pids: [
    { scheme: 'ROR', value: ROR_URL },
    { scheme: 'ISNI', value: '0000 0000 0000 0001' },
    { scheme: 'PIC', value: EXU },
    { scheme: 'wikidata', value: 'Q1' },
  ],
});
const KNOWN = organizationsOver([EXU_RECORD]);
const NOBODY = organizationsOver([]);

/** The profile of an answer, which has to have one. */
function profileOf({ guidance, organization, outcome }: Data): Profile {
  if (!organization) throw new Error(`Nothing was found: ${outcome}, ${guidance}`);
  return organization;
}

/** The text without the empty lines that the blocks of the answer leave between them. */
const squeezed = (text: string) => text.replace(/\n{3,}/g, '\n\n');

/** The part of a text below one of its headings, up to the next heading or the notice. */
function section(text: string, title: string): string {
  const [, body = ''] = squeezed(text).split(`\n### ${title}\n\n`);
  return body.split(/\n\n(?=### |> |\*\*Source)/)[0] ?? '';
}

/** Projects of one programme, in each of which these participants take part. */
function projects(
  ...lists: readonly (readonly [id: string, ...participants: SourceParticipant[]])[]
): SourceProject[] {
  return lists.map(([id, ...participants]) => ({ id, ecMaxContribution: '1000', participants }));
}

/** A share by its programme: published in one column up to FP7, and in both from H2020 on. */
const shares = (
  eu_contribution_eur: number | null,
  money_basis: string,
  [ec_contribution_eur, net_ec_contribution_eur]: readonly [number | null, number | null],
  [amounts_published, amounts_in_scope]: readonly [number, number],
  [gross_part_eur, net_part_eur]: readonly [number | null, number | null] = [null, null],
) => ({
  eu_contribution_eur,
  money_basis,
  gross_part_eur,
  net_part_eur,
  published_columns: { ec_contribution_eur, net_ec_contribution_eur },
  amounts_published,
  amounts_in_scope,
});
const unpublished = (rows: number) => shares(null, 'not_published', [null, null], [0, rows]);

describe('a profile', () => {
  it('has every figure in both surfaces, early years included', async () => {
    const server = await servers.start({ openaire: KNOWN });
    const { data, text } = await server.answer(getOrganization, { organization: EXU });
    const latest = (
      id: string,
      acronym: string | null,
      title: string,
      programme: string,
      role: string,
      start_date: string | null,
      [eu_contribution_eur, money_basis]: readonly [number | null, string],
    ) => ({
      id,
      acronym,
      title,
      programme,
      role,
      start_date,
      eu_contribution_eur,
      money_basis,
    });
    const NONE = [null, 'not_published'] as const;
    const notice = `FP1, FP2, FP3, FP4, and FP5 publish no participant amount on their 6 rows, so this total leaves all their money out. FP6 publishes a participant amount on 1 of 2 rows, so this total leaves some FP6 money out. ${MIXED} ${matchedByName(8)}`;
    expect(data).toEqual({
      outcome: 'found',
      guidance: null,
      candidates: [],
      organization: {
        select: EXU,
        pic: EXU,
        name: 'EXAMPLE UNIVERSITY',
        short_name: 'EXU',
        country: 'BE',
        city: 'Antwerpen',
        nuts: 'BE211',
        activity_type: 'HES',
        sme: false,
        website: 'https://www.example.org',
        project_count: 11,
        coordinated_count: 9,
        // 600,000 and 2,000,000 gross, then 2,500,000 and 3,000,000.25 net.
        funding: shares(
          8_100_000.25,
          'mixed',
          [8_600_000.25, 5_500_000.25],
          [4, 11],
          [2_600_000, 5_500_000.25],
        ),
        related_pics: [],
        left_out: [],
        by_programme: [
          { programme: 'FP1', projects: 1, coordinated: 1, funding: unpublished(1) },
          { programme: 'FP2', projects: 2, coordinated: 1, funding: unpublished(2) },
          { programme: 'FP3', projects: 1, coordinated: 1, funding: unpublished(1) },
          { programme: 'FP4', projects: 1, coordinated: 1, funding: unpublished(1) },
          { programme: 'FP5', projects: 1, coordinated: 0, funding: unpublished(1) },
          {
            programme: 'FP6',
            projects: 2,
            coordinated: 2,
            funding: shares(600_000, 'gross', [600_000, null], [1, 2]),
          },
          {
            programme: 'FP7',
            projects: 1,
            coordinated: 1,
            funding: shares(2_000_000, 'gross', [2_000_000, null], [1, 1]),
          },
          {
            programme: 'H2020',
            projects: 1,
            coordinated: 1,
            funding: shares(2_500_000, 'net', [3_000_000, 2_500_000], [1, 1]),
          },
          {
            programme: 'HORIZON',
            projects: 1,
            coordinated: 1,
            funding: shares(3_000_000.25, 'net', [3_000_000.25, 3_000_000.25], [1, 1]),
          },
        ],
        by_role: [
          {
            role: 'coordinator',
            projects: 9,
            funding: shares(
              8_100_000.25,
              'mixed',
              [8_600_000.25, 5_500_000.25],
              [4, 9],
              [2_600_000, 5_500_000.25],
            ),
          },
          { role: 'participant', projects: 2, funding: unpublished(2) },
        ],
        latest_projects: [
          latest(
            '101000001',
            'SEACELL',
            'Solid batteries for ships',
            'HORIZON',
            'coordinator',
            '2022-09-01',
            [3_000_000.25, 'net'],
          ),
          latest('800001', 'RECELL', 'Battery recycling', 'H2020', 'coordinator', '2020-01-01', [
            2_500_000,
            'net',
          ]),
          latest('700001', 'HYFERRY', 'Hydrogen ferries', 'FP7', 'coordinator', '2010-01-01', [
            2_000_000,
            'gross',
          ]),
          latest('6001', 'HYBUS', 'Hydrogen buses', 'FP6', 'coordinator', '2004-01-01', [
            600_000,
            'gross',
          ]),
          latest(
            'ZZK5-CT-2001-00001',
            null,
            'Early project ZZK5-CT-2001-00001',
            'FP5',
            'participant',
            '2001-03-01',
            NONE,
          ),
          latest('2002', null, 'Fish counts', 'FP2', 'coordinator', '1989-01-01', NONE),
          latest('2001', null, 'Soil maps', 'FP2', 'participant', '1988-01-01', NONE),
          // Of the four without a start, those of the newest programmes.
          latest('6002', null, 'Early project 6002', 'FP6', 'coordinator', null, NONE),
          latest('ZZ4*0001', null, 'Early project ZZ4*0001', 'FP4', 'coordinator', null, NONE),
          latest('R3001', null, 'Early project R3001', 'FP3', 'coordinator', null, NONE),
        ],
        // The two participants of ZZ4*0001 that are published without a name are nobody to look up.
        top_partners: [
          {
            select: '900000002',
            pic: '900000002',
            name: 'SAMPLE INSTITUTE',
            country: 'DE',
            shared_projects: 3,
          },
          {
            select: FSN,
            pic: null,
            name: 'FIELD STATION NORTH',
            country: 'NO',
            shared_projects: 2,
          },
          {
            select: INV,
            pic: INV,
            name: 'INVENTED MOTORS LTD',
            country: 'UK',
            shared_projects: 2,
          },
          { select: ESS, pic: ESS, name: "Université d'Essai", country: 'FR', shared_projects: 2 },
        ],
        identifiers: {
          status: 'ok',
          ror: [ROR_URL],
          isni: ['0000 0000 0000 0001'],
          wikidata: ['Q1'],
        },
      },
      notice,
      source: ['cordis_mirror', 'openaire'],
      mirror_as_of: Object.fromEntries(
        EVERY_PROGRAMME.map((programme) => [`projects:${programme}`, '2026-06-04']),
      ),
    });
    expect(squeezed(text)).toBe(`\
**Outcome:** found

## EXAMPLE UNIVERSITY (BE)

- **11 projects**, 9 as coordinator
- EU contribution: €8,100,000.25 (money_basis: mixed); gross part €2,600,000; net part €5,500,000.25; CORDIS ecContribution €8,600,000.25; netEcContribution €5,500,000.25; 4 of 11 amounts published
- PIC: 900000001; pass it to other tools as \`900000001\`
- Short name: EXU; activity type: HES; SME: no
- City: Antwerpen; region: BE211; [website](<https://www.example.org>)
- Identifiers from OpenAIRE (ok): ROR https://ror.org/0abcdef12; ISNI 0000 0000 0000 0001; Wikidata Q1

### By programme

| Programme | Projects | Coordinated | EU contribution | money_basis | Amounts published | CORDIS ecContribution | netEcContribution |
| :-- | --: | --: | --: | :-- | --: | --: | --: |
| FP1 | 1 | 1 | – | not_published | 0 of 1 | – | – |
| FP2 | 2 | 1 | – | not_published | 0 of 2 | – | – |
| FP3 | 1 | 1 | – | not_published | 0 of 1 | – | – |
| FP4 | 1 | 1 | – | not_published | 0 of 1 | – | – |
| FP5 | 1 | 0 | – | not_published | 0 of 1 | – | – |
| FP6 | 2 | 2 | €600,000 | gross | 1 of 2 | €600,000 | – |
| FP7 | 1 | 1 | €2,000,000 | gross | 1 of 1 | €2,000,000 | – |
| H2020 | 1 | 1 | €2,500,000 | net | 1 of 1 | €3,000,000 | €2,500,000 |
| HORIZON | 1 | 1 | €3,000,000.25 | net | 1 of 1 | €3,000,000.25 | €3,000,000.25 |

–: not published.

### By role

| Role | Projects | EU contribution | money_basis | Amounts published | Gross part | Net part | CORDIS ecContribution | netEcContribution |
| :-- | --: | --: | :-- | --: | --: | --: | --: | --: |
| coordinator | 9 | €8,100,000.25 | mixed | 4 of 9 | €2,600,000 | €5,500,000.25 | €8,600,000.25 | €5,500,000.25 |
| participant | 2 | – | not_published | 0 of 2 |  |  | – | – |

–: not published.

### Latest projects

| Project | Acronym | Programme | Role | Start | Its EU contribution | Basis | Title |
| :-- | :-- | :-- | :-- | :-- | --: | :-- | :-- |
| 101000001 | SEACELL | HORIZON | coordinator | 2022-09-01 | €3,000,000.25 | net | Solid batteries for ships |
| 800001 | RECELL | H2020 | coordinator | 2020-01-01 | €2,500,000 | net | Battery recycling |
| 700001 | HYFERRY | FP7 | coordinator | 2010-01-01 | €2,000,000 | gross | Hydrogen ferries |
| 6001 | HYBUS | FP6 | coordinator | 2004-01-01 | €600,000 | gross | Hydrogen buses |
| ZZK5-CT-2001-00001 | – | FP5 | participant | 2001-03-01 | – | not_published | Early project ZZK5-CT-2001-00001 |
| 2002 | – | FP2 | coordinator | 1989-01-01 | – | not_published | Fish counts |
| 2001 | – | FP2 | participant | 1988-01-01 | – | not_published | Soil maps |
| 6002 | – | FP6 | coordinator | – | – | not_published | Early project 6002 |
| ZZ4\\*0001 | – | FP4 | coordinator | – | – | not_published | Early project ZZ4\\*0001 |
| R3001 | – | FP3 | coordinator | – | – | not_published | Early project R3001 |

–: not published.

### Most frequent partners

- \`900000002\`: SAMPLE INSTITUTE (DE), PIC 900000002, 3 shared projects
- \`FIELD STATION NORTH [NO]\`: no PIC, 2 shared projects
- \`900000003\`: INVENTED MOTORS LTD (UK), PIC 900000003, 2 shared projects
- \`900000004\`: Université d'Essai (FR), PIC 900000004, 2 shared projects

> ${notice}

**Source:** cordis_mirror, openaire
**Data as of:** projects:HORIZON 2026-06-04, projects:H2020 2026-06-04, projects:FP7 2026-06-04, projects:FP6 2026-06-04, projects:FP5 2026-06-04, projects:FP4 2026-06-04, projects:FP3 2026-06-04, projects:FP2 2026-06-04, projects:FP1 2026-06-04`);
  });

  it('counts the money of a linked third party as its own, on the net basis', async () => {
    const server = await servers.start({ openaire: NOBODY });
    const { data, text } = await server.answer(getOrganization, { organization: INV });
    expect(profileOf(data)).toMatchObject({
      sme: true,
      short_name: null,
      website: null,
      project_count: 4,
      coordinated_count: 2,
      // 500,000 on a row whose gross is 0, then 100,000 and 1,500,000.
      funding: shares(2_100_000, 'net', [1_600_000, 2_100_000], [3, 4]),
      by_role: [
        {
          role: 'coordinator',
          projects: 2,
          funding: shares(1_600_000, 'net', [1_600_000, 1_600_000], [2, 2]),
        },
        { role: 'participant', projects: 1, funding: unpublished(1) },
        { role: 'thirdParty', projects: 1, funding: shares(500_000, 'net', [0, 500_000], [1, 1]) },
      ],
    });
    expect(section(text, 'By role')).toContain(
      '| thirdParty | 1 | €500,000 | net | 1 of 1 | €0 | €500,000 |\n',
    );
    expect(text).toContain('- Short name: not published; activity type: PRC; SME: yes\n');
    expect(text).toContain('; website: not published\n');
    expect(data.notice).not.toContain(MIXED);
    expect(data.notice).not.toMatch(/matched by/);
    expect(unsaid(data, text)).toEqual([]);
  });

  it('of an organization without a record in OpenAIRE says that there is none', async () => {
    const server = await servers.start({ openaire: NOBODY });
    const { data, text } = await server.answer(getOrganization, { organization: ESS });
    expect(profileOf(data).identifiers).toEqual({
      status: 'not_linked',
      ror: [],
      isni: [],
      wikidata: [],
    });
    expect(text).toContain('- Identifiers from OpenAIRE (not_linked): none\n');
    expect(data.source).toEqual(['cordis_mirror', 'openaire']);
    // A zero that is published is an amount, unlike a blank.
    expect(profileOf(data).funding).toEqual(
      shares(2_000_000.25, 'net', [2_000_000.25, 2_000_000.25], [2, 2]),
    );
    expect(data).not.toHaveProperty('notice');
  });

  it('says that ROR IDs of merged institutions are not all its own', async () => {
    const pids = [
      { scheme: 'PIC', value: EXU },
      { scheme: 'ROR', value: ROR_URL },
      { scheme: 'ROR', value: 'https://ror.org/0fedcba34' },
    ];
    const server = await servers.start({
      openaire: organizationsOver([organizationRecord({ pids })]),
    });
    const { data, text } = await server.answer(getOrganization, { organization: EXU });
    const notice =
      "OpenAIRE merges several institutions here and does not say which ROR ID is this organization's own.";
    expect(profileOf(data).identifiers).toMatchObject({
      status: 'ok',
      ror: [ROR_URL, 'https://ror.org/0fedcba34'],
    });
    expect(data.notice).toContain(notice);
    expect(text).toContain(notice);
    expect(unsaid(data, text)).toEqual([]);
  });
});

describe('the records of one institution', () => {
  const DELTA = {
    organisationID: '910000001',
    name: 'DELTA INSTITUTE',
    shortName: 'DI',
    country: 'NL',
  };
  const TWIN = { ...DELTA, organisationID: '910000002' };
  const ABROAD = { ...DELTA, organisationID: '910000003', country: 'DE' };
  /** The years of DELTA in which no PIC was published. */
  const EARLY = { name: 'Delta Institute', country: 'NL' };
  const RENAMED = { name: 'Institute of Deltas', shortName: 'DI', country: 'NL' };
  const UNPLACED = { name: 'DELTA INSTITUTE' };
  /** Only OpenAIRE knows that this is a name of it. */
  const ENGLISH = { name: 'Centre for River Mouths', country: 'NL' };

  const records = {
    projects: {
      HORIZON: projects(
        ['101', { ...DELTA, netEcContribution: '300' }],
        ['102', { ...DELTA, netEcContribution: '200' }, { ...TWIN, netEcContribution: '100' }],
        ['103', { ...DELTA, netEcContribution: '1' }],
        ['104', TWIN],
        ['105', ABROAD],
      ),
      FP5: projects(
        ['E1', EARLY],
        ['E2', RENAMED],
        ['E3', RENAMED],
        ['E4', RENAMED],
        ['E5', RENAMED, ENGLISH],
        ['E6', ENGLISH],
        ['E7', ENGLISH],
        ['E8', UNPLACED],
      ),
    },
  };
  const twin = {
    select: '910000002',
    pic: '910000002',
    name: 'DELTA INSTITUTE',
    country: 'NL',
    project_count: 2,
  };
  const renamed = {
    select: 'Institute of Deltas [NL]',
    pic: null,
    name: 'Institute of Deltas',
    country: 'NL',
    project_count: 4,
  };
  const english = {
    select: 'Centre for River Mouths [NL]',
    pic: null,
    name: 'Centre for River Mouths',
    country: 'NL',
    project_count: 3,
  };
  const unplaced = {
    select: 'DELTA INSTITUTE [no country]',
    pic: null,
    name: 'DELTA INSTITUTE',
    country: null,
    project_count: 1,
  };
  const inOpenAire = (overrides: Record<string, unknown>) =>
    organizationsOver([
      organizationRecord({
        legalName: 'Delta Institute',
        legalShortName: null,
        alternativeNames: [],
        country: { code: 'NL' },
        ...overrides,
      }),
    ]);
  const pics = (...values: string[]) => ({
    pids: values.map((value) => ({ scheme: 'PIC', value })),
  });
  const COUNT_TOGETHER =
    'To count those that belong to it as well, pass their select values and this one together in organizations of euresearch_analyze_funding.';

  it('that are not counted are listed, but for those of another country', async () => {
    const server = await servers.start({ records, openaire: inOpenAire(pics('910000001')) });
    const { data, text } = await server.answer(getOrganization, { organization: '910000001' });
    expect(profileOf(data)).toMatchObject({
      project_count: 4,
      funding: { eu_contribution_eur: 501 },
      related_pics: [],
      left_out: [renamed, twin, unplaced],
    });
    expect(data.notice).toContain(
      `The figures leave out 3 records with a name in common (left_out). ${COUNT_TOGETHER}`,
    );
    expect(section(text, 'Not counted: records with a name in common, related or not')).toBe(`\
- \`Institute of Deltas [NL]\`: no PIC, 4 projects
- \`910000002\`: DELTA INSTITUTE (NL), PIC 910000002, 2 projects
- \`DELTA INSTITUTE [no country]\`: no PIC, 1 project`);
    expect(text).not.toContain('### Not counted: other PICs');
    expect(JSON.stringify(data) + text).not.toContain('910000003');
    expect(unsaid(data, text)).toEqual([]);
  });

  it('that OpenAIRE files under it by PIC are related, and listed once', async () => {
    const server = await servers.start({
      records,
      openaire: inOpenAire({
        ...pics('910000001', '910000002'),
        alternativeNames: ['Centre for River Mouths'],
      }),
    });
    const { data, text } = await server.answer(getOrganization, { organization: '910000001' });
    expect(profileOf(data)).toMatchObject({
      project_count: 4,
      related_pics: [twin],
      left_out: [renamed, english, unplaced],
    });
    expect(data.notice).toContain(
      `The figures leave out 1 other PIC that OpenAIRE files under this institution (related_pics) and 3 records with a name in common (left_out). ${COUNT_TOGETHER}`,
    );
    expect(
      section(text, 'Not counted: other PICs that OpenAIRE files under this institution'),
    ).toBe('- `910000002`: DELTA INSTITUTE (NL), PIC 910000002, 2 projects');
    expect(section(text, 'Not counted: records with a name in common, related or not')).toBe(`\
- \`Institute of Deltas [NL]\`: no PIC, 4 projects
- \`Centre for River Mouths [NL]\`: no PIC, 3 projects
- \`DELTA INSTITUTE [no country]\`: no PIC, 1 project`);
    expect(unsaid(data, text)).toEqual([]);
  });

  it('are all left out for their name alone when OpenAIRE is down', async () => {
    const server = await servers.start({ records, openaire: 'down' });
    const { data, text } = await server.answer(getOrganization, { organization: '910000001' });
    expect(profileOf(data)).toMatchObject({
      project_count: 4,
      related_pics: [],
      left_out: [renamed, twin, unplaced],
      identifiers: { status: 'unavailable' },
    });
    expect(data.notice).toContain(OPENAIRE_DOWN);
    expect(text).toContain(OPENAIRE_DOWN);
  });

  it('count together where the notice says so, a shared project once', async () => {
    const server = await servers.start({
      records,
      openaire: inOpenAire({
        ...pics('910000001', '910000002'),
        alternativeNames: ['Centre for River Mouths'],
      }),
    });
    const { data } = await server.answer(getOrganization, { organization: '910000001' });
    const { left_out, related_pics, select } = profileOf(data);
    const { data: together } = await server.answer(analyzeFunding({ staging: false }), {
      organizations: [
        select,
        ...related_pics.map((one) => one.select),
        ...left_out.map((one) => one.select),
      ],
      programmes: ['FP5', 'HORIZON'],
    });
    // 101 to 104, and all eight of FP5.
    expect(together.total.projects).toBe(12);
    expect(together.total.funding.eu_contribution_eur).toBe(601);
  });

  it('in one project count it once, with the money of both', async () => {
    const both = {
      FP7: projects([
        '701',
        { ...DELTA, ecContribution: '600' },
        { ...EARLY, ecContribution: '150' },
      ]),
      H2020: projects(['801', { ...EARLY, netEcContribution: '40' }]),
      FP5: projects(['E1', EARLY]),
    };
    const server = await servers.start({ records: { projects: both }, openaire: NOBODY });
    const { data, text } = await server.answer(getOrganization, { organization: '910000001' });
    expect(profileOf(data)).toMatchObject({
      project_count: 3,
      coordinated_count: 3,
      funding: shares(790, 'mixed', [750, 40], [3, 4], [750, 40]),
      left_out: [],
      by_programme: [
        { programme: 'FP5', projects: 1 },
        {
          programme: 'FP7',
          projects: 1,
          coordinated: 1,
          funding: shares(750, 'gross', [750, null], [2, 2]),
        },
        { programme: 'H2020', projects: 1 },
      ],
      by_role: [
        { role: 'coordinator', projects: 3, funding: { eu_contribution_eur: 640 } },
        { role: 'participant', projects: 1, funding: { eu_contribution_eur: 150 } },
      ],
      latest_projects: [
        { id: '801', eu_contribution_eur: 40, money_basis: 'net' },
        { id: '701', role: 'coordinator', eu_contribution_eur: 750, money_basis: 'gross' },
        { id: 'E1', eu_contribution_eur: null, money_basis: 'not_published' },
      ],
      top_partners: [],
    });
    expect(unsaid(data, text)).toEqual([]);
  });

  it('are matched by name alone in the projects without its PIC, whatever the programme', async () => {
    const server = await servers.start({
      records: {
        projects: {
          FP7: projects(['701', DELTA, EARLY]),
          H2020: projects(['801', EARLY]),
          FP5: projects(['E1', EARLY]),
        },
      },
      openaire: NOBODY,
    });
    const { data, text } = await server.answer(getOrganization, { organization: '910000001' });
    expect(profileOf(data).project_count).toBe(3);
    // 801 and E1. The PIC is on 701 too.
    expect(data.notice).toContain(matchedByName(2));
    expect(text).toContain(matchedByName(2));
  });
});

describe('one organization', () => {
  it.each([
    'PIC 900000001',
    ' 900 000 001 ',
    'EXAMPLE UNIVERSITY',
    'example  university',
    '\u201cExample University\u201d',
    'Example\u2013University',
    'exu',
    'Example University [BE]',
    'EXAMPLE UNIVERSITY [Belgium]',
    'BE0999999999',
    'be 0999.999.999',
    'VAT number BE 0999 999 999',
    ROR,
    ROR_URL,
    `ror.org/${ROR.toUpperCase()}/`,
  ])('has the same profile named as %s', async (organization) => {
    const server = await servers.start({ openaire: KNOWN });
    const byPic = await server.answer(getOrganization, { organization: EXU });
    const answer = await server.answer(getOrganization, { organization });
    expect(profileOf(answer.data)).toMatchObject({ select: EXU, project_count: 11 });
    expect(answer).toEqual(byPic);
  });

  it.each([
    "Université d'Essai",
    'Universite\u0301 d\u2019Essai',
    'UNIVERSITE D ESSAI',
    'Universit\u00e9 d\u2018Essai [France]',
  ])('is found with its accents and apostrophe in any form: %s', async (organization) => {
    const server = await servers.start({ openaire: NOBODY });
    const { data } = await server.answer(getOrganization, { organization });
    expect(profileOf(data)).toMatchObject({ select: ESS, project_count: 2 });
  });

  it.each([
    ['ALPHA & BETA', 'Alpha and Beta'],
    ['ALPHA AND BETA', 'Alpha & Beta'],
  ])(
    'is %s and %s alike, and the early record of one is joined to the other',
    async (name, early) => {
      const server = await servers.start({
        records: {
          projects: {
            HORIZON: projects(['101', { organisationID: '950000001', name, country: 'IE' }]),
            FP5: projects(['E1', { name: early, country: 'IE' }]),
          },
        },
        openaire: NOBODY,
      });
      for (const organization of [name, early, '950000001', 'alpha&beta [IE]']) {
        const { data } = await server.answer(getOrganization, { organization });
        expect(profileOf(data)).toMatchObject({
          select: '950000001',
          name,
          project_count: 2,
          left_out: [],
        });
        expect(data.notice).toContain(matchedByName(1));
      }
    },
  );
});

describe('a name that fits several organizations', () => {
  const centre = (number: number, country: string, name = 'GAMMA CENTRE') => ({
    organisationID: `92000000${number}`,
    name,
    country,
  });
  const italian = { name: 'Gamma Centre', country: 'IT' };
  const times = (count: number, participant: SourceParticipant, prefix: string) =>
    projects(
      ...Array.from({ length: count }, (_, index) => [`${prefix}${index}`, participant] as const),
    );
  const records = {
    projects: {
      HORIZON: [
        ...times(2, centre(1, 'FR'), '11'),
        ...times(5, centre(2, 'FR'), '12'),
        // Elsewhere, and with a word more.
        ...times(7, centre(3, 'SE', 'GAMMA CENTRE OF THINGS'), '13'),
        ...times(9, centre(4, 'SE', 'CENTRE OF THINGS'), '14'),
      ],
      FP5: times(3, italian, 'E'),
    },
  };

  it('is answered with all of them, the largest first', async () => {
    const server = await servers.start({ records, openaire: NOBODY });
    const { data, text } = await server.answer(getOrganization, { organization: 'gamma centre' });
    const notice =
      'FP1, FP2, FP3, FP4, FP6, FP7, and H2020 are not loaded yet, and results and totals do not include them. The state of each is in euresearch_list_reference with topic coverage.';
    expect(data).toEqual({
      outcome: 'ambiguous',
      guidance: `${CHOOSE} ${TOGETHER}`,
      candidates: [
        {
          select: '920000003',
          pic: '920000003',
          name: 'GAMMA CENTRE OF THINGS',
          country: 'SE',
          project_count: 7,
        },
        {
          select: '920000002',
          pic: '920000002',
          name: 'GAMMA CENTRE',
          country: 'FR',
          project_count: 5,
        },
        {
          select: 'Gamma Centre [IT]',
          pic: null,
          name: 'Gamma Centre',
          country: 'IT',
          project_count: 3,
        },
        {
          select: '920000001',
          pic: '920000001',
          name: 'GAMMA CENTRE',
          country: 'FR',
          project_count: 2,
        },
      ],
      organization: null,
      notice,
      source: ['cordis_mirror', 'openaire'],
      mirror_as_of: { 'projects:HORIZON': '2026-06-15', 'projects:FP5': '2026-06-15' },
    });
    expect(squeezed(text)).toBe(`\
**Outcome:** ambiguous

${CHOOSE} ${TOGETHER}

- \`920000003\`: GAMMA CENTRE OF THINGS (SE), PIC 920000003, 7 projects
- \`920000002\`: GAMMA CENTRE (FR), PIC 920000002, 5 projects
- \`Gamma Centre [IT]\`: no PIC, 3 projects
- \`920000001\`: GAMMA CENTRE (FR), PIC 920000001, 2 projects

> ${notice}

**Source:** cordis_mirror, openaire
**Data as of:** projects:HORIZON 2026-06-15, projects:FP5 2026-06-15`);
  });

  it('leads to each of them by its select value', async () => {
    const server = await servers.start({ records, openaire: NOBODY });
    const { data } = await server.answer(getOrganization, { organization: 'Gamma Centre' });
    expect(data.candidates).toHaveLength(4);
    for (const { country, name, pic, project_count, select } of data.candidates) {
      const again = await server.answer(getOrganization, { organization: select });
      expect(again.data).toMatchObject({ outcome: 'found', guidance: null, candidates: [] });
      expect(profileOf(again.data)).toMatchObject({ country, name, pic, project_count, select });
    }
  });

  it('has only the others to choose from when OpenAIRE is down, and says so', async () => {
    const server = await servers.start({ records, openaire: 'down' });
    const { data, text } = await server.answer(getOrganization, { organization: 'Gamma Centre' });
    expect(data).toMatchObject({
      outcome: 'ambiguous',
      guidance: `${CHOOSE} ${TOGETHER} ${NAMES_NOT_TRIED}`,
      source: ['cordis_mirror'],
    });
    expect(data.candidates).toHaveLength(4);
    expect(text).toContain(NAMES_NOT_TRIED);
  });

  it('that more than ten have lists the ten largest, and where the others are', async () => {
    const countries = ['AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'EL', 'ES', 'FI', 'FR'];
    const server = await servers.start({
      records: {
        projects: {
          HORIZON: countries.flatMap((country, index) =>
            times(
              index + 1,
              { organisationID: String(920000010 + index), name: 'GAMMA CENTRE', country },
              country,
            ),
          ),
        },
      },
      openaire: NOBODY,
    });
    const { data, text } = await server.answer(getOrganization, { organization: 'Gamma Centre' });
    expect(data.candidates.map(({ country, project_count }) => [country, project_count])).toEqual([
      ['FR', 12],
      ['FI', 11],
      ['ES', 10],
      ['EL', 9],
      ['EE', 8],
      ['DK', 7],
      ['DE', 6],
      ['CZ', 5],
      ['CY', 4],
      ['BG', 3],
    ]);
    const guidance = `${CHOOSE} ${TOGETHER} Only 10 are listed. euresearch_search_organizations with name finds the others.`;
    expect(data.guidance).toBe(guidance);
    expect(text).toContain(guidance);
    const { data: all } = await server.answer(searchOrganizations, {
      name: 'Gamma Centre',
      programmes: ['HORIZON'],
    });
    expect(all.organizations.map(({ country }) => country)).toEqual(countries.toReversed());
  });

  it('does not speak of others when ten candidates are all there are', async () => {
    const countries = ['AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'EL', 'ES'];
    const server = await servers.start({
      records: {
        projects: {
          HORIZON: countries.map((country, index) => ({
            id: `1${index}`,
            participants: [
              { organisationID: String(920000010 + index), name: 'GAMMA CENTRE', country },
            ],
          })),
        },
      },
      openaire: NOBODY,
    });
    const { data } = await server.answer(getOrganization, { organization: 'gamma centre' });
    expect(data.candidates).toHaveLength(10);
    expect(data.guidance).toBe(`${CHOOSE} ${TOGETHER}`);
  });

  it('does not speak of several when one record is all there is to choose', async () => {
    const server = await servers.start({ openaire: NOBODY });
    const { data, text } = await server.answer(getOrganization, { organization: 'motors' });
    expect(data).toMatchObject({
      outcome: 'ambiguous',
      guidance: CHOOSE,
      candidates: [{ select: INV, project_count: 4 }],
      organization: null,
    });
    expect(text).toContain(
      `${CHOOSE}\n\n- \`${INV}\`: INVENTED MOTORS LTD (UK), PIC ${INV}, 4 projects`,
    );
  });
});

describe('an organization that is not in the local copy', () => {
  it.each([
    [
      '101084323',
      'No organization has this number. Nine digits that start with 1 are usually a grant number, which euresearch_get_projects takes.',
    ],
    ['999999999', `No participant in the local copy has this PIC. ${FIND_BY_WORD}`],
    [
      '019991',
      `No participant in the local copy is published with this number. Send the legal name or PIC instead. ${FIND_BY_WORD} If it is the grant number of a project, euresearch_get_projects takes it.`,
    ],
    [
      'https://ror.org/0fedcba34',
      `No participant in the local copy was found through this ROR ID. Send the legal name or PIC instead. ${FIND_BY_WORD}`,
    ],
    [
      'NL 8123.45.678.B01',
      `No participant in the local copy is published with this number. Send the legal name or PIC instead. ${FIND_BY_WORD}`,
    ],
    ['Zeppelin Works', `No participant in the local copy has this name. ${FIND_BY_WORD}`],
    [
      '\u201cZ\u00e9ppelin\u201d \u2013 Works [DE]',
      `No participant in the local copy has this name. ${FIND_BY_WORD}`,
    ],
    ['3M', `No participant in the local copy has this name. ${FIND_BY_WORD}`],
    ['  ', `No participant in the local copy has this name. ${FIND_BY_WORD}`],
  ])(
    'is a result that says what to try, and does not repeat %j',
    async (organization, guidance) => {
      const server = await servers.start({ openaire: NOBODY });
      const { data, text } = await server.answer(getOrganization, { organization });
      expect(data).toMatchObject({
        outcome: 'not_found',
        guidance,
        candidates: [],
        organization: null,
      });
      expect(data).not.toHaveProperty('notice');
      expect(text.startsWith(`**Outcome:** not_found\n\n${guidance}\n`)).toBe(true);
      const everything = [JSON.stringify(data), text, server.logged()].join('\n');
      expect(linesWith(everything, /101084323|999999999|0fedcba34|8123|z.ppelin.*works/i)).toEqual(
        [],
      );
    },
  );

  it('is asked for at OpenAIRE by a name or ROR ID, and never by a number', async () => {
    const server = await servers.start({ openaire: NOBODY });
    for (const organization of ['NL 8123.45.678.B01', '999999999']) {
      const { data } = await server.answer(getOrganization, { organization });
      expect(data.source).toEqual(['cordis_mirror']);
    }
    expect(server.requests()).toEqual([]);
    for (const organization of ['Zeppelin Works', ROR]) {
      const { data } = await server.answer(getOrganization, { organization });
      expect(data.source).toEqual(['cordis_mirror', 'openaire']);
    }
    const asked = server.requests().map((request) => new URL(request.slice(4)).searchParams);
    expect(asked.map((params) => params.get('legalName') ?? params.get('pid'))).toEqual([
      '"Zeppelin Works"',
      `"${ROR_URL}"`,
    ]);
  });

  it('can be one that only OpenAIRE knows, which it says when that is down', async () => {
    const server = await servers.start({ openaire: 'down' });
    const { data, text } = await server.answer(getOrganization, { organization: 'Zeppelin Works' });
    const guidance = `No participant in the local copy has this name. ${FIND_BY_WORD} ${NAMES_NOT_TRIED}`;
    expect(data).toMatchObject({ outcome: 'not_found', guidance, source: ['cordis_mirror'] });
    expect(text).toContain(guidance);
  });

  it('is not one that has the name of a participant published without one', async () => {
    const server = await servers.start({ openaire: NOBODY });
    for (const organization of ['Not available', 'N/A [IT]']) {
      const { data } = await server.answer(getOrganization, { organization });
      expect(data).toMatchObject({ outcome: 'not_found', candidates: [] });
    }
  });

  it('has to be named at all', async () => {
    const server = await servers.start();
    for (const input of [{}, { organization: '' }]) {
      const failure = await server.failure(getOrganization, input);
      expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
    }
  });
});

describe('a record without a PIC', () => {
  const station = (code: string, overrides: Record<string, unknown> = {}) =>
    organizationRecord({
      id: `openorgs____::0000000000000000000000000000000${code === 'NO' ? 'b' : 'c'}`,
      legalName: 'Field Station North',
      legalShortName: null,
      alternativeNames: [],
      country: { code },
      pids: [{ scheme: 'ROR', value: code === 'NO' ? ROR_URL : 'https://ror.org/0fedcba34' }],
      ...overrides,
    });

  it('says that later years are under another record, with identifiers from its country', async () => {
    const server = await servers.start({
      openaire: organizationsOver([station('SE'), station('NO')]),
    });
    const { data, text } = await server.answer(getOrganization, { organization: FSN });
    const notice = `${noPic()} FP2 and FP5 publish no participant amount on their 2 rows, so this total leaves all their money out. The identifiers are those of the institution with this name and country in OpenAIRE.`;
    expect(profileOf(data)).toMatchObject({
      select: FSN,
      pic: null,
      country: 'NO',
      city: 'Tromsø',
      activity_type: null,
      sme: null,
      project_count: 2,
      coordinated_count: 2,
      funding: unpublished(2),
      top_partners: [{ select: EXU, shared_projects: 2 }],
      identifiers: { status: 'ok', ror: [ROR_URL], isni: [], wikidata: [] },
    });
    expect(data.notice).toBe(notice);
    expect(text).toContain(`> ${notice}\n`);
    expect(text).toContain(
      `- EU contribution: not published (money_basis: not_published); CORDIS ecContribution not published; netEcContribution not published; 0 of 2 amounts published\n- PIC: none, so little after FP6 is in this record; pass it to other tools as \`${FSN}\`\n- Short name: not published; activity type: not published; SME: unknown\n`,
    );
    expect(unsaid(data, text)).toEqual([]);
  });

  it('has no identifiers when only another country has an institution of its name', async () => {
    const server = await servers.start({ openaire: organizationsOver([station('SE')]) });
    for (const organization of [FSN, 'Field Station North']) {
      const { data } = await server.answer(getOrganization, { organization });
      expect(profileOf(data)).toMatchObject({
        select: FSN,
        identifiers: { status: 'not_linked', ror: [] },
      });
      expect(data.notice).not.toContain('identifiers are those');
    }
  });

  it('leads to the main record that OpenAIRE files under its name', async () => {
    const early = { name: 'University of Epsilon', country: 'FI' };
    const main = { organisationID: '930000001', name: 'EPSILONIN YLIOPISTO', country: 'FI' };
    const server = await servers.start({
      records: {
        projects: {
          HORIZON: projects(['101', main], ['102', main], ['103', main]),
          FP5: projects(['E1', early]),
        },
      },
      openaire: organizationsOver([
        organizationRecord({
          legalName: 'University of Epsilon',
          alternativeNames: ['Epsilonin yliopisto'],
          country: { code: 'FI' },
          pids: [{ scheme: 'PIC', value: '930000001' }],
        }),
      ]),
    });
    const select = 'University of Epsilon [FI]';
    const { data } = await server.answer(getOrganization, { organization: select });
    expect(profileOf(data)).toMatchObject({
      select,
      project_count: 1,
      related_pics: [{ select: '930000001', project_count: 3 }],
      left_out: [],
    });
    expect(data.notice).toContain(noPic('related_pics'));
    const other = await server.answer(getOrganization, { organization: '930000001' });
    expect(profileOf(other.data)).toMatchObject({
      project_count: 3,
      related_pics: [],
      left_out: [{ select, project_count: 1 }],
    });
  });

  it('names the list that has others in it, or both', async () => {
    const early = { name: 'University of Theta', country: 'FI' };
    const main = { organisationID: '930000002', name: 'THEETAN YLIOPISTO', country: 'FI' };
    const records = {
      projects: {
        HORIZON: projects(['101', main]),
        FP5: projects(['E1', early], ['E2', { name: 'University of Theta', country: 'SE' }]),
        FP6: projects(['S1', { name: 'UNIVERSITY OF THETA' }]),
      },
    };
    const noticeWith = async (openaire: NonNullable<ServerSetup['openaire']>) => {
      const server = await servers.start({ records, openaire });
      const { data } = await server.answer(getOrganization, {
        organization: 'University of Theta [FI]',
      });
      return data.notice;
    };
    expect(await noticeWith(NOBODY)).toContain(noPic('left_out'));
    const known = organizationRecord({
      legalName: 'University of Theta',
      country: { code: 'FI' },
      pids: [{ scheme: 'PIC', value: '930000002' }],
    });
    expect(await noticeWith(organizationsOver([known]))).toContain(
      noPic('related_pics and left_out'),
    );
  });

  it('is not all there is to choose from, which is said when no other has a PIC', async () => {
    const server = await servers.start({
      records: {
        projects: {
          FP5: projects(
            ['E1', { name: 'Theta Works', country: 'FI' }],
            ['E2', { name: 'Theta Works', country: 'SE' }],
          ),
        },
      },
      openaire: NOBODY,
    });
    const { data, text } = await server.answer(getOrganization, { organization: 'Theta Works' });
    expect(data.candidates.map(({ pic }) => pic)).toEqual([null, null]);
    expect(data.guidance).toBe(`${CHOOSE} ${NONE_WITH_PIC} ${TOGETHER}`);
    expect(text).toContain(NONE_WITH_PIC);
  });

  it('and without a country is not looked for at OpenAIRE, and says so', async () => {
    const server = await servers.start({
      records: { projects: { FP5: projects(['E1', { name: 'ZETA HOLDING' }]) } },
    });
    const { data, text } = await server.answer(getOrganization, {
      organization: 'Zeta Holding [no country]',
    });
    expect(profileOf(data)).toMatchObject({
      select: 'ZETA HOLDING [no country]',
      country: null,
      identifiers: { status: 'not_asked', ror: [], isni: [], wikidata: [] },
    });
    expect(data.source).toEqual(['cordis_mirror']);
    expect(text).toContain('## ZETA HOLDING (no country)\n');
    expect(text).toContain('not_asked');
    expect(text).toContain('**Source:** cordis_mirror\n');
    expect(data.notice).not.toContain('OpenAIRE could not be read');
    expect(server.requests()).toEqual([]);
  });
});

describe('without OpenAIRE', () => {
  const quotaSpent = () =>
    errorAnswer(429, 'Too many requests', '/graph/v3/organizations', { 'retry-after': '90' });
  const CASES: [string, NonNullable<ServerSetup['openaire']>][] = [
    ['is down', 'down'],
    ['does not answer', noAnswer],
    ['has no quota left', quotaSpent],
  ];

  it.each(CASES)('that %s, a profile lacks only its links', async (_, openaire) => {
    const known = await (await servers.start({ openaire: KNOWN })).answer(getOrganization, {
      organization: EXU,
    });
    const server = await servers.start({ openaire });
    const { data, text } = await server.answer(getOrganization, { organization: EXU });
    const { identifiers, ...facts } = profileOf(data);
    expect(identifiers).toEqual({ status: 'unavailable', ror: [], isni: [], wikidata: [] });
    expect({ ...facts, identifiers: null }).toEqual({
      ...profileOf(known.data),
      identifiers: null,
    });
    expect(facts.project_count).toBe(11);
    expect(data.source).toEqual(['cordis_mirror']);
    expect(data.notice).toContain(OPENAIRE_DOWN);
    expect(text).toContain(OPENAIRE_DOWN);
    expect(text).toContain('- Identifiers from OpenAIRE (unavailable): could not be read\n');
  });

  it.each(CASES)(
    'that %s, a ROR ID leads to nobody, and the error to a name',
    async (_, openaire) => {
      const server = await servers.start({ openaire });
      const failure = await server.failure(getOrganization, { organization: ROR_URL });
      const hint = 'Name the organization by its legal name or PIC instead of the ROR ID.';
      expect(failure).toMatchObject({
        code: JsonRpcErrorCode.ServiceUnavailable,
        reason: 'openaire_unavailable',
        data: { retryable: true, ...(openaire === quotaSpent && { retryAfter: 90 }) },
        hint,
      });
      expect(failure.message).toContain('OpenAIRE could not be read');
      expect(failure.text).toContain(hint);
    },
  );
});

describe('while programmes are loading', () => {
  it('the profile covers the others, and says which are missing', async () => {
    const server = await servers.start({
      loaded: everyDatasetBut('projects:FP7', 'projects:FP5'),
      building: 'projects:FP7',
      openaire: KNOWN,
    });
    const { data, text } = await server.answer(getOrganization, { organization: 'EXU' });
    const { by_programme, funding, project_count } = profileOf(data);
    expect(project_count).toBe(9);
    expect(funding).toMatchObject({ gross_part_eur: 600_000, net_part_eur: 5_500_000.25 });
    expect(by_programme.map(({ programme }) => programme)).toEqual([
      'FP1',
      'FP2',
      'FP3',
      'FP4',
      'FP6',
      'H2020',
      'HORIZON',
    ]);
    const missing =
      'FP5 and FP7 are not loaded yet, and results and totals do not include them. The state of each is in euresearch_list_reference with topic coverage.';
    expect(data.notice?.startsWith(`${missing} `)).toBe(true);
    expect(text).toContain(missing);
    expect(Object.keys(data.mirror_as_of)).toHaveLength(7);
    expect(data.mirror_as_of).not.toHaveProperty('projects:FP7');
    await until(async () => (await stateOf(server.paths, 'projects:FP5'))?.state === 'queued');
  });

  it.each(['Zeppelin Works', '999999999', 'NL 8123.45.678.B01'])(
    'nobody is said to be unknown: %s',
    async (organization) => {
      const server = await servers.start({
        loaded: everyDatasetBut('projects:FP1'),
        openaire: NOBODY,
      });
      const failure = await server.failure(getOrganization, { organization });
      // The tool has no input for programmes, so naming those that are loaded is no way out.
      const hint =
        'Repeat this call in 30 seconds. Progress is in euresearch_list_reference with topic coverage.';
      expect(failure).toMatchObject({
        code: JsonRpcErrorCode.ServiceUnavailable,
        reason: 'mirror_building',
        data: { loading: ['projects:FP1'], retryable: true },
        hint,
      });
      expect(failure.data.loaded).toHaveLength(8);
      expect(failure.text).toContain(hint);
      expect(failure.text).not.toContain(organization);
    },
  );
});

it.each(['???', '??? [DE]'])(
  'rejects punctuation in a name %j before a read',
  async (organization) => {
    const server = await servers.start({ unusable: true });
    const failure = await server.failure(getOrganization, { organization });
    expect(failure.reason).toBe('empty_query');
    expect(failure.hint).toContain('organization');
    expect(failure.text).toContain(failure.hint);
    expect(server.requests()).toEqual([]);
  },
);

it.each<[string, ServerSetup, object]>([
  [
    'is being built',
    {},
    {
      code: JsonRpcErrorCode.ServiceUnavailable,
      reason: 'mirror_building',
      data: { loaded: [], retryable: true },
      hint: 'Repeat this call in 30 seconds. Progress is in euresearch_list_reference with topic coverage.',
    },
  ],
  [
    'could not be built',
    { failed: everyDatasetBut('calls', 'call_details') },
    {
      code: JsonRpcErrorCode.ServiceUnavailable,
      reason: 'mirror_failed',
      data: { cause: 'source_unreachable', retryable: true },
      hint: 'See euresearch_list_reference with topic coverage for the cause and the next attempt.',
    },
  ],
  [
    'cannot be kept',
    { unusable: true },
    {
      code: JsonRpcErrorCode.ConfigurationError,
      reason: 'mirror_unavailable',
      data: { retryable: false },
      hint: 'This server has no local copy, and only its operator can fix that. Use euresearch_get_projects with a grant number, euresearch_get_calls with a topic code, or euresearch_search_outputs.',
    },
  ],
])('fails when the local copy %s', async (_, setup, expected) => {
  const server = await servers.start({ loaded: [], ...setup });
  const failure = await server.failure(getOrganization, { organization: EXU });
  expect(failure).toMatchObject(expected);
  expect(failure.text).toContain(failure.hint);
  expect(failure.text).not.toContain(server.paths.root);
  expect(server.requests()).toEqual([]);
});

it('takes a name of more words than a search does, and refuses one whose words are too long', async () => {
  const server = await servers.start({ openaire: NOBODY });
  const words = (count: number, length: number) =>
    Array.from({ length: count }, (_, index) => `w${index}`.padEnd(length, 'x')).join(' ');
  const { data } = await server.answer(getOrganization, { organization: words(40, 5) });
  expect(data.outcome).toBe('not_found');
  // Under 500 characters as typed, and over 500 with every ß as ss.
  const written = Array.from({ length: 33 }, () => 'ß'.repeat(14)).join(' ');
  const failure = await server.failure(getOrganization, { organization: written });
  const hint = 'Send the name alone, 500 characters at most, or the PIC.';
  expect(failure).toMatchObject({
    code: JsonRpcErrorCode.ValidationError,
    reason: 'query_too_long',
    data: { retryable: false },
    hint,
  });
  expect(failure.text).toContain(hint);
});

describe('a copy that is replaced during a call', () => {
  /** A server whose data is replaced just before each of the first reads of one kind. */
  async function replacing(op: string, times: number): Promise<ToolServer> {
    let left = times;
    const server: ToolServer = await servers.start({
      openaire: KNOWN,
      beforeRead: async (read) => {
        if (read !== op || left === 0) return;
        left -= 1;
        await server.replaceCopy('cordis');
      },
    });
    return server;
  }

  it.each(['cordis.lookupOrganizations', 'cordis.organizationProfile'])(
    'once is read again from the start: %s',
    async (op) => {
      const input = { organization: 'EXU' };
      const expected = await (await replacing(op, 0)).answer(getOrganization, input);
      const answer = await (await replacing(op, 1)).answer(getOrganization, input);
      expect(profileOf(answer.data).project_count).toBe(11);
      expect(answer).toEqual(expected);
    },
  );

  it('twice fails, and works later', async () => {
    const server = await replacing('cordis.organizationProfile', 2);
    const failure = await server.failure(getOrganization, { organization: EXU });
    expect(failure).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      reason: 'mirror_building',
      message: 'The local copy was replaced while this call read it.',
      data: { retryable: true },
      hint: 'Repeat this call in 30 seconds. Progress is in euresearch_list_reference with topic coverage.',
    });
    const { data } = await server.answer(getOrganization, { organization: EXU });
    expect(profileOf(data).project_count).toBe(11);
  });
});

describe('a caller who cancels', () => {
  const cancelled = { code: JsonRpcErrorCode.RequestCancelled };

  it('stops the reading of the local copy', async () => {
    const stop = new AbortController();
    const server = await servers.start({
      openaire: KNOWN,
      beforeRead: (op) => {
        if (op === 'cordis.organizationProfile') stop.abort(new Error('No longer needed.'));
      },
    });
    const { signal } = stop;
    const failure = await server.failure(getOrganization, { organization: EXU }, { signal });
    expect(failure).toMatchObject(cancelled);
    expect(failure.message).toContain('No longer needed.');
  });

  it.each([EXU, 'Zeppelin Works', ROR])(
    'does not wait for OpenAIRE, and gets no answer without it: %s',
    async (organization) => {
      const stop = new AbortController();
      const server = await servers.start({
        openaire: (request) => {
          const answer = noAnswer(request);
          stop.abort(new Error('No longer needed.'));
          return answer;
        },
      });
      const { signal } = stop;
      const failure = await server.failure(getOrganization, { organization }, { signal });
      expect(failure).toMatchObject(cancelled);
      expect(server.requests()).toHaveLength(1);
    },
  );
});

describe('what is private', () => {
  const DIGITS = /0?999[.\s]?999[.\s]?999/;

  it('a VAT number, typed or published, is in no answer, request, or log', async () => {
    const server = await servers.start({ openaire: KNOWN });
    for (const organization of ['BE 0999.999.999', 'BE0999999999', EXU]) {
      const { data, text } = await server.answer(getOrganization, { organization });
      expect(profileOf(data).name).toBe('EXAMPLE UNIVERSITY');
      expect(JSON.stringify(data) + text).not.toMatch(DIGITS);
      for (const cell of Object.values(PRIVATE_CELLS)) {
        expect(JSON.stringify(data) + text).not.toContain(cell);
      }
    }
    expect(linesWith(server.logged(), DIGITS)).toEqual([]);
    expect(decodeURIComponent(server.requests().join('\n'))).not.toMatch(DIGITS);
  });

  it('a VAT number is in no error either', async () => {
    const server = await servers.start({ loaded: [], openaire: 'down' });
    const failure = await server.failure(getOrganization, { organization: 'BE 0999.999.999' });
    expect(failure.reason).toBe('mirror_building');
    expect([JSON.stringify(failure.data), failure.message, failure.text].join('\n')).not.toMatch(
      DIGITS,
    );
    expect(linesWith(server.logged(), DIGITS)).toEqual([]);
  });

  it('the log says how it went, and not who was asked for', async () => {
    const server = await servers.start({ openaire: KNOWN });
    await server.answer(getOrganization, { organization: 'Example University' });
    await server.answer(getOrganization, { organization: 'Zeppelin Works' });
    const logged = server.logged();
    expect(logged).toContain(
      'msg=Looked up an organization.\ndata=outcome=found\nprojects=11\nidentifiers=ok\n',
    );
    expect(logged).toContain('msg=Looked up an organization.\ndata=outcome=not_found\n');
    expect(linesWith(logged, /example university|zeppelin|900000001/i)).toEqual([]);
  });
});

describe('names and titles that look like Markdown', () => {
  const NAME = '# A | B <b>LTD</b> `x` *y* [z](https://example.org)';
  const PARTNER = '- P ``tick`` | **q** <script>';
  const hostile: SourceParticipant = {
    organisationID: '940000001',
    name: NAME,
    shortName: '*AB* | <i>',
    country: 'BE',
    city: 'X|Y [c](d)',
    organizationURL: 'https://example.org/a?b=<c>&d=(e)',
    netEcContribution: '1000',
  };
  const records = {
    projects: {
      HORIZON: [
        {
          id: '101',
          acronym: '*ACR* | `x`',
          title: '> Title | <img src=x> [a](https://example.org)',
          ecMaxContribution: '1000',
          participants: [hostile, { name: PARTNER, country: 'DE' }],
        },
      ],
      FP5: projects(['E1', { name: NAME }]),
    },
  };
  const headings = (text: string) => text.split('\n').filter((line) => /^#{1,6} /.test(line));

  it('are text in the profile, in its tables, and beside it', async () => {
    const server = await servers.start({ records, openaire: NOBODY });
    const { data, text } = await server.answer(getOrganization, { organization: '940000001' });
    expect(profileOf(data)).toMatchObject({
      name: NAME,
      short_name: '*AB* | <i>',
      city: 'X|Y [c](d)',
      website: 'https://example.org/a?b=<c>&d=(e)',
      left_out: [{ select: `${NAME} [no country]`, name: NAME }],
      latest_projects: [{ title: '> Title | <img src=x> [a](https://example.org)' }],
      top_partners: [{ select: `${PARTNER} [DE]`, name: PARTNER }],
    });
    expect(unsaid(data, text)).toEqual([]);

    const [title = '', ...sections] = headings(text);
    expect(shownText(title.slice(3))).toBe(`${NAME} (BE)`);
    expect(sections).toEqual([
      '### By programme',
      '### By role',
      '### Not counted: records with a name in common, related or not',
      '### Latest projects',
      '### Most frequent partners',
    ]);
    for (const heading of ['By programme', 'By role', 'Latest projects']) {
      const rows = section(text, heading)
        .split('\n')
        .filter((line) => line.startsWith('|'));
      const widths = rows.map((row) => row.split(/(?<!\\)\|/).length);
      expect(rows).toHaveLength(3);
      expect(new Set(widths).size).toBe(1);
    }
    const [, , project = ''] = section(text, 'Latest projects').split('\n');
    const cells = project.split(/(?<!\\)\|/).map((cell) => shownText(cell.trim()));
    expect([cells[2], cells.at(-2)]).toEqual([
      '*ACR* | `x`',
      '> Title | <img src=x> [a](https://example.org)',
    ]);
    expect(section(text, 'Most frequent partners')).toBe(
      `- \`\`\`${PARTNER} [DE]\`\`\`: no PIC, 1 shared project`,
    );
    const [, facts = ''] = /^- (Short name: .+)$/m.exec(text) ?? [];
    expect(shownText(facts)).toBe(
      'Short name: *AB* | <i>; activity type: not published; SME: unknown',
    );
  });

  it('are text in countries too', async () => {
    const lab = { name: 'EXAMPLE LAB', activityType: '*PRC*' };
    const server = await servers.start({
      records: {
        projects: {
          HORIZON: [
            {
              id: '101',
              participants: [{ ...lab, country: '[B](x)', organisationID: '940000001' }],
            },
            { id: '102', participants: [{ ...lab, country: '`C`' }] },
          ],
        },
      },
      openaire: NOBODY,
    });
    const candidates = await server.answer(getOrganization, { organization: 'EXAMPLE LAB' });
    const [, first = ''] = /^- `940000001`: (.+)$/m.exec(candidates.text) ?? [];
    expect(shownText(first)).toBe('EXAMPLE LAB ([B](x)), PIC 940000001, 1 project');
    const profile = await server.answer(getOrganization, { organization: '940000001' });
    const [, heading = ''] = /^## (.+)$/m.exec(profile.text) ?? [];
    expect(shownText(heading)).toBe('EXAMPLE LAB ([B](x))');
  });

  it('are text in the candidates, whose select values still work', async () => {
    const server = await servers.start({ records, openaire: NOBODY });
    const { data, text } = await server.answer(getOrganization, { organization: NAME });
    expect(data.candidates.map(({ select }) => select)).toEqual([
      '940000001',
      `${NAME} [no country]`,
    ]);
    expect(headings(text)).toEqual([]);
    const [, first = ''] = /^- `940000001`: (.+)$/m.exec(text) ?? [];
    expect(shownText(first)).toBe(`${NAME} (BE), PIC 940000001, 1 project`);
    for (const { select } of data.candidates) {
      const again = await server.answer(getOrganization, { organization: select });
      expect(profileOf(again.data).select).toBe(select);
    }
  });
});
