/**
 * @fileoverview Decides whether a cohort's money is whole grants or shares, and counts how many of
 * those amounts each programme publishes.
 * @module services/cohort/amount-coverage
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { programmeKeyRange } from '@/services/mirror/programmes.js';
import type { AmountCoverage, FundingSums } from '@/services/mirror/types.js';
import { COHORT_PARTICIPATIONS, countedOnly } from './cohort-table.js';
import { isParticipantKey } from './group-keys.js';
import type { CompiledCohort, GroupKey } from './types.js';

/** What the money of a sum is: whole grants of projects, or the shares of participants. */
export type SumKind = FundingSums['kind'];

/** Whole grants without a participant filter and without a participant-level key, else shares. */
export function sumKindOf(
  { participantWhere }: Pick<CompiledCohort, 'participantWhere'>,
  keys: readonly GroupKey[],
): SumKind {
  return participantWhere === null && !keys.some(isParticipantKey) ? 'grant' : 'share';
}

/**
 * Published and expected amounts per programme, oldest first. Programmes without an amount in scope
 * are left out.
 */
export function readCoverage(
  db: SqliteHandle,
  compiled: CompiledCohort,
  kind: SumKind,
): AmountCoverage[] {
  const [amounts, params] =
    kind === 'grant'
      ? [
          'COUNT(p.grant_cents) AS published FROM coh c CROSS JOIN project p ON p.pk = c.project_pk WHERE 1',
          [],
        ]
      : [
          `COUNT(x.share_cents) AS published FROM ${COHORT_PARTICIPATIONS} WHERE ${countedOnly(compiled)}`,
          compiled.participantParams,
        ];
  const read = db.prepare<Omit<AmountCoverage, 'programme'>>(
    `SELECT COUNT(*) AS in_scope, ${amounts} AND c.project_pk BETWEEN ? AND ?`,
  );
  return compiled.programmes.flatMap((programme) => {
    const { first, last } = programmeKeyRange(programme);
    const counts = read.get(...params, first, last);
    return counts && counts.in_scope > 0 ? [{ programme, ...counts }] : [];
  });
}
