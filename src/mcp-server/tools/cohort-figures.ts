/**
 * @fileoverview What a ranking of organizations and a funding total share beyond their filters:
 * terminated projects, the notices on money, and the look for a cause when nothing is counted.
 * @module mcp-server/tools/cohort-figures
 */

import { z } from '@cyanheads/mcp-ts-core';
import type {
  ProjectSearchValue,
  ResolvedCohort,
  TerminatedProjects,
} from '@/services/cohort/types.js';
import type { AmountCoverage, CallScope, FundingSums } from '@/services/mirror/types.js';
import { readCohort } from './cohort-answer.js';
import {
  countOf,
  type Funding,
  FundingSchema,
  formatCount,
  formatFunding,
  toFunding,
} from './money.js';
import { amountCoverageNotice, MIXED_BASIS_NOTICE } from './notices.js';

// --- Terminated projects ---

export const TerminatedSchema = z
  .object({
    projects: z.number().describe('Projects with the status TERMINATED.'),
    never_started: z.number().describe('Those of them that ended on or before their start date.'),
    funding: FundingSchema.describe('Their full commitment, which is not what they were paid.'),
  })
  .describe('Projects that were stopped early. The figures beside this include them.');

export type Terminated = z.infer<typeof TerminatedSchema>;

export function toTerminated({ funding, never_started, projects }: TerminatedProjects): Terminated {
  return { projects, never_started, funding: toFunding(funding) };
}

/** `2 projects (1 never started), €150,000 (money_basis: net); ...`, or `none`. */
export function formatTerminated({ funding, never_started, projects }: Terminated): string {
  if (projects === 0) return 'none';
  return `${countOf(projects, 'project', 'projects')} (${formatCount(never_started)} never started), ${formatFunding(funding)}`;
}

// --- Notices ---

/** What the sums leave out, and what a sum on two bases holds. */
export function moneyNotices(
  kind: FundingSums['kind'],
  coverage: readonly AmountCoverage[],
  sums: readonly Funding[],
): (string | null)[] {
  const isMixed = sums.some(({ money_basis }) => money_basis === 'mixed');
  return [amountCoverageNotice(kind, coverage), isMixed ? MIXED_BASIS_NOTICE : null];
}

/**
 * The projects behind an answer that counts nothing: how many there are, which `noProjectsNotice()`
 * explains when there are none. Rejects as `readCohort()` does.
 */
export function readCause(cohort: ResolvedCohort, call: CallScope): Promise<ProjectSearchValue> {
  const args = { cohort, limit: 1, offset: 0, sort: 'start_date' } as const;
  return readCohort('cordis.searchProjects', args, call);
}
