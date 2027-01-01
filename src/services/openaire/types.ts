/**
 * @fileoverview Types of the OpenAIRE Graph client: products linked to projects, and organization
 * records. Every value is as OpenAIRE publishes it, mapped to one shape.
 * @module services/openaire/types
 */

import type { LiveRequest, ProgrammeCode } from '@/services/mirror/types.js';
import type { ResourceType } from './resource-type.js';

export const PRODUCT_TYPES = ['publication', 'dataset', 'software', 'other'] as const;
export type ProductType = (typeof PRODUCT_TYPES)[number];

/** OpenAIRE's citation classes C1 to C5, from the most cited 0.01% down to average. */
export const CITATION_CLASSES = ['top_0_01', 'top_0_1', 'top_1', 'top_10', 'average'] as const;
export type CitationClass = (typeof CITATION_CLASSES)[number];

export const PRODUCT_SORTS = ['citations', 'newest', 'relevance'] as const;
export type ProductSort = (typeof PRODUCT_SORTS)[number];

/** Programmes that OpenAIRE links products to. */
export const OPENAIRE_PROGRAMMES = [
  'FP7',
  'H2020',
  'HORIZON',
] as const satisfies readonly ProgrammeCode[];
export type OpenAireProgramme = (typeof OPENAIRE_PROGRAMMES)[number];

/** Most projects in one query, OpenAIRE's own limit on values joined with `OR`. */
export const MAX_PROJECTS_PER_QUERY = 5;

/** Most products in one page, OpenAIRE's own limit. */
export const MAX_PRODUCTS_PER_PAGE = 100;

/** OpenAIRE `instances[].type` label for a project deliverable. */
export const PROJECT_DELIVERABLE_TYPE = 'Project deliverable';

/**
 * An organization record. One that merges several institutions lists the identifiers of all of them,
 * with nothing to say which is its own, so every identifier is a list.
 */
export interface OpenAireOrganization {
  alternative_names: string[];
  /** ISO 3166-1 alpha-2 code as OpenAIRE gives it: `GR` and `GB`, not the EU's `EL` and `UK`. */
  country: string | null;
  /** Starts with `openorgs____::` for a record that OpenAIRE curates. */
  id: string;
  isni: string[];
  legal_name: string | null;
  /** Nine-digit PICs. Many records have none, and some have several. */
  pics: string[];
  /** Full `https://ror.org/...` URLs. */
  ror: string[];
  short_name: string | null;
  wikidata: string[];
}

/** How to look organizations up. A name matches the legal name and is searched as a phrase. */
export type OpenAireOrganizationQuery = { name: string } | { pic: string } | { ror: string };

export interface ProductQuery {
  /** ORCID iD with hyphens and an upper-case check character. */
  author_orcid: string | null;
  citation_class: CitationClass | null;
  /** From `next_cursor` of the same query, or null for the first page. */
  cursor: string | null;
  /** 1 to {@link MAX_PRODUCTS_PER_PAGE}. */
  limit: number;
  open_access: boolean | null;
  /** Affiliation of an author: OpenAIRE record IDs, or a ROR ID for an institution without one. */
  organization: { openaire_ids: string[] } | { ror: string } | null;
  peer_reviewed: boolean | null;
  /** Restricts to projects of these programmes. Always at least one, since the EC also funds others. */
  programmes: OpenAireProgramme[];
  /** True for deliverables only, false for everything else, null for no deliverable filter. */
  project_deliverables: boolean | null;
  /** Grant numbers, at most {@link MAX_PROJECTS_PER_QUERY}. Empty for no project filter. */
  project_ids: string[];
  published_from: string | null;
  published_to: string | null;
  /** The caller's search text in OpenAIRE's own syntax: all words, `"phrases"`, `OR`. */
  query: string | null;
  resource_type: ResourceType | null;
  /** UN Sustainable Development Goal, 1 to 17. */
  sdg: number | null;
  sort: ProductSort;
  type: ProductType | null;
}

/** An institution that an author of a product belongs to. */
export interface ProductOrganization {
  id: string;
  name: string;
  ror: string | null;
}

/** OpenAIRE distinguishes pending author associations from checked ones. */
export const ORCID_SCHEMES = ['orcid', 'orcid_pending'] as const;

export interface Product {
  abstract: string | null;
  access_right: string | null;
  /** One-based positions in authors, independent of duplicate names and missing iDs. */
  author_orcids: { position: number; scheme: (typeof ORCID_SCHEMES)[number]; orcid: string }[];
  /** Every author name, in order. */
  authors: string[];
  citation_class: CitationClass | null;
  citation_count: number | null;
  doi: string | null;
  embargo_end_date: string | null;
  licences: string[];
  open_access_colour: string | null;
  openaire_id: string;
  organizations: ProductOrganization[];
  peer_reviewed: boolean | null;
  pids: { scheme: string; value: string }[];
  /** EC projects only. */
  projects: { acronym: string | null; id: string }[];
  /** OpenAIRE's date, which is 1 January when only the year is known. */
  published: string | null;
  /** Distinct non-empty OpenAIRE instance types in first-seen order. */
  resource_types: string[];
  title: string;
  type: ProductType;
  url: string | null;
  venue: string | null;
  version: string | null;
}

export interface ProductPage {
  /** Products of the whole query, not of the page. */
  counts_by_type: Record<ProductType, number>;
  /** Null on the last page. Bound to the query, so it cannot continue another one. */
  next_cursor: string | null;
  products: Product[];
  total: number;
  /** Over the whole query. Null when OpenAIRE does not say. */
  total_citations: number | null;
  /** Records of the page that do not have the form of a product, so that `products` lacks them. */
  unreadable: number;
}

/** Per-call scheduling options for {@link OpenAireClient.searchProducts}. */
export interface SearchProductsOptions {
  /**
   * Optional lookups (such as deliverable counts alongside a project read) yield to primary
   * requests in the OpenAIRE queue, cap at one in flight, fail fast during a cooldown or quota
   * pause, and run once within a shorter budget.
   */
  readonly isOptional?: boolean;
}

/**
 * Reads the OpenAIRE Graph, with pacing and an in-memory cache shared by the process.
 *
 * Both methods reject with:
 * - `ServiceUnavailable`, reason `openaire_unavailable`: an outage, or the time left is used up.
 * - `RateLimited`, reason `rate_limited`, with `retryAfter` in seconds: the quota is used up.
 * - `ConfigurationError`: OpenAIRE refused the operator's credentials. Names the two variables and
 *   never their values.
 * - the signal's reason when the call is cancelled.
 */
export interface OpenAireClient {
  /** Organization records, best match first. Empty when nothing matches. */
  findOrganizations(
    query: OpenAireOrganizationQuery,
    request: LiveRequest,
  ): Promise<OpenAireOrganization[]>;
  /**
   * One page of products.
   *
   * Also rejects with `ValidationError`, reason `invalid_cursor`, for a cursor that is damaged or
   * belongs to another query, and with `ValidationError` for a value that OpenAIRE refuses.
   */
  searchProducts(
    query: ProductQuery,
    request: LiveRequest,
    options?: SearchProductsOptions,
  ): Promise<ProductPage>;
}

/** Issues bearer tokens for the operator's OpenAIRE service account. */
export interface OpenAireAuth {
  /** Stops using a token that OpenAIRE refused, so the next `getToken()` fetches another. */
  discard(token: string): void;
  /**
   * A token valid for at least another minute, exchanged once and then held in memory.
   *
   * Rejects with `ConfigurationError` when the credentials are refused, naming the two variables
   * and never their values, and with `ServiceUnavailable`, reason `openaire_unavailable`, when the
   * token service cannot be reached.
   */
  getToken(request: LiveRequest): Promise<string>;
}
