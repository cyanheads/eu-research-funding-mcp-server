/**
 * @fileoverview Finds the organization that one input means: which records to look for, when to ask
 * OpenAIRE, and when what was found is clear enough to be the answer.
 *
 * An exact name is not proof. FP1 to FP6 publish almost no PIC, and list many institutions under an
 * English name that their main record does not have, so a name can lead to those early years alone.
 * @module services/organizations/organization-search
 */

import { McpError, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import type { CallScope, LiveRequest } from '@/services/mirror/types.js';
import type { OpenAireClient, OpenAireOrganization } from '@/services/openaire/types.js';
import { findCountry } from '@/services/reference/countries.js';
import { MAX_QUERY_TERMS, toNameFtsQuery } from '@/services/text/fts-query.js';
import { organizationKey, organizationKeys, searchForm } from '@/services/text/normalize.js';
import { hasOnlyStems, stemsOf, toStemFtsQuery, withLegalForms } from './name-forms.js';
import {
  canShareCountry,
  choose,
  distinct,
  type FoundOrganization,
  foundIn,
  isLeftoverBeside,
  isNearAny,
  leaderOf,
  mayBeMainRecordOf,
  toCandidate,
  without,
} from './organization-identities.js';
import { type NameInput, parseOrganizationInput } from './organization-input.js';
import type {
  OpenAireLookup,
  OrganizationLookup,
  OrganizationLookupValue,
  OrganizationResolution,
} from './types.js';

/** Most organizations to choose from. */
export const MAX_CANDIDATES = 10;

/** Records of a word search to consider. The main record of an institution is among the first. */
const MAX_WORD_MATCHES = 50;

/** Longest a name waits for OpenAIRE, in milliseconds. It can be resolved without. */
const NAME_LOOKUP_MS = 8000;

/** Time kept for reading the local copy after OpenAIRE, in milliseconds. */
const RESERVED_MS = 5000;

/** Starts the ID of a record that OpenAIRE curates. */
export const CURATED = 'openorgs____::';

/** What a search works with. */
export interface SearchTools {
  readonly call: CallScope;
  /** Runs lookups in one read. */
  lookUp(lookups: OrganizationLookup[]): Promise<OrganizationLookupValue['matches']>;
  readonly openaire: OpenAireClient;
}

type Resolution = OrganizationResolution;

// --- OpenAIRE ---

function withDeadline({ context, deadlineAt, signal }: CallScope, longestMs: number): LiveRequest {
  const latest = Math.min(deadlineAt - RESERVED_MS, Date.now() + longestMs);
  return { context, signal, deadlineAt: latest };
}

/**
 * Curated records with this name, or null when OpenAIRE cannot be read. OpenAIRE tells accents apart,
 * so a name that it does not have is asked for once more in its plain spelling.
 */
export async function askByName(
  name: string,
  { call, openaire }: Pick<SearchTools, 'call' | 'openaire'>,
): Promise<OpenAireOrganization[] | null> {
  const request = withDeadline(call, NAME_LOOKUP_MS);
  const keys = organizationKeys(name);
  try {
    for (const spelling of new Set([name, searchForm(name)])) {
      if (request.deadlineAt <= Date.now()) return null;
      const records = await openaire.findOrganizations({ name: spelling }, request);
      const named = records.filter(
        (record) =>
          record.id.startsWith(CURATED) && namesOf(record).some((key) => keys.includes(key)),
      );
      if (named.length > 0) return named;
    }
    return [];
  } catch (error) {
    call.signal.throwIfAborted();
    if (error instanceof McpError) return null;
    throw error;
  }
}

async function askByRor(
  ror: string,
  { call, openaire }: SearchTools,
): Promise<OpenAireOrganization[]> {
  try {
    const records = await openaire.findOrganizations(
      { ror },
      withDeadline(call, Number.POSITIVE_INFINITY),
    );
    return records.filter(({ id }) => id.startsWith(CURATED));
  } catch (cause) {
    call.signal.throwIfAborted();
    if (!(cause instanceof McpError)) throw cause;
    const { retryAfter } = cause.data ?? {};
    throw serviceUnavailable(
      'OpenAIRE could not be read, and only it knows which organization a ROR ID names.',
      {
        reason: 'openaire_unavailable',
        ...(retryAfter !== undefined && { retryAfter }),
        recovery: {
          hint: 'Name the organization by its legal name or PIC instead of the ROR ID.',
        },
      },
      { cause },
    );
  }
}

/** Keys of every name of a record. */
export function namesOf({
  alternative_names,
  legal_name,
  short_name,
}: OpenAireOrganization): string[] {
  const names = [legal_name, short_name, ...alternative_names];
  return [...new Set(names.flatMap((name) => (name === null ? [] : organizationKeys(name))))];
}

/** The local organizations that each record stands for, by its PICs and its names in its country. */
export async function filedUnder(
  records: readonly OpenAireOrganization[],
  { lookUp }: Pick<SearchTools, 'lookUp'>,
): Promise<FoundOrganization[][]> {
  if (records.length === 0) return [];
  const matches = await lookUp(
    records.flatMap((record): OrganizationLookup[] => [
      { by: 'pic', pics: record.pics },
      { by: 'name', country: null, name_keys: namesOf(record) },
    ]),
  );
  return records
    .map((record, index) => {
      const country = findCountry(record.country ?? '')?.code ?? null;
      const byName = foundIn(matches[index * 2 + 1] ?? []);
      return distinct([
        ...foundIn(matches[index * 2] ?? []),
        ...byName.filter((found) => canShareCountry(found, { country })),
      ]);
    })
    .filter((organizations) => organizations.length > 0);
}

/** The one organization that these institutions lead to, or null when they lead to several. */
function leaderOfAll(institutions: readonly FoundOrganization[][]): FoundOrganization | null {
  const leaders = institutions.map(leaderOf);
  const [first] = leaders;
  return first && leaders.every((leader) => leader?.select === first.select) ? first : null;
}

// --- Answers ---

function withShortNamesOf(organizations: readonly FoundOrganization[]): OrganizationLookup {
  return { by: 'short_name', short_keys: organizations.flatMap(({ short_keys }) => short_keys) };
}

/**
 * The others with a short name of these. When no country is published for any of these, several can be
 * anybody, and say nothing.
 */
function sharingShortName(
  matches: Parameters<typeof foundIn>[0],
  organizations: readonly FoundOrganization[],
): FoundOrganization[] {
  const others = without(foundIn(matches), organizations);
  const isPlaced = organizations.some(({ country }) => country !== null);
  return isPlaced || others.length === 1 ? others : [];
}

/**
 * Records that can belong to the organization that was chosen, but are not joined to it: those of the
 * same name, and those of the same short name without a PIC, which is how the early years of a
 * renamed institution are filed.
 */
async function otherRecordsOf(
  leader: FoundOrganization,
  { lookUp }: SearchTools,
): Promise<FoundOrganization[]> {
  const { country, name, name_keys, pic } = leader;
  const [byName = [], byShortName = []] = await lookUp([
    {
      by: 'name',
      country: null,
      name_keys: [...new Set([...name_keys, ...organizationKeys(name)])],
    },
    withShortNamesOf([leader]),
  ]);
  const unidentified = sharingShortName(byShortName, [leader]).filter(
    (other) => pic === null || other.pic === null,
  );
  return [...foundIn(byName), ...unidentified].filter((other) =>
    canShareCountry(other, { country }),
  );
}

/** The answer for one organization. `leftOut` fit what was typed too. */
async function found(
  requested: string,
  openaire: OpenAireLookup,
  leader: FoundOrganization,
  leftOut: readonly FoundOrganization[],
  tools: SearchTools,
): Promise<Resolution> {
  const others = [...leftOut, ...(await otherRecordsOf(leader, tools))];
  const identity = choose(leader, without(others, [leader]));
  return { outcome: 'found', requested, openaire, identity };
}

/** Offers organizations to choose from. The first groups fit best, and go in before the list is full. */
function unclear(
  requested: string,
  openaire: OpenAireLookup,
  ...groups: (readonly FoundOrganization[])[]
): Resolution {
  const listed: FoundOrganization[] = [];
  for (const group of groups) listed.push(...without(distinct(group), listed));
  const has_more = listed.splice(MAX_CANDIDATES).length > 0;
  if (listed.length === 0) return { outcome: 'not_found', requested, openaire };
  return {
    outcome: 'ambiguous',
    requested,
    openaire,
    candidates: distinct(listed).map(toCandidate),
    has_more,
  };
}

/** Looks for all words of a name. Of a longer one, as a few real ones are, for as many as a query takes. */
function withWordsOf(name: string): OrganizationLookup {
  const words = organizationKey(name).split(' ');
  const text = words.length > MAX_QUERY_TERMS ? words.slice(0, MAX_QUERY_TERMS).join(' ') : name;
  return { by: 'words', limit: MAX_WORD_MATCHES, match: toNameFtsQuery(text) };
}

/** Organizations in the country of some of these that have the same short name or all words of a name. */
async function similarTo(
  organizations: readonly FoundOrganization[],
  names: readonly string[],
  { lookUp }: SearchTools,
): Promise<FoundOrganization[]> {
  const [byShortName = [], ...byWords] = await lookUp([
    withShortNamesOf(organizations),
    ...names.map(withWordsOf),
  ]);
  return distinct([
    ...sharingShortName(byShortName, organizations),
    ...foundIn(byWords.flat()),
  ]).filter((other) => isNearAny(other, organizations));
}

/**
 * Organizations whose name has the same words as this one, with other endings or in another language
 * where that is known.
 */
async function spelledLike(name: string, { lookUp }: SearchTools): Promise<FoundOrganization[]> {
  const stems = stemsOf(organizationKey(name));
  if (stems.length === 0) return [];
  const [matches = []] = await lookUp([
    { by: 'words', limit: MAX_WORD_MATCHES, match: toStemFtsQuery(stems) },
  ]);
  return foundIn(matches).filter(({ name_keys }) =>
    name_keys.some((key) => hasOnlyStems(key, stems)),
  );
}

/** Whether something similar may be the main record of the organization that leads. */
function isDoubtful(
  leader: FoundOrganization,
  sure: readonly FoundOrganization[],
  similar: readonly FoundOrganization[],
): boolean {
  return without(similar, sure).some((other) => mayBeMainRecordOf(other, leader));
}

// --- Searches ---

async function findByPic(pic: string, requested: string, tools: SearchTools): Promise<Resolution> {
  const [matches = []] = await tools.lookUp([{ by: 'pic', pics: [pic] }]);
  const [organization] = foundIn(matches);
  return organization
    ? found(requested, 'not_needed', organization, [], tools)
    : { outcome: 'not_found', requested, openaire: 'not_needed' };
}

async function findByRor(ror: string, requested: string, tools: SearchTools): Promise<Resolution> {
  const records = await askByRor(ror, tools);
  const organizations = distinct((await filedUnder(records, tools)).flat());
  if (organizations.length === 0) return unclear(requested, 'used');
  const names = organizations.map(({ name }) => name).slice(0, MAX_CANDIDATES);
  const similar = await similarTo(organizations, names, tools);
  const leader = leaderOf(organizations);
  return leader && !isDoubtful(leader, organizations, similar)
    ? found(requested, 'used', leader, organizations, tools)
    : unclear(requested, 'used', organizations, similar);
}

async function findByName(
  input: NameInput,
  requested: string,
  tools: SearchTools,
): Promise<Resolution> {
  const { country, isNumber, name } = input;
  const keys = organizationKeys(name);
  if (keys.length === 0) return { outcome: 'not_found', requested, openaire: 'not_needed' };
  const isInCountry = (organization: FoundOrganization) =>
    country === null || organization.country === country.code;
  const inCountry = country?.code ?? null;
  const [byVat = [], byName = [], byLegalForm = [], byShortName = [], byWords = []] =
    await tools.lookUp([
      { by: 'vat', vat_key: input.vatKey ?? '' },
      { by: 'name', country: inCountry, name_keys: keys },
      { by: 'name', country: inCountry, name_keys: withLegalForms(keys) },
      { by: 'short_name', short_keys: keys },
      withWordsOf(name),
    ]);

  const withVat = foundIn(byVat);
  if (withVat.length > 0) {
    const leader = leaderOf(withVat);
    return leader
      ? found(requested, 'not_needed', leader, withVat, tools)
      : unclear(requested, 'not_needed', withVat);
  }

  let named = foundIn(byName).filter(isInCountry);
  if (country) {
    // Each spelling with `ue` or `u` can be a record of its own, so the one typed goes first.
    const exact = named.filter((other) => other.name_keys.includes(organizationKey(name)));
    if (exact.length > 0) named = exact;
    // This is the only way to name a record without a PIC, so it means that one.
    const [record] = named.filter(({ pic }) => pic === null);
    if (record) return found(requested, 'not_needed', record, named, tools);
  }
  const isExact = named.length > 0;
  const withShortName = foundIn(byShortName).filter(isInCountry);
  const withLegalForm = foundIn(byLegalForm).filter(isInCountry);
  /** Those that the text fits too: by their short name, or by their name without its legal form. */
  const fitting = distinct([...withShortName, ...withLegalForm]);
  if (!isExact && withShortName.length <= 1 && leaderOf(fitting)) named = fitting;
  // The early years of a company are often filed without its legal form.
  if (isExact && named.every(({ pic }) => pic === null)) {
    named = distinct([...named, ...withLegalForm.filter((other) => isNearAny(other, named))]);
  }

  const isNear = (other: FoundOrganization) =>
    isInCountry(other) && (!isExact || isNearAny(other, named));
  const similar = distinct([
    ...foundIn(byWords),
    ...(named.length > 0 ? await similarTo(named, [], tools) : []),
  ]).filter(isNear);
  /**
   * One that fits elsewhere counts when it is far larger. A short name, or a name without its legal
   * form, is often that of a whole group, so there each larger one with the word counts.
   */
  const isUnsure = (leader: FoundOrganization, sure: readonly FoundOrganization[]) =>
    isDoubtful(leader, sure, similar) ||
    without(fitting, sure).some((other) => isLeftoverBeside(leader, other)) ||
    (!isExact &&
      without(similar, sure).some((other) => other.project_count > leader.project_count));

  const local = leaderOf(named);
  if (local?.pic && !isUnsure(local, named)) {
    return found(requested, 'not_needed', local, [...named, ...fitting], tools);
  }
  if (isNumber) return unclear(requested, 'not_needed', named, fitting, similar);

  const records = await askByName(name, tools);
  const openaire = records ? 'used' : 'unavailable';
  const institutions = (await filedUnder(records ?? [], tools))
    .map((organizations) => organizations.filter(isNear))
    .filter((organizations) => organizations.length > 0);
  const sure = distinct([...named, ...institutions.flat()]);
  const leader = named.length > 0 ? leaderOf(sure) : leaderOfAll(institutions);
  // The early years are often filed under an English name, and the main record under its own.
  const translated = leader?.pic ? [] : (await spelledLike(name, tools)).filter(isNear);
  if (leader && !isUnsure(leader, sure) && !isDoubtful(leader, sure, translated)) {
    return found(requested, openaire, leader, [...sure, ...fitting], tools);
  }
  // A company of the same name elsewhere can be the one with the projects.
  const elsewhere = foundIn(byWords).filter(isInCountry);
  return unclear(requested, openaire, sure, fitting, [...translated, ...similar], elsewhere);
}

/** Finds what one input means. */
export function searchOrganization(requested: string, tools: SearchTools): Promise<Resolution> {
  const input = parseOrganizationInput(requested);
  switch (input.kind) {
    case 'pic':
      return findByPic(input.pic, requested, tools);
    case 'ror':
      return findByRor(input.ror, requested, tools);
    case 'name':
      return findByName(input, requested, tools);
  }
}
