/**
 * @fileoverview Groups the records of the `org` table by the organization they stand for, and
 * decides when one of several organizations is clearly the one meant.
 * @module services/organizations/organization-identities
 */

import {
  type OrganizationCandidate,
  type OrganizationIdentity,
  type OrganizationLookupValue,
  organizationSelect,
} from './types.js';

/**
 * How many times the projects of another organization one has to have for the other to count as a
 * leftover registration beside it.
 */
const LEFTOVER_FACTOR = 10;

/** An organization that was found, with what is needed to weigh it against others. */
export interface FoundOrganization extends Omit<OrganizationIdentity, 'left_out'> {
  name_keys: string[];
  /** Projects of all its records. */
  project_count: number;
  short_keys: string[];
}

type Match = OrganizationLookupValue['matches'][number][number];

function toFound({ joined, record }: Match): FoundOrganization {
  const records = [record, ...joined];
  const main = records.find(({ pic }) => pic !== null) ?? record;
  const { country, name, pic } = main;
  return {
    country,
    name,
    pic,
    select: organizationSelect(main),
    org_ids: records.map(({ org_id }) => org_id).sort((a, b) => a - b),
    joined_org_ids: records.filter((other) => other !== main).map(({ org_id }) => org_id),
    name_keys: [...new Set(records.map(({ name_key }) => name_key))],
    project_count: records.reduce((sum, { project_count }) => sum + project_count, 0),
    short_keys: [...new Set(records.flatMap(({ short_key }) => short_key || []))],
  };
}

function isSame(a: FoundOrganization, b: FoundOrganization): boolean {
  return a.org_ids[0] === b.org_ids[0];
}

/** Each organization once, most projects first. */
export function distinct(organizations: readonly FoundOrganization[]): FoundOrganization[] {
  const byRecord = new Map(organizations.map((found) => [found.org_ids[0], found]));
  return [...byRecord.values()].sort((a, b) => b.project_count - a.project_count);
}

/** The organizations behind the records of a lookup, most projects first. */
export function foundIn(matches: readonly Match[]): FoundOrganization[] {
  return distinct(matches.map(toFound));
}

/** Those that are not in another list. */
export function without(
  organizations: readonly FoundOrganization[],
  others: readonly FoundOrganization[],
): FoundOrganization[] {
  return organizations.filter((found) => !others.some((other) => isSame(found, other)));
}

/** Whether they are in one country, as far as both publish one. */
export function canShareCountry(
  a: { country: string | null },
  b: { country: string | null },
): boolean {
  return a.country === null || b.country === null || a.country === b.country;
}

/** Whether an organization is in the country of one of these. Those without a country say nothing. */
export function isNearAny(
  organization: FoundOrganization,
  others: readonly FoundOrganization[],
): boolean {
  const located = others.filter(({ country }) => country !== null);
  return located.length === 0 || located.some((other) => canShareCountry(organization, other));
}

/**
 * The organization that a name shared by all of these means, or null when that is not clear. It is
 * the only one, or the one with a PIC beside which every other is a leftover.
 */
export function leaderOf(organizations: readonly FoundOrganization[]): FoundOrganization | null {
  const [first, ...others] = distinct(organizations);
  if (!first || others.length === 0) return first ?? null;
  const isLeader =
    first.pic !== null &&
    others.every((other) => other.project_count * LEFTOVER_FACTOR < first.project_count);
  return isLeader ? first : null;
}

/** Whether one organization is a leftover beside another. */
export function isLeftoverBeside(small: FoundOrganization, large: FoundOrganization): boolean {
  return large.project_count >= small.project_count * LEFTOVER_FACTOR;
}

/**
 * Whether an organization with a similar name in the same country may be the main record of the one
 * that was found. It is when the one found is a leftover beside it. A record without a PIC holds
 * little more than FP1 to FP6, so there one with a PIC is enough, unless it is a leftover itself.
 */
export function mayBeMainRecordOf(similar: FoundOrganization, found: FoundOrganization): boolean {
  return (
    isLeftoverBeside(found, similar) ||
    (found.pic === null && similar.pic !== null && !isLeftoverBeside(similar, found))
  );
}

export function toCandidate(found: FoundOrganization): OrganizationCandidate {
  const { country, name, pic, project_count, select } = found;
  return { country, name, pic, project_count, select };
}

/** The organization as a tool uses it, with what was left out beside it. */
export function choose(
  found: FoundOrganization,
  leftOut: readonly FoundOrganization[],
): OrganizationIdentity {
  const { country, joined_org_ids, name, org_ids, pic, select } = found;
  return {
    country,
    joined_org_ids,
    left_out: distinct(leftOut).map(toCandidate),
    name,
    org_ids,
    pic,
    select,
  };
}
