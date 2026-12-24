/**
 * @fileoverview Tests for the set of tools that each setting registers.
 * @module tests/mcp-server/tools/definitions/index.test
 */

import { validateDefinitions } from '@cyanheads/mcp-ts-core/linter';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { INSTRUCTIONS } from '@/mcp-server/instructions.js';
import { buildTools } from '@/mcp-server/tools/definitions/index.js';

const ALWAYS = [
  'euresearch_search_calls',
  'euresearch_get_calls',
  'euresearch_search_projects',
  'euresearch_get_projects',
  'euresearch_search_organizations',
  'euresearch_get_organization',
  'euresearch_analyze_funding',
  'euresearch_search_outputs',
  'euresearch_search_reports',
  'euresearch_list_reference',
];
const DATAFRAME = [
  'euresearch_dataframe_describe',
  'euresearch_dataframe_query',
  'euresearch_dataframe_drop',
];

type Tools = ReturnType<typeof buildTools>;

const namesOf = (tools: Tools) => tools.map(({ name }) => name);

/** Everything a client or an operator can read about the tools. */
function textOf(tools: Tools): string {
  return JSON.stringify(
    tools.map(({ description, enrichment, errors, input, name, output, title }) => [
      name,
      title,
      description,
      errors,
      z.toJSONSchema(input, { io: 'input' }),
      z.toJSONSchema(output),
      enrichment && z.toJSONSchema(z.object(enrichment)),
    ]),
  );
}

interface JsonSchema {
  enum?: unknown[];
  items?: JsonSchema;
  maxItems?: number;
  maxLength?: number;
  pattern?: string;
  properties?: Record<string, JsonSchema>;
  type?: string;
}

/** Paths of the texts and lists in a schema that can be of any length. */
function withoutMaximum(schema: JsonSchema, path: string): string[] {
  const { enum: values, items, maxItems, maxLength, pattern, properties = {}, type } = schema;
  const isOpen =
    (type === 'string' && !values && !pattern && maxLength === undefined) ||
    (type === 'array' && maxItems === undefined);
  return [
    ...(isOpen ? [path] : []),
    ...(items ? withoutMaximum(items, `${path}[]`) : []),
    ...Object.entries(properties).flatMap(([name, property]) =>
      withoutMaximum(property, `${path}.${name}`),
    ),
  ];
}

describe('buildTools', () => {
  it('has the dataframe tools only with staging', () => {
    expect(namesOf(buildTools({ staging: true, drop: true }))).toEqual([...ALWAYS, ...DATAFRAME]);
    expect(namesOf(buildTools({ staging: false, drop: true }))).toEqual(ALWAYS);
  });

  it('says nothing of SQL, staging, or dataframes without staging', () => {
    const words = /\b(?:sql|staged?|staging|dataframes?|canvas(?:_id)?|duckdb)\b/i;
    expect(textOf(buildTools({ staging: true, drop: false }))).toMatch(words);
    expect(textOf(buildTools({ staging: false, drop: false }))).not.toMatch(words);
    expect(INSTRUCTIONS).not.toMatch(words);
  });

  it.each([
    { staging: true, drop: true },
    { staging: true, drop: false },
    { staging: false, drop: false },
  ])('gives definitions that the framework takes without a warning: %o', (settings) => {
    const { errors, warnings } = validateDefinitions({ tools: buildTools(settings) });
    expect({ errors, warnings }).toEqual({ errors: [], warnings: [] });
  });

  it('has a maximum for every text and every list of an input', () => {
    const open = buildTools({ staging: true, drop: true }).flatMap(({ input, name }) =>
      withoutMaximum(
        z.toJSONSchema(input, { io: 'input' }) as JsonSchema,
        name.replace('euresearch_', ''),
      ),
    );
    // A query has its own, and an error of its own that says how to shorten it.
    expect(open).toEqual([
      'search_calls.query',
      'search_projects.query',
      'search_organizations.query',
      'analyze_funding.query',
      'search_outputs.query',
      'search_reports.query',
    ]);
  });

  it('refers only to tools that are there', () => {
    for (const settings of [
      { staging: true, drop: true },
      { staging: false, drop: false },
    ]) {
      const tools = buildTools(settings);
      const mentioned = new Set(`${textOf(tools)} ${INSTRUCTIONS}`.match(/euresearch_[a-z_]+/g));
      expect([...mentioned].filter((name) => !namesOf(tools).includes(name))).toEqual([]);
    }
  });
});
