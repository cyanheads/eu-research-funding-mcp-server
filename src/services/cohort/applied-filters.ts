/**
 * @fileoverview Writes what every filter became, for `applied_filters`. This is where a caller reads
 * which records an organization's name led to, and which it did not.
 * @module services/cohort/applied-filters
 */

import { programmesWithout } from '@/services/mirror/programmes.js';
import { describeCandidate } from '@/services/organizations/organization-errors.js';
import type { OrganizationResolution } from '@/services/organizations/types.js';
import type { FilterInput } from './filter-input.js';
import type {
  AppliedFilters,
  CohortFilters,
  FilterLookupValue,
  PlaceFilter,
  ResolvedCohort,
} from './types.js';

/** Most records to list as left out, and names of a city. The rest are counted. */
const MAX_LISTED = 5;

export type FoundOrganization = OrganizationResolution & { outcome: 'found' };

function describeOrganization(
  { identity, openaire }: FoundOrganization,
  programmes: ResolvedCohort['programmes'],
): string {
  const { country, joined_org_ids, name, pic, select } = identity;
  const byName = joined_org_ids.length > 0 ? programmesWithout('pic', programmes) : [];
  const record =
    pic === null
      ? `${select} (record without a PIC, which holds little after FP6; the main record can have another name, which a search with fewer words finds)`
      : `${pic} (${country === null ? name : `${name}, ${country}`})`;
  const leftOut = identity.left_out.map(describeCandidate);
  const rest = leftOut.length - MAX_LISTED;
  return [
    record,
    ...(byName.length > 0
      ? [`in ${byName.join(', ')} matched by this name and country alone`]
      : []),
    ...(leftOut.length > 0
      ? [
          `not included: ${leftOut.slice(0, MAX_LISTED).join('; ')}${rest > 0 ? `; and ${rest} more` : ''}`,
        ]
      : []),
    ...(openaire === 'unavailable'
      ? ['OpenAIRE could not be read, so records under other names may be missing']
      : []),
  ].join('; ');
}

function describeCall(call: NonNullable<FilterLookupValue['call']>, text: string): string {
  return call.kind === 'code'
    ? `codes that start with ${call.prefix}`
    : `topic titles with the words: ${text}`;
}

/** The city with the names it was found under, since a caller can have meant fewer or more. */
function describePlace(place: PlaceFilter, text: string): string {
  if (place.kind === 'nuts') return `NUTS region ${place.prefix}`;
  const { city_keys, closest } = place;
  const listed = (city_keys.length > 0 ? city_keys : closest).slice(0, MAX_LISTED).join('; ');
  if (city_keys.length === 0) {
    return `city ${text}, which no participant is in${listed === '' ? '' : `. Closest names: ${listed}`}`;
  }
  const rest = city_keys.length - MAX_LISTED;
  return `city ${text}, published as: ${listed}${rest > 0 ? `; and ${rest} more names` : ''}`;
}

export interface ResolvedOrganizationInputs {
  organizations: FoundOrganization[];
  partner_of: FoundOrganization | null;
  with_organizations: FoundOrganization[];
}

/** What each input became, with defaults. Inputs that were not given are left out. */
export function describeFilters(
  filters: CohortFilters,
  { fixed, open }: FilterInput,
  values: FilterLookupValue,
  organizations: ResolvedOrganizationInputs,
  programmes: ResolvedCohort['programmes'],
): AppliedFilters {
  const { field_of_science: field, funding_scheme: scheme, place, programme_part: part } = values;
  const missing = new Set(values.projects?.missing);
  const euros = (cents: number | null) => (cents === null ? null : String(cents / 100));
  const names = (found: readonly FoundOrganization[]) =>
    found.length === 0 ? null : found.map((one) => describeOrganization(one, programmes));
  const applied: Record<keyof CohortFilters | 'partner_of', string | string[] | null> = {
    query: fixed.query?.text ?? null,
    match: fixed.query?.scope ?? null,
    projects: open.projects?.filter((number) => !missing.has(number)) ?? null,
    programmes,
    programme_part: part?.found ? part.label : null,
    call: values.call && describeCall(values.call, open.call ?? ''),
    topic: fixed.topic,
    funding_scheme: scheme?.found ? scheme.values : null,
    field_of_science: field?.found ? field.label : null,
    policy_priority: fixed.policy_priority,
    status: filters.status ?? null,
    active_on: fixed.active_on,
    start_from: fixed.start_from,
    start_to: fixed.start_to,
    end_from: fixed.end_from,
    end_to: fixed.end_to,
    signed_from: fixed.signed_from,
    signed_to: fixed.signed_to,
    min_eu_contribution_eur: euros(fixed.min_grant_cents),
    max_eu_contribution_eur: euros(fixed.max_grant_cents),
    organizations: names(organizations.organizations),
    country: fixed.country,
    place: place && describePlace(place, open.place ?? ''),
    activity_type: filters.activity_type ?? null,
    role: filters.role ?? null,
    sme: filters.sme === undefined ? null : String(filters.sme),
    with_countries: fixed.with_countries.length > 0 ? fixed.with_countries : null,
    with_organizations: names(organizations.with_organizations),
    partner_of:
      organizations.partner_of && describeOrganization(organizations.partner_of, programmes),
  };
  return Object.fromEntries(
    Object.entries(applied).filter(
      (entry): entry is [string, string | string[]] => entry[1] !== null,
    ),
  );
}
