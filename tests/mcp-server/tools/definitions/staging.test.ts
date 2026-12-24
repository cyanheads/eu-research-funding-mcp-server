/**
 * @fileoverview Tests for staging the projects behind a total for SQL: that the tables add up to the
 * total, and what a canvas holds after a staging that fails, ends early, or meets another one.
 * @module tests/mcp-server/tools/definitions/staging.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { analyzeFunding } from '@/mcp-server/tools/definitions/analyze-funding.tool.js';
import { dataframeDescribe } from '@/mcp-server/tools/definitions/dataframe-describe.tool.js';
import { dataframeQuery } from '@/mcp-server/tools/definitions/dataframe-query.tool.js';
import { getCanvas } from '@/services/canvas/canvas-accessor.js';
import { STAGING_LIMITS } from '@/services/canvas/types.js';
import { type ToolServer, useToolServers } from '../../../helpers/tool-server.js';
import { unsaid } from '../../../helpers/unsaid.js';

const servers = useToolServers();
const analyze = analyzeFunding({ staging: true });

type Input = Partial<Parameters<typeof analyze.handler>[0]>;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const NEXT_STEP =
  'Call euresearch_dataframe_describe with this canvas_id for the columns, then euresearch_dataframe_query to run SQL.';
const FILTERED =
  'The table participations holds only the rows that meet the participant filters, not whole consortia. To see the partners too, stage again and choose the projects with with_organizations or with_countries, which keep every participant.';
const INCOMPLETE =
  'Tables are missing on this canvas. Either they are being staged right now, and this call shows them when repeated in a few seconds, or staging failed, and euresearch_analyze_funding with stage set to true and this canvas_id stages them again.';

/** Canvases that exist for the caller of these tests. */
const canvases = () => getCanvas().countForTenant(createMockContext());

async function stage(server: ToolServer, input: Input): Promise<string> {
  const { data } = await server.answer(analyze, { ...input, stage: true });
  if (!data.staged) throw new Error('Nothing was staged.');
  return data.staged.canvas_id;
}

/** What a canvas holds: the filters and the rows of each table. */
async function heldBy(server: ToolServer, canvas_id: string) {
  const { data } = await server.answer(dataframeDescribe, { canvas_id });
  return {
    filters: data.applied_filters,
    notice: data.notice,
    rows: Object.fromEntries(data.tables.map(({ name, row_count }) => [name, row_count])),
  };
}

const HELD_H2020 = {
  filters: { programmes: ['H2020'] },
  notice: undefined,
  rows: { projects: 2, participations: 5 },
};
const HELD_HORIZON = {
  filters: { programmes: ['HORIZON'] },
  notice: undefined,
  rows: { projects: 2, participations: 3 },
};
const HELD_NOTHING = { filters: undefined, notice: INCOMPLETE, rows: {} };

/** Runs `then` before the first `times` reads of participations, which come after the projects. */
function beforeParticipations(times: number, then: () => Promise<void> | void) {
  let left = times;
  return async (op: string) => {
    if (op !== 'cordis.participationRows' || left === 0) return;
    left -= 1;
    await then();
  };
}

// --- Adding up ---

describe('staged tables', () => {
  it('come with the total, on both surfaces', async () => {
    const server = await servers.start({ staging: true });
    const { data, text } = await server.answer(analyze, { programmes: ['HORIZON'], stage: true });
    expect(data.total).toMatchObject({ projects: 2, participations: 3 });
    expect(data.staged).toEqual({
      canvas_id: expect.stringMatching(/^[\w-]{10}$/),
      expires_at: '2026-06-16T08:00:00.000Z',
      tables: [
        { name: 'projects', row_count: 2 },
        { name: 'participations', row_count: 3 },
      ],
      next_step: NEXT_STEP,
    });
    expect(data).not.toHaveProperty('notice');
    expect(unsaid(data.staged, text)).toEqual([]);
    expect(text).toContain(`- canvas_id: \`${data.staged?.canvas_id}\`, kept until 2026-06-16T`);
  });

  /** Whole grants are in `projects`, and shares in `participations`. */
  const [GRANTS, SHARES] = ['max_eu_contribution_eur', 'eu_contribution_eur'] as const;

  it.each<[string, Input, typeof GRANTS | typeof SHARES, number, projects: number, rows: number]>([
    ['everything', {}, GRANTS, 17_900_000.5, 15, 26],
    ['a programme', { programmes: ['H2020'] }, GRANTS, 4_100_000, 2, 5],
    ['words', { query: 'batteries', match: 'any' }, GRANTS, 10_500_000.5, 3, 7],
    ['whole consortia', { with_organizations: ['900000004'] }, GRANTS, 9_000_000.5, 2, 6],
    ['terminated projects', { status: 'terminated' }, GRANTS, 100_000, 1, 1],
    ['net shares', { country: 'GB' }, SHARES, 2_100_000, 4, 4],
    [
      'net and gross shares',
      { organizations: ['Example University'] },
      SHARES,
      8_100_000.25,
      11,
      11,
    ],
    ['gross shares', { country: 'DE', programmes: ['FP6', 'FP7'] }, SHARES, 1_900_000, 4, 4],
    [
      'a grouping by country',
      { programmes: ['HORIZON'], group_by: ['country'] },
      SHARES,
      6_500_000.5,
      2,
      3,
    ],
  ])('add up to the total for %s', async (_, input, column, euros, projects, rows) => {
    const server = await servers.start({ staging: true });
    const { data } = await server.answer(analyze, { ...input, stage: true });
    expect(data.total).toMatchObject({
      projects,
      participations: rows,
      funding: { eu_contribution_eur: euros },
    });
    const table = column === GRANTS ? 'projects' : 'participations';
    const { data: sum } = await server.answer(dataframeQuery, {
      canvas_id: data.staged?.canvas_id ?? '',
      sql: `SELECT round(sum(${column}), 2) AS euros, count(${column})::INTEGER AS published,
          (SELECT count(*)::INTEGER FROM projects) AS projects,
          (SELECT count(*)::INTEGER FROM participations) AS participations,
          (SELECT count(*)::INTEGER FROM participations WHERE project_id NOT IN (SELECT project_id FROM projects)) AS strays,
          (SELECT count(*)::INTEGER FROM projects WHERE status = 'TERMINATED') AS terminated
        FROM ${table}`,
    });
    expect(sum.rows).toEqual([
      {
        euros,
        published: data.total.funding.amounts_published,
        projects,
        participations: rows,
        strays: 0,
        terminated: data.total.terminated.projects,
      },
    ]);
  });

  it('give the groups of the answer when they are grouped in SQL, on each basis', async () => {
    const server = await servers.start({ staging: true });
    const { data } = await server.answer(analyze, { group_by: ['country'], stage: true });
    const inAnswer = data.groups.map(({ funding, key }) => [
      key[0]?.code,
      funding.gross_part_eur ??
        (funding.money_basis === 'gross' ? funding.eu_contribution_eur : null),
      funding.net_part_eur ?? (funding.money_basis === 'net' ? funding.eu_contribution_eur : null),
    ]);
    const { data: inSql } = await server.answer(dataframeQuery, {
      canvas_id: data.staged?.canvas_id ?? '',
      sql: `SELECT country,
          round(sum(eu_contribution_eur) FILTER (money_basis = 'gross'), 2) AS gross,
          round(sum(eu_contribution_eur) FILTER (money_basis = 'net'), 2) AS net
        FROM participations GROUP BY country`,
    });
    const expected = [
      ['BE', 2_600_000, 5_500_000.25],
      ['DE', 1_900_000, 1_000_000],
      ['FR', null, 2_000_000.25],
      ['IT', null, null],
      ['NO', null, null],
      ['UK', null, 2_100_000],
    ];
    expect(inAnswer.toSorted()).toEqual(expected);
    expect(inSql.rows.map(({ country, gross, net }) => [country, gross, net]).toSorted()).toEqual(
      expected,
    );
  });

  it('say when they leave partners out', async () => {
    const server = await servers.start({ staging: true });
    const one = await server.answer(analyze, {
      country: 'FR',
      programmes: ['HORIZON'],
      stage: true,
    });
    expect(one.data.notice).toBe(FILTERED);
    const all = { with_countries: ['FR'], programmes: ['HORIZON'], stage: true };
    expect((await server.answer(analyze, all)).data).not.toHaveProperty('notice');
  });
});

describe('nothing is staged', () => {
  it('without stage, and a canvas_id then says why', async () => {
    const server = await servers.start({ staging: true });
    const plain = await server.answer(analyze, { programmes: ['HORIZON'], canvas_id: '' as never });
    expect(plain.data).not.toHaveProperty('staged');
    expect(plain.data).not.toHaveProperty('notice');
    const named = await server.answer(analyze, {
      programmes: ['HORIZON'],
      canvas_id: 'AAAAAAAAAA',
    });
    expect(named.data).not.toHaveProperty('staged');
    expect(named.data.notice).toBe(
      'Nothing was staged. canvas_id has an effect only with stage set to true.',
    );
    expect(canvases()).toBe(0);
  });

  it('when no project is counted, and what the canvas held stays', async () => {
    const server = await servers.start({ staging: true });
    const canvas_id = await stage(server, { programmes: ['H2020'] });
    const input = { query: 'submarines', programmes: ['H2020'], stage: true, canvas_id };
    const { data, text } = await server.answer(analyze, input);
    expect(data).not.toHaveProperty('staged');
    expect(data.notice).toMatch(
      /^Nothing was staged, since no project is counted\. No project meets/,
    );
    expect(text).not.toContain('### Tables for SQL');
    expect(await heldBy(server, canvas_id)).toEqual(HELD_H2020);
  });

  it('above the limits, before anything on the canvas changes, and a narrower call works', async () => {
    expect(STAGING_LIMITS).toEqual({ projects: 65_000, participations: 350_000 });
    const real = { ...STAGING_LIMITS };
    onTestFinished(() => void Object.assign(STAGING_LIMITS, real));
    const server = await servers.start({ staging: true });
    const canvas_id = await stage(server, { programmes: ['HORIZON'] });
    for (const limits of [
      { projects: 14, participations: 26 },
      { projects: 15, participations: 25 },
    ]) {
      Object.assign(STAGING_LIMITS, limits);
      const failure = await server.failure(analyze, { stage: true, canvas_id });
      expect(failure).toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        reason: 'cohort_too_large_to_stage',
        message: `These filters select 15 projects and 26 participations. At most ${limits.projects} projects and ${limits.participations} participations can be staged.`,
        hint: 'Narrow the filters, for example to one programme, and call again with stage set to true.',
      });
    }
    expect(await heldBy(server, canvas_id)).toEqual(HELD_HORIZON);
    expect(await heldBy(server, await stage(server, { programmes: ['H2020'] }))).toEqual(
      HELD_H2020,
    );
    Object.assign(STAGING_LIMITS, { projects: 15, participations: 26 });
    await stage(server, {});
  });

  it('when the engine cannot load, whatever the canvas_id, and the call works without', async () => {
    const server = await servers.start({ staging: true });
    vi.spyOn(getCanvas(), 'healthCheck').mockResolvedValue(false);
    for (const canvas_id of [undefined, 'AAAAAAAAAA']) {
      const input = { programmes: ['H2020'], stage: true, ...(canvas_id && { canvas_id }) };
      expect(await server.failure(analyze, input)).toMatchObject({
        code: JsonRpcErrorCode.ConfigurationError,
        reason: 'staging_unavailable',
        hint: 'Repeat the call without stage and use group_by instead.',
      });
    }
    const { data } = await server.answer(analyze, { programmes: ['H2020'], group_by: ['status'] });
    expect(data.groups_total).toBe(2);
  });

  it('when every canvas is in use, and the same call works later', async () => {
    vi.stubEnv('CANVAS_MAX_CANVASES_PER_TENANT', '1');
    const failures: unknown[] = [];
    const input = { programmes: ['HORIZON'], stage: true };
    const server: ToolServer = await servers.start({
      staging: true,
      // The first canvas is being filled.
      beforeRead: beforeParticipations(1, async () => {
        failures.push(await server.failure(analyze, input));
      }),
    });
    const canvas_id = await stage(server, { programmes: ['H2020'] });
    expect(failures).toMatchObject([
      {
        code: JsonRpcErrorCode.RateLimited,
        reason: 'canvas_capacity_exhausted',
        hint: 'Repeat the call in a few seconds, or pass the canvas_id of an earlier staged result.',
      },
    ]);
    expect(await heldBy(server, canvas_id)).toEqual(HELD_H2020);
    expect(await heldBy(server, await stage(server, input))).toEqual(HELD_HORIZON);
  });
});

describe('without room for another canvas', () => {
  it('the one unused for longest goes, whatever used the others', async () => {
    vi.stubEnv('CANVAS_MAX_CANVASES_PER_TENANT', '3');
    const server = await servers.start({ staging: true });
    const described = await stage(server, { programmes: ['H2020'] });
    const queried = await stage(server, { programmes: ['H2020'] });
    const unused = await stage(server, { programmes: ['H2020'] });
    await heldBy(server, described);
    await server.answer(dataframeQuery, { canvas_id: queried, sql: 'SELECT 1' });

    const added = await stage(server, { programmes: ['HORIZON'] });
    expect(canvases()).toBe(3);
    const gone = await server.failure(dataframeDescribe, { canvas_id: unused });
    expect(gone.reason).toBe('canvas_not_found');
    expect(await heldBy(server, described)).toEqual(HELD_H2020);
    expect(await heldBy(server, queried)).toEqual(HELD_H2020);
    expect(await heldBy(server, added)).toEqual(HELD_HORIZON);
  });
});

// --- The same canvas again ---

describe('a canvas that the caller names', () => {
  it('gets the new tables in place of the old, filters and rows alike', async () => {
    const server = await servers.start({ staging: true });
    const canvas_id = await stage(server, { programmes: ['H2020'] });
    const { data } = await server.answer(analyze, {
      programmes: ['HORIZON'],
      stage: true,
      canvas_id,
    });
    expect(data.staged?.canvas_id).toBe(canvas_id);
    expect(await heldBy(server, canvas_id)).toEqual(HELD_HORIZON);
    const sql = 'SELECT DISTINCT programme FROM projects JOIN participations USING (project_id)';
    const { data: found } = await server.answer(dataframeQuery, { canvas_id, sql });
    expect(found.rows).toEqual([{ programme: 'HORIZON' }]);
    expect(canvases()).toBe(1);
  });

  it('ends whole when two calls stage onto it at once', async () => {
    const server = await servers.start({ staging: true });
    const canvas_id = await stage(server, {});
    await Promise.all([
      stage(server, { programmes: ['H2020'], canvas_id }),
      stage(server, { programmes: ['HORIZON'], canvas_id }),
    ]);
    const held = await heldBy(server, canvas_id);
    expect([HELD_H2020, HELD_HORIZON]).toContainEqual(held);
    const sql = 'SELECT DISTINCT programme FROM projects';
    const { data } = await server.answer(dataframeQuery, { canvas_id, sql });
    expect(data.rows).toEqual([{ programme: held.filters?.programmes?.[0] }]);
  });

  it('keeps the tables of the one that worked when another fails beside it', async () => {
    let isArmed = false;
    const server = await servers.start({
      staging: true,
      beforeRead: async (op) => {
        if (op !== 'cordis.participationRows' || !isArmed) return;
        isArmed = false;
        throw new Error('The file is locked.');
      },
    });
    const canvas_id = await stage(server, {});
    isArmed = true;
    const input = { programmes: ['H2020'], stage: true, canvas_id };
    const [first, second] = await Promise.allSettled([
      server.answer(analyze, input),
      server.answer(analyze, input),
    ]);
    expect([first.status, second.status].toSorted()).toEqual(['fulfilled', 'rejected']);
    // The one that failed goes first or last. Last, it leaves none, and says so.
    const held = await heldBy(server, canvas_id);
    expect([HELD_H2020, HELD_NOTHING]).toContainEqual(held);
    expect(await heldBy(server, await stage(server, input))).toEqual(HELD_H2020);
  });

  it('is described as incomplete while it is filled', async () => {
    let canvas_id = '';
    const during: unknown[] = [];
    const server: ToolServer = await servers.start({
      staging: true,
      beforeRead: async (op) => {
        if (op === 'cordis.participationRows' && canvas_id)
          during.push(await heldBy(server, canvas_id));
      },
    });
    canvas_id = await stage(server, { programmes: ['HORIZON'] });
    await stage(server, { programmes: ['H2020'], canvas_id });
    expect(during).toEqual([{ filters: undefined, notice: INCOMPLETE, rows: { projects: 2 } }]);
  });
});

// --- Failures ---

describe('a staging that fails half-way', () => {
  const locked = () => {
    throw new Error('The file is locked.');
  };

  it('leaves no canvas of its own', async () => {
    const beforeRead = beforeParticipations(1, locked);
    const server = await servers.start({ staging: true, beforeRead });
    await server.failure(analyze, { programmes: ['H2020'], stage: true });
    expect(canvases()).toBe(0);
    expect(await heldBy(server, await stage(server, { programmes: ['H2020'] }))).toEqual(
      HELD_H2020,
    );
  });

  it('leaves the canvas of the caller empty, which is said, and it can be filled again', async () => {
    let fail = false;
    const server = await servers.start({
      staging: true,
      beforeRead: (op) => {
        if (fail && op === 'cordis.participationRows') locked();
      },
    });
    const canvas_id = await stage(server, { programmes: ['HORIZON'] });
    fail = true;
    await server.failure(analyze, { programmes: ['H2020'], stage: true, canvas_id });
    expect(await heldBy(server, canvas_id)).toEqual(HELD_NOTHING);
    const sql = 'SELECT * FROM projects';
    expect((await server.failure(dataframeQuery, { canvas_id, sql })).reason).toBe('missing_table');
    fail = false;
    await stage(server, { programmes: ['H2020'], canvas_id });
    expect(await heldBy(server, canvas_id)).toEqual(HELD_H2020);
  });

  it.each(['a new canvas', 'the canvas of the caller'])(
    'since its caller left, on %s',
    async (which) => {
      const caller = new AbortController();
      let isLeaving = false;
      const server = await servers.start({
        staging: true,
        beforeRead: (op) => {
          if (isLeaving && op === 'cordis.participationRows')
            caller.abort(new Error('The caller left.'));
        },
      });
      const named =
        which === 'a new canvas' ? undefined : await stage(server, { programmes: ['HORIZON'] });
      isLeaving = true;
      const { code } = await server.failure(
        analyze,
        { programmes: ['H2020'], stage: true, ...(named && { canvas_id: named }) },
        { signal: caller.signal },
      );
      expect(code).toBe(JsonRpcErrorCode.RequestCancelled);
      expect(canvases()).toBe(named ? 1 : 0);
      if (named) expect(await heldBy(server, named)).toEqual(HELD_NOTHING);
    },
  );
});

describe('data that is replaced while it is staged', () => {
  const records = { projects: { HORIZON: [{ id: '101000009', ecMaxContribution: '500' }] } };

  it.each([
    [1, 'a new canvas'],
    [1, 'the canvas of the caller'],
  ])('%i time is staged again as a whole on %s', async (_, which) => {
    let times = 0;
    const server: ToolServer = await servers.start({
      staging: true,
      records,
      beforeRead: async (op) => {
        if (op !== 'cordis.participationRows' || times === 0) return;
        times -= 1;
        await server.replaceCopy('cordis');
      },
    });
    const named = which === 'a new canvas' ? undefined : await stage(server, {});
    times = 1;
    const canvas_id = await stage(server, named ? { canvas_id: named } : {});
    if (named) expect(canvas_id).toBe(named);
    expect((await heldBy(server, canvas_id)).rows).toEqual({ projects: 1, participations: 1 });
    expect(canvases()).toBe(1);
  });

  it('twice ends the call with advice to repeat it, and leaves no canvas', async () => {
    const replace = async () => await server.replaceCopy('cordis');
    const server: ToolServer = await servers.start({
      staging: true,
      records,
      beforeRead: beforeParticipations(2, replace),
    });
    expect(await server.failure(analyze, { stage: true })).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      reason: 'mirror_building',
      hint: 'Repeat this call in 30 seconds. Progress is in euresearch_list_reference with topic coverage.',
    });
    expect(canvases()).toBe(0);
    await stage(server, {});
  });
});
