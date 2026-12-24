/**
 * @fileoverview What OpenAIRE adds to an organization of the local copy: its identifiers in other
 * registers, and the other local records of its institution.
 * @module mcp-server/tools/organization-links
 */

import type { CallScope } from '@/services/mirror/types.js';
import type { OpenAireOrganization } from '@/services/openaire/types.js';
import {
  countryOf,
  type OpenAireAccess,
  recordsByPic,
  recordsByRor,
} from '@/services/organizations/openaire-records.js';
import { distinct, toCandidate } from '@/services/organizations/organization-identities.js';
import { parseOrganizationInput } from '@/services/organizations/organization-input.js';
import {
  askByName,
  filedUnder,
  type SearchTools,
} from '@/services/organizations/organization-search.js';
import type {
  OrganizationCandidate,
  OrganizationIdentity,
} from '@/services/organizations/types.js';
import { getServices } from '@/services/services.js';
import { readOptional } from './optional-read.js';

/** Longest an answer waits for OpenAIRE, in milliseconds. It is complete without, but for these links. */
const LOOKUP_MS = 8000;

export interface OrganizationLinks {
  /** Whether OpenAIRE was asked. It is not about a name without a country, which fits any country. */
  isAsked: boolean;
  isni: string[];
  /** Records under a name that OpenAIRE lists for the institution. It has no PIC for them. */
  named: OrganizationCandidate[];
  /** Records under the other PICs that OpenAIRE lists for the institution, most projects first. */
  related: OrganizationCandidate[];
  /** Full `https://ror.org/...` URLs. */
  ror: string[];
  wikidata: string[];
}

/** An organization that was found, and the input that led to it. */
interface LinkRequest {
  identity: OrganizationIdentity;
  input: string;
}

const NOT_ASKED: OrganizationLinks = {
  isAsked: false,
  isni: [],
  named: [],
  related: [],
  ror: [],
  wikidata: [],
};

/** The records of OpenAIRE that stand for the organization, or null when OpenAIRE cannot be read. */
async function readRecords(
  { identity, input }: LinkRequest,
  call: CallScope,
): Promise<OpenAireOrganization[] | null> {
  const { country, name, pic } = identity;
  const typed = parseOrganizationInput(input);
  const { openaire } = getServices();
  const readWith = (find: (access: OpenAireAccess) => Promise<OpenAireOrganization[]>) =>
    readOptional('what OpenAIRE links to an organization', LOOKUP_MS, call, (signal) =>
      find({ call: { ...call, signal }, openaire }),
    );
  if (typed.kind === 'ror') return await readWith((access) => recordsByRor(typed.ror, access));
  if (pic !== null) return await readWith((access) => recordsByPic(pic, { country, name }, access));
  const named = await askByName(name, { call, openaire });
  return named?.filter((record) => countryOf(record) === country) ?? null;
}

/**
 * What OpenAIRE links to an organization, or null when it cannot be read in time.
 *
 * Rejects when the call is cancelled, and as `lookUp` does.
 */
export async function readOrganizationLinks(
  request: LinkRequest,
  { call, lookUp }: Pick<SearchTools, 'call' | 'lookUp'>,
): Promise<OrganizationLinks | null> {
  const { country, pic } = request.identity;
  const isNameAlone = parseOrganizationInput(request.input).kind !== 'ror' && pic === null;
  if (isNameAlone && country === null) return NOT_ASKED;
  const records = await readRecords(request, call);
  if (records === null) return null;
  const pics = new Set(records.flatMap((record) => record.pics));
  const others = distinct((await filedUnder(records, { lookUp })).flat())
    .map(toCandidate)
    .filter(({ select }) => select !== request.identity.select);
  const hasListedPic = ({ pic }: OrganizationCandidate) => pic !== null && pics.has(pic);
  const all = (field: 'isni' | 'ror' | 'wikidata') => [
    ...new Set(records.flatMap((record) => record[field])),
  ];
  return {
    isAsked: true,
    isni: all('isni'),
    ror: all('ror'),
    wikidata: all('wikidata'),
    related: others.filter(hasListedPic),
    named: others.filter((other) => !hasListedPic(other)),
  };
}
