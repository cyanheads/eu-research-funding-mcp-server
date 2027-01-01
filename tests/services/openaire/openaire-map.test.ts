/**
 * @fileoverview Tests for the mapping of OpenAIRE records, from full ones to those with next to
 * nothing in them.
 * @module tests/services/openaire/openaire-map.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import { mapOrganization, mapProduct } from '@/services/openaire/openaire-map.js';
import { organizationRecord, productRecord } from '../../fixtures/openaire.js';

const UNKNOWN_FORM = expect.objectContaining({ code: JsonRpcErrorCode.SerializationError });

describe('mapProduct', () => {
  it('keeps names and access even when no iD or licence is usable', () => {
    const authors = [
      null,
      false,
      { id: null },
      { id: { scheme: 'orcid', value: 42 } },
      { id: { scheme: 'orcid', value: '0000-0002-1825-0098' } },
      { id: { scheme: 'other', value: '0000-0002-1825-0097' } },
    ].map((pid) => ({ fullName: 'A', pid }));
    const instances = [null, [], 1, ' ', ' Unspecified ', undefined].map((license) => ({
      license,
    }));
    expect(mapProduct(productRecord({ authors, instances }))).toMatchObject({
      authors: ['A', 'A', 'A', 'A', 'A', 'A'],
      author_orcids: [],
      access_right: 'Open Access',
      licences: [],
    });
  });

  it('keeps the facts of a full record and nothing else', () => {
    expect(mapProduct(productRecord())).toEqual({
      abstract: 'We measured invented cells.',
      access_right: 'Open Access',
      authors: ['A. Example', 'B. Sample'],
      author_orcids: [{ position: 2, scheme: 'orcid', orcid: '0000-0000-0000-0028' }],
      licences: ['CC BY'],
      citation_class: 'top_10',
      citation_count: 12,
      doi: '10.5555/invented.1',
      embargo_end_date: null,
      version: null,
      open_access_colour: 'gold',
      openaire_id: 'doi_________::00000000000000000000000000000001',
      organizations: [
        {
          id: 'openorgs____::0000000000000000000000000000000a',
          name: 'Example University',
          ror: 'https://ror.org/00example1',
        },
      ],
      peer_reviewed: true,
      pids: [{ scheme: 'doi', value: '10.5555/invented.1' }],
      projects: [{ acronym: 'INVENT1', id: '101000001' }],
      published: '2025-03-01',
      resource_types: ['Article'],
      title: 'Invented cells under load',
      type: 'publication',
      url: 'https://doi.org/10.5555/invented.1',
      venue: 'Journal of Invented Results',
    });
  });

  it('gives null and empty lists for a record with an ID and a type alone', () => {
    const nothing = {
      abstract: null,
      access_right: null,
      authors: [],
      author_orcids: [],
      licences: [],
      citation_class: null,
      citation_count: null,
      doi: null,
      embargo_end_date: null,
      version: null,
      open_access_colour: null,
      openaire_id: 'x',
      organizations: [],
      peer_reviewed: null,
      pids: [],
      projects: [],
      published: null,
      resource_types: [],
      title: 'No title published',
      type: 'other',
      url: null,
      venue: null,
    };
    expect(mapProduct({ id: 'x', type: 'other' })).toEqual(nothing);
    const nulls = Object.fromEntries(Object.keys(productRecord()).map((name) => [name, null]));
    expect(mapProduct({ ...nulls, id: 'x', type: 'other' })).toEqual(nothing);
  });

  it.each([null, '', '2025-02-29', '2026', 123])(
    'keeps the output without an invalid embargo end %j',
    (embargoEndDate) => {
      expect(mapProduct(productRecord({ embargoEndDate, version: '0.0.1' }))).toMatchObject({
        embargo_end_date: null,
        version: '0.0.1',
        published: '2025-03-01',
      });
    },
  );

  it.for([1, { label: '1' }, ['1'], true, ' '])(
    'keeps the record without an unusable version %j',
    (version) => {
      expect(mapProduct(productRecord({ version, embargoEndDate: '2027-03-29' }))).toMatchObject({
        version: null,
        embargo_end_date: '2027-03-29',
        title: 'Invented cells under load',
      });
    },
  );

  it('keeps the access right independently of the recorded date', () => {
    expect(
      mapProduct(
        productRecord({ embargoEndDate: '2020-02-29', bestAccessRight: { label: 'EMBARGO' } }),
      ),
    ).toMatchObject({
      embargo_end_date: '2020-02-29',
      access_right: 'Embargo',
    });
  });

  it('tells zero citations from none published', () => {
    const impact = { citationClass: 'C5', citationCount: 0 };
    const product = mapProduct(productRecord({ indicators: { citationImpact: impact } }));
    expect(product).toMatchObject({ citation_class: 'average', citation_count: 0 });
  });

  it.each([
    [null, null],
    ['9999-01-01', null],
    ['9999-12-31', null],
    ['', null],
    ['2024-02-30', null],
    ['2024', null],
    ['2024-01-01', '2024-01-01'],
    ['2059-01-01', '2059-01-01'],
  ])('reads the date %j as %j', (publicationDate, published) => {
    expect(mapProduct(productRecord({ publicationDate })).published).toBe(published);
  });

  it.each([
    ['CLOSED', 'Closed Access'],
    ['EMBARGO', 'Embargo'],
    ['OPEN', 'Open Access'],
    ['RESTRICTED', 'Restricted'],
    ['A LABEL TO COME', 'A LABEL TO COME'],
  ])('gives the access right %s as %s', (label, right) => {
    const product = mapProduct(productRecord({ bestAccessRight: { label } }));
    expect(product.access_right).toBe(right);
  });

  it('takes a DOI that only a copy reports', () => {
    const alternateIdentifiers = [
      { scheme: 'oai', value: 'oai:example.org:1' },
      { scheme: 'DOI', value: '10.5555/copy' },
    ];
    const product = mapProduct(
      productRecord({
        pids: [{ scheme: 'handle', value: '1/2' }],
        instances: [{ urls: null }, { alternateIdentifiers }],
      }),
    );
    expect(product.doi).toBe('10.5555/copy');
    expect(product.pids).toEqual([{ scheme: 'handle', value: '1/2' }]);
  });

  it('links to the most open copy, else to any copy', () => {
    const closed = { accessRight: { label: 'CLOSED' }, urls: ['https://example.org/closed'] };
    const open = { accessRight: { label: 'OPEN' }, urls: ['', 'https://example.org/open'] };
    expect(mapProduct(productRecord({ instances: [closed, open] })).url).toBe(
      'https://example.org/open',
    );
    const withoutUrl = { accessRight: { label: 'OPEN' }, urls: null };
    expect(mapProduct(productRecord({ instances: [withoutUrl, closed] })).url).toBe(
      'https://example.org/closed',
    );
    expect(mapProduct(productRecord({ instances: [withoutUrl] })).url).toBeNull();
    const escaped = { urls: ['https://example.org/file?id=1&amp;part=2'] };
    expect(mapProduct(productRecord({ instances: [escaped] })).url).toBe(
      'https://example.org/file?id=1&part=2',
    );
  });

  it('has every value but the abstract on one line, and no address with white space inside', () => {
    const broken = 'One\r\r# two\n three';
    const line = 'One # two three';
    const product = mapProduct(
      productRecord({
        authors: [{ fullName: broken }],
        container: { name: broken },
        descriptions: [broken],
        instances: [{ urls: ['https://example.org/a\r\r# b', ' https://example.org/c '] }],
        mainTitle: broken,
        organizations: [{ id: 'x', legalName: broken }],
        pids: [{ scheme: 'handle', value: broken }],
        projects: [{ acronym: broken, code: '101000002', funder: 'European Commission' }],
      }),
    );
    expect(product).toMatchObject({
      abstract: broken,
      authors: [line],
      organizations: [{ name: line }],
      pids: [{ value: line }],
      projects: [{ acronym: line }],
      title: line,
      url: 'https://example.org/c',
      venue: line,
    });
    const names = { alternativeNames: [broken], legalName: broken, legalShortName: broken };
    expect(mapOrganization(organizationRecord(names))).toMatchObject({
      alternative_names: [line],
      legal_name: line,
      short_name: line,
    });
  });

  it.each([
    [['nonPeerReviewed', 'peerReviewed'], true],
    [['nonPeerReviewed', null], false],
    [[null, 'unknown'], null],
    [[], null],
  ])('reads the reviews of copies %j as %j', (reviews, peerReviewed) => {
    const instances = reviews.map((refereed) => ({ refereed }));
    expect(mapProduct(productRecord({ instances })).peer_reviewed).toBe(peerReviewed);
  });

  it('skips a reference list and a blank text in place of an abstract', () => {
    const descriptions = ['{"references": ["1. Example"]}', '  ', 'The real abstract.'];
    expect(mapProduct(productRecord({ descriptions })).abstract).toBe('The real abstract.');
  });

  it('takes another title when the main one is blank', () => {
    const product = mapProduct(
      productRecord({ mainTitle: ' ', otherTitles: ['', 'Another title'] }),
    );
    expect(product.title).toBe('Another title');
  });

  it('names the publisher as the venue when there is no journal', () => {
    expect(mapProduct(productRecord({ container: null })).venue).toBe('Invented Press');
    expect(mapProduct(productRecord({ container: { name: '' } })).venue).toBe('Invented Press');
  });

  it('lists projects of the European Commission only', () => {
    const projects = [
      { code: '777', funder: 'Example National Fund' },
      { acronym: '', code: '101000002', funder: 'European Commission' },
      { acronym: 'NOCODE', code: null, funder: 'European Commission' },
    ];
    expect(mapProduct(productRecord({ projects })).projects).toEqual([
      { acronym: null, id: '101000002' },
    ]);
  });

  it('gives no ROR ID for an institution that lists several', () => {
    const pids = ['https://ror.org/00example1', 'https://ror.org/00example2'].map((value) => ({
      scheme: 'ROR',
      value,
    }));
    const organizations = [
      { id: 'merged', legalName: 'Merged Institutes', pids },
      { id: 'single', legalName: 'Example University', pids: pids.slice(0, 1) },
      { id: 'nameless', legalName: null, pids },
    ];
    expect(mapProduct(productRecord({ organizations })).organizations).toEqual([
      { id: 'merged', name: 'Merged Institutes', ror: null },
      { id: 'single', name: 'Example University', ror: 'https://ror.org/00example1' },
    ]);
  });

  it.each([
    ['no ID', { id: null }],
    ['an empty ID', { id: '' }],
    ['an unknown type', { type: 'hologram' }],
    ['a count in the wrong type', { indicators: { citationImpact: { citationCount: 'many' } } }],
  ])('throws for a record with %s', (_, change) => {
    expect(() => mapProduct(productRecord(change))).toThrow(UNKNOWN_FORM);
  });

  it.each([null, 'text', [], undefined])('throws for %j', (record) => {
    expect(() => mapProduct(record)).toThrow(UNKNOWN_FORM);
  });

  it('maps a multi-instance publication with mixed instance types without losing core facts', () => {
    const record = productRecord({
      id: 'doi_dedup___::0e63f0866becb46c54fc42bbd8e1502b',
      mainTitle: 'Effects of crosswind and burner aspect ratio on flame characteristics',
      instances: [
        { type: 'Article', refereed: 'peerReviewed', urls: ['https://example.org/a'] },
        { type: 'Article', refereed: 'peerReviewed', urls: ['https://example.org/b'] },
        {
          type: 'Project deliverable',
          refereed: 'nonPeerReviewed',
          urls: ['https://example.org/d'],
        },
        { type: 'Other literature type', refereed: null, urls: null },
      ],
    });
    expect(mapProduct(record)).toMatchObject({
      openaire_id: 'doi_dedup___::0e63f0866becb46c54fc42bbd8e1502b',
      type: 'publication',
      peer_reviewed: true,
      url: 'https://example.org/a',
    });
  });

  it('deduplicates non-empty instances[].type in first-seen order and returns empty when absent', () => {
    const multi = mapProduct(
      productRecord({
        instances: [
          { type: '  ' },
          { type: 'Article' },
          { type: null },
          { type: 'Article' },
          { type: '  Project deliverable  ' },
          { type: 'Other\nliterature  type' },
          { type: 'Project deliverable' },
          { type: '' },
        ],
      }),
    );
    expect(multi.resource_types).toEqual([
      'Article',
      'Project deliverable',
      'Other literature type',
    ]);
    expect(mapProduct(productRecord({ instances: [] })).resource_types).toEqual([]);
    expect(
      mapProduct(productRecord({ instances: [{ urls: null }, { type: '   ' }] })).resource_types,
    ).toEqual([]);
  });
});

describe('mapOrganization', () => {
  it('keeps the names and identifiers of a full record', () => {
    expect(mapOrganization(organizationRecord())).toEqual({
      alternative_names: ['Universiteit Voorbeeld', 'Université Exemple'],
      country: 'BE',
      id: 'openorgs____::0000000000000000000000000000000a',
      isni: ['0000 0000 0000 0001'],
      legal_name: 'Example University',
      pics: ['900000001'],
      ror: ['https://ror.org/00example1'],
      short_name: 'EXU',
      wikidata: ['Q1'],
    });
  });

  it('gives null and empty lists for a record with an ID alone', () => {
    expect(mapOrganization({ id: 'x' })).toEqual({
      alternative_names: [],
      country: null,
      id: 'x',
      isni: [],
      legal_name: null,
      pics: [],
      ror: [],
      short_name: null,
      wikidata: [],
    });
  });

  it('takes a PIC of nine digits only', () => {
    const pids = ['900000001', '12345', 'PIC900000002', '9000000011', ''].map((value) => ({
      scheme: 'PIC',
      value,
    }));
    expect(mapOrganization(organizationRecord({ pids })).pics).toEqual(['900000001']);
  });

  it('gives no country for the code that stands for an unknown one', () => {
    const country = { code: 'UNKNOWN', label: 'Unknown' };
    expect(mapOrganization(organizationRecord({ country })).country).toBeNull();
  });

  it('throws for a record without an ID', () => {
    expect(() => mapOrganization(organizationRecord({ id: null }))).toThrow(UNKNOWN_FORM);
  });
});
