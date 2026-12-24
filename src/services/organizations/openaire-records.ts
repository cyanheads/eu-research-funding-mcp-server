/**
 * @fileoverview Finds the records that OpenAIRE holds of an organization, by name, PIC, or ROR ID. It
 * keeps curated records, which stand for every spelling of a name, beside many that nobody has
 * reviewed.
 * @module services/organizations/openaire-records
 */

import type { LiveRequest } from '@/services/mirror/types.js';
import type { OpenAireClient, OpenAireOrganization } from '@/services/openaire/types.js';
import { findCountry } from '@/services/reference/countries.js';
import { organizationKey, organizationKeys, searchForm } from '@/services/text/normalize.js';

/** Names to look for the curated record of a PIC under. */
const MAX_NAMES = 3;

/** Starts the ID of a record that OpenAIRE curates. */
const CURATED = 'openorgs____::';

/** The client to ask, and the request it is part of. Each lookup rejects as `findOrganizations` does. */
export interface OpenAireAccess {
  readonly call: LiveRequest;
  readonly openaire: OpenAireClient;
}

export interface NameInCountry {
  /** EU country code, null for a record that has none, or undefined for any country. */
  country: string | null | undefined;
  name: string;
}

export const isCurated = ({ id }: OpenAireOrganization) => id.startsWith(CURATED);

/** EU country code, or null when the record has none. */
export function countryOf({ country }: OpenAireOrganization): string | null {
  return findCountry(country ?? '')?.code ?? null;
}

export function nameOf({ id, legal_name, short_name }: OpenAireOrganization): string {
  return legal_name ?? short_name ?? id;
}

/** Keys of every name of a record. */
export function nameKeysOf({
  alternative_names,
  legal_name,
  short_name,
}: OpenAireOrganization): string[] {
  const names = [legal_name, short_name, ...alternative_names];
  return [...new Set(names.flatMap((name) => (name === null ? [] : organizationKeys(name))))];
}

interface NamedRecords {
  /** Records with exactly this name, the curated ones where there are any. */
  named: OpenAireOrganization[];
  /** Curated records whose names only contain it. */
  similar: OpenAireOrganization[];
}

/**
 * Records by name. OpenAIRE tells accents apart, so a name without a curated record is asked for once
 * more in its plain spelling.
 */
export async function recordsByName(
  { country, name }: NameInCountry,
  { call, openaire }: OpenAireAccess,
): Promise<NamedRecords> {
  const keys = organizationKeys(name);
  const spellings = keys.length > 0 ? new Set([name, searchForm(name)]) : [];
  const found = new Map<string, OpenAireOrganization>();
  const hasName = (record: OpenAireOrganization) =>
    nameKeysOf(record).some((key) => keys.includes(key));
  for (const spelling of spellings) {
    const records = await openaire.findOrganizations({ name: spelling }, call);
    for (const record of records) {
      if (country === undefined || countryOf(record) === country) found.set(record.id, record);
    }
    if ([...found.values()].some((record) => isCurated(record) && hasName(record))) break;
  }
  const records = [...found.values()];
  const named = records.filter(hasName);
  const curated = named.filter(isCurated);
  return {
    named: curated.length > 0 ? curated : named,
    similar: records.filter((record) => isCurated(record) && !hasName(record)),
  };
}

/**
 * Records of a PIC. OpenAIRE has the PIC of some large institutions, such as CNRS, only on records
 * nobody has reviewed, with a part of the outputs. Their curated record is then found by name.
 */
export async function recordsByPic(
  pic: string,
  known: NameInCountry | null,
  access: OpenAireAccess,
): Promise<OpenAireOrganization[]> {
  const records = await access.openaire.findOrganizations({ pic }, access.call);
  const curated = records.filter(isCurated);
  if (curated.length > 0) return curated;
  const names = [
    ...(known ? [known] : []),
    ...records.map((record) => ({ country: countryOf(record), name: nameOf(record) })),
  ].filter(({ country }) => typeof country === 'string');
  const distinct = new Map(names.map((name) => [organizationKey(name.name), name]));
  for (const name of [...distinct.values()].slice(0, MAX_NAMES)) {
    const found = (await recordsByName(name, access)).named.filter(isCurated);
    if (found.length > 0) return found;
  }
  return records;
}

/** Curated records of a ROR ID, without those that also list it for an institution they merge. */
export async function recordsByRor(
  ror: string,
  { call, openaire }: OpenAireAccess,
): Promise<OpenAireOrganization[]> {
  const curated = (await openaire.findOrganizations({ ror }, call)).filter(isCurated);
  const own = curated.filter((record) => record.ror.length === 1);
  return own.length > 0 ? own : curated;
}
