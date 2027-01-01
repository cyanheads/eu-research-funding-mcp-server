/**
 * @fileoverview Independence of the grant and project datasets and validation of project pages.
 * @module tests/services/calls/project-calls.test
 */

import { expect, it } from 'vitest';
import { createCallsStore } from '@/services/calls/calls-store.js';
import { loadProjectCalls, readProjectCalls } from '@/services/calls/project-calls.js';
import { listedGrant } from '../../fixtures/portal.js';
import {
  projectFacetResponse,
  projectHit,
  projectPageResponse,
} from '../../fixtures/project-calls.js';
import { createCallsFile, TODAY } from '../../helpers/calls-file.js';
import { callScope } from '../../helpers/live-request.js';
import { answerRequests } from '../../helpers/upstream.js';

it.each([
  { type: ['0'] },
  { status: ['999'] },
  { frameworkProgramme: ['999'] },
  { deadlineDate: ['2026-02-30T01:00:00Z'] },
  { budget: ['abc'] },
  { projectId: [] },
])('rejects malformed project calls %j', async (metadata) => {
  answerRequests(projectFacetResponse(), projectPageResponse([projectHit('1', metadata)]));
  await expect(readProjectCalls(callScope())).rejects.toMatchObject({
    data: { reason: 'unexpected_format' },
  });
});

it('validates each reference against its call number', async () => {
  answerRequests(
    projectFacetResponse(),
    projectPageResponse([projectHit('1'), projectHit('2', { callccm2Id: ['1'] })]),
  );
  await expect(readProjectCalls(callScope())).rejects.toMatchObject({
    data: { reason: 'unexpected_format' },
  });
});

it('keeps retained project calls out of grant refresh and preserves grant topics on project replacement', async () => {
  const file = await createCallsFile();
  const server = createCallsStore(file.db);
  const row = projectHit('42', { budget: ['0'], frameworkProgramme: ['5'] });
  answerRequests(projectFacetResponse(), projectPageResponse([row]));
  const records = await readProjectCalls(callScope());
  file.transaction((db) => loadProjectCalls(db, records));
  file.loadList([listedGrant({ identifier: 'EU-1', status: { abbreviation: 'Closed' } })]);
  expect(await file.loadDetails()).toEqual({ rows: 0 });
  const lookup = () =>
    server.get({ topics: ['42', 'EU-1'], today: TODAY }).lookups.map((item) => item.call);
  expect(lookup()).toMatchObject([
    { topic: '42', programme: 'H2020', budget_eur: 0 },
    { topic: 'EU-1' },
  ]);
  file.transaction((db) => loadProjectCalls(db, []));
  expect(lookup()).toMatchObject([null, { topic: 'EU-1' }]);
});
