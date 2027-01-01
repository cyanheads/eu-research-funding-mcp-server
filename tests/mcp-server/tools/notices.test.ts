/**
 * @fileoverview Tests for the sentences that tools put in their notice.
 * @module tests/mcp-server/tools/notices.test
 */

import { describe, expect, it } from 'vitest';
import {
  amountCoverageNotice,
  filterNotices,
  incompleteYearsNotice,
  joinedByNameNotice,
  joinNotices,
  listInWords,
  mirrorAsOf,
  offsetPastEndNotice,
  pendingScopeNotice,
  undatedProjectsNotice,
} from '@/mcp-server/tools/notices.js';
import type { LoadedDataset } from '@/services/mirror/types.js';

describe('joinNotices', () => {
  it('joins scope, limits, money, filters, and zero hits in this order', () => {
    expect(
      joinNotices({
        zeroHits: 'E.',
        filters: ['D1.', null, 'D2.'],
        money: 'C.',
        limits: ['B.', undefined],
        scope: 'A.',
      }),
    ).toBe('A. B. C. D1. D2. E.');
  });

  it('is undefined when nothing is to be said', () => {
    expect(joinNotices({})).toBeUndefined();
    expect(joinNotices({ scope: null, limits: [], money: [null], filters: '' })).toBeUndefined();
  });
});

describe('the notices about scope', () => {
  it('list one, two, and more items in words', () => {
    expect(listInWords(['FP1'])).toBe('FP1');
    expect(listInWords(['FP1', 'FP2'])).toBe('FP1 and FP2');
    expect(listInWords(['FP1', 'FP2', 'FP3'])).toBe('FP1, FP2, and FP3');
  });

  it('name the programmes without a local copy', () => {
    expect(pendingScopeNotice([])).toBeNull();
    expect(pendingScopeNotice(['FP7'])).toBe(
      'FP7 is not loaded yet, and results and totals do not include it. The state of each is in euresearch_list_reference with topic coverage.',
    );
    expect(pendingScopeNotice(['FP6', 'FP7'])).toContain(
      'FP6 and FP7 are not loaded yet, and results and totals do not include them.',
    );
  });

  it('explain an offset past the last row, and nothing else', () => {
    expect(offsetPastEndNotice(25, 25)).toBe(
      'The offset is past the last result. There are 25 results in total.',
    );
    expect(offsetPastEndNotice(9, 1)).toBe(
      'The offset is past the last result. There is 1 result in total.',
    );
    expect(offsetPastEndNotice(5000, 1234)).toContain('There are 1,234 results');
    expect(offsetPastEndNotice(24, 25)).toBeNull();
    expect(offsetPastEndNotice(10, 0)).toBeNull();
  });
});

describe('amountCoverageNotice', () => {
  const fp6 = { programme: 'FP6', in_scope: 75_230, published: 2936 } as const;
  const horizon = { programme: 'HORIZON', in_scope: 1000, published: 1000 } as const;

  it('gives both counts of a programme that leaves money out', () => {
    expect(amountCoverageNotice('share', [fp6, horizon])).toBe(
      'FP6 publishes a participant amount on 2,936 of 75,230 rows, so this total leaves most FP6 money out.',
    );
  });

  it('counts whole grants by project', () => {
    const fp4 = { programme: 'FP4', in_scope: 100, published: 60 } as const;
    expect(amountCoverageNotice('grant', [fp4])).toBe(
      'FP4 publishes a grant on 60 of 100 projects, so this total leaves some FP4 money out.',
    );
  });

  it('says when a programme publishes none at all', () => {
    const fp1 = { programme: 'FP1', in_scope: 2000, published: 0 } as const;
    expect(amountCoverageNotice('share', [fp1, horizon])).toBe(
      'FP1 publishes no participant amount on its 2,000 rows, so this total leaves all FP1 money out.',
    );
  });

  it('names the programmes that publish none in one sentence, before those that publish some', () => {
    const none = (programme: 'FP1' | 'FP2' | 'FP3', in_scope: number) => ({
      programme,
      in_scope,
      published: 0,
    });
    expect(
      amountCoverageNotice('share', [none('FP1', 1000), none('FP2', 300), none('FP3', 45), fp6]),
    ).toBe(
      'FP1, FP2, and FP3 publish no participant amount on their 1,345 rows, so this total leaves all their money out. FP6 publishes a participant amount on 2,936 of 75,230 rows, so this total leaves most FP6 money out.',
    );
    expect(amountCoverageNotice('share', [none('FP1', 1)])).toBe(
      'FP1 publishes no participant amount on its 1 row, so this total leaves all FP1 money out.',
    );
    // A programme without rows in scope leaves nothing out.
    expect(amountCoverageNotice('share', [none('FP1', 0), none('FP2', 300)])).toBe(
      'FP2 publishes no participant amount on its 300 rows, so this total leaves all FP2 money out.',
    );
  });

  it('is left out from 90% of all amounts on, whatever one programme lacks', () => {
    const at = (published: number) =>
      amountCoverageNotice('share', [{ programme: 'FP7', in_scope: 1000, published }]);
    expect(at(900)).toBeNull();
    expect(at(899)).toContain('899 of 1,000 rows');
    const few = { programme: 'FP6', in_scope: 100, published: 3 } as const;
    expect(amountCoverageNotice('share', [few, horizon])).toBeNull();
    expect(amountCoverageNotice('share', [])).toBeNull();
  });
});

describe('filterNotices', () => {
  it('names the programmes that a filter leaves out, and the numbers that are not there', () => {
    expect(
      filterNotices({
        missing_projects: ['1', '2'],
        unpublished: [
          { input: 'signed_from', value: 'signature_date', programmes: ['FP6', 'FP7'] },
          { input: 'policy_priority', value: 'policy_priority', programmes: ['H2020'] },
        ],
      }),
    ).toEqual([
      'signed_from is published from H2020 on, so nearly all of FP6 and FP7 is left out.',
      'policy_priority is published from HORIZON on, so nearly all of H2020 is left out.',
      '1 and 2 are not in the local copy and not counted. Read them with euresearch_get_projects.',
    ]);
    expect(filterNotices({ missing_projects: ['1'], unpublished: [] })).toEqual([
      '1 is not in the local copy and not counted. Read it with euresearch_get_projects.',
    ]);
    expect(filterNotices({ missing_projects: ['BLOW', 'Fuel cells'], unpublished: [] })).toEqual([
      'BLOW and Fuel cells are not grant numbers, which projects takes, and are not counted. When one is an acronym, euresearch_get_projects gives the number.',
    ]);
    expect(filterNotices({ missing_projects: [], unpublished: [] })).toEqual([]);
  });
});

describe('joinedByNameNotice', () => {
  it('counts the projects matched without an identifier', () => {
    const why =
      'matched by name and country, since CORDIS lists the organization there without a PIC.';
    expect(joinedByNameNotice(0)).toBeNull();
    expect(joinedByNameNotice(1)).toBe(`1 project is ${why}`);
    expect(joinedByNameNotice(1500)).toBe(`1,500 projects are ${why}`);
  });
});

describe('undatedProjectsNotice', () => {
  const noDates = {
    active_on: null,
    end_from: null,
    end_to: null,
    start_from: null,
    start_to: null,
    signed_from: null,
    signed_to: null,
    unpublished: [],
  };

  it('is null when no undated project was left out or no date filter is set', () => {
    expect(undatedProjectsNotice({ ...noDates, start_from: '2020-01-01' }, 0)).toBeNull();
    expect(undatedProjectsNotice(noDates, 5)).toBeNull();
  });

  it('counts singular, plural, formatted, and combined date filters in schema order', () => {
    expect(undatedProjectsNotice({ ...noDates, start_from: '2020-01-01' }, 1)).toBe(
      '1 project lacks a published date required by start_from and is left out.',
    );
    expect(undatedProjectsNotice({ ...noDates, active_on: '2020-06-01' }, 1234)).toBe(
      '1,234 projects lack a published date required by active_on and are left out.',
    );
    expect(
      undatedProjectsNotice(
        { ...noDates, start_from: '2020-01-01', active_on: '2021-01-01', signed_to: '2022-12-31' },
        3,
      ),
    ).toBe(
      '3 projects lack a published date required by active_on, start_from, and signed_to and are left out.',
    );
  });

  it('uses "more" when the signature_date unpublished-programme notice also fires', () => {
    const withUnpublishedSigned = {
      ...noDates,
      signed_from: '2020-01-01',
      unpublished: [
        { input: 'signed_from', value: 'signature_date' as const, programmes: ['FP7' as const] },
      ],
    };
    expect(undatedProjectsNotice(withUnpublishedSigned, 1)).toBe(
      '1 more project lacks a published date required by signed_from and is left out.',
    );
    expect(undatedProjectsNotice(withUnpublishedSigned, 7)).toBe(
      '7 more projects lack a published date required by signed_from and are left out.',
    );
  });
});

const loaded = (dataset: LoadedDataset['dataset'], modified: string | null): LoadedDataset => ({
  dataset,
  loaded_at: '2026-06-15T23:30:00.000Z',
  revision: 1,
  rows: 5,
  source_etag: null,
  source_last_modified: modified,
});

describe('incompleteYearsNotice', () => {
  const horizon = loaded('projects:HORIZON', 'Mon, 01 Jun 2026 23:59:59 GMT');

  it('names the year of the source file of Horizon Europe and later ones, each once', () => {
    expect(incompleteYearsNotice(['2024', '2025', '2026'], [horizon])).toBe(
      'Grants of HORIZON are still being signed and the data is as of 2026-06-01, so 2026 is not complete, and a lower figure there is no sign of a decline.',
    );
    expect(incompleteYearsNotice(['2027', '2026', '2026', '2025'], [horizon])).toContain(
      'so 2026 and 2027 are not complete',
    );
  });

  it('is null for years that are over, and without Horizon Europe', () => {
    expect(incompleteYearsNotice(['2019', '2025'], [horizon])).toBeNull();
    expect(incompleteYearsNotice([], [horizon])).toBeNull();
    expect(
      incompleteYearsNotice(['2026'], [loaded('projects:H2020', 'Mon, 01 Jun 2026 23:59:59 GMT')]),
    ).toBeNull();
  });
});

describe('mirrorAsOf', () => {
  it('gives the day of the source file, else the day of loading', () => {
    expect(
      mirrorAsOf([
        loaded('projects:HORIZON', 'Mon, 01 Jun 2026 23:59:59 GMT'),
        loaded('call_details', null),
      ]),
    ).toEqual({ 'projects:HORIZON': '2026-06-01', call_details: '2026-06-15' });
  });
});
