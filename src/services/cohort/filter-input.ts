/**
 * @fileoverview Reads the shared filters as far as that needs no data: programmes, countries, dates,
 * amounts, and the query. Everything a caller can get wrong here fails before the call waits for
 * anything.
 * @module services/cohort/filter-input
 */

import { validationError } from '@cyanheads/mcp-ts-core/errors';
import { PROGRAMME_CODES, type ProgrammeCode } from '@/services/mirror/types.js';
import { assertOrganizationInput } from '@/services/organizations/organization-input.js';
import { resolveProgrammes } from '@/services/reference/aliases.js';
import { findCountry, suggestCountries } from '@/services/reference/countries.js';
import { unknownCode } from '@/services/reference/suggestions.js';
import { assertAmountRange } from '@/services/text/amounts.js';
import { isCalendarDate, parseDateRange } from '@/services/text/dates.js';
import { parseQuery } from '@/services/text/fts-query.js';
import { assertSearchable } from '@/services/text/normalize.js';
import { exactTopicKey } from '@/services/text/topic-code.js';
import type { CohortFilters, ResolvedCohort, ResolveOptions } from './types.js';

/** The filters whose values stand in `cordis.sqlite`, and the organizations, all as typed. */
export interface OpenFilters {
  call: string | null;
  field_of_science: string | null;
  funding_scheme: string | null;
  organizations: string[];
  partner_of: string | null;
  place: string | null;
  programme_part: string | null;
  projects: string[] | null;
  with_organizations: string[];
}

export interface FilterInput {
  /** Resolved without data. */
  fixed: Pick<
    ResolvedCohort,
    | 'active_on'
    | 'end_from'
    | 'end_to'
    | 'max_grant_cents'
    | 'min_grant_cents'
    | 'policy_priority'
    | 'query'
    | 'signed_from'
    | 'signed_to'
    | 'start_from'
    | 'start_to'
    | 'status'
    | 'topic'
    | 'with_countries'
  > & { country: string | null };
  /** Whether the caller named programmes. */
  isScopeNamed: boolean;
  open: OpenFilters;
  /** Programmes to cover, oldest first. */
  scope: readonly ProgrammeCode[];
}

/** Text without the white space around it, or null for an input that was left out or is blank. */
function given(text: string | undefined): string | null {
  return text?.trim() || null;
}

/** Entries that are not blank. */
function listed(texts: readonly string[] | undefined): string[] {
  return (texts ?? []).flatMap((text) => given(text) ?? []);
}

/** Validate the key used for lookup, including a code extracted from a portal URL. */
function searchable(
  text: string | undefined,
  parameter: 'call' | 'place' | 'topic',
): string | null {
  const typed = given(text);
  if (typed === null) return null;
  const value = parameter === 'topic' ? exactTopicKey(typed) : typed;
  assertSearchable(value, parameter);
  return value;
}

function readCountry(text: string, parameter: string, position: number | null): string {
  const country = findCountry(text);
  if (country) return country.code;
  const input =
    position === null ? `The value of ${parameter}` : `Value ${position} of ${parameter}`;
  throw unknownCode(
    parameter,
    `${input} does not name one country. Topic countries lists them.`,
    suggestCountries(text),
  );
}

function readDay(text: string | undefined): string | null {
  const day = given(text);
  if (day === null || isCalendarDate(day)) return day;
  throw validationError(`active_on is "${day}", which is not a day as YYYY-MM-DD.`, {
    reason: 'invalid_date',
    field: 'active_on',
  });
}

function toCents(euros: number | undefined): number | null {
  return euros === undefined ? null : Math.round(euros * 100);
}

/** Reads the filters. Throws the input errors that `resolveFilters()` lists. */
export function readFilterInput(filters: CohortFilters, options: ResolveOptions): FilterInput {
  const named = resolveProgrammes(filters.programmes ?? [], { hasPartInput: true });
  const isDefault = filters.projects === undefined && options.defaultProgrammes !== undefined;
  const covered = isDefault ? new Set(options.defaultProgrammes) : new Set(PROGRAMME_CODES);
  const start = parseDateRange(
    { field: 'start_from', value: filters.start_from },
    { field: 'start_to', value: filters.start_to },
  );
  const end = parseDateRange(
    { field: 'end_from', value: filters.end_from },
    { field: 'end_to', value: filters.end_to },
  );
  const signed = parseDateRange(
    { field: 'signed_from', value: filters.signed_from },
    { field: 'signed_to', value: filters.signed_to },
  );
  assertAmountRange(
    { field: 'min_eu_contribution_eur', value: filters.min_eu_contribution_eur },
    { field: 'max_eu_contribution_eur', value: filters.max_eu_contribution_eur },
  );
  const query = given(filters.query);
  if (query !== null) parseQuery(query);
  const organizations = listed(filters.organizations);
  const withOrganizations = listed(filters.with_organizations);
  const partner = given(options.partnerOf);
  for (const value of organizations) assertOrganizationInput(value, 'organizations');
  for (const value of withOrganizations) assertOrganizationInput(value, 'with_organizations');
  if (partner !== null) assertOrganizationInput(partner, 'partner_of');
  const country = given(filters.country);
  const countries = listed(filters.with_countries).map((text, index) =>
    readCountry(text, 'with_countries', index + 1),
  );
  return {
    isScopeNamed: named.length > 0,
    scope: named.length > 0 ? named : PROGRAMME_CODES.filter((code) => covered.has(code)),
    fixed: {
      active_on: readDay(filters.active_on),
      country: country && readCountry(country, 'country', null),
      end_from: end.from,
      end_to: end.to,
      max_grant_cents: toCents(filters.max_eu_contribution_eur),
      min_grant_cents: toCents(filters.min_eu_contribution_eur),
      policy_priority: filters.policy_priority ?? null,
      query: query === null ? null : { scope: filters.match, text: query },
      signed_from: signed.from,
      signed_to: signed.to,
      start_from: start.from,
      start_to: start.to,
      status: filters.status?.toUpperCase() ?? null,
      topic: searchable(filters.topic, 'topic'),
      with_countries: [...new Set(countries)],
    },
    open: {
      call: searchable(filters.call, 'call'),
      field_of_science: given(filters.field_of_science),
      funding_scheme: given(filters.funding_scheme),
      organizations,
      partner_of: partner,
      place: searchable(filters.place, 'place'),
      programme_part: given(filters.programme_part),
      projects: filters.projects ? [...new Set(listed(filters.projects))] : null,
      with_organizations: withOrganizations,
    },
  };
}
