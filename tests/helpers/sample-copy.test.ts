/**
 * @fileoverview Checks that the sample copy holds what its documentation says, since tests of reads
 * take their expected totals from there.
 * @module tests/helpers/sample-copy.test
 */

import { expect, it } from 'vitest';
import { PROGRAMME_CODES } from '@/services/mirror/types.js';
import { useSampleCopy } from './sample-copy.js';

const copy = useSampleCopy();

const cordis = (sql: string) => copy.cordis.prepare(sql).all();
const calls = (sql: string) => copy.calls.prepare(sql).all();

it('holds every dataset, each with its own revision', () => {
  expect(cordis('SELECT dataset, rows, revision FROM loaded ORDER BY revision')).toEqual([
    { dataset: 'projects:HORIZON', rows: 2, revision: 1 },
    { dataset: 'projects:H2020', rows: 2, revision: 2 },
    { dataset: 'projects:FP7', rows: 2, revision: 3 },
    { dataset: 'projects:FP6', rows: 3, revision: 4 },
    { dataset: 'projects:FP5', rows: 1, revision: 5 },
    { dataset: 'projects:FP4', rows: 1, revision: 6 },
    { dataset: 'projects:FP3', rows: 1, revision: 7 },
    { dataset: 'projects:FP2', rows: 2, revision: 8 },
    { dataset: 'projects:FP1', rows: 1, revision: 9 },
    { dataset: 'deliverables:HORIZON', rows: 1, revision: 10 },
    { dataset: 'deliverables:H2020', rows: 2, revision: 11 },
    { dataset: 'reports:HORIZON', rows: 1, revision: 12 },
    { dataset: 'reports:H2020', rows: 1, revision: 13 },
    { dataset: 'reports:FP7', rows: 1, revision: 14 },
    { dataset: 'reports:FP6', rows: 1, revision: 15 },
  ]);
  expect(calls('SELECT dataset, rows, revision FROM loaded ORDER BY revision')).toEqual([
    { dataset: 'calls', rows: 6, revision: 1 },
    { dataset: 'call_details', rows: 3, revision: 2 },
    { dataset: 'project_calls', rows: 0, revision: 3 },
  ]);
});

it('holds projects of all nine programmes with the documented totals', () => {
  expect(cordis('SELECT DISTINCT prog FROM project ORDER BY pk')).toEqual(
    PROGRAMME_CODES.map((prog) => ({ prog })),
  );
  expect(cordis('SELECT COUNT(*) AS projects, SUM(grant_cents) AS cents FROM project')).toEqual([
    { projects: 15, cents: 1_790_000_050 },
  ]);
  expect(cordis('SELECT COUNT(*) AS rows FROM participation')).toEqual([{ rows: 26 }]);
  expect(cordis('SELECT COUNT(*) AS rows FROM org')).toEqual([{ rows: 9 }]);
});

it('holds the documented projects and shares of each organization', () => {
  const totals = cordis(
    `SELECT m.name, m.pic, COUNT(DISTINCT x.project_pk) AS projects,
       SUM(CASE WHEN x.pk < 80000000 THEN x.share_cents END) AS gross,
       SUM(CASE WHEN x.pk >= 80000000 THEN x.share_cents END) AS net
     FROM participation x JOIN org o USING (org_id) JOIN org m ON m.org_id = o.identity_id
     WHERE m.name_key <> '' GROUP BY m.org_id ORDER BY projects DESC, m.name`,
  );
  expect(totals).toEqual([
    {
      name: 'EXAMPLE UNIVERSITY',
      pic: '900000001',
      projects: 11,
      gross: 260_000_000,
      net: 550_000_025,
    },
    {
      name: 'SAMPLE INSTITUTE',
      pic: '900000002',
      projects: 5,
      gross: 190_000_000,
      net: 100_000_000,
    },
    { name: 'INVENTED MOTORS LTD', pic: '900000003', projects: 4, gross: null, net: 210_000_000 },
    { name: 'FIELD STATION NORTH', pic: null, projects: 2, gross: null, net: null },
    { name: "Université d'Essai", pic: '900000004', projects: 2, gross: null, net: 200_000_025 },
  ]);
  expect(
    cordis('SELECT name, project_count FROM org WHERE identity_id <> org_id ORDER BY name'),
  ).toEqual([
    { name: 'Example University', project_count: 8 },
    { name: 'Sample Institute', project_count: 2 },
  ]);
});

it('holds calls in every status with the documented budgets', () => {
  expect(
    calls(
      `SELECT topic, status, deadlines, deadline_model, budget_eur, budget_shared,
         expected_grants AS grants, min_grant_eur AS smallest, max_grant_eur AS largest, detail_loaded
       FROM call_topic ORDER BY topic`,
    ),
  ).toMatchObject([
    { topic: 'ERASMUS-INV-2026-TEAM', status: 'open', budget_eur: null, detail_loaded: 0 },
    {
      topic: 'H2020-INV-2019-1',
      status: 'closed',
      deadlines: '["2019-02-01","2020-02-01"]',
      deadline_model: 'two-stage',
    },
    { topic: 'HORIZON-INV-2021-01-01', status: 'closed', deadline_model: null },
    {
      topic: 'HORIZON-INV-2026-01-01',
      status: 'open',
      deadline_model: 'single-stage',
      budget_eur: 10_000_000,
      budget_shared: 0,
      grants: 4,
      smallest: 2_000_000,
      largest: 3_000_000,
    },
    {
      topic: 'HORIZON-INV-2026-01-02',
      status: 'open',
      deadlines: '["2026-03-10","2026-11-10"]',
      deadline_model: 'two-stage',
      budget_eur: 20_000_000,
      budget_shared: 1,
      grants: 5,
      smallest: 4_000_000,
      largest: 4_000_000,
    },
    {
      topic: 'HORIZON-INV-2026-01-03',
      status: 'upcoming',
      budget_eur: 20_000_000,
      budget_shared: 1,
      grants: 1,
    },
  ]);
});
