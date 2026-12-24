/**
 * @fileoverview Property tests for every tool as a client calls it: whatever arguments it gets, the
 * answer has the declared form or is an error of a known kind, and no text of this machine is in it.
 * @module tests/fuzz/tools.fuzz.test
 */

import type { AnyToolDefinition, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { loadFc, zodToArbitrary } from '@cyanheads/mcp-ts-core/testing/fuzz';
import type fc from 'fast-check';
import { expect, it } from 'vitest';
import { analyzeFunding } from '@/mcp-server/tools/definitions/analyze-funding.tool.js';
import { dataframeDescribe } from '@/mcp-server/tools/definitions/dataframe-describe.tool.js';
import { dataframeDrop } from '@/mcp-server/tools/definitions/dataframe-drop.tool.js';
import { dataframeQuery } from '@/mcp-server/tools/definitions/dataframe-query.tool.js';
import { buildTools } from '@/mcp-server/tools/definitions/index.js';
import {
  answerPage,
  errorAnswer,
  organizationRecord,
  productRecord,
} from '../fixtures/openaire.js';
import { useToolServers } from '../helpers/tool-server.js';
import { htmlPage, installRoutes } from '../helpers/upstream.js';

const servers = useToolServers();

/** The canvas needs real timers. Every other tool waits for its upstreams in fake time. */
const dataframeTools: AnyToolDefinition[] = [dataframeDescribe, dataframeQuery, dataframeDrop];
const tools = [...buildTools({ drop: true, staging: false }), ...dataframeTools];

/** Texts that are right for one parameter or another, and some that no parameter expects. */
const TEXTS = [
  '101000001',
  '700001',
  '019991',
  '10.3030/800001',
  '900000001',
  'EXAMPLE UNIVERSITY',
  'FIELD STATION NORTH [NO]',
  'BE 0999.999.999',
  'HORIZON-INV-2026-01-01',
  'HORIZON',
  'h2020',
  'BE',
  'United Kingdom',
  'hydrogen NOT buses',
  '"hydrogen ferries"',
  '0000-0000-0000-001X',
  '2022-01-01',
  '2025-13-45',
  'SELECT 1',
  'summary',
  '',
  ' ',
  '\u201c\u2013\u2019',
  '# [x](y) `z` | <b>',
  '../../etc/passwd',
  '__proto__',
  '\u0000',
  '\ud800',
  'x'.repeat(3000),
];
/** What the tools over a canvas get beside its ID. */
const STATEMENTS = [
  'SELECT 1 AS one',
  'SELECT count(*) FROM projects',
  'SELECT * FROM nowhere',
  'DROP TABLE x',
  '',
];
const NUMBERS = [0, 1, 2, 25, 1000, 1_000_000];

/** Kinds of error that a caller can meet. Any other one is a fault of this server. */
const KNOWN_KINDS: readonly number[] = [
  JsonRpcErrorCode.InvalidParams,
  JsonRpcErrorCode.ValidationError,
  JsonRpcErrorCode.NotFound,
  JsonRpcErrorCode.ServiceUnavailable,
  JsonRpcErrorCode.RateLimited,
  JsonRpcErrorCode.Timeout,
  JsonRpcErrorCode.Conflict,
];

function answerAnything(request: Request): Response {
  const { host, pathname } = new URL(request.url);
  if (host !== 'api.openaire.eu') return htmlPage(404, 'Not found');
  if (/[^\x20-\x7e]/.test(decodeURIComponent(request.url))) return errorAnswer(400, 'Bad request');
  return answerPage([pathname.endsWith('organizations') ? organizationRecord() : productRecord()]);
}

/**
 * Up to four arguments beside the required ones. Most have a value that the schema of the argument
 * takes, since a call is refused at its first wrong one.
 */
function argumentsOf(
  random: typeof fc,
  tool: AnyToolDefinition,
  texts: readonly string[],
): fc.Arbitrary<object> {
  const values = [...texts, ...texts.map((text) => [text]), texts.slice(0, 3), ...NUMBERS, true];
  const { shape } = tool.input as unknown as { shape: Record<string, z.ZodType> };
  const fields = Object.entries(shape).map(([name, schema]) => {
    const accepted = values.filter((value) => schema.safeParse(value).success);
    const value = random.oneof(
      { weight: 12, arbitrary: random.constantFrom(...(accepted.length > 0 ? accepted : values)) },
      { weight: 6, arbitrary: zodToArbitrary(schema) },
      { weight: 1, arbitrary: random.constantFrom(...values) },
    );
    return { isRequired: !schema.safeParse(undefined).success, name, value };
  });
  const required = fields.filter(({ isRequired }) => isRequired);
  return random
    .subarray(fields, { maxLength: Math.min(4, fields.length) })
    .chain((some) =>
      random.record(
        Object.fromEntries([...some, ...required].map(({ name, value }) => [name, value])),
      ),
    );
}

it.each(tools.map((tool) => [tool.name, tool] as const))(
  '%s answers in the declared form, or fails with an error of a known kind',
  async (_, tool) => {
    const random = await loadFc();
    const staging = dataframeTools.includes(tool);
    const server = await servers.start({ staging });
    installRoutes({ match: /^/, respond: answerAnything });
    let texts: readonly string[] = TEXTS;
    if (staging) {
      const { data } = await server.answer(analyzeFunding({ staging }), { stage: true });
      if (!data.staged) throw new Error('Nothing was staged.');
      texts = [data.staged.canvas_id, ...STATEMENTS];
    }
    const seen = { answers: 0, errors: 0 };
    await random.assert(
      random.asyncProperty(argumentsOf(random, tool, texts), async (input) => {
        const { code, text } = await server.outcome(tool, input);
        seen[code === null ? 'answers' : 'errors'] += 1;
        expect(text).not.toBe('');
        expect(text).not.toMatch(/\/Users\/|\/private\/|\.ts:\d|node_modules/);
        if (code !== null) expect(KNOWN_KINDS, text).toContain(code);
      }),
      { numRuns: 300 },
    );
    // Arguments that always fail, or never, would prove little.
    expect(Math.min(seen.answers, seen.errors), JSON.stringify(seen)).toBeGreaterThan(0);
  },
  30_000,
);
