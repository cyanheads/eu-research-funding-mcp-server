/**
 * @fileoverview Tests for what holds of every read of projects and documents: which datasets it
 * says are loaded, what it answers before the first load, and the private data it never gives.
 * @module tests/services/cordis/cordis-store.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { expect, it } from 'vitest';
import type { ReadArgs, ReadOpName } from '@/services/mirror/read-ops.js';
import { CORDIS_REFERENCE_TOPICS } from '@/services/reference/types.js';
import { allText } from '../../helpers/captured-text.js';
import { PRIVATE_CELLS } from '../../helpers/cordis-bundle.js';
import { tempMirror } from '../../helpers/mirror.js';
import { cordisOf, type Read, readsOver, useSampleReads } from '../../helpers/reads.js';
import { SAMPLE_LOADED_AT } from '../../helpers/sample-copy.js';

const { copy, read } = useSampleReads();

const PROJECTS = [
  ...['101000001', '101000002', '800001', '800002', '700001', '700002'],
  ...['6001', '6002', '6003', 'ZZK5-CT-2001-00001', 'ZZ4*0001', 'R3001', '2001', '2002', '1001'],
];

/** Every read that these tests are about, asked for as much as there is. */
const EVERYTHING: { [Op in ReadOpName]?: ReadArgs<Op>[] } = {
  'cordis.documents': [{ kinds: ['deliverable', 'report'], project_ids: PROJECTS }],
  'cordis.fundedByTopic': [{ largest: 10, topics: ['HORIZON-INV-2021-01-01', 'ENERGY.1', '1.1'] }],
  'cordis.getProjects': [{ projects: PROJECTS }],
  'cordis.identifyProjects': [{ projects: PROJECTS }],
  'cordis.organizationProfile': [{ joined_org_ids: [], latest: 20, org_ids: [1], partners: 20 }],
  'cordis.reference': CORDIS_REFERENCE_TOPICS.map((topic) => ({
    topic,
    filter: null,
    limit: 500,
    offset: 0,
  })),
  'cordis.searchDocuments': [null, 'batteries'].map((query) => ({
    query,
    deliverable_type: null,
    kinds: ['deliverable', 'report'],
    limit: 200,
    offset: 0,
    programmes: ['HORIZON', 'H2020', 'FP7', 'FP6'],
    project_ids: null,
  })),
};

const answersOf = (reads: Read) =>
  Object.entries(EVERYTHING).flatMap(([op, calls]) =>
    calls.map((args) => ({ op, answer: () => reads(op as ReadOpName, args) })),
  );

it('says which datasets are loaded, in the order they are loaded in', async () => {
  const reads = await cordisOf({
    reports: { FP6: [{ projectId: '6001', title: 'A report' }] },
    projects: { FP6: [{ id: '6001' }, { id: '6002' }], HORIZON: [{ id: '101000001' }] },
  });
  const loaded = (dataset: string, rows: number, revision: number) => ({
    dataset,
    rows,
    revision,
    loaded_at: SAMPLE_LOADED_AT,
    source_etag: null,
    source_last_modified: null,
  });
  expect(await reads('cordis.loaded', {})).toEqual({
    datasets: [
      loaded('projects:HORIZON', 1, 2),
      loaded('projects:FP6', 2, 1),
      loaded('reports:FP6', 1, 3),
    ],
    revision: 3,
  });
});

it('gives the date of each source file as received', async () => {
  const { datasets } = await read('cordis.loaded', {});
  expect(datasets).toHaveLength(15);
  expect(new Set(datasets.map((dataset) => dataset.source_last_modified))).toEqual(
    new Set(['Thu, 04 Jun 2026 09:00:00 GMT']),
  );
});

it('answers that nothing is loaded before the first load, and no other read', async () => {
  const reads = readsOver(tempMirror());
  expect(await reads('cordis.loaded', {})).toEqual({ datasets: [], revision: 0 });
  for (const { answer, op } of answersOf(reads)) {
    await expect(answer(), op).rejects.toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: { reason: 'mirror_building' },
    });
  }
});

it('never gives a VAT number, a street, a postcode, coordinates, or a contact link', async () => {
  // The one VAT number of the sample copy is there to be matched, so an answer could hold it.
  const [stored] = copy.cordis
    .prepare<{ org_id: number; vat_key: string }>(
      'SELECT org_id, vat_key FROM org WHERE vat_key IS NOT NULL',
    )
    .all();
  expect(stored?.vat_key).toBe('BE0999999999');
  const org_ids = [stored?.org_id ?? 0];
  const profile = { joined_org_ids: [], latest: 20, org_ids, partners: 20 };
  const answers = [
    await read('cordis.organizationProfile', profile),
    ...(await Promise.all(answersOf(read).map(({ answer }) => answer()))),
  ];
  const text = allText(answers);
  expect(text).toContain('EXAMPLE UNIVERSITY');
  expect(text).toContain('Antwerpen');
  expect(text).not.toMatch(/999[ .]?999|vat/i);
  for (const cell of Object.values(PRIVATE_CELLS)) expect(text).not.toContain(cell);
});
