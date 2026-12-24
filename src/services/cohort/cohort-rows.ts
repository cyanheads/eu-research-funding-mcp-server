/**
 * @fileoverview Reads a cohort's projects and the participations counted in them, in the order of
 * the projects.
 *
 * What is added up over them is added up by the thread that reads, not by `GROUP BY`. SQLite sorts
 * rows to group them, and for all participations that takes several times as long as reading them.
 * @module services/cohort/cohort-rows
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { programmeKeyRange } from '@/services/mirror/programmes.js';
import type { ProgrammeCode } from '@/services/mirror/types.js';
import { COHORT_PARTICIPATIONS, countedOnly } from './cohort-table.js';
import type { CompiledCohort } from './types.js';

export interface ProjectKey {
  project_pk: number;
}

export interface ParticipationKey extends ProjectKey {
  org_id: number;
}

/** Rows in the order of their projects, taken one by one. */
export class RowsByProject<Row extends ProjectKey> {
  #next = 0;
  readonly #rows: readonly Row[];

  constructor(rows: readonly Row[]) {
    this.#rows = rows;
  }

  /** Takes the next row. Undefined at the end. */
  take(): Row | undefined {
    const row = this.#rows[this.#next];
    this.#next += 1;
    return row;
  }

  /** Takes the next row if it is one of this project, else leaves it and gives undefined. */
  takeOf(projectPk: number): Row | undefined {
    return this.#rows[this.#next]?.project_pk === projectPk ? this.take() : undefined;
  }
}

/**
 * Prepares a read of one programme's projects. `columns` are over `project p` and what `joins` add,
 * and a project has a row for each row of a joined table that belongs to it.
 */
export function projectReader<Row extends object>(
  db: SqliteHandle,
  columns: readonly string[],
  joins: string,
): (programme: ProgrammeCode) => RowsByProject<ProjectKey & Row> {
  const read = db.prepare<ProjectKey & Row>(
    `SELECT ${['c.project_pk', ...columns].join(', ')}
     FROM coh c CROSS JOIN project p ON p.pk = c.project_pk ${joins}
     WHERE c.project_pk BETWEEN ? AND ? ORDER BY c.project_pk`,
  );
  return (programme) => {
    const { first, last } = programmeKeyRange(programme);
    return new RowsByProject(read.all(first, last));
  };
}

/** Prepares a read of the participations counted in one programme. `columns` are over `participation x`. */
export function participationReader<Row extends object>(
  db: SqliteHandle,
  compiled: CompiledCohort,
  columns: readonly string[],
): (programme: ProgrammeCode) => RowsByProject<ParticipationKey & Row> {
  const read = db.prepare<ParticipationKey & Row>(
    `SELECT ${['c.project_pk', 'x.org_id', ...columns].join(', ')}
     FROM ${COHORT_PARTICIPATIONS}
     WHERE ${countedOnly(compiled)} AND c.project_pk BETWEEN ? AND ? ORDER BY c.project_pk`,
  );
  return (programme) => {
    const { first, last } = programmeKeyRange(programme);
    return new RowsByProject(read.all(...compiled.participantParams, first, last));
  };
}

/**
 * Reads which organization each record of `org` belongs to. Only the few records that were joined to
 * another one are looked up, since every other one stands for itself.
 */
export function readIdentities(db: SqliteHandle): (orgId: number) => number {
  const joined = new Map(
    db
      .prepare<{ identity_id: number; org_id: number }>(
        'SELECT org_id, identity_id FROM org WHERE identity_id <> org_id',
      )
      .all()
      .map(({ identity_id, org_id }) => [org_id, identity_id]),
  );
  return (orgId) => joined.get(orgId) ?? orgId;
}
