/**
 * @fileoverview The two tables that staging writes for SQL: their columns, what each column means,
 * and the limits. The rows are the ones the totals count.
 * @module services/canvas/types
 */

import type { ColumnSchema } from '@cyanheads/mcp-ts-core/canvas';
import type { ResolvedCohort } from '@/services/cohort/types.js';

/** Most rows that can be staged. Above either, nothing is. */
export const STAGING_LIMITS = { projects: 65_000, participations: 350_000 } as const;

/** Rows in one batch between a reader worker and the canvas. */
export const STAGING_BATCH_ROWS = 2_000;

/** What to do with a staged canvas, returned with it. */
export const STAGED_NEXT_STEP =
  'Call euresearch_dataframe_describe with this canvas_id for the columns, then euresearch_dataframe_query to run SQL.';

/** How to add up the money columns. Returned with the column list. */
export const MONEY_NOTE =
  "Euro columns are floating-point numbers, so wrap a sum in round(..., 2). max_eu_contribution_eur is per project: sum it from projects, never after a join to participations. eu_contribution_eur holds two measures when money_basis has both net and gross: net is the participant's own share, and gross also counts money passed to linked third parties, so report them apart.";

/** A row of `projects`. Dates are `YYYY-MM-DD` and amounts euros. */
export interface StagedProjectRow {
  acronym: string | null;
  call: string | null;
  end_date: string | null;
  funding_scheme: string | null;
  max_eu_contribution_eur: number | null;
  never_started: boolean;
  organization_count: number;
  programme: string;
  programme_part: string | null;
  project_id: string;
  signed_date: string | null;
  start_date: string | null;
  start_year: number | null;
  status: string | null;
  termination_date: string | null;
  title: string;
  topic: string | null;
  total_cost_eur: number | null;
}

/** A row of `participations`. Amounts are euros. */
export interface StagedParticipationRow {
  activity_type: string | null;
  city: string | null;
  country: string | null;
  eu_contribution_eur: number | null;
  gross_eu_contribution_eur: number | null;
  money_basis: string;
  net_eu_contribution_eur: number | null;
  nuts: string | null;
  organization: string;
  organization_id: number;
  participation_ended: boolean | null;
  pic: string | null;
  project_id: string;
  role: string;
  sme: boolean | null;
}

/** A column with what it means, for the description of a staged table. */
export interface StagedColumn extends ColumnSchema {
  meaning: string;
}

/** Columns in table order, one for each field of the row type and no other. */
type ColumnsOf<Row> = { readonly [Name in keyof Row & string]: Omit<StagedColumn, 'name'> };

function columns<Row>(definition: ColumnsOf<Row>): readonly StagedColumn[] {
  return Object.entries<Omit<StagedColumn, 'name'>>(definition).map(([name, column]) => ({
    name,
    ...column,
  }));
}

/** Columns of `projects`: one row per project counted. */
export const STAGED_PROJECT_COLUMNS = columns<StagedProjectRow>({
  project_id: { type: 'VARCHAR', nullable: false, meaning: 'Grant number' },
  acronym: { type: 'VARCHAR', meaning: 'Acronym' },
  title: { type: 'VARCHAR', nullable: false, meaning: 'Title' },
  programme: { type: 'VARCHAR', nullable: false, meaning: 'Framework programme code' },
  programme_part: { type: 'VARCHAR', meaning: 'Code of the main programme part' },
  call: { type: 'VARCHAR', meaning: 'Call code' },
  topic: { type: 'VARCHAR', meaning: 'Code of the first topic' },
  funding_scheme: { type: 'VARCHAR', meaning: 'Funding scheme code' },
  status: { type: 'VARCHAR', meaning: 'SIGNED, CLOSED, or TERMINATED; mostly null before FP7' },
  start_date: { type: 'DATE', meaning: 'Start date' },
  end_date: { type: 'DATE', meaning: 'End date' },
  termination_date: { type: 'DATE', meaning: 'Date the grant was terminated' },
  signed_date: { type: 'DATE', meaning: 'Date the grant was signed; null before H2020' },
  start_year: { type: 'INTEGER', meaning: 'Year of the start date' },
  never_started: {
    type: 'BOOLEAN',
    nullable: false,
    meaning: 'Terminated on or before the start date',
  },
  max_eu_contribution_eur: {
    type: 'DOUBLE',
    meaning: 'The whole grant in euros; null when not published',
  },
  total_cost_eur: {
    type: 'DOUBLE',
    meaning: 'EU money and other costs in euros; null when not published',
  },
  organization_count: {
    type: 'INTEGER',
    nullable: false,
    meaning: 'Organizations in the whole project',
  },
});

/** Columns of `participations`: one row per participation counted. */
export const STAGED_PARTICIPATION_COLUMNS = columns<StagedParticipationRow>({
  project_id: { type: 'VARCHAR', nullable: false, meaning: 'Grant number, to join to projects' },
  pic: { type: 'VARCHAR', meaning: 'Organization identifier; mostly null before FP7' },
  organization: {
    type: 'VARCHAR',
    nullable: false,
    meaning: 'Legal name; "Not available" where none is published',
  },
  organization_id: {
    type: 'INTEGER',
    nullable: false,
    meaning:
      'Same in every row of one organization, so count(DISTINCT organization_id) is what totals count. For this canvas only: pass pic or name to other tools',
  },
  country: { type: 'VARCHAR', meaning: 'EU country code; Greece is EL, the United Kingdom UK' },
  city: { type: 'VARCHAR', meaning: 'City' },
  nuts: { type: 'VARCHAR', meaning: 'NUTS region code; null before FP7' },
  role: { type: 'VARCHAR', nullable: false, meaning: 'Role in the project' },
  activity_type: { type: 'VARCHAR', meaning: 'HES, REC, PRC, PUB, or OTH; mostly null before FP7' },
  sme: { type: 'BOOLEAN', meaning: 'Small or medium-sized enterprise; null before H2020' },
  eu_contribution_eur: {
    type: 'DOUBLE',
    meaning: 'The share that totals count, in euros, on the basis in money_basis',
  },
  money_basis: { type: 'VARCHAR', nullable: false, meaning: 'net, gross, or not_published' },
  net_eu_contribution_eur: { type: 'DOUBLE', meaning: 'CORDIS netEcContribution in euros' },
  gross_eu_contribution_eur: { type: 'DOUBLE', meaning: 'CORDIS ecContribution in euros' },
  participation_ended: {
    type: 'BOOLEAN',
    meaning: 'The participation ended before the project did',
  },
});

/** Staged tables by name. */
export const STAGED_TABLES = {
  projects: STAGED_PROJECT_COLUMNS,
  participations: STAGED_PARTICIPATION_COLUMNS,
} as const;

export type StagedTableName = keyof typeof STAGED_TABLES;

export interface StageCohortRequest {
  /** Canvas to stage onto, replacing its two tables, or null for a new one. */
  canvas_id: string | null;
  cohort: ResolvedCohort;
  /** From the total of the same cohort, so the limits are checked before any row is read. */
  counts: { participations: number; projects: number };
}

export interface StagedCohort {
  canvas_id: string;
  /** ISO 8601 time. Every use of the canvas moves it back. */
  expires_at: string;
  /** {@link STAGED_NEXT_STEP}. */
  next_step: string;
  tables: { name: StagedTableName; row_count: number }[];
}
