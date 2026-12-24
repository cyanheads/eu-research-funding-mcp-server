/**
 * @fileoverview Turns the shared filters into codes and keys, and makes sure that the data they need
 * is loaded.
 * @module services/cohort/resolve-filters
 */

import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import {
  type PublishedValueKey,
  programmesWithout,
  projectProgrammes,
  projectsDataset,
} from '@/services/mirror/programmes.js';
import type {
  CallScope,
  DatasetNeed,
  EnsuredDatasets,
  ProgrammeCode,
} from '@/services/mirror/types.js';
import { organizationError } from '@/services/organizations/organization-errors.js';
import { parseOrganizationInput } from '@/services/organizations/organization-input.js';
import type { OrganizationResolution } from '@/services/organizations/types.js';
import { findProgramme } from '@/services/reference/aliases.js';
import { unknownCode } from '@/services/reference/suggestions.js';
import { getServices } from '@/services/services.js';
import { grantNumberForms } from '@/services/text/normalize.js';
import {
  describeFilters,
  type FoundOrganization,
  type ResolvedOrganizationInputs,
} from './applied-filters.js';
import { type FilterInput, type OpenFilters, readFilterInput } from './filter-input.js';
import type {
  CohortFilters,
  FilterLookupValue,
  ParticipantFilter,
  ResolvedCohort,
  ResolveOptions,
  UnpublishedFilter,
} from './types.js';

/** Times the lookups start again because a load finished between two of them. */
const MAX_RESTARTS = 1;

/** What one pass over the services found. Its keys belong together only when `isOneCopy`. */
interface Pass {
  data: EnsuredDatasets;
  isOneCopy: boolean;
  /** One entry per organization of {@link organizationInputs}, in that order. */
  organizations: OrganizationResolution[];
  programmes: ProgrammeCode[];
  revision: number;
  values: FilterLookupValue;
}

const NOTHING: FilterLookupValue = {
  call: null,
  field_of_science: null,
  funding_scheme: null,
  place: null,
  programme_part: null,
  projects: null,
};

function organizationInputs(open: OpenFilters): string[] {
  return [
    ...open.organizations,
    ...open.with_organizations,
    ...(open.partner_of ? [open.partner_of] : []),
  ];
}

/** Whether a code or name of a vocabulary stands for nothing. */
function hasUnknownCode(values: FilterLookupValue): boolean {
  return [values.programme_part, values.funding_scheme, values.field_of_science].some(
    (match) => match?.found === false,
  );
}

/** Whether a value is in none of the programmes loaded so far, so that one still to come can have it. */
function hasUnknown({ organizations, values }: Pass): boolean {
  return (
    hasUnknownCode(values) ||
    (values.projects?.missing ?? []).some((number) => grantNumberForms(number).length > 0) ||
    organizations.some(({ outcome }) => outcome === 'not_found')
  );
}

async function lookUp(open: OpenFilters, need: DatasetNeed, call: CallScope): Promise<Pass> {
  const { mirror, organizations: resolver, reader } = getServices();
  const data = await mirror.ensure(need, call);
  const programmes = projectProgrammes(data.loaded.map(({ dataset }) => dataset));
  const revisions = new Set([data.revisions.cordis ?? 0]);

  const { organizations: _any, partner_of: _of, with_organizations: _with, ...lookups } = open;
  let values = NOTHING;
  if (Object.values(lookups).some((value) => value !== null)) {
    const { revision, ...found } = await reader.read(
      'cordis.lookupFilters',
      { ...lookups, programmes },
      call.signal,
    );
    values = found;
    revisions.add(revision);
  }

  // Organizations can take a request to OpenAIRE, which a call that fails anyway does not need.
  const inputs = hasUnknownCode(values) ? [] : organizationInputs(open);
  let organizations: OrganizationResolution[] = [];
  if (inputs.length > 0) {
    const { resolutions, revision } = await resolver.resolve(inputs, call);
    organizations = resolutions;
    revisions.add(revision);
  }
  return {
    data,
    isOneCopy: revisions.size === 1,
    organizations,
    programmes,
    revision: data.revisions.cordis ?? 0,
    values,
  };
}

// --- Errors ---

/** The topic of `euresearch_list_reference` for each input that has a vocabulary. */
const TOPICS = {
  programme_part: 'programme_parts',
  funding_scheme: 'funding_schemes',
  field_of_science: 'fields_of_science',
} as const;

/** Throws `unknown_code` for the first value that stands for nothing. */
function assertCodesKnown(open: OpenFilters, { programmes, values }: Pass): void {
  for (const parameter of ['programme_part', 'funding_scheme', 'field_of_science'] as const) {
    const match = values[parameter];
    if (match?.found !== false) continue;
    const isProgramme = findProgramme(open[parameter] ?? '') !== null;
    const problem = isProgramme
      ? `The value of ${parameter} is a whole programme. Pass it in programmes.`
      : `The value of ${parameter} is unknown in the programmes covered (${programmes.join(', ')}).`;
    throw unknownCode(
      parameter,
      `${problem} Topic ${TOPICS[parameter]} lists the accepted values.`,
      isProgramme ? [] : match.suggestions,
    );
  }
}

/** The organizations by input. Throws for the first that is unclear or unknown. */
function assertOrganizationsFound(
  open: OpenFilters,
  resolutions: readonly OrganizationResolution[],
  pending: readonly ProgrammeCode[],
): ResolvedOrganizationInputs {
  const take = (parameter: string, from: number, count: number): FoundOrganization[] =>
    resolutions.slice(from, from + count).map((resolution, index) => {
      if (resolution.outcome === 'found') return resolution;
      const position = parameter === 'partner_of' ? null : index + 1;
      throw organizationError(resolution, { parameter, pending, position });
    });
  const named = open.organizations.length;
  const partners = open.with_organizations.length;
  return {
    organizations: take('organizations', 0, named),
    with_organizations: take('with_organizations', named, partners),
    partner_of: take('partner_of', named + partners, 1)[0] ?? null,
  };
}

// --- The cohort ---

function recordsOf(found: readonly FoundOrganization[]): number[] {
  return [...new Set(found.flatMap(({ identity }) => identity.org_ids))];
}

/** Whether the caller named a record without a PIC in a way that can mean another one. */
function isLooselyNamed({ identity, requested }: FoundOrganization): boolean {
  if (identity.pic !== null) return false;
  const input = parseOrganizationInput(requested);
  return input.kind !== 'name' || (input.country === null && !input.isNumber);
}

/** The filters on values that programmes in scope do not publish. */
function unpublishedFilters(
  filters: CohortFilters,
  { place }: FilterLookupValue,
  organizations: ResolvedOrganizationInputs,
  programmes: readonly ProgrammeCode[],
): UnpublishedFilter[] {
  /** Named by PIC alone. Early programmes have none, and no record of theirs was joined. */
  const isPicOnly = (found: readonly FoundOrganization[]) =>
    found.length > 0 &&
    found.every(({ identity }) => identity.pic !== null && identity.joined_org_ids.length === 0);
  const { partner_of } = organizations;
  const inputs: [input: string | false | undefined, value: PublishedValueKey][] = [
    [filters.status && 'status', 'status'],
    [
      (filters.signed_from?.trim() && 'signed_from') ||
        (filters.signed_to?.trim() && 'signed_to') ||
        false,
      'signature_date',
    ],
    [filters.policy_priority && 'policy_priority', 'policy_priority'],
    [filters.activity_type && 'activity_type', 'activity_type'],
    [place?.kind === 'nuts' && 'place', 'nuts'],
    [filters.sme !== undefined && 'sme', 'sme'],
    [isPicOnly(organizations.organizations) && 'organizations', 'pic'],
    [isPicOnly(organizations.with_organizations) && 'with_organizations', 'pic'],
    [isPicOnly(partner_of ? [partner_of] : []) && 'partner_of', 'pic'],
  ];
  return inputs.flatMap(([input, value]) => {
    const without = input ? programmesWithout(value, programmes) : [];
    return input && without.length > 0 ? [{ input, value, programmes: without }] : [];
  });
}

function participantFilter(
  filters: CohortFilters,
  country: string | null,
  place: ParticipantFilter['place'],
  organizations: readonly FoundOrganization[],
): ParticipantFilter | null {
  const participant: ParticipantFilter = {
    activity_type: filters.activity_type ?? null,
    country,
    org_ids: organizations.length > 0 ? recordsOf(organizations) : null,
    place,
    role: filters.role ?? null,
    sme: filters.sme ?? null,
  };
  return Object.values(participant).some((value) => value !== null) ? participant : null;
}

function toCohort(filters: CohortFilters, input: FilterInput, pass: Pass): ResolvedCohort {
  const { country, ...fixed } = input.fixed;
  const { data, programmes, revision, values } = pass;
  const pending = input.isScopeNamed ? [] : projectProgrammes(data.pending);
  assertCodesKnown(input.open, pass);
  const organizations = assertOrganizationsFound(input.open, pass.organizations, pending);
  const { partner_of } = organizations;
  const named = [
    ...organizations.organizations,
    ...organizations.with_organizations,
    ...(partner_of ? [partner_of] : []),
  ];
  const valuesOf = <T>(match: { found: true; values: T[] } | { found: false } | null) =>
    match?.found ? match.values : null;
  return {
    ...fixed,
    applied_filters: describeFilters(filters, input, values, organizations, programmes),
    call: values.call,
    field_ids: valuesOf(values.field_of_science),
    joined_org_ids: [
      ...new Set(organizations.organizations.flatMap(({ identity }) => identity.joined_org_ids)),
    ],
    loaded: data.loaded,
    missing_projects: values.projects?.missing ?? [],
    part_codes: valuesOf(values.programme_part),
    participant: participantFilter(filters, country, values.place, organizations.organizations),
    partner_of_org_ids: partner_of && recordsOf([partner_of]),
    pending_programmes: pending,
    programmes,
    project_pks: values.projects?.pks ?? null,
    records_without_pic: [
      ...new Set(named.filter(isLooselyNamed).map(({ identity }) => identity.select)),
    ],
    revision,
    schemes: valuesOf(values.funding_scheme),
    unpublished: unpublishedFilters(filters, values, organizations, programmes),
    used_openaire: named.some(({ openaire }) => openaire === 'used'),
    with_org_ids: organizations.with_organizations.map((found) => recordsOf([found])),
  };
}

/**
 * Resolves the filters against the services of `getServices()`. Waits for the programmes that the
 * caller named, or for at least one when none was named, and queues the others. A filter is never
 * dropped or widened: a value without one clear meaning is an error.
 *
 * A value that no loaded programme has counts as naming those still to come, so the call waits for
 * them before it says that the value is unknown. An unclear name fails at once, with them named.
 *
 * Rejects with:
 * - `ValidationError`: `unknown_code` (`data` has `parameter` and `suggestions`), `invalid_date`,
 *   `invalid_range`, `empty_query`, `query_too_long`, or `ambiguous_organization` (`data` has `candidates`).
 * - `NotFound`: `unknown_organization`.
 * - `ServiceUnavailable`: `openaire_unavailable`, for a ROR ID only.
 * - the errors of `MirrorManager.ensure()` and `ReaderPool.read()`. A grant number that is not found
 *   while a programme is still loading gives `mirror_building`.
 */
export async function resolveFilters(
  filters: CohortFilters,
  call: CallScope,
  options: ResolveOptions = {},
): Promise<ResolvedCohort> {
  const input = readFilterInput(filters, options);
  const datasets = input.scope.map(projectsDataset);
  let need: DatasetNeed = {
    [input.isScopeNamed ? 'all' : 'any']: datasets,
    offerProgrammes: true,
  };
  let restarts = 0;
  while (restarts <= MAX_RESTARTS) {
    const pass = await lookUp(input.open, need, call);
    if (need.any && pass.data.pending.length > 0 && hasUnknown(pass)) {
      // Those loaded so far lack a value, so naming one of them would give no answer either.
      need = { all: datasets };
    } else if (pass.isOneCopy) {
      return toCohort(filters, input, pass);
    } else {
      restarts += 1;
    }
  }
  throw serviceUnavailable('The local copy was replaced while this call read it.', {
    reason: 'mirror_building',
  });
}
