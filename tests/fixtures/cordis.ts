/**
 * @fileoverview Project records in the form of the live JSON of CORDIS. The fields are those of
 * recorded answers. The projects, organizations, and addresses are invented.
 * @module tests/fixtures/cordis
 */

type Json = Record<string, unknown>;

/** What a record says about a participant that may not leave the client. */
export const PRIVATE = {
  contact: 'https://ec.europa.eu/info/funding-tenders/contact-form/900000001',
  department: 'Department of Invented Matters',
  geolocation: '51.234567,4.987654',
  postalCode: 'ZX9 8YW',
  street: 'INVENTED LANE 12, DOOR 3',
  vatNumber: 'BE0999999999',
} as const;

export function category(
  classification: string,
  code: string,
  title: string,
  attributes: Json = {},
): Json {
  return {
    attributes: { classification, type: 'belongsTo', ...attributes },
    code,
    displayCode: `/${title}`,
    title,
  };
}

/**
 * A participant with every field that CORDIS publishes. `overrides` replace whole fields, and
 * `attributes` and `address` change single ones.
 */
export function participant({
  address,
  attributes,
  ...overrides
}: Json & { address?: Json | null; attributes?: Json } = {}): Json {
  return {
    address:
      address === null
        ? null
        : {
            city: 'Antwerpen',
            country: 'BE',
            geolocation: PRIVATE.geolocation,
            postalCode: PRIVATE.postalCode,
            street: PRIVATE.street,
            url: 'https://www.example.org',
            ...address,
          },
    attributes: {
      ecContribution: '299250',
      netEcContribution: '299250',
      order: '1',
      sme: 'false',
      source: 'corda',
      terminated: 'false',
      totalCost: '299250',
      type: 'participant',
      ...attributes,
    },
    availableLanguages: 'en',
    contactForm: PRIVATE.contact,
    contenttype: 'organization',
    departmentName: PRIVATE.department,
    id: '900000001',
    legalName: 'EXAMPLE UNIVERSITY',
    rcn: '1000001',
    relations: {
      categories: [category('organizationActivityType', 'HES', 'Higher Education')],
      regions: [
        {
          attributes: { type: 'relatedNutsCode' },
          name: 'Arr. Antwerpen',
          nutsCode: 'BE211',
          parents: { euCode: 'BE', isoCode: 'BE', nutsCode: 'BE21/BE2/BE' },
        },
        {
          attributes: { type: 'relatedRegion' },
          euCode: 'BE',
          isoCode: 'BE',
          name: 'Belgium',
          nutsCode: 'BE',
        },
      ],
    },
    shortName: 'EXU',
    vatNumber: PRIVATE.vatNumber,
    ...overrides,
  };
}

/** A part of a framework programme. */
export function programmePart(
  frameworkProgramme: string,
  code: string,
  title: string | null,
  isMain = false,
): Json {
  return {
    attributes: {
      source: 'corda',
      type: 'relatedLegalBasis',
      ...(isMain && { uniqueProgrammePart: 'true' }),
    },
    code,
    contenttype: 'programme',
    frameworkProgramme,
    id: code,
    title,
  };
}

export function topic(frameworkProgramme: string, code: string, title: string): Json {
  return {
    attributes: { source: 'corda', type: 'relatedTopic' },
    code,
    contenttype: 'programme',
    frameworkProgramme,
    id: `${frameworkProgramme}_${code}`,
    title,
  };
}

export function call(type: 'relatedMasterCall' | 'relatedSubCall', identifier: string): Json {
  return {
    attributes: { source: 'corda', type },
    contenttype: 'call',
    identifier,
    title: identifier,
  };
}

/** A result in one collection: `deliverable`, `publication`, or `pubsum` for a report. */
export function result(collection: string, overrides: Json = {}): Json {
  return {
    attributes: { source: 'corda', type: 'relatedResult' },
    contenttype: 'result',
    description: 'A plan for the invented field tests.',
    id: `101000001_1_${collection}`,
    rcn: '500',
    relations: {
      associations: [
        {
          attributes: { source: 'corda', type: 'projectDeliverable' },
          contenttype: 'webLink',
          physUrl:
            'https://ec.europa.eu/research/participants/documents/downloadPublic?documentIds=1',
        },
      ],
      categories: [
        category('collection', collection, 'Project result'),
        category('deliverableType', 'R', 'Documents, reports'),
        category('source', 'corda', 'CORDA'),
      ],
    },
    title: 'A plan for the invented field tests.',
    ...overrides,
  };
}

/** A published report summary in the form of `/result/id/<id>?format=json`. */
export function reportRecord(overrides: Json = {}): Json {
  return {
    availableLanguages: 'en',
    contentCreationDate: '2025-01-10 09:00:00',
    contentUpdateDate: '2025-03-15 12:30:00',
    contenttype: 'result',
    description: 'periodic',
    finalResults: 'The invented cells reached 95% efficiency.',
    id: '101000001_PSHORIZON',
    language: 'en',
    lastUpdateDate: '2026-03-27 15:10:23',
    periodFrom: '2022-09-01',
    periodTo: '2024-08-31',
    periodNumber: '1',
    rcn: '664896',
    relations: {
      associations: [{ contenttype: 'project', id: '101000001', rcn: '237915' }],
      categories: [category('collection', 'pubsum', 'Report Summary')],
    },
    reportTypeDescription: 'Periodic Reporting for period 1',
    sourceUpdateDate: '2025-03-10 10:00:00',
    summary: 'Invented cells were tested across two pilot sites.',
    teaser: 'Invented cells were tested across two pilot sites.',
    title: 'Periodic Reporting for period 1 - INVENT1 (Invented cells in the field)',
    workPerformed: 'We built and ran two field test rigs.',
    ...overrides,
  };
}

const DEFAULT_ARTICLE: readonly [id: string, title: string] = [
  '450496-establishing-leadership-in-invented-cells',
  'Establishing leadership in invented cells',
];

const ARTICLE_DEFAULTS: ReadonlyMap<string, readonly [id: string, title: string]> = new Map([
  [
    'projectDescription',
    ['423549-launching-invented-cells-in-europe', 'Launching invented cells in Europe'],
  ],
  [
    'resultsPack',
    ['422014-invented-energy-promising-technologies', 'Invented energy: Promising technologies'],
  ],
  ['news', ['463143-demonstrating-invented-cells', 'Demonstrating invented cells at sea']],
]);

/**
 * An editorial article association on a project record: `brief`, `projectDescription`,
 * `resultsPack`, or `news`. Pass `null` for a sparse entry with no collection category.
 */
export function article(
  kind: string | null = 'brief',
  { relations, ...overrides }: Json & { relations?: Json } = {},
): Json {
  const [defaultId, defaultTitle] = (kind ? ARTICLE_DEFAULTS.get(kind) : null) ?? DEFAULT_ARTICLE;
  return {
    attributes: { source: 'editorial', type: 'relatedArticle' },
    availableLanguages: 'de,en,es,fr,it,pl',
    contenttype: 'article',
    id: defaultId,
    rcn: defaultId.split('-')[0],
    ...(kind === 'projectDescription'
      ? {}
      : { teaser: 'Invented cells advance clean energy storage across Europe.' }),
    title: defaultTitle,
    ...overrides,
    relations: {
      categories: [
        ...(kind === null ? [] : [category('collection', kind, kind)]),
        category('source', 'editorial', 'Editorial'),
      ],
      ...relations,
    },
  };
}

/** A Horizon Europe project. `relations` replace the lists given, and other fields whole. */
export function projectRecord({ relations, ...overrides }: Json & { relations?: Json } = {}): Json {
  return {
    acronym: 'INVENT1',
    contentUpdateDate: '2026-03-27 15:10:23',
    contenttype: 'project',
    duration: '36',
    ecMaxContribution: '2073781.25',
    ecSignatureDate: '2022-05-12',
    endDate: '2025-08-31',
    id: '101000001',
    identifiers: { grantDoi: '10.3030/101000001' },
    keywords: 'invented cells, field tests',
    language: 'en',
    objective: 'We will test invented cells.',
    rcn: '237915',
    startDate: '2022-09-01',
    status: 'SIGNED',
    teaser: 'We will test invented cells.',
    title: 'Invented cells in the field',
    totalCost: '2500000',
    ...overrides,
    relations: {
      associations: [
        participant({ attributes: { type: 'coordinator' } }),
        programmePart('HORIZON', 'HORIZON.2.5', 'Climate, Energy and Mobility', true),
        topic('HORIZON', 'HORIZON-CL5-2021-D2-01-11', 'Invented cells'),
        call('relatedMasterCall', 'HORIZON-CL5-2021-D2-01'),
      ],
      categories: [
        category('collection', 'project', 'Project'),
        category('projectFundingSchemeCategory', 'HORIZON-RIA', 'Research and Innovation Actions'),
        category('euroSciVoc', '/25/61', 'electric energy', { type: 'isInFieldOfScience' }),
        category('policyPriorities', 'climate', 'Climate action', { weight: '100' }),
      ],
      ...relations,
    },
  };
}

/** Categories of a project: its fields of science and its policy priorities with their weights. */
export function categories(fields: string[], priorities: Record<string, string>): Json[] {
  return [
    ...fields.map((title, index) => category('euroSciVoc', `/${index}`, title)),
    ...Object.entries(priorities).map(([code, weight]) =>
      category('policyPriorities', code, code, { weight }),
    ),
  ];
}
