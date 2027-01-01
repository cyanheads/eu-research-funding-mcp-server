/**
 * @fileoverview Maps OpenAIRE records to the shapes this server uses, dropping everything else.
 * @module services/openaire/openaire-map
 */

import { z } from '@cyanheads/mcp-ts-core';
import { serializationError } from '@cyanheads/mcp-ts-core/errors';
import { isCalendarDate } from '@/services/text/dates.js';
import { oneLineText } from '@/services/text/normalize.js';
import { canonicalOrcid } from '@/services/text/orcid.js';
import { CITATION_CLASS_CODES } from './openaire-params.js';
import {
  CITATION_CLASSES,
  type OpenAireOrganization,
  ORCID_SCHEMES,
  PRODUCT_TYPES,
  type Product,
  type ProductOrganization,
} from './types.js';

/** A title, a name, a code, or an address. Abstracts alone keep their lines. */
const Line = z.string().transform(oneLineText);
const Text = Line.nullish();
const list = <T extends z.ZodType>(item: T) => z.array(item).nullish();
const Pids = list(z.object({ scheme: Text, value: Text }));

const OrganizationSchema = z.object({
  alternativeNames: list(Line),
  country: z.object({ code: Text }).nullish(),
  id: Line.pipe(z.string().min(1)),
  legalName: Text,
  legalShortName: Text,
  pids: Pids,
});

const AuthorPid = z.object({
  id: z.object({ scheme: z.enum(ORCID_SCHEMES), value: z.string() }),
});

const ProductSchema = z.object({
  authors: list(z.object({ fullName: Text, pid: z.unknown().optional() })),
  bestAccessRight: z.object({ label: Text }).nullish(),
  container: z.object({ name: Text }).nullish(),
  descriptions: list(z.string()),
  embargoEndDate: z.unknown().optional(),
  id: Line.pipe(z.string().min(1)),
  indicators: z
    .object({
      citationImpact: z
        .object({ citationClass: Text, citationCount: z.number().nullish() })
        .nullish(),
    })
    .nullish(),
  instances: list(
    z.object({
      accessRight: z.object({ label: Text }).nullish(),
      alternateIdentifiers: Pids,
      license: z.unknown().optional(),
      refereed: Text,
      type: Text,
      urls: list(Line),
    }),
  ),
  mainTitle: Text,
  openAccessColor: Text,
  organizations: list(z.object({ id: Text, legalName: Text, pids: Pids })),
  otherTitles: list(Line),
  pids: Pids,
  projects: list(z.object({ acronym: Text, code: Text, funder: Text })),
  publicationDate: Text,
  publisher: Text,
  type: z.enum(PRODUCT_TYPES),
  version: z.unknown().optional(),
});

type SourcePids = z.infer<typeof Pids>;
type Instance = NonNullable<z.infer<typeof ProductSchema>['instances']>[number];

/** Stands in for a title that the source does not publish. */
const NO_TITLE = 'No title published';

const EC = 'European Commission';

/** Access rights as they come back, with the label that OpenAIRE documents and filters by. */
const ACCESS_RIGHTS: ReadonlyMap<string, string> = new Map([
  ['CLOSED', 'Closed Access'],
  ['EMBARGO', 'Embargo'],
  ['OPEN', 'Open Access'],
  ['OPEN SOURCE', 'Open Source'],
  ['RESTRICTED', 'Restricted'],
  ['UNKNOWN', 'Unknown'],
]);

function published(text: string | null | undefined): string | null {
  return text || null;
}

/** Distinct values of one scheme, in the order given. */
function valuesOf(pids: SourcePids, scheme: string): string[] {
  const values = (pids ?? []).flatMap((pid) =>
    pid.scheme?.toLowerCase() === scheme && pid.value ? [pid.value] : [],
  );
  return [...new Set(values)];
}

/** The one value of a scheme, or null when a merged record lists several. */
function onlyValue(pids: SourcePids, scheme: string): string | null {
  const [value, another] = valuesOf(pids, scheme);
  return value && !another ? value : null;
}

/** Null when no instance says. One peer-reviewed instance is what OpenAIRE's own filter asks for. */
function isPeerReviewed(instances: Instance[]): boolean | null {
  if (instances.some(({ refereed }) => refereed === 'peerReviewed')) return true;
  return instances.some(({ refereed }) => refereed === 'nonPeerReviewed') ? false : null;
}

/** An address of the most open copy, else of any copy. One with white space inside is none. */
function urlOf(instances: Instance[], bestAccess: string | null | undefined): string | null {
  const best = instances.filter(({ accessRight }) => accessRight?.label === bestAccess);
  const url = [...best, ...instances]
    .flatMap(({ urls }) => urls ?? [])
    .find((it) => /^\S+$/.test(it));
  // Some are stored escaped for HTML, which breaks their parameters.
  return url?.replaceAll('&amp;', '&') ?? null;
}

/**
 * Maps one record of a product response. Missing fields become null or empty lists, and a missing
 * title becomes a text that says so, since the product still counts. Throws `SerializationError` for
 * a record without an ID or of an unknown type.
 */
export function mapProduct(record: unknown): Product {
  const parsed = ProductSchema.safeParse(record);
  if (!parsed.success) {
    throw serializationError('An OpenAIRE product has an unknown form.', undefined, {
      cause: parsed.error,
    });
  }
  const product = parsed.data;
  const instances = product.instances ?? [];
  const access = product.bestAccessRight?.label;
  const impact = product.indicators?.citationImpact;
  const date = product.publicationDate ?? '';
  const embargo = product.embargoEndDate;
  const alternates = instances.flatMap((instance) => instance.alternateIdentifiers ?? []);
  const authors: string[] = [];
  const author_orcids: Product['author_orcids'] = [];
  for (const { fullName, pid } of product.authors ?? []) {
    if (!fullName) continue;
    authors.push(fullName);
    if (!pid) continue;
    const parsedPid = AuthorPid.safeParse(pid);
    if (!parsedPid.success) continue;
    const { scheme, value } = parsedPid.data.id;
    const orcid = canonicalOrcid(value);
    if (orcid) author_orcids.push({ position: authors.length, scheme, orcid });
  }
  const licences = new Set<string>();
  for (const { license } of instances) {
    if (typeof license !== 'string') continue;
    const label = oneLineText(license);
    if (label && label.toLowerCase() !== 'unspecified') licences.add(label);
  }
  return {
    // The longest description comes first. Zenodo stores a reference list as one of them.
    abstract:
      product.descriptions?.find((text) => text.trim() && !text.startsWith('{"references"')) ??
      null,
    access_right: access ? (ACCESS_RIGHTS.get(access) ?? access) : null,
    author_orcids,
    authors,
    citation_class:
      CITATION_CLASSES.find((name) => CITATION_CLASS_CODES[name] === impact?.citationClass) ?? null,
    citation_count: impact?.citationCount ?? null,
    // A DOI that only a repository reports is an alternate identifier, on a fifth of all products.
    doi: valuesOf(product.pids, 'doi')[0] ?? valuesOf(alternates, 'doi')[0] ?? null,
    embargo_end_date: typeof embargo === 'string' && isCalendarDate(embargo) ? embargo : null,
    licences: [...licences],
    open_access_colour: published(product.openAccessColor),
    openaire_id: product.id,
    organizations: (product.organizations ?? []).flatMap(
      ({ id, legalName, pids }): ProductOrganization[] =>
        id && legalName ? [{ id, name: legalName, ror: onlyValue(pids, 'ror') }] : [],
    ),
    peer_reviewed: isPeerReviewed(instances),
    pids: (product.pids ?? []).flatMap(({ scheme, value }) =>
      scheme && value ? [{ scheme, value }] : [],
    ),
    projects: (product.projects ?? []).flatMap(({ acronym, code, funder }) =>
      code && funder === EC ? [{ id: code, acronym: published(acronym) }] : [],
    ),
    // The year 9999 stands for no date.
    published: isCalendarDate(date) && !date.startsWith('9999') ? date : null,
    resource_types: [...new Set(instances.flatMap(({ type }) => (type ? [type] : [])))],
    title: published(product.mainTitle) ?? product.otherTitles?.find(published) ?? NO_TITLE,
    type: product.type,
    url: urlOf(instances, access),
    // A journal or conference, else the publisher, which for data and software is the repository.
    venue: published(product.container?.name) ?? published(product.publisher),
    version: typeof product.version === 'string' ? published(oneLineText(product.version)) : null,
  };
}

/** Maps one record of an organization response. Throws `SerializationError` for a record without an ID. */
export function mapOrganization(record: unknown): OpenAireOrganization {
  const parsed = OrganizationSchema.safeParse(record);
  if (!parsed.success) {
    throw serializationError('An OpenAIRE organization has an unknown form.', undefined, {
      cause: parsed.error,
    });
  }
  const { alternativeNames, country, id, legalName, legalShortName, pids } = parsed.data;
  return {
    alternative_names: alternativeNames ?? [],
    // `UNKNOWN` where OpenAIRE has none.
    country: country?.code?.length === 2 ? country.code : null,
    id,
    isni: valuesOf(pids, 'isni'),
    legal_name: published(legalName),
    pics: valuesOf(pids, 'pic').filter((pic) => /^\d{9}$/.test(pic)),
    ror: valuesOf(pids, 'ror'),
    short_name: published(legalShortName),
    wikidata: valuesOf(pids, 'wikidata'),
  };
}
