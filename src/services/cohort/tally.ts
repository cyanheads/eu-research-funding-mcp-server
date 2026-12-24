/**
 * @fileoverview Counts projects, participations, and organizations, and adds up their money.
 * @module services/cohort/tally
 */

import { addShares, type ShareSumRow, sumPublished } from '@/services/cordis/share-sums.js';
import type { FundingSums, ProgrammeCode, ShareSums } from '@/services/mirror/types.js';
import type { SumKind } from './amount-coverage.js';
import type { CohortTotal } from './types.js';

/** Facts of a project that a tally counts. Flags are 0 or 1. */
export interface ProjectFacts {
  cost_cents: number | null;
  grant_cents: number | null;
  is_terminated: number;
  never_started: number;
  prog: ProgrammeCode;
}

/** Published amounts of one participation. Only sums of shares need them. */
export interface ShareFacts {
  gross_cents: number | null;
  net_cents: number | null;
  share_cents: number | null;
}

/** The `ProjectFacts` as columns of `project p`. */
export const PROJECT_FACTS =
  "p.prog, p.grant_cents, p.cost_cents, p.never_started, p.status IS 'TERMINATED' AS is_terminated";

/** The `ShareFacts` as columns of `participation x`. */
export const SHARE_FACTS = 'x.share_cents, x.gross_cents, x.net_cents';

/** The sums of one programme. */
interface ProgrammeSums extends ShareSumRow {
  cost_cents: number | null;
  /** Projects whose total cost is published. */
  costs: number;
  grant_cents: number | null;
  /** Projects whose grant is published. */
  grants: number;
  projects: number;
}

/** Adds an amount to a sum, which is null until an amount is published. */
function plus(sum: number | null, amount: number | null): number | null {
  return amount === null ? sum : (sum ?? 0) + amount;
}

function sumOf(rows: readonly ProgrammeSums[], count: (row: ProgrammeSums) => number): number {
  return rows.reduce((sum, row) => sum + count(row), 0);
}

/** Money by programme, since the programme decides what a share measures. */
class Sums {
  readonly programmes: ProgrammeSums[] = [];

  addProject({ cost_cents, grant_cents, prog }: ProjectFacts): void {
    const sums = this.#sumsOf(prog);
    sums.projects += 1;
    sums.grant_cents = plus(sums.grant_cents, grant_cents);
    if (grant_cents !== null) sums.grants += 1;
    sums.cost_cents = plus(sums.cost_cents, cost_cents);
    if (cost_cents !== null) sums.costs += 1;
  }

  addShare(prog: ProgrammeCode, { gross_cents, net_cents, share_cents }: ShareFacts): void {
    const sums = this.#sumsOf(prog);
    sums.in_scope += 1;
    if (share_cents !== null) sums.published += 1;
    sums.share_cents = plus(sums.share_cents, share_cents);
    sums.gross_cents = plus(sums.gross_cents, gross_cents);
    sums.net_cents = plus(sums.net_cents, net_cents);
  }

  get projects(): number {
    return sumOf(this.programmes, ({ projects }) => projects);
  }

  funding(kind: SumKind): FundingSums {
    if (kind === 'share') return addShares(this.programmes);
    return {
      kind,
      grant_cents: sumPublished(this.programmes.map(({ grant_cents }) => grant_cents)),
      in_scope: this.projects,
      published: sumOf(this.programmes, ({ grants }) => grants),
    };
  }

  cost(): NonNullable<CohortTotal['total_cost']> {
    return {
      cost_cents: sumPublished(this.programmes.map(({ cost_cents }) => cost_cents)),
      projects: this.projects,
      projects_with_cost: sumOf(this.programmes, ({ costs }) => costs),
    };
  }

  /** Rows come programme by programme, so the last sums are the ones to add to. */
  #sumsOf(prog: ProgrammeCode): ProgrammeSums {
    const last = this.programmes.at(-1);
    if (last?.prog === prog) return last;
    const sums: ProgrammeSums = {
      prog,
      projects: 0,
      grants: 0,
      grant_cents: null,
      costs: 0,
      cost_cents: null,
      in_scope: 0,
      published: 0,
      share_cents: null,
      gross_cents: null,
      net_cents: null,
    };
    this.programmes.push(sums);
    return sums;
  }
}

/** Counts what it is given, in the order of the projects: programmes oldest first, and by key within one. */
export class Tally {
  readonly #all = new Sums();
  readonly #kind: SumKind;
  #neverStarted = 0;
  /** The organization of each participation. An array takes far less memory than a set per tally. */
  readonly #organizations: number[] = [];
  #project: ProjectFacts | null = null;
  readonly #terminated = new Sums();

  constructor(kind: SumKind) {
    this.#kind = kind;
  }

  /** Counts a project, once however often it is given in a row. */
  addProject(project: ProjectFacts): void {
    if (project === this.#project) return;
    this.#project = project;
    this.#all.addProject(project);
    if (project.is_terminated === 1) {
      this.#terminated.addProject(project);
      this.#neverStarted += project.never_started;
    }
  }

  /** Counts a participation and, if it is new, its project. */
  addParticipation(project: ProjectFacts, organization: number, shares: ShareFacts): void {
    this.addProject(project);
    this.#organizations.push(organization);
    if (this.#kind === 'share') {
      this.#all.addShare(project.prog, shares);
      if (project.is_terminated === 1) this.#terminated.addShare(project.prog, shares);
    }
  }

  /** The sum of all amounts, or null when none is published. */
  get amount(): number | null {
    const amounts = this.#kind === 'share' ? 'share_cents' : 'grant_cents';
    return sumPublished(this.#all.programmes.map((sums) => sums[amounts]));
  }

  get projects(): number {
    return this.#all.projects;
  }

  /** The shares counted. */
  get shares(): ShareSums {
    return addShares(this.#all.programmes);
  }

  total(): CohortTotal {
    return {
      projects: this.projects,
      participations: this.#organizations.length,
      organizations: new Set(this.#organizations).size,
      funding: this.#all.funding(this.#kind),
      total_cost: this.#kind === 'grant' ? this.#all.cost() : null,
      terminated: {
        projects: this.#terminated.projects,
        never_started: this.#neverStarted,
        funding: this.#terminated.funding(this.#kind),
      },
    };
  }
}
