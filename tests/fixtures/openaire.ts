/**
 * @fileoverview Records and answers in the form of the OpenAIRE Graph API v3. The fields are those of
 * recorded answers. The products, people, and organizations are invented.
 * @module tests/fixtures/openaire
 */

import type { ProductQuery } from '@/services/openaire/types.js';

type Json = Record<string, unknown>;

/** A search for the products of one project, without any other filter. */
export function productQuery(overrides: Partial<ProductQuery> = {}): ProductQuery {
  return {
    author_orcid: null,
    citation_class: null,
    cursor: null,
    limit: 10,
    open_access: null,
    organization: null,
    peer_reviewed: null,
    programmes: ['HORIZON'],
    project_deliverables: null,
    project_ids: ['101000001'],
    published_from: null,
    published_to: null,
    query: null,
    resource_type: null,
    sdg: null,
    sort: 'citations',
    type: null,
    ...overrides,
  };
}

/** The parts of a product record that this server leaves out, with values of their usual form. */
const UNUSED_PRODUCT_FIELDS: Json = {
  codeRepositoryUrl: null,
  collectedFrom: [{ key: 'openaire____::0000000000000000000000000000aaaa', value: 'Crossref' }],
  communities: [{ code: 'example', label: 'Example Community', provenance: null }],
  contactGroups: null,
  contactPeople: null,
  contributors: null,
  countries: null,
  coverages: null,
  dateOfCollection: null,
  documentationUrls: null,
  eoscIfGuidelines: null,
  formats: null,
  geoLocations: null,
  language: { code: 'eng', label: 'English' },
  lastUpdateTimeStamp: null,
  originalIds: ['50|doi_________::0000'],
  programmingLanguage: null,
  publiclyFunded: false,
  size: null,
  sources: ['Crossref'],
  subTitle: null,
  subjects: [{ provenance: null, subject: { scheme: 'FOS', value: '02 engineering' } }],
  tools: null,
};

/** A publication with every field that this server reads. `overrides` replace whole fields. */
export function productRecord(overrides: Json = {}): Json {
  return {
    ...UNUSED_PRODUCT_FIELDS,
    authors: [
      { fullName: 'A. Example', id: null, name: 'A.', pid: null, rank: 1, surname: 'Example' },
      {
        fullName: 'B. Sample',
        id: null,
        name: 'B.',
        pid: { id: { scheme: 'orcid', value: '0000-0000-0000-0028' } },
        rank: 2,
        surname: 'Sample',
      },
    ],
    bestAccessRight: { code: 'c_abf2', label: 'OPEN', scheme: 'http://example.org/access' },
    container: {
      ep: '240',
      issnPrinted: '0000-0000',
      name: 'Journal of Invented Results',
      sp: '235',
      vol: '19',
    },
    descriptions: ['We measured invented cells.'],
    embargoEndDate: null,
    version: null,
    id: 'doi_________::00000000000000000000000000000001',
    indicators: {
      citationImpact: {
        citationClass: 'C4',
        citationCount: 12,
        impulse: 3,
        influence: 2.1e-9,
        popularity: 2.1e-9,
      },
    },
    instances: [
      {
        accessRight: {
          code: 'c_abf2',
          label: 'OPEN',
          openAccessRoute: 'gold',
          scheme: 'http://example.org/access',
        },
        hostedBy: { key: 'example', value: 'Journal of Invented Results' },
        license: 'CC BY',
        pids: [{ scheme: 'doi', value: '10.5555/invented.1' }],
        publicationDate: '2025-03-01',
        refereed: 'peerReviewed',
        type: 'Article',
        urls: ['https://doi.org/10.5555/invented.1'],
      },
    ],
    links: [{ code: '101000001', projectTitle: 'Invented Project One' }],
    mainTitle: 'Invented cells under load',
    openAccessColor: 'gold',
    organizations: [
      {
        acronym: 'EXU',
        countries: [{ code: 'BE', label: 'Belgium' }],
        id: 'openorgs____::0000000000000000000000000000000a',
        legalName: 'Example University',
        pids: [
          { scheme: 'ROR', value: 'https://ror.org/00example1' },
          { scheme: 'wikidata', value: 'Q1' },
        ],
        websiteurl: 'https://example.org',
      },
    ],
    pids: [{ scheme: 'doi', value: '10.5555/invented.1' }],
    projects: [
      {
        acronym: 'INVENT1',
        code: '101000001',
        funder: 'European Commission',
        id: 'corda_____he::00000000000000000000000000000001',
        title: 'Invented Project One',
      },
    ],
    publicationDate: '2025-03-01',
    publisher: 'Invented Press',
    type: 'publication',
    ...overrides,
  };
}

/** An organization record with every field that this server reads. `overrides` replace whole fields. */
export function organizationRecord(overrides: Json = {}): Json {
  return {
    alternativeNames: ['Universiteit Voorbeeld', 'Université Exemple'],
    collectedFrom: [{ key: 'example', value: 'OpenOrgs Database' }],
    country: { code: 'BE', label: 'Belgium' },
    fundings: [{ funder: { id: 'ec__________::EC', shortname: 'EC' } }],
    id: 'openorgs____::0000000000000000000000000000000a',
    legalName: 'Example University',
    legalShortName: 'EXU',
    links: null,
    originalIds: ['openorgs____::0000000001'],
    pids: [
      { scheme: 'ROR', value: 'https://ror.org/00example1' },
      { scheme: 'ISNI', value: '0000 0000 0000 0001' },
      { scheme: 'PIC', value: '900000001' },
      { scheme: 'wikidata', value: 'Q1' },
      { scheme: 'mag_id', value: '900000009' },
    ],
    websiteUrl: 'https://example.org',
    ...overrides,
  };
}

/** The usual quota headers, far from the limit. */
export const QUOTA_LEFT = { 'x-ratelimit-limit': '7199', 'x-ratelimit-used': '33' };

/** One page of an answer. `header` adds to what every answer has. */
export function answerPage(results: unknown[] | null, header: Json = {}): Response {
  const total = results?.length ?? 0;
  return Response.json(
    {
      header: { maxScore: 1, numFound: total, page: 1, pageSize: 100, queryTime: 29, ...header },
      results,
    },
    { headers: QUOTA_LEFT },
  );
}

/** A refusal or failure as OpenAIRE writes it: the message, and the request it repeats. */
export function errorAnswer(
  status: number,
  message: string,
  path = '/graph/v3/research-products',
  headers: Record<string, string> = QUOTA_LEFT,
): Response {
  const error = status === 400 ? 'Bad Request' : 'Internal Server Error';
  const timestamp = '2026-01-02T03:04:05.678+00:00';
  return Response.json({ code: status, error, message, path, timestamp }, { status, headers });
}
