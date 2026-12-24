/**
 * @fileoverview The tools this server registers, as its settings ask for them.
 * @module mcp-server/tools/definitions
 */

import { type AnyToolDefinition, disabledTool } from '@cyanheads/mcp-ts-core';
import { analyzeFunding } from './analyze-funding.tool.js';
import { dataframeDescribe } from './dataframe-describe.tool.js';
import { dataframeDrop } from './dataframe-drop.tool.js';
import { dataframeQuery } from './dataframe-query.tool.js';
import { getCalls } from './get-calls.tool.js';
import { getOrganization } from './get-organization.tool.js';
import { getProjects } from './get-projects.tool.js';
import { listReference } from './list-reference.tool.js';
import { searchCalls } from './search-calls.tool.js';
import { searchOrganizations } from './search-organizations.tool.js';
import { searchOutputs } from './search-outputs.tool.js';
import { searchProjects } from './search-projects.tool.js';
import { searchReports } from './search-reports.tool.js';

export interface ToolSettings {
  /** Whether callers can delete a staged canvas. */
  drop: boolean;
  /**
   * Whether the rows behind a total can be staged for SQL. When not, the dataframe tools are left
   * out, and no text of the others mentions them.
   */
  staging: boolean;
}

/** Every tool, in the order a client lists them. */
export function buildTools({ drop, staging }: ToolSettings): AnyToolDefinition[] {
  const dataframeTools = [
    dataframeDescribe,
    dataframeQuery,
    drop
      ? dataframeDrop
      : disabledTool(dataframeDrop, {
          reason: 'Deleting staged tables is off. They expire on their own.',
          hint: 'EURESEARCH_DATAFRAME_DROP_ENABLED=true',
        }),
  ];
  return [
    searchCalls,
    getCalls,
    searchProjects,
    getProjects,
    searchOrganizations,
    getOrganization,
    analyzeFunding({ staging }),
    searchOutputs,
    searchReports,
    listReference,
    ...(staging ? dataframeTools : []),
  ];
}
