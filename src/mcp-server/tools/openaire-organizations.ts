/**
 * @fileoverview Finds the records that OpenAIRE holds of an organization, by name or PIC. It keeps
 * reviewed records, which stand for every spelling of a name, beside many that nobody has reviewed.
 * @module mcp-server/tools/openaire-organizations
 */

import type { CallScope } from '@/services/mirror/types.js';
import type { OpenAireOrganization } from '@/services/openaire/types.js';
import { CURATED, namesOf } from '@/services/organizations/organization-search.js';
import { findCountry } from '@/services/reference/countries.js';
import { getServices } from '@/services/services.js';
import { organizationKey, organizationKeys, searchForm } from '@/services/text/normalize.js';

/** Names to look for the curated record of a PIC under. */
const MAX_NAMES = 3;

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

interface NamedRecords {
  /** Records with exactly this name, the curated ones where there are any. */
  named: OpenAireOrganization[];
  /** Curated records whose names only contain it. */
  similar: OpenAireOrganization[];
}

/** Records by name. OpenAIRE tells accents apart, so an unknown name is also asked for without. */
export async function findByName(
  { country, name }: NameInCountry,
  call: CallScope,
): Promise<NamedRecords> {
  const keys = organizationKeys(name);
  const plain = searchForm(name);
  const spellings = plain === name.toLowerCase() ? [name] : [name, plain];
  const found = new Map<string, OpenAireOrganization>();
  const hasName = (record: OpenAireOrganization) =>
    namesOf(record).some((key) => keys.includes(key));
  for (const spelling of keys.length > 0 ? spellings : []) {
    const records = await getServices().openaire.findOrganizations({ name: spelling }, call);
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
export async function findByPic(
  pic: string,
  known: NameInCountry | null,
  call: CallScope,
): Promise<OpenAireOrganization[]> {
  const records = await getServices().openaire.findOrganizations({ pic }, call);
  const curated = records.filter(isCurated);
  if (curated.length > 0) return curated;
  const names = [
    ...(known ? [known] : []),
    ...records.map((record) => ({ country: countryOf(record), name: nameOf(record) })),
  ].filter(({ country }) => typeof country === 'string');
  const distinct = new Map(names.map((name) => [organizationKey(name.name), name]));
  for (const name of [...distinct.values()].slice(0, MAX_NAMES)) {
    const found = (await findByName(name, call)).named.filter(isCurated);
    if (found.length > 0) return found;
  }
  return records;
}

/** Curated records of a ROR ID, without those that also list it for an institution they merge. */
export async function findByRor(ror: string, call: CallScope): Promise<OpenAireOrganization[]> {
  const records = await getServices().openaire.findOrganizations({ ror }, call);
  const curated = records.filter(isCurated);
  const own = curated.filter((record) => record.ror.length === 1);
  return own.length > 0 ? own : curated;
}
