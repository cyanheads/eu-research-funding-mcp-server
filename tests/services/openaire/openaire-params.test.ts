/**
 * @fileoverview Tests for the parameters sent to OpenAIRE. The expected values are ones that its API
 * accepted, or follow the rules it states when it refuses a request.
 * @module tests/services/openaire/openaire-params.test
 */

import { describe, expect, it } from 'vitest';
import { organizationParams, productParams } from '@/services/openaire/openaire-params.js';
import type { ProductQuery } from '@/services/openaire/types.js';
import { productQuery } from '../../fixtures/openaire.js';

const paramsFor = (query: Partial<ProductQuery>) => productParams(productQuery(query));

describe('productParams', () => {
  it('sends the programmes, the project, and the order for a plain search', () => {
    expect(paramsFor({})).toEqual({
      relFundingLevel0Id: '"ec__________::EC::HE"',
      relProjectCode: '"101000001"',
      sortBy: 'citationCount DESC,popularity DESC,publicationDate DESC',
    });
  });

  it('quotes each of several values and joins them with OR', () => {
    expect(
      paramsFor({
        programmes: ['FP7', 'H2020', 'HORIZON'],
        project_ids: ['101000001', '200001'],
        organization: { openaire_ids: ['openorgs____::a', 'openorgs____::b'] },
      }),
    ).toMatchObject({
      relFundingLevel0Id:
        '"ec__________::EC::FP7" OR "ec__________::EC::H2020" OR "ec__________::EC::HE"',
      relProjectCode: '"101000001" OR "200001"',
      relOrganizationId: '"openorgs____::a" OR "openorgs____::b"',
    });
  });

  it('refuses a filter for organizations that names none', () => {
    expect(() => paramsFor({ organization: { openaire_ids: [] } })).toThrow(RangeError);
  });

  it('leaves the project out when none is given', () => {
    expect(paramsFor({ project_ids: [] })).not.toHaveProperty('relProjectCode');
  });

  it('sends a ROR ID as the URL that OpenAIRE stores', () => {
    const { rorId, relOrganizationId } = paramsFor({ organization: { ror: '00example1' } });
    expect(rorId).toBe('"https://ror.org/00example1"');
    expect(relOrganizationId).toBeUndefined();
  });

  it('asks for an ORCID iD that ends in X in both letter cases', () => {
    expect(paramsFor({ author_orcid: '0000-0000-0000-001X' }).authorId).toBe(
      '"0000-0000-0000-001X" OR "0000-0000-0000-001x"',
    );
    expect(paramsFor({ author_orcid: '0000-0000-0000-0028' }).authorId).toBe(
      '"0000-0000-0000-0028"',
    );
  });

  it('asks for both labels of open records, and for neither when they are not wanted', () => {
    expect(paramsFor({ open_access: true }).accessRightLabel).toBe(
      '"Open Access" OR "Open Source"',
    );
    expect(paramsFor({ open_access: false }).accessRightLabel).toBe(
      'NOT ("Open Access" OR "Open Source")',
    );
  });

  it('tells a filter that is off from one that is not set', () => {
    expect(paramsFor({ peer_reviewed: false })).toMatchObject({ isPeerReviewed: 'false' });
    expect(paramsFor({ peer_reviewed: true })).toMatchObject({ isPeerReviewed: 'true' });
    const unset = paramsFor({});
    expect(unset).not.toHaveProperty('isPeerReviewed');
    expect(unset).not.toHaveProperty('accessRightLabel');
  });

  it.each([
    ['top_0_01', 'C1'],
    ['top_0_1', 'C2'],
    ['top_1', 'C3'],
    ['top_10', 'C4'],
    ['average', 'C5'],
  ] as const)('sends the citation class %s as %s', (citation_class, code) => {
    expect(paramsFor({ citation_class }).citationCountClass).toBe(code);
  });

  it.each([
    [1, '"1. No poverty"'],
    [3, '"3. Good health"'],
    [7, '"7. Clean energy"'],
    [10, '"10. No inequality"'],
    [16, '"16. Peace & justice"'],
    [17, '"17. Partnership"'],
  ])('sends goal %i under the label of OpenAIRE', (sdg, label) => {
    expect(paramsFor({ sdg }).sdgLabel).toBe(label);
  });

  it.each([
    ['citations', 'citationCount DESC,popularity DESC,publicationDate DESC'],
    ['newest', 'publicationDate DESC,citationCount DESC,popularity DESC'],
    ['relevance', 'relevance DESC,citationCount DESC,popularity DESC'],
  ] as const)('orders by %s with further criteria for equal products', (sort, sortBy) => {
    expect(paramsFor({ sort }).sortBy).toBe(sortBy);
  });

  it('sends dates and the type as they are', () => {
    expect(
      paramsFor({ published_from: '2020-01-01', published_to: '2021-12-31', type: 'dataset' }),
    ).toMatchObject({
      fromPublicationDate: '2020-01-01',
      toPublicationDate: '2021-12-31',
      type: 'dataset',
    });
  });

  it('omits instanceType and preserves exact query encoding when no deliverable filter is set', () => {
    const params = paramsFor({
      programmes: ['H2020'],
      project_ids: ['815012'],
      open_access: true,
    });
    expect(params).not.toHaveProperty('instanceType');
    expect(new URLSearchParams(params).toString()).toBe(
      'relFundingLevel0Id=%22ec__________%3A%3AEC%3A%3AH2020%22&relProjectCode=%22815012%22&accessRightLabel=%22Open+Access%22+OR+%22Open+Source%22&sortBy=citationCount+DESC%2Cpopularity+DESC%2CpublicationDate+DESC',
    );
  });

  it('sends quoted instanceType for project_deliverables true and NOT quoted for false', () => {
    expect(paramsFor({ project_deliverables: true }).instanceType).toBe('"Project deliverable"');
    expect(paramsFor({ project_deliverables: false }).instanceType).toBe(
      'NOT "Project deliverable"',
    );
    expect(paramsFor({ project_deliverables: null })).not.toHaveProperty('instanceType');
  });

  it.each([
    [null, '"Data Management Plan"'],
    [true, '"Data Management Plan" AND "Project deliverable"'],
    [false, '"Data Management Plan" AND NOT "Project deliverable"'],
  ] as const)(
    'combines a quoted label with project_deliverables=%s',
    (project_deliverables, expected) => {
      expect(
        paramsFor({ resource_type: 'Data Management Plan', project_deliverables }).instanceType,
      ).toBe(expected);
    },
  );
});

describe('the search text sent to OpenAIRE', () => {
  it.each([
    ['DOI 10.1111/A.B;C(1)', '"10.1111/A.B;C(1)"'],
    ['Doi10.123/a', '"10.123/a"'],
    ['doi.org/10.1/x', '"10.1/x"'],
    ['doi: www.doi.org/10.1/x', '"10.1/x"'],
    ['http://dx.doi.org/10.1/x', '"10.1/x"'],
    ['DOI: https://www.doi.org/10.1/a%28b%29?x=1#part', '"10.1/a(b)"'],
    ['doi:10.1/a?x#b', '"10.1/a?x#b"'],
    ['PMID123', '123'],
    ['pmid : 123', '123'],
    ['pmid 123', '123'],
  ])('searches the whole identifier in %s', (query, search) => {
    expect(paramsFor({ query }).search).toBe(search);
  });

  it.each([
    ['plain words', 'lithium battery recycling', 'lithium battery recycling'],
    ['a phrase', '"fuel cell" bus', '"fuel cell" bus'],
    ['a phrase in curly quotes', '“fuel cell” bus', '"fuel cell" bus'],
    ['a phrase in angled quotes', '«fuel cell» bus', '"fuel cell" bus'],
    ['words beside OR', 'bus hydrogen OR "fuel cell"', '(bus hydrogen) OR "fuel cell"'],
    ['a group', 'bus (hydrogen OR "fuel cell")', 'bus (hydrogen OR "fuel cell")'],
    ['an excluded word', 'hydrogen NOT battery', 'hydrogen NOT battery'],
    [
      'two excluded terms',
      'hydrogen NOT battery NOT "fuel cell"',
      'hydrogen NOT (battery OR "fuel cell")',
    ],
    [
      'NOT inside nested OR',
      'bus (hydrogen OR (wind solar NOT "fuel cell")) range',
      'bus (hydrogen OR (wind solar NOT "fuel cell")) range',
    ],
    ['an excluded group', 'bus NOT (diesel OR petrol)', 'bus NOT (diesel OR petrol)'],
    ['a parenthesis inside a word', 'Pb(II) removal', '"Pb(II)" removal'],
    ['a quoted operator', '"OR" hydrogen', '"OR" hydrogen'],
    ['operators inside a phrase', '"war OR peace"', '"war OR peace"'],
    ['operators in lower case', 'war or peace not love', 'war or peace not love'],
    ['a quotation mark without a partner', '"fuel cell', 'fuel cell'],
    ['a parenthesis without a partner', 'hydrogen) bus (', 'hydrogen bus'],
    ['an operator without its other half', 'OR hydrogen OR', 'hydrogen'],
    ['a capital AND', 'research AND development', 'research development'],
    ['a hyphen', 'lithium-ion', 'lithium-ion'],
    ['an en dash', 'lithium–ion', '"lithium–ion"'],
    ['a slash', 'C/N ratio', '"C/N" ratio'],
    ['a colon', 'TiO2: photocatalysis', '"TiO2:" photocatalysis'],
    ['a backslash', 'a\\b', '"a b"'],
    ['signs that its parser knows', '+solar ~wind^2 [grid]', '"+solar" "~wind^2" "[grid]"'],
    ['accents', 'Énergie Straße', 'Énergie Straße'],
    ['accents as separate marks', 'e\u0301nergie', '\u00e9nergie'],
  ])('takes %s', (_, query, search) => {
    expect(paramsFor({ query }).search).toBe(search);
  });

  it.each([
    ['only signs', '?!', 'empty_query'],
    ['only an excluded word', 'NOT battery', 'empty_query'],
    ['501 characters', 'a'.repeat(501), 'query_too_long'],
  ])('is refused with %s', (_, query, reason) => {
    expect(() => paramsFor({ query })).toThrow(
      expect.objectContaining({ data: expect.objectContaining({ reason }) }),
    );
  });
});

describe('organizationParams', () => {
  it('searches a name as one phrase, without characters that would end it', () => {
    expect(organizationParams({ name: 'The "Example" \\ Institute' })).toEqual({
      legalName: '"The  Example    Institute"',
    });
  });

  it('searches a PIC and a ROR ID among the identifiers', () => {
    expect(organizationParams({ pic: '900000001' })).toEqual({ pid: '"900000001"' });
    expect(organizationParams({ ror: '00example1' })).toEqual({
      pid: '"https://ror.org/00example1"',
    });
  });
});
