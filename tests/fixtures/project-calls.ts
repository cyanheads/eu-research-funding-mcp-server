/**
 * @fileoverview SEDIA search pages and facets for project calls.
 * @module tests/fixtures/project-calls
 */

export function projectHit(id: string, metadata: Record<string, string[]> = {}) {
  return {
    reference: `${id}COMPETITIVE_CALLen`,
    url: 'https://ec.europa.eu/',
    metadata: {
      type: ['8'],
      callccm2Id: [id],
      ccm2Id: ['47374969'],
      callTitle: [`Open ocean ${id}`],
      projectId: ['101001'],
      projectAcronym: ['SEA'],
      identifier: ['HORIZON-INV-2021-01-01'],
      status: ['1'],
      frameworkProgramme: ['2'],
      startDate: ['2026-02-01T00:00:00.000+0000'],
      deadlineDate: ['2026-06-14T22:00:00.000+0000'],
      budget: ['700000'],
      duration: ['12 months'],
      beneficiaryAdministration: ['<p>Selection <strong>criteria</strong></p>'],
      furtherInformation: ['<p>Application CO<sub>2</sub></p>'],
      ...metadata,
    },
  };
}

export function projectPageResponse(
  results: ReturnType<typeof projectHit>[],
  totalResults = results.length,
) {
  return Response.json({ pageSize: 100, pageNumber: 1, totalResults, results });
}

export function projectFacetResponse() {
  return Response.json({
    facets: [
      {
        rawName: 'status',
        values: [
          { rawValue: '1', value: 'Open for submission' },
          { rawValue: '3', value: 'Closed' },
          { rawValue: '4', value: 'Forthcoming' },
        ],
      },
      {
        rawName: 'frameworkProgramme',
        values: [
          { rawValue: '2', value: 'Horizon Europe (HORIZON)' },
          { rawValue: '5', value: 'Horizon 2020 Framework Programme (H2020 - 2014-2020)' },
        ],
      },
    ],
  });
}
