/**
 * @fileoverview Records in the form of the EU Funding & Tenders Portal: the list of calls and the
 * file of one topic. The fields are those of recorded answers. The calls are invented.
 * @module tests/fixtures/portal
 */

type Json = Record<string, unknown>;

const STATUS_IDS = { Forthcoming: 31094501, Open: 31094502, Closed: 31094503 } as const;

/** Milliseconds since the epoch of a moment in UTC, as the portal writes dates. */
export function at(utc: string): number {
  return Date.parse(utc.includes('T') ? utc : `${utc}T00:00:00Z`);
}

/** A status, a type of action, or another value that the portal gives by its code. */
export function coded(abbreviation: string, description = abbreviation): Json {
  return { id: 43108390, abbreviation, description };
}

/** A notice as both the list and the topic files write it. */
export function notice(lastChangeDate: string, content: string): Json {
  return { approvalDate: lastChangeDate.slice(0, 10), lastChangeDate, content };
}

/**
 * A grant in the list of calls, with every field that the portal writes. `overrides` replace whole
 * fields. Without any it is an open topic of Horizon Europe with a deadline on 15 September 2026.
 */
export function listedGrant(overrides: Json = {}): Json {
  return {
    type: 1,
    ccm2Id: 50147687,
    identifier: 'HORIZON-INV-2026-01-01',
    title: 'Invented storage for grids',
    publicationDateLong: at('2026-01-10'),
    plannedOpeningDateLong: at('2026-02-01'),
    callIdentifier: 'HORIZON-INV-2026-01',
    callTitle: 'Invented energy',
    callccm2Id: 50147919,
    deadlineDatesLong: [at('2026-09-15')],
    allowPartnerSearch: true,
    frameworkProgramme: coded('HORIZON', 'Horizon Europe (HORIZON)'),
    programmeDivision: [coded('HORIZON.2.5', 'Climate, Energy and Mobility')],
    status: { id: STATUS_IDS.Open, abbreviation: 'Open', description: 'Open' },
    deadlineModel: {},
    topicActions: [coded('HORIZON-RIA', 'HORIZON Research and Innovation Actions')],
    topicMGAs: [coded('HORIZON-AG', 'HORIZON Action Grant Budget-Based')],
    tags: ['Batteries'],
    keywords: ['Energy storage'],
    sme: false,
    actions: [],
    latestInfos: [],
    links: [],
    flags: [],
    ...overrides,
  };
}

/** A call for tenders, which the list holds beside the grants. */
export function listedTender(overrides: Json = {}): Json {
  return {
    type: 0,
    ccm2Id: 43000001,
    identifier: 'EC-INV/2026/OP/0001',
    title: 'Invented office chairs',
    status: coded('Open'),
    deadlineDatesLong: [at('2026-09-15')],
    ...overrides,
  };
}

/** The content of `grantsTenders.json`. */
export function callList(records: readonly Json[]): string {
  return JSON.stringify({ fundingData: { GrantTenderObj: records } });
}

/**
 * One action of a call's budget. Amounts by year are text and the other numbers are numbers, as in
 * current files.
 */
export function budgetAction(action: string, overrides: Json = {}): Json {
  return {
    action,
    plannedOpeningDate: String(at('2026-02-01')),
    deadlineModel: 'single-stage',
    deadlineDates: [String(at('2026-09-15'))],
    budgetYearMap: { 2026: '10000000' },
    expectedGrants: 4,
    minContribution: 2_000_000,
    maxContribution: 3_000_000,
    ...overrides,
  };
}

/** One action of a topic, with the dates in milliseconds as text. */
export function topicAction(status: keyof typeof STATUS_IDS, overrides: Json = {}): Json {
  return {
    status: { id: STATUS_IDS[status], abbreviation: status, description: status },
    types: [{ typeOfAction: 'HORIZON-RIA HORIZON Research and Innovation Actions', typeOfMGA: [] }],
    plannedOpeningDate: String(at('2026-02-01')),
    submissionProcedure: {},
    deadlineDates: [String(at('2026-09-15'))],
    ...overrides,
  };
}

/**
 * The file of one topic, for `HORIZON-INV-2026-01-01` unless `identifier` says otherwise.
 * `overrides` replace whole fields, and `budget` is the map of the call's budget entries.
 */
export function topicFile({ budget, ...overrides }: Json & { budget?: Json } = {}): Json {
  const identifier = String(overrides.identifier ?? 'HORIZON-INV-2026-01-01');
  const action = `${identifier} - HORIZON-RIA HORIZON Research and Innovation Actions`;
  return {
    TopicDetails: {
      type: 1,
      ccm2Id: 50147687,
      identifier,
      title: 'Invented storage for grids',
      publicationDateLong: at('2026-01-10'),
      callIdentifier: 'HORIZON-INV-2026-01',
      callTitle: 'Invented energy',
      frameworkProgramme: coded('HORIZON', 'Horizon Europe (HORIZON)'),
      programmeDivision: [coded('HORIZON.2.5', 'Climate, Energy and Mobility')],
      topicMGAs: [coded('HORIZON-AG', 'HORIZON Action Grant Budget-Based')],
      keywords: ['Energy storage'],
      tags: ['Batteries'],
      sme: false,
      actions: [topicAction('Open')],
      latestInfos: [],
      budgetOverviewJSONItem: {
        budgetTopicActionMap: budget ?? { 113197: [budgetAction(action)] },
        budgetYearsColumns: ['2026'],
      },
      description: '<p><strong>Expected outcome:</strong> cheaper turbines.</p>',
      conditions: '<p>Admissibility as in Annex A.</p>',
      supportInfo: '<p>Ask the help desk.</p>',
      links: [],
      ...overrides,
    },
  };
}
