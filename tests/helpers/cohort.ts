/**
 * @fileoverview The set of projects that a call without filters means.
 * @module tests/helpers/cohort
 */

import type { ResolvedCohort } from '@/services/cohort/types.js';
import type { ProgrammeCode } from '@/services/mirror/types.js';

/** Every project of these programmes, at this revision of the file. */
export function wholeProgrammes(revision: number, ...programmes: ProgrammeCode[]): ResolvedCohort {
  return {
    active_on: null,
    applied_filters: {} as ResolvedCohort['applied_filters'],
    call: null,
    end_from: null,
    end_to: null,
    field_ids: null,
    joined_org_ids: [],
    loaded: [],
    max_grant_cents: null,
    min_grant_cents: null,
    missing_projects: [],
    part_codes: null,
    participant: null,
    partner_of_org_ids: null,
    pending_programmes: [],
    policy_priority: null,
    programmes,
    project_pks: null,
    query: null,
    records_without_pic: [],
    revision,
    schemes: null,
    signed_from: null,
    signed_to: null,
    start_from: null,
    start_to: null,
    status: null,
    topic: null,
    unpublished: [],
    used_openaire: false,
    with_countries: [],
    with_org_ids: [],
  };
}
