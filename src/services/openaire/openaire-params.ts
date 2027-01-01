/**
 * @fileoverview The request parameters of the OpenAIRE Graph API that this server uses, and how a
 * query becomes them.
 * @module services/openaire/openaire-params
 */

import { PROGRAMMES } from '@/services/mirror/programmes.js';
import { parseQuery, type QueryNode } from '@/services/text/fts-query.js';
import { matchingPosition } from './openaire-cursor.js';
import {
  type CitationClass,
  type OpenAireOrganizationQuery,
  PROJECT_DELIVERABLE_TYPE,
  type ProductQuery,
  type ProductSort,
} from './types.js';

/** Every parameter this server sends. OpenAIRE refuses a request with one it does not know. */
export type OpenAireParams = Partial<
  Record<
    | 'accessRightLabel'
    | 'authorId'
    | 'citationCountClass'
    | 'fromPublicationDate'
    | 'includeStats'
    | 'instanceType'
    | 'isPeerReviewed'
    | 'legalName'
    | 'page'
    | 'pageSize'
    | 'pid'
    | 'relFundingLevel0Id'
    | 'relOrganizationId'
    | 'relProjectCode'
    | 'rorId'
    | 'sdgLabel'
    | 'search'
    | 'sortBy'
    | 'toPublicationDate'
    | 'type',
    string
  >
>;

/** Further criteria order products that the first one leaves equal, such as those never cited. */
const SORTS = {
  citations: 'citationCount DESC,popularity DESC,publicationDate DESC',
  newest: 'publicationDate DESC,citationCount DESC,popularity DESC',
  relevance: 'relevance DESC,citationCount DESC,popularity DESC',
} as const satisfies Record<ProductSort, string>;

/** OpenAIRE's codes of the citation classes. */
export const CITATION_CLASS_CODES = {
  top_0_01: 'C1',
  top_0_1: 'C2',
  top_1: 'C3',
  top_10: 'C4',
  average: 'C5',
} as const satisfies Record<CitationClass, string>;

/** OpenAIRE's own labels of the Sustainable Development Goals, which differ from the UN's names. */
const SDG_LABELS = [
  '1. No poverty',
  '2. Zero hunger',
  '3. Good health',
  '4. Education',
  '5. Gender equality',
  '6. Clean water',
  '7. Clean energy',
  '8. Economic growth',
  '9. Industry and infrastructure',
  '10. No inequality',
  '11. Sustainability',
  '12. Responsible consumption',
  '13. Climate action',
  '14. Life underwater',
  '15. Life on land',
  '16. Peace & justice',
  '17. Partnership',
];

/** The labels that count as open. Records under both come back as `OPEN`. */
const OPEN_LABELS = ['Open Access', 'Open Source'];

/** Quotes a value, without the two characters that would end the quotes early. */
function quoted(value: string): string {
  return `"${value.replace(/["\\]/g, ' ')}"`;
}

/** Any of these values. OpenAIRE takes several only when each is quoted, and at most five. */
function anyOf(values: readonly string[]): string {
  if (values.length === 0) throw new RangeError('A filter needs at least one value.');
  return values.map(quoted).join(' OR ');
}

const PLAIN_WORD = /^[\p{L}\p{M}\p{N}]+(?:-[\p{L}\p{M}\p{N}]+)*$/u;

function group(node: QueryNode): string {
  return node.kind === 'term' ? toSearch(node) : `(${toSearch(node)})`;
}

/**
 * Writes a query in OpenAIRE's syntax. Its parser fails on an operator or a quotation mark without
 * its other half, and reads `bus hydrogen OR wind` as `bus` alone, so each alternative goes in
 * parentheses. Words next to each other are all required.
 */
function toSearch(node: QueryNode): string {
  if (node.kind === 'term') {
    const isPlain = PLAIN_WORD.test(node.text) && !/^(?:AND|OR|NOT)$/.test(node.text);
    return isPlain ? node.text : quoted(node.text);
  }
  if (node.kind === 'any') return node.options.map(group).join(' OR ');
  const required = node.required.map(group).join(' ');
  if (node.excluded.length === 0) return required;
  const excluded = node.excluded.map(group).join(' OR ');
  return `${required} NOT ${node.excluded.length === 1 ? excluded : `(${excluded})`}`;
}

const DOI_RESOLVER = /^(?:https?:\/\/)?(?:(?:www|dx)\.)?doi\.org\//i;

/** Only a whole identifier can lose a prefix. Query strings and escapes belong to URLs alone. */
export function productIdentifier(text: string): string | null {
  const pmid = /^(?:pmid(?:\s*:)?\s*)?(\d+)$/i.exec(text);
  if (pmid) return pmid[1] ?? null;
  if (/["“”„«»\\]/u.test(text)) return null;
  let doi = text.replace(/^doi(?!\.)(?:\s*:)?\s*/i, '');
  if (DOI_RESOLVER.test(doi)) {
    if (/\s/.test(doi)) return null;
    const path = doi.replace(DOI_RESOLVER, '').split(/[?#]/, 1)[0] ?? '';
    try {
      doi = decodeURIComponent(path);
    } catch (error) {
      if (!(error instanceof URIError)) throw error;
      return null;
    }
  }
  return /^10\.\d+\/[^\s\p{Cc}"“”„«»\\]+$/u.test(doi) ? doi : null;
}

/** A ROR ID as the URL that OpenAIRE stores. The bare ID matches nothing there. */
function rorUrl(ror: string): string {
  return `https://ror.org/${ror.trim().toLowerCase().split('/').at(-1)}`;
}

/**
 * The filters and order of a product query, without its page.
 *
 * Throws `ValidationError`, reason `empty_query` or `query_too_long`, for a search text that
 * `parseQuery()` refuses.
 */
export function productParams(query: ProductQuery): OpenAireParams {
  return literalParams(resolveProductQuery(query));
}

/** OpenAIRE reads `solid-state` as `solid state`, but not with another dash. */
export function foldWordDashes(text: string): string {
  return text.replace(/(?<=[\p{L}\p{N}])[\p{Pd}\u2212](?=[\p{L}\p{N}])/gu, '-');
}

/** Continue a cursor in its original order even if it predates identifier normalization. */
export function resolveProductQuery(query: ProductQuery): ProductQuery {
  if (!query.query) return query;
  const id = productIdentifier(query.query);
  if (!id) return query;
  if (id !== query.query) parseQuery(query.query);
  if (query.cursor) {
    // Before identifier search, even DOI suffixes and URLs had their dashes folded.
    const legacy = { ...query, query: foldWordDashes(query.query) };
    const key = new URLSearchParams(literalParams(legacy)).toString();
    if (matchingPosition(query.cursor, key)) return legacy;
  }
  return id === query.query ? query : { ...query, query: id };
}

function literalParams(query: ProductQuery): OpenAireParams {
  const { author_orcid: orcid, organization } = query;
  const streams = query.programmes.flatMap((code) => PROGRAMMES[code].openAireStream ?? []);
  const instances: string[] = [];
  if (query.resource_type) instances.push(quoted(query.resource_type));
  if (query.project_deliverables !== null) {
    const deliverable = quoted(PROJECT_DELIVERABLE_TYPE);
    instances.push(query.project_deliverables ? deliverable : `NOT ${deliverable}`);
  }
  return {
    relFundingLevel0Id: anyOf(streams),
    ...(query.project_ids.length > 0 && { relProjectCode: anyOf(query.project_ids) }),
    ...(organization &&
      ('ror' in organization
        ? { rorId: quoted(rorUrl(organization.ror)) }
        : { relOrganizationId: anyOf(organization.openaire_ids) })),
    // An iD that ends in X is stored with a small x, and letter case counts.
    ...(orcid && { authorId: anyOf([...new Set([orcid, orcid.toLowerCase()])]) }),
    ...(query.query && { search: toSearch(parseQuery(query.query)) }),
    ...(query.type && { type: query.type }),
    ...(instances.length > 0 && { instanceType: instances.join(' AND ') }),
    ...(query.published_from && { fromPublicationDate: query.published_from }),
    ...(query.published_to && { toPublicationDate: query.published_to }),
    ...(query.open_access !== null && {
      accessRightLabel: query.open_access ? anyOf(OPEN_LABELS) : `NOT (${anyOf(OPEN_LABELS)})`,
    }),
    ...(query.peer_reviewed !== null && { isPeerReviewed: String(query.peer_reviewed) }),
    ...(query.citation_class && {
      citationCountClass: CITATION_CLASS_CODES[query.citation_class],
    }),
    ...(query.sdg !== null && { sdgLabel: quoted(SDG_LABELS[query.sdg - 1] ?? String(query.sdg)) }),
    sortBy: SORTS[query.sort],
  };
}

/** The filter of an organization lookup. */
export function organizationParams(query: OpenAireOrganizationQuery): OpenAireParams {
  if ('name' in query) return { legalName: quoted(query.name) };
  return { pid: quoted('pic' in query ? query.pic : rorUrl(query.ror)) };
}
