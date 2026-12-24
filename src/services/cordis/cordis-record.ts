/**
 * @fileoverview Maps the JSON of a CORDIS project page to the shapes this server uses. The facts sit
 * in other places than in the bulk files, and follow the same rules once mapped.
 *
 * Some participants are individuals. Street, postcode, coordinates, and VAT number are not declared
 * in the schemas below, and what is not declared is dropped.
 * @module services/cordis/cordis-record
 */

import { z } from '@cyanheads/mcp-ts-core';
import { cordisProjectUrl, DOCUMENT_PROGRAMMES, shareOf } from '@/services/mirror/programmes.js';
import { PROGRAMME_CODES, type ProgrammeCode } from '@/services/mirror/types.js';
import { isCalendarDate } from '@/services/text/dates.js';
import { nameKey, organizationKey, parseEuroCents } from '@/services/text/normalize.js';
import {
  isNameOfNobody,
  NO_DESCRIPTION,
  NO_NAME,
  publishedProse,
  publishedText,
  publishedWebsite,
} from './source-text.js';
import {
  type Deliverable,
  type LiveProject,
  POLICY_PRIORITIES,
  type PolicyPriority,
  type ProjectParticipant,
} from './types.js';

const Text = z.string().nullish();

const CategorySchema = z.object({
  attributes: z.object({ classification: Text, weight: Text }).nullish(),
  code: Text,
  title: Text,
});

const RegionSchema = z.object({
  attributes: z.object({ type: Text }).nullish(),
  euCode: Text,
  nutsCode: Text,
});

/** An organization, programme part, topic, call, or result, told apart by `contenttype`. */
const AssociationSchema = z.object({
  address: z.object({ city: Text, country: Text, url: Text }).nullish(),
  attributes: z
    .object({
      ecContribution: Text,
      netEcContribution: Text,
      order: Text,
      sme: Text,
      terminated: Text,
      totalCost: Text,
      type: Text,
      uniqueProgrammePart: Text,
    })
    .nullish(),
  code: Text,
  contenttype: Text,
  description: Text,
  frameworkProgramme: Text,
  id: Text,
  identifier: Text,
  legalName: Text,
  rcn: Text,
  relations: z
    .object({
      associations: z.array(z.object({ physUrl: Text })).nullish(),
      categories: z.array(CategorySchema).nullish(),
      regions: z.array(RegionSchema).nullish(),
    })
    .nullish(),
  shortName: Text,
  title: Text,
});

const RecordSchema = z.object({
  acronym: Text,
  ecMaxContribution: Text,
  ecSignatureDate: Text,
  endDate: Text,
  id: z.string().min(1),
  identifiers: z.object({ grantDoi: Text }).nullish(),
  keywords: Text,
  objective: Text,
  relations: z.object({
    associations: z.array(AssociationSchema).nullish(),
    categories: z.array(CategorySchema).nullish(),
  }),
  startDate: Text,
  status: Text,
  terminationDate: Text,
  title: z.string().min(1),
  totalCost: Text,
});

type Association = z.infer<typeof AssociationSchema>;
type Category = z.infer<typeof CategorySchema>;
type SourceText = string | null | undefined;

/** Codes of the policy priorities, each a category of the project. */
const PRIORITY_CODES = {
  ai: 'ai',
  biodiversity: 'biodiversity',
  clean_air: 'cleanAir',
  climate: 'climate',
  digital_agenda: 'digitalAgenda',
} as const satisfies Record<PolicyPriority, string>;

/** Undoes the CSV quoting that a few records carry inside their JSON: `"INSTITUTE ""NAME"""`. */
function unquoted(text: SourceText): string {
  const inner = /^"((?:[^"]|"")*)"$/.exec(text?.trim() ?? '')?.[1];
  return inner?.replaceAll('""', '"') ?? text ?? '';
}

function published(text: SourceText): string | null {
  return publishedText(unquoted(text));
}

/** The day of a date that can carry a time. */
function day(text: SourceText): string | null {
  const date = text?.trim().slice(0, 10) ?? '';
  return isCalendarDate(date) ? date : null;
}

/** An amount in cents, 0 included. */
function cents(amount: SourceText): number | null {
  return parseEuroCents(amount ?? '');
}

/** An amount in cents where CORDIS writes 0 for one it does not publish. */
function centsAboveZero(amount: SourceText): number | null {
  return cents(amount) || null;
}

function flag(text: SourceText): boolean | null {
  return text === 'true' ? true : text === 'false' ? false : null;
}

function categoriesOf(categories: Category[] | null | undefined, classification: string) {
  return (categories ?? []).filter((entry) => entry.attributes?.classification === classification);
}

function sortedUnique(values: (string | null)[]): string[] {
  return [...new Set(values)].filter((value) => value !== null).sort();
}

/** Programme parts or topics, each code once, in the order CORDIS lists them. */
function codesOf(associations: Association[]) {
  const codes = associations.flatMap(({ attributes, code, title }) => {
    const text = published(code);
    const isUnique = attributes?.uniqueProgrammePart === 'true';
    return text ? [{ code: text, title: published(title), isUnique }] : [];
  });
  return codes.filter(({ code }, index) => index === codes.findIndex((it) => it.code === code));
}

function toParticipant({
  address,
  attributes,
  id,
  legalName,
  relations,
  shortName,
}: Association): ProjectParticipant {
  const region = (type: string) =>
    relations?.regions?.find((entry) => entry.attributes?.type === type);
  return {
    activity_type: published(
      categoriesOf(relations?.categories, 'organizationActivityType')[0]?.code,
    ),
    city: published(address?.city),
    cost_cents: centsAboveZero(attributes?.totalCost),
    country: published(address?.country) ?? published(region('relatedRegion')?.euCode),
    ended: flag(attributes?.terminated),
    gross_cents: cents(attributes?.ecContribution),
    name: published(legalName) ?? NO_NAME,
    net_cents: cents(attributes?.netEcContribution),
    nuts: published(region('relatedNutsCode')?.nutsCode),
    pic: id && /^\d{9}$/.test(id) ? id : null,
    role: attributes?.type ?? 'participant',
    short_name: published(shortName),
    sme: flag(attributes?.sme),
    website: publishedWebsite(unquoted(address?.url)),
  };
}

/** Place in the list of participants. Those with an order below 1 mostly left, and come last. */
function orderOf({ attributes }: Association): number {
  const order = Number(attributes?.order);
  return order >= 1 ? order : Number.MAX_SAFE_INTEGER;
}

/** Participants with one PIC, or one name in one country, are one organization. */
function countOrganizations(participants: ProjectParticipant[]): number {
  const keys = participants.map(({ country, name, pic }, index) => {
    if (pic) return pic;
    const key = organizationKey(name);
    return name === NO_NAME || isNameOfNobody(key) ? index : `${key}|${country}`;
  });
  return new Set(keys).size;
}

/**
 * The first coordinator. Its share is null where the programme publishes none, which for a grant
 * above zero is also what shares of 0 throughout the project mean.
 */
function coordinatorOf(
  participants: ProjectParticipant[],
  programme: ProgrammeCode,
  grantCents: number | null,
) {
  const share = (row: ProjectParticipant) => shareOf(programme, row.gross_cents, row.net_cents);
  const row = participants.find(({ role }) => role === 'coordinator');
  if (!row) return null;
  const isPublished = grantCents === null || participants.some((entry) => share(entry));
  return {
    country: row.country,
    name: row.name,
    pic: row.pic,
    share_cents: isPublished ? share(row) : null,
  };
}

/** Whether a result belongs to a collection: `deliverable`, or `pubsum` for a report. */
function isInCollection({ relations }: Association, collection: string): boolean {
  return categoriesOf(relations?.categories, 'collection').some(({ code }) => code === collection);
}

/** The deliverables among a project's results, in the order of the bulk file. */
function deliverablesOf(results: Association[], projectId: string): Deliverable[] {
  return results
    .filter((result) => isInCollection(result, 'deliverable'))
    .sort((a, b) => Number(a.rcn) - Number(b.rcn))
    .map(({ description, relations, title }) => {
      const heading = published(title);
      const text = published(description);
      // The two often differ in punctuation alone, or the description opens with the title.
      const isRepeated =
        !heading || !text || `${nameKey(text)} `.startsWith(`${nameKey(heading)} `);
      return {
        description: isRepeated ? (text ?? heading ?? NO_DESCRIPTION) : `${heading}: ${text}`,
        type: published(categoriesOf(relations?.categories, 'deliverableType')[0]?.title),
        url:
          published(relations?.associations?.find(({ physUrl }) => physUrl)?.physUrl) ??
          `${cordisProjectUrl(projectId)}/results`,
      };
    });
}

/**
 * Maps a project's live record. Null for a project of no framework programme, which nothing in this
 * server covers.
 *
 * Throws a `ZodError` for a record without a number or a title or with a field of another type, and
 * `ValidationError` for an amount that is no number.
 */
export function mapCordisRecord(json: unknown): LiveProject | null {
  const record = RecordSchema.parse(json);
  const { associations, categories } = record.relations;
  const linked = (contenttype: string, type?: string) =>
    (associations ?? []).filter(
      (entry) => entry.contenttype === contenttype && (!type || entry.attributes?.type === type),
    );

  const programme = linked('programme')
    .map(({ frameworkProgramme }) => PROGRAMME_CODES.find((code) => code === frameworkProgramme))
    .find((code) => code !== undefined);
  if (!programme) return null;

  const participants = linked('organization')
    .sort((a, b) => orderOf(a) - orderOf(b))
    .map(toParticipant);
  const parts = codesOf(linked('programme', 'relatedLegalBasis'));
  const mainPart = parts.find(({ isUnique }) => isUnique) ?? parts[0];
  const topics = codesOf(linked('programme', 'relatedTopic')).map(({ code, title }) => ({
    code,
    title,
  }));
  const call = linked('call', 'relatedSubCall')[0] ?? linked('call', 'relatedMasterCall')[0];
  const priorities = categoriesOf(categories, 'policyPriorities');

  const grantCents = centsAboveZero(record.ecMaxContribution);
  const startDate = day(record.startDate);
  const terminationDate = day(record.terminationDate);
  const publishesDeliverables = DOCUMENT_PROGRAMMES.deliverable.some((code) => code === programme);
  const results = linked('result');
  const deliverables = publishesDeliverables ? deliverablesOf(results, record.id) : [];

  return {
    deliverables,
    project: {
      acronym: published(record.acronym),
      available: {
        deliverables: deliverables.length > 0,
        report: results.some((result) => isInCollection(result, 'pubsum')),
      },
      call: published(call?.identifier),
      coordinator: coordinatorOf(participants, programme, grantCents),
      cost_cents: centsAboveZero(record.totalCost),
      countries: sortedUnique(participants.map(({ country }) => country)),
      end_date: day(record.endDate),
      fields_of_science: sortedUnique(
        categoriesOf(categories, 'euroSciVoc').map(({ title }) => published(title)),
      ),
      funding_scheme: published(categoriesOf(categories, 'projectFundingSchemeCategory')[0]?.code),
      grant_cents: grantCents,
      grant_doi: published(record.identifiers?.grantDoi),
      id: record.id,
      keywords: published(record.keywords),
      never_started: Boolean(startDate && terminationDate && terminationDate <= startDate),
      objective: publishedProse(unquoted(record.objective)),
      participant_count: countOrganizations(participants),
      participants,
      policy_priorities: POLICY_PRIORITIES.flatMap((priority) => {
        const weight = priorities.find(({ code }) => code === PRIORITY_CODES[priority])?.attributes
          ?.weight;
        return weight ? [{ priority, weight: Number(weight) }] : [];
      }),
      programme,
      programme_part: mainPart ? { code: mainPart.code, title: mainPart.title } : null,
      programme_parts: parts.map(({ code, title }) => ({
        code,
        title,
        is_main: code === mainPart?.code,
      })),
      signed_date: day(record.ecSignatureDate),
      start_date: startDate,
      status: published(record.status),
      termination_date: terminationDate,
      title: unquoted(record.title).trim(),
      topic: topics[0] ?? null,
      topics,
    },
  };
}
