/**
 * @fileoverview Types for turning what a caller typed for an organization into rows of the `org`
 * table.
 * @module services/organizations/types
 */

import type { CallScope } from '@/services/mirror/types.js';

/** One row of the `org` table. */
export interface OrganizationMatch {
  /** EU country code, or null when CORDIS publishes none. */
  country: string | null;
  name: string;
  name_key: string;
  org_id: number;
  /** Nine digits, or null for a record without an identifier. */
  pic: string | null;
  /** Projects of the record, over every loaded programme. */
  project_count: number;
  short_key: string | null;
}

/** An organization to choose from. */
export interface OrganizationCandidate {
  country: string | null;
  name: string;
  pic: string | null;
  project_count: number;
  /** What to pass back to name this one, from {@link organizationSelect}. */
  select: string;
}

/** What stands in the brackets after the name of a record that is published without a country. */
export const NO_COUNTRY = 'no country';

/**
 * The text that names one organization and no other: its PIC, else `NAME [CC]`. A record without a
 * country has the words `no country` in the brackets, since its bare name can also be the name of
 * others. An organization input accepts each form.
 */
export function organizationSelect(
  organization: Pick<OrganizationCandidate, 'country' | 'name' | 'pic'>,
): string {
  const { country, name, pic } = organization;
  return pic ?? `${name} [${country ?? NO_COUNTRY}]`;
}

/**
 * One organization as the filters count it: its record with a PIC, and those of the same name and
 * country without one, under which FP1 to FP6 mostly list it. Two records that both have a PIC are
 * never one identity.
 */
export interface OrganizationIdentity {
  country: string | null;
  /** Those of `org_ids` that were joined by name and country. Empty when none was. */
  joined_org_ids: number[];
  /**
   * Others that fit what was typed, most projects first. They are not part of what is counted, so a
   * caller has to be told.
   */
  left_out: OrganizationCandidate[];
  name: string;
  /** Every record of the identity. Never empty. */
  org_ids: number[];
  pic: string | null;
  select: string;
}

/**
 * Whether OpenAIRE's names were consulted. `unavailable` means the lookup would have helped but
 * failed, so an unclear or missing name can still exist under another spelling.
 */
export type OpenAireLookup = 'not_needed' | 'used' | 'unavailable';

/** What one input stands for. */
export type OrganizationResolution =
  | {
      identity: OrganizationIdentity;
      openaire: OpenAireLookup;
      outcome: 'found';
      requested: string;
    }
  | {
      /** Up to ten, most projects first. */
      candidates: OrganizationCandidate[];
      /** Whether others fit too. */
      has_more: boolean;
      openaire: OpenAireLookup;
      outcome: 'ambiguous';
      requested: string;
    }
  | { openaire: OpenAireLookup; outcome: 'not_found'; requested: string };

export interface ResolvedOrganizations {
  /** One entry per input, in the order given. */
  resolutions: OrganizationResolution[];
  /** Revision of `cordis.sqlite` that every `org_id` belongs to. */
  revision: number;
}

/** Reads a legal name, short name, `NAME [CC]`, PIC, VAT number, or ROR ID as an organization. */
export interface OrganizationResolver {
  /**
   * Resolves several inputs. An unclear or unknown one is an outcome, not an error. Inputs are not
   * logged, since one can be a VAT number. The caller has made sure that at least one programme's
   * projects are loaded.
   *
   * Rejects with `ServiceUnavailable`, reason `openaire_unavailable`, for a ROR ID when OpenAIRE
   * cannot be read, and with the errors of `ReaderPool.read`.
   */
  resolve(inputs: readonly string[], call: CallScope): Promise<ResolvedOrganizations>;
}

/** One way to look for records in the `org` table. */
export type OrganizationLookup =
  | { by: 'pic'; pics: string[] }
  | { by: 'vat'; vat_key: string }
  /** Any of these keys equals `name_key`, in one country when it is given. */
  | { by: 'name'; country: string | null; name_keys: string[] }
  /** Any of these keys equals `short_key`. */
  | { by: 'short_name'; short_keys: string[] }
  /** `match` is an FTS5 expression over `org_fts`, from `toNameFtsQuery()`. */
  | { by: 'words'; limit: number; match: string };

export interface OrganizationLookupValue {
  /**
   * For each lookup, in the order given, its records with most projects first. Each comes with the
   * other records of its identity.
   */
  matches: { joined: OrganizationMatch[]; record: OrganizationMatch }[][];
}

/** An organization that shares projects with the one profiled. */
export interface OrganizationPartner {
  country: string | null;
  name: string;
  pic: string | null;
  shared_projects: number;
}
