/**
 * @fileoverview Finds the records of OpenAIRE that stand for an organization, to search the outputs
 * of the authors who work there.
 *
 * The local copy of CORDIS is asked first for a name, since it knows which of several namesakes takes
 * part in EU projects. OpenAIRE has the answer alone while nothing is loaded.
 * @module mcp-server/tools/product-affiliation
 */

import { notFound, validationError } from '@cyanheads/mcp-ts-core/errors';
import { assertSameCopy, onOneCopy } from '@/services/mirror/one-copy.js';
import { PROJECT_DATASETS, projectsDataset } from '@/services/mirror/programmes.js';
import {
  type CallScope,
  type LoadedDataset,
  PROGRAMME_CODES,
  type ProgrammeCode,
} from '@/services/mirror/types.js';
import type { OpenAireOrganization } from '@/services/openaire/types.js';
import {
  countryOf,
  isCurated,
  type NameInCountry,
  nameOf,
  recordsByName,
  recordsByPic,
  recordsByRor,
} from '@/services/organizations/openaire-records.js';
import { organizationError } from '@/services/organizations/organization-errors.js';
import {
  type OrganizationInput,
  parseOrganizationInput,
} from '@/services/organizations/organization-input.js';
import { MAX_CANDIDATES } from '@/services/organizations/organization-search.js';
import { type OrganizationResolution, organizationSelect } from '@/services/organizations/types.js';
import { getServices } from '@/services/services.js';
import { organizationKey } from '@/services/text/normalize.js';
import { readOptional } from './optional-read.js';

const PARAMETER = 'organization';

/** Longest the local copy may take, with the question to OpenAIRE that a name can lead to. */
const COPY_LIMIT_MS = 15_000;

/** Most records in one search, OpenAIRE's own limit on values joined with `OR`. */
const MAX_RECORDS = 5;

/** An organization as the author of an output can be affiliated with it. */
export interface Affiliation {
  /** Project datasets behind the CORDIS identity used to select these records. */
  datasets: LoadedDataset[];
  /** OpenAIRE has reviewed the records, so that they stand for every spelling of the name. */
  isReviewed: boolean;
  /** Records left out of `openaire_ids`, which holds as many as one search takes. */
  left_out: number;
  /** `University of Oslo [NO], https://ror.org/01xtthb56` for each record. */
  names: string[];
  openaire_ids: string[];
}

// --- Records ---

/** What to pass back for this record and no other. One that merges institutions has the IDs of all. */
function selectOf(record: OpenAireOrganization): string {
  const { pics, ror } = record;
  if (ror.length === 1 && ror[0]) return ror[0];
  const pic = pics.length === 1 ? (pics[0] ?? null) : null;
  return organizationSelect({ country: countryOf(record), name: nameOf(record), pic });
}

/** Whether the input is the select value of a record that has no identifier, so no other is meant. */
function isSelectedBy(record: OpenAireOrganization, input: string): boolean {
  return organizationKey(selectOf(record)) === organizationKey(input);
}

/** The records when they stand for one organization, else null. */
function oneOf(named: readonly OpenAireOrganization[]): readonly OpenAireOrganization[] | null {
  // Records that nobody has reviewed are often several for one organization.
  const keys = named.some(isCurated)
    ? named.map((record) => organizationKey(selectOf(record)))
    : named.flatMap((r) => countryOf(r) ?? []);
  return new Set(keys).size <= 1 ? named : null;
}

function describe(record: OpenAireOrganization): string {
  return [`${nameOf(record)} [${countryOf(record) ?? 'no country'}]`, ...record.ror].join(', ');
}

function toAffiliation(
  records: readonly OpenAireOrganization[],
  datasets: LoadedDataset[],
): Affiliation {
  const used = records.slice(0, MAX_RECORDS);
  return {
    datasets,
    isReviewed: used.every(isCurated),
    left_out: records.length - used.length,
    names: [...new Set(used.map(describe))],
    openaire_ids: used.map(({ id }) => id),
  };
}

// --- Local copy ---

/** What the loaded programmes say of an organization. */
interface CopyAnswer {
  datasets: LoadedDataset[];
  /** Programmes that are not loaded, which can have it too. */
  pending: ProgrammeCode[];
  resolution: OrganizationResolution;
}

/** Null when no programme is loaded or the copy cannot be read. */
async function resolveInCopy(input: string, call: CallScope): Promise<CopyAnswer | null> {
  return await readOptional('an organization of the local copy', COPY_LIMIT_MS, call, (signal) =>
    onOneCopy(async () => {
      const { reader, organizations } = getServices();
      const snapshot = await reader.read('cordis.loaded', {}, signal);
      const datasets = snapshot.datasets.filter(({ dataset }) =>
        PROJECT_DATASETS.includes(dataset),
      );
      const loaded = new Set(datasets.map(({ dataset }) => dataset));
      const pending = PROGRAMME_CODES.filter(
        (programme) => !loaded.has(projectsDataset(programme)),
      );
      if (pending.length === PROGRAMME_CODES.length) return null;
      const { resolutions, revision } = await organizations.resolve([input], { ...call, signal });
      assertSameCopy(snapshot, revision);
      const [resolution] = resolutions;
      return resolution ? { datasets, pending, resolution } : null;
    }),
  );
}

// --- Errors ---

/** The error for a name that several records have. It never repeats what the caller typed. */
function ambiguousError(records: readonly OpenAireOrganization[]): Error {
  const candidates = records.slice(0, MAX_CANDIDATES).map((record) => ({
    select: selectOf(record),
    name: nameOf(record),
    country: countryOf(record),
  }));
  const more = records.length - candidates.length;
  const listed = candidates.map(({ country, name, select }) =>
    select.startsWith(name) ? select : `${select} (${name}, ${country ?? 'no country'})`,
  );
  return validationError(
    `The value of ${PARAMETER} does not name one organization for certain. Candidates in OpenAIRE: ${listed.join('; ')}.${more > 0 ? ` ${more} more fit and are not listed. A fuller name leaves fewer.` : ''}`,
    {
      reason: 'ambiguous_organization',
      parameter: PARAMETER,
      candidates,
      recovery: { hint: 'Repeat the call with the select value of the organization you mean.' },
    },
    { literals: candidates.map(({ select }) => select) },
  );
}

function unknownError(copy: CopyAnswer | null): Error {
  const data = { reason: 'unknown_organization', parameter: PARAMETER };
  if (copy?.resolution.outcome === 'found') {
    return notFound(
      `${copy.resolution.identity.name} is in CORDIS, but OpenAIRE has no record of it, so outputs cannot be searched by this affiliation.`,
      {
        ...data,
        recovery: {
          hint: 'Find its projects with euresearch_search_projects and organizations, then send their grant numbers in projects.',
        },
      },
    );
  }
  if (copy && copy.pending.length > 0) {
    return notFound(
      `The value of ${PARAMETER} matches no organization in OpenAIRE or in the programmes loaded so far. Not loaded yet: ${copy.pending.join(', ')}.`,
      {
        ...data,
        recovery: {
          hint: 'Repeat the call once the other programmes are loaded, which euresearch_list_reference shows with topic coverage, or send the full legal name, PIC, or ROR ID of the organization.',
        },
      },
    );
  }
  if (copy) {
    return notFound(
      `The value of ${PARAMETER} matches no organization in OpenAIRE or in the local copy of CORDIS.`,
      data,
    );
  }
  return notFound(
    `The value of ${PARAMETER} matches no organization in OpenAIRE. The local copy of CORDIS, which knows short names and VAT numbers, is not loaded.`,
    {
      ...data,
      recovery: { hint: 'Send the full legal name of the organization, its PIC, or its ROR ID.' },
    },
  );
}

// --- One input ---

/** A name as typed. Null for one that looks like a VAT number, which can be a person's. */
function typedName(typed: OrganizationInput): NameInCountry | null {
  if (typed.kind !== 'name' || typed.isNumber) return null;
  return { country: typed.country?.code, name: typed.name };
}

/**
 * What an organization input stands for in OpenAIRE. Takes what every organization input takes, and
 * never waits for a dataset to load.
 *
 * Throws `ValidationError`, reason `ambiguous_organization`, with `candidates` in `data` and in the
 * message, or `NotFound`, reason `unknown_organization`. Rejects as `findOrganizations` does when
 * OpenAIRE cannot be read.
 */
export async function resolveAffiliation(input: string, call: CallScope): Promise<Affiliation> {
  const typed = parseOrganizationInput(input);
  const access = { call, openaire: getServices().openaire };
  if (typed.kind === 'ror') {
    const records = await recordsByRor(typed.ror, access);
    if (records.length > 0) return toAffiliation(records, []);
    throw notFound('OpenAIRE has no organization with this ROR ID.', {
      reason: 'unknown_organization',
      parameter: PARAMETER,
      recovery: { hint: 'Check the ROR ID, or send the legal name or PIC of the organization.' },
    });
  }
  const ofPic = typed.kind === 'pic' ? await recordsByPic(typed.pic, null, access) : [];
  if (ofPic.some(isCurated)) return toAffiliation(ofPic, []);

  const copy = await resolveInCopy(input, call);
  if (copy?.resolution.outcome === 'found') {
    const { country, name, pic } = copy.resolution.identity;
    const known = { country: country ?? undefined, name };
    const records =
      pic === null
        ? (await recordsByName(known, access)).named
        : await recordsByPic(pic, known, access);
    if (records.length > 0) return toAffiliation(records, copy.datasets);
  }
  if (ofPic.length > 0) return toAffiliation(ofPic, []);

  const name = typedName(typed);
  const { named, similar } = name ? await recordsByName(name, access) : { named: [], similar: [] };
  const meant = oneOf(named) ?? named.filter((record) => isSelectedBy(record, input));
  if (meant.length > 0) return toAffiliation(meant, []);
  if (copy?.resolution.outcome === 'ambiguous') {
    const { pending, resolution } = copy;
    throw organizationError(resolution, { parameter: PARAMETER, pending, position: null });
  }
  const candidates = [...named, ...similar];
  if (candidates.length > 0) throw ambiguousError(candidates);
  throw unknownError(copy);
}
