/**
 * @fileoverview Reads a cohort's projects and participations in batches, as staging writes them.
 * @module services/cohort/staged-rows
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import {
  STAGING_BATCH_ROWS,
  type StagedParticipationRow,
  type StagedProjectRow,
} from '@/services/canvas/types.js';
import { toFlag } from '@/services/cordis/project-records.js';
import { assertSameCopy } from '@/services/mirror/one-copy.js';
import { shareBasis } from '@/services/mirror/programmes.js';
import { fileRevision } from '@/services/mirror/schema.js';
import type { ProgrammeCode } from '@/services/mirror/types.js';
import { COHORT_PARTICIPATIONS, countedOnly, fillCohort } from './cohort-table.js';
import { compileCohort } from './compile-cohort.js';
import type { CompiledCohort, ResolvedCohort } from './types.js';

/** One table to stage. `Source` is a row as stored, with the keys that say where a batch ended. */
interface StagedTable<Source, Row> {
  /** Prepares a read of the batch after a row, or of the first one. */
  reader(db: SqliteHandle, compiled: CompiledCohort): (last: Source | undefined) => Source[];
  toRow(source: Source): Row;
}

/**
 * Yields the rows of a table, all from one transaction that stays open between batches. It ends with
 * a rollback, since the temporary table is all that it wrote.
 */
function* readInBatches<Source, Row>(
  db: SqliteHandle,
  cohort: ResolvedCohort,
  table: StagedTable<Source, Row>,
): Generator<Row[]> {
  db.exec('BEGIN');
  try {
    assertSameCopy({ revision: fileRevision(db) }, cohort.revision);
    const compiled = compileCohort(cohort);
    fillCohort(db, compiled);
    const readAfter = table.reader(db, compiled);
    let rows = readAfter(undefined);
    while (rows.length > 0) {
      yield rows.map(table.toRow);
      rows = rows.length < STAGING_BATCH_ROWS ? [] : readAfter(rows.at(-1));
    }
  } finally {
    db.exec('ROLLBACK');
  }
}

function toEuros(cents: number | null): number | null {
  return cents === null ? null : cents / 100;
}

// --- Projects ---

type ProjectSource = Omit<
  StagedProjectRow,
  'max_eu_contribution_eur' | 'never_started' | 'total_cost_eur'
> & {
  cost_cents: number | null;
  grant_cents: number | null;
  is_never_started: number;
  pk: number;
};

const PROJECTS: StagedTable<ProjectSource, StagedProjectRow> = {
  reader(db) {
    const read = db.prepare<ProjectSource>(
      `SELECT p.pk, p.id AS project_id, p.acronym, p.title, p.prog AS programme,
         p.main_part AS programme_part, COALESCE(p.sub_call, p.master_call) AS call, p.topic,
         p.scheme AS funding_scheme, p.status, p.start_date, p.end_date, p.termination_date,
         p.signed_date, p.start_year, p.never_started AS is_never_started, p.grant_cents,
         p.cost_cents, p.n_org AS organization_count
       FROM coh c CROSS JOIN project p ON p.pk = c.project_pk
       WHERE c.project_pk > ? ORDER BY c.project_pk LIMIT ?`,
    );
    return (last) => read.all(last?.pk ?? 0, STAGING_BATCH_ROWS);
  },
  toRow: ({ cost_cents, grant_cents, is_never_started, pk: _pk, ...project }) => ({
    ...project,
    never_started: is_never_started === 1,
    max_eu_contribution_eur: toEuros(grant_cents),
    total_cost_eur: toEuros(cost_cents),
  }),
};

/** The generator behind the read `cordis.projectRows`. */
export function readStagedProjects(
  db: SqliteHandle,
  cohort: ResolvedCohort,
): Generator<StagedProjectRow[]> {
  return readInBatches(db, cohort, PROJECTS);
}

// --- Participations ---

type ParticipationSource = Pick<
  StagedParticipationRow,
  | 'activity_type'
  | 'city'
  | 'country'
  | 'nuts'
  | 'organization'
  | 'organization_id'
  | 'pic'
  | 'project_id'
  | 'role'
> & {
  ended: number | null;
  gross_cents: number | null;
  is_sme: number | null;
  net_cents: number | null;
  pk: number;
  prog: ProgrammeCode;
  project_pk: number;
  share_cents: number | null;
};

const PARTICIPATIONS: StagedTable<ParticipationSource, StagedParticipationRow> = {
  /**
   * Name and identifier are those of the organization, so that grouping by them gives the
   * organizations that a ranking gives, also where a project has one under a record of its own.
   */
  reader(db, compiled) {
    const read = db.prepare<ParticipationSource>(
      `SELECT c.project_pk, x.pk, p.prog, p.id AS project_id, i.pic, i.name AS organization,
         i.org_id AS organization_id,
         x.country, x.city, x.nuts, x.role, x.activity_type, x.sme AS is_sme, x.share_cents,
         x.net_cents, x.gross_cents, x.ended
       FROM ${COHORT_PARTICIPATIONS}
         CROSS JOIN project p ON p.pk = c.project_pk
         CROSS JOIN org o ON o.org_id = x.org_id
         CROSS JOIN org i ON i.org_id = o.identity_id
       WHERE ${countedOnly(compiled)}
         AND c.project_pk >= ? AND (c.project_pk > ? OR x.pk > ?)
       ORDER BY c.project_pk, x.pk LIMIT ?`,
    );
    return (last) => {
      const { pk, project_pk } = last ?? { pk: 0, project_pk: 0 };
      return read.all(
        ...compiled.participantParams,
        project_pk,
        project_pk,
        pk,
        STAGING_BATCH_ROWS,
      );
    };
  },
  toRow: ({
    ended,
    gross_cents,
    is_sme,
    net_cents,
    pk: _pk,
    prog,
    project_pk: _projectPk,
    share_cents,
    ...participation
  }) => ({
    ...participation,
    sme: toFlag(is_sme),
    eu_contribution_eur: toEuros(share_cents),
    money_basis: shareBasis(prog, share_cents),
    net_eu_contribution_eur: toEuros(net_cents),
    gross_eu_contribution_eur: toEuros(gross_cents),
    participation_ended: toFlag(ended),
  }),
};

/** The generator behind the read `cordis.participationRows`. */
export function readStagedParticipations(
  db: SqliteHandle,
  cohort: ResolvedCohort,
): Generator<StagedParticipationRow[]> {
  return readInBatches(db, cohort, PARTICIPATIONS);
}
