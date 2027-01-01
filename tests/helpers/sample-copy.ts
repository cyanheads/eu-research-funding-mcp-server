/**
 * @fileoverview A small local copy with every dataset in it, for tests of everything that reads one.
 * The real loaders fill it from archives, a call list, and topic files in the form of the sources.
 * Everything in it is invented.
 *
 * ## Projects
 *
 * Amounts are euros. A share is what counts as the participant's own: gross in FP6 and FP7, net from
 * H2020 on, and unknown (`–`) where none is published. The first participant is the coordinator.
 *
 * | Programme | Project | Grant | Participants and their shares |
 * |:--|:--|--:|:--|
 * | FP1 | `1001` | – | EXU |
 * | FP2 | `2001` | – | FSN, EXU |
 * | FP2 | `2002` | – | EXU |
 * | FP3 | `R3001` | – | EXU |
 * | FP4 | `ZZ4*0001` | – | EXU, and two participants without a name |
 * | FP5 | `ZZK5-CT-2001-00001` | 500,000 | FSN –, EXU – |
 * | FP6 | `6001` | 1,000,000 | EXU 600,000, SAM 400,000 |
 * | FP6 | `6002` | 2,000,000 | EXU –, left blank |
 * | FP6 | `6003` | 300,000 | SAM –, published as 0 like every share of the project |
 * | FP7 | `700001` | 3,000,000 | EXU 2,000,000, SAM 1,000,000, INV –, who left and is listed last |
 * | FP7 | `700002` | 500,000 | SAM 500,000, with a net value of 500,000 too |
 * | H2020 | `800001` | 4,000,000 | EXU 2,500,000 (gross 3,000,000), SAM 1,000,000, INV 500,000 as a linked third party (gross 0), ESS 0 as a partner |
 * | H2020 | `800002` | 100,000 | INV 100,000. Terminated before it started |
 * | HORIZON | `101000001` | 5,000,000.50 | EXU 3,000,000.25, ESS 2,000,000.25 |
 * | HORIZON | `101000002` | 1,500,000 | INV 1,500,000 |
 *
 * That makes 15 projects, 26 participations, and grants of 17,900,000.50 in all.
 *
 * ## Organizations
 *
 * | | Name | PIC | Country | Type | Projects | Gross shares | Net shares |
 * |:--|:--|:--|:--|:--|--:|--:|--:|
 * | EXU | EXAMPLE UNIVERSITY, short EXU | 900000001 | BE | HES | 11 | 2,600,000 | 5,500,000.25 |
 * | SAM | SAMPLE INSTITUTE, short SAM | 900000002 | DE | REC | 5 | 1,900,000 | 1,000,000 |
 * | INV | INVENTED MOTORS LTD | 900000003 | UK | PRC, an SME | 4 | – | 2,100,000 |
 * | ESS | Université d'Essai | 900000004 | FR | HES | 2 | – | 2,000,000.25 |
 * | FSN | FIELD STATION NORTH | none | NO | – | 2 | – | – |
 *
 * FP1 to FP6 publish no PIC, so EXU and SAM are two records each: `Example University` with 8 projects
 * and `Sample Institute` with 2, both joined to the record with the PIC, which has 3. With the two
 * participants without a name that makes nine rows in `org`.
 *
 * ## What the projects are about
 *
 * | Project | Acronym and title | Topic | Main part | Field of science | Start | Status |
 * |:--|:--|:--|:--|:--|:--|:--|
 * | `2001` | Soil maps | `1.1` Soil science | `FP2-LAND` | | 1988 | |
 * | `2002` | Fish counts | `1.1` Marine stocks | `FP2-LAND` | | 1989 | |
 * | `6001` | HYBUS, Hydrogen buses | `SUSTDEV-1` | `FP6-SUSTDEV` | | 2004 | |
 * | `700001` | HYFERRY, Hydrogen ferries | `ENERGY.2` and `ENERGY.1` | `FP7-ENERGY` | electrochemistry | 2010 | `CLOSED` |
 * | `800001` | RECELL, Battery recycling | `H2020-INV-2019-1` | `H2020-EU.3.3.`, with `H2020-EU.3.3.1.` below it and `H2020-EU.2.1.` as a cross-listing | electrochemistry, recycling | 2020 | `CLOSED` |
 * | `800002` | NOSTART, Quiet engines | | `H2020-EU.3.4.` | | 2020 | `TERMINATED` |
 * | `101000001` | SEACELL, Solid batteries for ships | `HORIZON-INV-2021-01-01` | `HORIZON.2.5` | electrochemistry | 2022 | `SIGNED` |
 * | `101000002` | WINDEYE, Sensors for turbines; its objective mentions batteries | `HORIZON-INV-2022-01-02` | `HORIZON.2.5.1` | | 2023 | `SIGNED` |
 *
 * The others have a title of the form `Early project 1001` and nothing else. The policy priorities of
 * `101000001` are climate 100, digital agenda 40, and AI 0, and `101000002` has climate 40.
 *
 * ## Documents
 *
 * - Deliverables: `800001` has "Plan for collecting batteries" and one without a description,
 *   `101000001` has "Fire tests of solid cells" without a link.
 * - Reports: one each for `6001`, `700001`, `800001`, and `101000001`. The first two have a summary
 *   only. The last covers 2022-09-01 to 2023-08-31, and only its final results mention `insurance`.
 *
 * ## Calls
 *
 * They are loaded on {@link SAMPLE_DAY}. Budgets, grant sizes, and descriptions come from the details.
 *
 * | Topic | Status | Deadlines | Stages | Type | Budget | Grants | Grant size |
 * |:--|:--|:--|:--|:--|--:|--:|--:|
 * | `HORIZON-INV-2026-01-01` | open | 2026-09-15 | single | RIA | 10,000,000 | 4 | 2,000,000 to 3,000,000 |
 * | `HORIZON-INV-2026-01-02` | open | 2026-03-10, 2026-11-10 | two | IA | 20,000,000, shared with `-03` | 5 | 4,000,000 |
 * | `HORIZON-INV-2026-01-03` | upcoming, opens 2026-10-01 | 2027-02-02 | single | CSA | 20,000,000, shared with `-02` | 1 | 1,000,000 |
 * | `ERASMUS-INV-2026-TEAM` | open | 2026-07-01 | – | ERASMUS-LS | – | – | – |
 * | `HORIZON-INV-2021-01-01` | closed | 2021-10-19 | – | RIA | – | – | – |
 * | `H2020-INV-2019-1` | closed | 2019-02-01, 2020-02-01 | two | RIA | – | – | – |
 *
 * The portal has no file for the Erasmus topic, so its detail is missing. `-01` is about batteries,
 * `-02` about hydrogen, and `-03` about training. `HORIZON-INV-2021-01-01` has one update, of
 * 2022-03-01.
 * @module tests/helpers/sample-copy
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openSqliteHandle, type SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { createFetchMock } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll } from 'vitest';
import { loadCallDetails } from '@/services/calls/load-call-details.js';
import { loadCalls } from '@/services/calls/load-calls.js';
import { createPortalClient } from '@/services/calls/portal-client.js';
import { loadDeliverables } from '@/services/cordis/load-deliverables.js';
import { loadProjects } from '@/services/cordis/load-projects.js';
import { loadReports } from '@/services/cordis/load-reports.js';
import { relayingLog } from '@/services/mirror/build-job.js';
import { type MirrorPaths, mirrorPaths } from '@/services/mirror/paths.js';
import { DATASETS, findDataset } from '@/services/mirror/programmes.js';
import { CALLS_DDL, CORDIS_DDL, fileRevision } from '@/services/mirror/schema.js';
import type {
  DatasetId,
  LoadResult,
  ProgrammeCode,
  SourceVersion,
} from '@/services/mirror/types.js';
import {
  at,
  budgetAction,
  callList,
  coded,
  listedGrant,
  notice,
  topicFile,
} from '../fixtures/portal.js';
import {
  deliverableBundle,
  projectBundle,
  reportBundle,
  type SourceDeliverable,
  type SourceParticipant,
  type SourceProject,
  type SourceReport,
} from './cordis-bundle.js';
import { type PortalTopic, portalRoutes } from './fake-portal.js';
import { type ArchiveFiles, zipOf } from './zip-file.js';

/** The day in Brussels that the copy was loaded on. Its open calls are open on that day. */
export const SAMPLE_DAY = '2026-06-15';

/** `loaded_at` of every dataset, and the time the call details were fetched. */
export const SAMPLE_LOADED_AT = `${SAMPLE_DAY}T06:00:00.000Z`;

// --- Participants ---

/** What a record from FP7 on says about an organization, with an amount and the rest as given. */
type Amounts = Pick<SourceParticipant, 'ecContribution' | 'netEcContribution' | 'totalCost'>;
type Overrides = SourceParticipant & Amounts;

const EXU = (overrides: Overrides): SourceParticipant => ({
  organisationID: '900000001',
  name: 'EXAMPLE UNIVERSITY',
  shortName: 'EXU',
  country: 'BE',
  city: 'Antwerpen',
  nutsCode: 'BE211',
  activityType: 'HES',
  SME: 'false',
  vatNumber: 'BE 0999.999.999',
  organizationURL: 'https://www.example.org',
  contentUpdateDate: '2026-03-27 15:10:23',
  endOfParticipation: 'false',
  ...overrides,
});
const SAM = (overrides: Overrides): SourceParticipant => ({
  organisationID: '900000002',
  name: 'SAMPLE INSTITUTE',
  shortName: 'SAM',
  country: 'DE',
  city: 'München',
  nutsCode: 'DE212',
  activityType: 'REC',
  SME: 'false',
  contentUpdateDate: '2025-01-01 00:00:00',
  endOfParticipation: 'false',
  ...overrides,
});
const INV = (overrides: Overrides): SourceParticipant => ({
  organisationID: '900000003',
  name: 'INVENTED MOTORS LTD',
  country: 'UK',
  city: 'Leeds',
  nutsCode: 'UKE42',
  activityType: 'PRC',
  SME: 'true',
  contentUpdateDate: '2025-01-01 00:00:00',
  endOfParticipation: 'false',
  ...overrides,
});
const ESS = (overrides: Overrides): SourceParticipant => ({
  organisationID: '900000004',
  name: "Université d'Essai",
  country: 'FR',
  city: 'Orléans',
  nutsCode: 'FRB04',
  activityType: 'HES',
  SME: 'false',
  contentUpdateDate: '2025-01-01 00:00:00',
  endOfParticipation: 'false',
  ...overrides,
});

/** The records of FP1 to FP6, which hold little more than a name and a place. */
const EARLY_EXU = { name: 'Example University', country: 'BE', city: 'ANTWERPEN' };
const EARLY_SAM = { name: 'Sample Institute', country: 'DE', city: 'München' };
const FSN = { name: 'FIELD STATION NORTH', country: 'NO', city: 'Tromsø' };

const both = (amount: string) => ({ ecContribution: amount, netEcContribution: amount });

// --- Projects ---

const ELECTROCHEMISTRY = [
  '/23/53/373',
  'natural sciences/chemical sciences/electrochemistry',
] as const;
const RECYCLING = [
  '/25/67/429',
  'engineering and technology/environmental engineering/recycling',
] as const;

function early(id: string, part: string, ...participants: SourceParticipant[]): SourceProject {
  return { id, title: `Early project ${id}`, parts: [[part, 'Early research']], participants };
}

const PROJECTS: Record<ProgrammeCode, SourceProject[]> = {
  FP1: [early('1001', 'FP1-ENERGY 3C', EARLY_EXU)],
  FP2: [
    {
      ...early('2001', 'FP2-LAND', FSN, EARLY_EXU),
      title: 'Soil maps',
      startDate: '1988-01-01',
      topics: [['1.1', 'Soil science']],
    },
    {
      ...early('2002', 'FP2-LAND', EARLY_EXU),
      title: 'Fish counts',
      startDate: '1989-01-01',
      topics: [['1.1', 'Marine stocks']],
    },
  ],
  FP3: [early('R3001', 'FP3-RACE 2', EARLY_EXU)],
  FP4: [
    early(
      'ZZ4*0001',
      'FP4-TMR',
      EARLY_EXU,
      { name: 'Not available', country: 'IT' },
      { name: 'N/A', country: 'IT' },
    ),
  ],
  FP5: [
    {
      ...early('ZZK5-CT-2001-00001', 'FP5-EESD', FSN, EARLY_EXU),
      startDate: '2001-03-01',
      ecMaxContribution: '500000',
      totalCost: '800000',
    },
  ],
  FP6: [
    {
      id: '6001',
      acronym: 'HYBUS',
      title: 'Hydrogen buses',
      objective: 'We run hydrogen buses in two cities.',
      startDate: '2004-01-01',
      endDate: '2006-12-31',
      ecMaxContribution: '1000000',
      topics: [['SUSTDEV-1', 'Clean transport']],
      parts: [['FP6-SUSTDEV', 'Sustainable development']],
      participants: [
        { ...EARLY_EXU, ecContribution: '600000' },
        { ...EARLY_SAM, ecContribution: '400000' },
      ],
    },
    { ...early('6002', 'FP6-MOBILITY', EARLY_EXU), ecMaxContribution: '2000000' },
    {
      ...early('6003', 'FP6-MOBILITY', { ...EARLY_SAM, ecContribution: '0' }),
      ecMaxContribution: '300000',
    },
  ],
  FP7: [
    {
      id: '700001',
      acronym: 'HYFERRY',
      status: 'CLOSED',
      title: 'Hydrogen ferries',
      objective: 'We build a ferry with fuel cells.',
      startDate: '2010-01-01',
      endDate: '2013-12-31',
      ecMaxContribution: '3000000',
      totalCost: '4500000',
      fundingScheme: 'CP',
      subCall: 'FP7-ENERGY-2009-1',
      grantDoi: '10.3030/700001',
      topics: [
        ['ENERGY.2', 'Fuel cells'],
        ['ENERGY.1', 'Hydrogen storage'],
      ],
      parts: [['FP7-ENERGY', 'Energy']],
      fields: [ELECTROCHEMISTRY],
      participants: [
        EXU({ ecContribution: '2000000', totalCost: '3000000' }),
        SAM({ ecContribution: '1000000', totalCost: '1500000' }),
        INV({ order: '0', endOfParticipation: 'true' }),
      ],
    },
    {
      id: '700002',
      title: 'Wing panels',
      status: 'CLOSED',
      startDate: '2011-01-01',
      endDate: '2012-12-31',
      ecMaxContribution: '500000',
      fundingScheme: 'JTI-CS',
      parts: [['FP7-JTI', 'Joint technology initiatives']],
      participants: [SAM(both('500000'))],
    },
  ],
  H2020: [
    {
      id: '800001',
      acronym: 'RECELL',
      status: 'CLOSED',
      title: 'Battery recycling',
      objective: 'We take used cells apart and sell the "black mass".',
      keywords: 'lithium, circular economy',
      startDate: '2020-01-01',
      endDate: '2023-12-31',
      ecSignatureDate: '2019-12-10',
      ecMaxContribution: '4000000',
      totalCost: '4600000',
      fundingScheme: 'RIA',
      masterCall: 'H2020-INV-2019',
      subCall: 'H2020-INV-2019',
      grantDoi: '10.3030/800001',
      topics: [['H2020-INV-2019-1', 'Invented recycling']],
      parts: [
        ['H2020-EU.3.3.', 'Secure, clean and efficient energy', true],
        ['H2020-EU.3.3.1.', 'Reducing energy consumption'],
        ['H2020-EU.2.1.', 'Leadership in industrial technologies'],
      ],
      fields: [ELECTROCHEMISTRY, RECYCLING],
      participants: [
        EXU({ ecContribution: '3000000', netEcContribution: '2500000', totalCost: '2500000' }),
        SAM({ ...both('1000000'), totalCost: '1000000' }),
        INV({ role: 'thirdParty', ecContribution: '0', netEcContribution: '500000' }),
        ESS({ role: 'partner', ...both('0') }),
      ],
    },
    {
      id: '800002',
      acronym: 'NOSTART',
      status: 'TERMINATED',
      title: 'Quiet engines',
      startDate: '2020-02-01',
      endDate: '2022-01-31',
      terminationDate: '2020-01-15',
      ecSignatureDate: '2019-11-20',
      ecMaxContribution: '100000',
      fundingScheme: 'SME-1',
      parts: [['H2020-EU.3.4.', 'Smart, green and integrated transport', true]],
      participants: [INV(both('100000'))],
    },
  ],
  HORIZON: [
    {
      id: '101000001',
      acronym: 'SEACELL',
      status: 'SIGNED',
      title: 'Solid batteries for ships',
      objective: 'We test solid batteries on a ship.<br/>R&amp;D takes three years.',
      keywords: 'energy storage, maritime',
      startDate: '2022-09-01',
      endDate: '2025-08-31',
      ecSignatureDate: '2022-05-12',
      ecMaxContribution: '5000000,5',
      totalCost: '6000000',
      fundingScheme: 'HORIZON-RIA',
      masterCall: 'HORIZON-INV-2021-01',
      subCall: 'HORIZON-INV-2021-01',
      grantDoi: '10.3030/101000001',
      topics: [['HORIZON-INV-2021-01-01', 'Invented cells']],
      parts: [['HORIZON.2.5', 'Climate, Energy and Mobility', true]],
      fields: [ELECTROCHEMISTRY],
      priorities: { climate: '100', digitalAgenda: '40', ai: '0' },
      participants: [EXU(both('3000000.25')), ESS(both('2000000.25'))],
    },
    {
      id: '101000002',
      acronym: 'WINDEYE',
      status: 'SIGNED',
      title: 'Sensors for turbines',
      objective: 'We watch the blades of wind turbines. The sensors run on batteries.',
      startDate: '2023-03-01',
      endDate: '2026-02-28',
      ecSignatureDate: '2022-12-15',
      ecMaxContribution: '1500000',
      totalCost: '1500000',
      fundingScheme: 'HORIZON-EIC',
      masterCall: 'HORIZON-INV-2022-01',
      grantDoi: '10.3030/101000002',
      topics: [['HORIZON-INV-2022-01-02', 'Invented sensors']],
      parts: [['HORIZON.2.5.1', 'Climate science and solutions', true]],
      priorities: { climate: '40' },
      participants: [INV({ ...both('1500000'), totalCost: '1500000' })],
    },
  ],
};

// --- Documents ---

const DELIVERABLES: Partial<Record<ProgrammeCode, SourceDeliverable[]>> = {
  HORIZON: [
    {
      projectID: '101000001',
      deliverableType: 'Documents, reports',
      description: 'Fire tests of solid cells',
    },
  ],
  H2020: [
    {
      projectID: '800001',
      deliverableType: 'Documents, reports',
      description: 'Plan for collecting batteries',
      url: 'https://example.org/download?documentIds=1',
    },
    {
      projectID: '800001',
      deliverableType: 'Other',
      description: '-',
      url: 'https://example.org/download?documentIds=2',
    },
  ],
};

const REPORTS: Partial<Record<ProgrammeCode, SourceReport[]>> = {
  HORIZON: [
    {
      projectId: '101000001',
      title: 'Periodic Reporting for period 1 - SEACELL (Solid batteries for ships)',
      summary: 'Ships need safe cells.',
      workPerformed: 'We built three test cells.',
      finalResults: 'Cells that do not burn make insurance cheaper.',
      periodFrom: '2022-09-01',
      periodTo: '2023-08-31',
    },
  ],
  H2020: [
    {
      projectId: '800001',
      title: 'Periodic Reporting for period 2 - RECELL (Battery recycling)',
      summary: 'Most lithium is lost today.',
      workPerformed: 'We ran a pilot plant.',
      finalResults: 'The plant recovers 90% of the lithium.',
      periodFrom: '2022-01-01',
      periodTo: '2023-12-31',
    },
  ],
  FP7: [
    {
      projectId: '700001',
      title: 'Final Report Summary - HYFERRY (Hydrogen ferries)',
      summary: 'The ferry sailed for a year.',
    },
  ],
  FP6: [
    {
      projectId: '6001',
      title: 'Final Report Summary - HYBUS (Hydrogen buses)',
      summary: 'The buses ran in two cities.',
    },
  ],
};

// --- Calls ---

const [RIA, IA, CSA] = [
  coded('HORIZON-RIA', 'HORIZON Research and Innovation Actions'),
  coded('HORIZON-IA', 'HORIZON Innovation Actions'),
  coded('HORIZON-CSA', 'HORIZON Coordination and Support Actions'),
];

const CALLS = [
  listedGrant({ title: 'Invented batteries for grids', tags: ['Batteries'], topicActions: [RIA] }),
  listedGrant({
    identifier: 'HORIZON-INV-2026-01-02',
    title: 'Invented hydrogen engines',
    deadlineDatesLong: [at('2026-03-10'), at('2026-11-10')],
    topicActions: [IA],
    topicMGAs: [coded('HORIZON-AG-LS', 'HORIZON Lump Sum Grant')],
    tags: ['Hydrogen'],
    keywords: [],
  }),
  listedGrant({
    identifier: 'HORIZON-INV-2026-01-03',
    title: 'Invented training for engineers',
    status: coded('Forthcoming'),
    plannedOpeningDateLong: at('2026-10-01'),
    deadlineDatesLong: [at('2027-02-02')],
    topicActions: [CSA],
    tags: [],
    keywords: [],
  }),
  listedGrant({
    identifier: 'ERASMUS-INV-2026-TEAM',
    title: 'Invented school teams',
    callIdentifier: 'ERASMUS-INV-2026',
    callTitle: 'Invented schools',
    frameworkProgramme: coded('ERASMUS2027', 'Erasmus+ (ERASMUS+)'),
    programmeDivision: [],
    deadlineDatesLong: [at('2026-07-01')],
    topicActions: [coded('ERASMUS-LS', 'ERASMUS Lump Sum Grants')],
    topicMGAs: [coded('ERASMUS-AG-LS', 'ERASMUS Lump Sum Grant')],
    tags: [],
    keywords: [],
  }),
  listedGrant({
    identifier: 'HORIZON-INV-2021-01-01',
    title: 'Invented cells',
    callIdentifier: 'HORIZON-INV-2021-01',
    status: coded('Closed'),
    plannedOpeningDateLong: at('2021-06-24'),
    deadlineDatesLong: [at('2021-10-19')],
    topicActions: [RIA],
    latestInfos: [notice('2022-03-01T10:00:00.000', '<p>One proposal was selected.</p>')],
  }),
  ...(['2018-10-01', '2019-10-01'] as const).map((opens, index) =>
    listedGrant({
      identifier: 'H2020-INV-2019-1',
      title: 'Invented recycling',
      callIdentifier: 'H2020-INV-2019',
      callTitle: 'Invented circular economy',
      frameworkProgramme: coded('H2020', 'Horizon 2020 Framework Programme'),
      status: coded('Closed'),
      plannedOpeningDateLong: at(opens),
      deadlineDatesLong: [at(index === 0 ? '2019-02-01' : '2020-02-01')],
      deadlineModel: coded('two-stage'),
      topicActions: [coded('RIA', 'Research and Innovation action')],
      topicMGAs: [coded('MGA-H2020', 'General MGA')],
      tags: [],
    }),
  ),
];

/** The one amount that two topics share. Each of their actions repeats it. */
const SHARED_BUDGET = [
  budgetAction('HORIZON-INV-2026-01-02 - HORIZON-IA HORIZON Innovation Actions', {
    deadlineModel: 'two-stage',
    budgetYearMap: { 2026: '20000000' },
    expectedGrants: 5,
    minContribution: 4_000_000,
    maxContribution: 4_000_000,
  }),
  budgetAction('HORIZON-INV-2026-01-03 - HORIZON-CSA HORIZON Coordination and Support Actions', {
    budgetYearMap: { 2026: '20000000' },
    expectedGrants: 1,
    minContribution: 1_000_000,
    maxContribution: 1_000_000,
  }),
];

const CALL_BUDGET = {
  1: [budgetAction('HORIZON-INV-2026-01-01 - HORIZON-RIA HORIZON Research and Innovation Actions')],
  2: SHARED_BUDGET,
};

const detail = (identifier: string, description: string): PortalTopic => ({
  etag: `"${identifier}"`,
  file: topicFile({ identifier, budget: CALL_BUDGET, description }),
});

const TOPIC_FILES: Record<string, PortalTopic> = {
  'HORIZON-INV-2026-01-01': detail(
    'HORIZON-INV-2026-01-01',
    '<p><strong>Expected outcome:</strong> batteries that last for thirty years.</p>',
  ),
  'HORIZON-INV-2026-01-02': detail(
    'HORIZON-INV-2026-01-02',
    '<p><strong>Scope:</strong> engines that burn hydrogen.</p>',
  ),
  'HORIZON-INV-2026-01-03': detail(
    'HORIZON-INV-2026-01-03',
    '<p><strong>Scope:</strong> courses for engineers.</p>',
  ),
  'ERASMUS-INV-2026-TEAM': { file: null },
};

// --- Loading ---

const NO_VERSION: SourceVersion = { etag: null, last_modified: null };
const CORDIS_VERSION: SourceVersion = {
  ...NO_VERSION,
  last_modified: 'Thu, 04 Jun 2026 09:00:00 GMT',
};

/** Records a dataset as the build job does, at a fixed time. */
export function recordLoaded(
  db: SqliteHandle,
  dataset: DatasetId,
  { rows }: LoadResult,
  { etag, last_modified }: SourceVersion,
): void {
  db.prepare(
    `INSERT INTO loaded (dataset, source_last_modified, source_etag, loaded_at, rows, revision)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(dataset, last_modified, etag, SAMPLE_LOADED_AT, rows, fileRevision(db) + 1);
}

type IsWanted = (dataset: DatasetId) => boolean;

async function fillCalls(db: SqliteHandle, directory: string, isWanted: IsWanted): Promise<void> {
  db.exec(CALLS_DDL);
  if (isWanted('calls')) await fillEuCalls(db, directory, isWanted);
  if (isWanted('project_calls')) recordLoaded(db, 'project_calls', { rows: 0 }, NO_VERSION);
}

async function fillEuCalls(db: SqliteHandle, directory: string, isWanted: IsWanted): Promise<void> {
  const listPath = path.join(directory, 'grantsTenders.json');
  writeFileSync(listPath, callList(CALLS));
  db.transaction(() => {
    const version = { ...NO_VERSION, etag: '"sample-list"' };
    recordLoaded(db, 'calls', loadCalls(db, listPath, SAMPLE_DAY), version);
  }, 'immediate');
  if (!isWanted('call_details')) return;

  const portal = createFetchMock([portalRoutes(TOPIC_FILES)]);
  portal.install();
  try {
    const { signal } = new AbortController();
    const log = relayingLog(() => undefined);
    const loaded = await loadCallDetails(db, { log, portal: createPortalClient(), signal });
    recordLoaded(db, 'call_details', loaded, NO_VERSION);
  } finally {
    portal.restore();
  }
  db.prepare('UPDATE call_detail SET fetched_at = ?').run(SAMPLE_LOADED_AT);
}

function fillCordis(db: SqliteHandle, directory: string, isWanted: IsWanted): void {
  const bundlePath = path.join(directory, 'bundle.zip');
  const load = (
    dataset: Exclude<DatasetId, 'calls' | 'call_details' | 'project_calls'>,
    files: ArchiveFiles,
    loader: typeof loadProjects,
  ): void => {
    if (!isWanted(dataset)) return;
    writeFileSync(bundlePath, zipOf(files));
    const programme = dataset.slice(dataset.indexOf(':') + 1) as ProgrammeCode;
    recordLoaded(db, dataset, loader(db, bundlePath, programme), CORDIS_VERSION);
  };
  db.transaction(() => {
    db.exec(CORDIS_DDL);
    for (const [programme, projects] of Object.entries(PROJECTS).toReversed()) {
      load(`projects:${programme as ProgrammeCode}`, projectBundle(projects), loadProjects);
    }
    for (const [programme, records] of Object.entries(DELIVERABLES)) {
      const dataset = `deliverables:${programme as 'H2020' | 'HORIZON'}` as const;
      load(dataset, deliverableBundle(records), loadDeliverables);
    }
    for (const [programme, records] of Object.entries(REPORTS)) {
      const dataset = `reports:${programme as 'FP6' | 'FP7' | 'H2020' | 'HORIZON'}` as const;
      load(dataset, reportBundle(records), loadReports);
    }
  }, 'immediate');
}

/**
 * Writes the data files of the copy below a directory, and gives the paths of everything in it. With
 * `datasets`, only those are loaded, and a file that none of them is in does not exist. The details
 * of calls need the list of calls.
 */
export async function writeSampleCopy(
  root: string,
  datasets: readonly DatasetId[] = DATASETS.map(({ id }) => id),
): Promise<MirrorPaths> {
  const paths = mirrorPaths(root);
  mkdirSync(paths.downloads, { recursive: true });
  for (const [file, fill] of [
    ['calls', fillCalls],
    ['cordis', fillCordis],
  ] as const) {
    if (!datasets.some((dataset) => findDataset(dataset)?.file === file)) continue;
    const db = await openSqliteHandle(paths[file]);
    try {
      await fill(db, paths.downloads, (dataset) => datasets.includes(dataset));
    } finally {
      db.close();
    }
  }
  return paths;
}

export interface SampleCopy {
  /** An open connection to `calls.sqlite`. */
  readonly calls: SqliteHandle;
  /** An open connection to `cordis.sqlite`. */
  readonly cordis: SqliteHandle;
  /** For what opens the files itself, such as `createInProcessReaderPool()`. */
  readonly paths: MirrorPaths;
}

/**
 * The copy for the tests of a file or a `describe`. Call it outside of hooks and tests. It is written
 * before the first test and deleted after the last, and the returned object is only of use between.
 * The tests share it, so none may change it.
 *
 * ```ts
 * const copy = useSampleCopy();
 * it('finds a project', () => {
 *   const store = createCordisStore(copy.cordis);
 * });
 * ```
 */
export function useSampleCopy(): SampleCopy {
  let root: string;
  let open: SampleCopy | undefined;
  const copy = (): SampleCopy => {
    if (!open) throw new Error('The sample copy exists only while tests run.');
    return open;
  };
  beforeAll(async () => {
    root = mkdtempSync(path.join(tmpdir(), 'sample-copy-'));
    const paths = await writeSampleCopy(root);
    open = {
      paths,
      calls: await openSqliteHandle(paths.calls),
      cordis: await openSqliteHandle(paths.cordis),
    };
  });
  afterAll(() => {
    open?.calls.close();
    open?.cordis.close();
    open = undefined;
    rmSync(root, { recursive: true, force: true });
  });
  return {
    get calls() {
      return copy().calls;
    },
    get cordis() {
      return copy().cordis;
    },
    get paths() {
      return copy().paths;
    },
  };
}
