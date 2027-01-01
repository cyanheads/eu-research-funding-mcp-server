/**
 * @fileoverview Sentences for the `notice` of `euresearch_search_outputs`: what a search of OpenAIRE
 * leaves out, how its order misleads, and what an empty answer means.
 * @module mcp-server/tools/product-notices
 */

import type { CallScope } from '@/services/mirror/types.js';
import { reachableProducts } from '@/services/openaire/openaire-client.js';
import { productIdentifier } from '@/services/openaire/openaire-params.js';
import {
  OPENAIRE_PROGRAMMES,
  type OpenAireProgramme,
  type ProductPage,
  type ProductQuery,
} from '@/services/openaire/types.js';
import { getServices } from '@/services/services.js';
import { countOf, formatCount } from './money.js';
import { listInWords } from './notices.js';
import { readOptional } from './optional-read.js';
import type { Affiliation } from './product-affiliation.js';
import { formatCountsByType } from './product-output.js';
import { type AskedProject, describeProject } from './product-projects.js';

/** Longest an empty answer waits to learn what its filters left out. */
const UNFILTERED_LIMIT_MS = 10_000;

const COVERED = `OpenAIRE links outputs to projects of ${listInWords(OPENAIRE_PROGRAMMES)} only`;

/** Names the projects and programmes that OpenAIRE does not cover. */
export function uncoveredNotice(
  uncovered: readonly string[],
  isAnySearched: boolean,
): string | null {
  if (uncovered.length === 0) return null;
  return isAnySearched
    ? `Left out: ${listInWords(uncovered)}. ${COVERED}.`
    : `Nothing was searched for ${listInWords(uncovered)}. ${COVERED}, so this says nothing about what was published. CORDIS has report summaries from FP6 on: use euresearch_search_reports.`;
}

/** Says so when a filter on programmes asks for outputs shared with another project. */
export function otherProgrammesNotice(
  projects: readonly AskedProject[],
  programmes: readonly OpenAireProgramme[],
): string | null {
  const others = projects.filter(
    ({ programme }) => programme !== null && !programmes.some((code) => code === programme),
  );
  if (others.length === 0) return null;
  const [verb, their] = others.length === 1 ? ['is', 'its'] : ['are', 'their'];
  return `${listInWords(others.map(describeProject))} ${verb} not in the programmes asked for, so of ${their} outputs only those also linked to a project of ${listInWords(programmes)} count.`;
}

/** Grant numbers of every project that an output of the page belongs to. */
function linkedProjects({ products }: ProductPage): Set<string> {
  return new Set(products.flatMap(({ projects }) => projects.map(({ id }) => id)));
}

/** What paging or OpenAIRE's records leave out of the page. */
export function pageNotices(
  { products, total, unreadable }: ProductPage,
  limit: number,
): (string | null)[] {
  const reachable = reachableProducts(limit);
  return [
    total > reachable
      ? `Only the first ${formatCount(reachable)} outputs can be paged through. The counts are of all ${formatCount(total)}. Narrow the filters to reach the others.`
      : null,
    products.length === 0 && unreadable === 0 && total > 0
      ? 'No output is left at this cursor. Repeat the call without it to start again.'
      : null,
    unreadable > 0
      ? `${countOf(unreadable, 'record on this page', 'records on this page')} could not be read and ${unreadable === 1 ? 'is' : 'are'} missing here, but counted in total.`
      : null,
  ];
}

/** The index filter and the returned record can disagree, even on a single page. */
export function citationClassNotice(
  { products }: ProductPage,
  { citation_class }: ProductQuery,
): string | null {
  if (citation_class === null) return null;
  let different = 0;
  let unknown = 0;
  for (const product of products) {
    if (product.citation_class === null) unknown++;
    else if (product.citation_class !== citation_class) different++;
  }
  const counts: string[] = [];
  if (different)
    counts.push(`${countOf(different, 'output', 'outputs')} with a different citation class`);
  if (unknown)
    counts.push(`${countOf(unknown, 'output', 'outputs')} without a known citation class`);
  return counts.length > 0
    ? `OpenAIRE totals count index matches. This page includes ${listInWords(counts)}.`
    : null;
}

/** OpenAIRE sorts by counts that can be far from those it returns. */
export function citationOrderNotice(page: ProductPage, { sort }: ProductQuery): string | null {
  if (sort !== 'citations') return null;
  const counts = page.products.map(({ citation_count }) => citation_count ?? 0);
  if (counts.every((count, index) => index === 0 || count <= (counts[index - 1] ?? 0))) return null;
  return 'OpenAIRE sorts by counts of its own that differ from citation_count, so an output with more citations can come later, also on another page. To name the most cited, ask for more outputs than needed and compare.';
}

/** Says when the records searched do not have all outputs of the organization. */
export function affiliationNotice({ isReviewed, left_out }: Affiliation): string | null {
  if (left_out > 0) {
    return `OpenAIRE has ${countOf(left_out, 'more record', 'more records')} of this organization than one search takes, so some of its outputs are missing.`;
  }
  return isReviewed
    ? null
    : 'OpenAIRE has not reviewed its records of this organization, so outputs under another spelling of the name are missing.';
}

/** Names the projects that CORDIS could not confirm, but for those that OpenAIRE has outputs of. */
export function unconfirmedNotice(
  page: ProductPage,
  projects: readonly AskedProject[],
): string | null {
  const linked = linkedProjects(page);
  const unsure = projects.filter(({ id, programme }) => programme === null && !linked.has(id));
  if (unsure.length === 0) return null;
  const numbers = listInWords(unsure.map(({ id }) => id));
  return `CORDIS could not be read, so it is not certain that ${numbers} ${unsure.length === 1 ? 'exists' : 'exist'}.`;
}

/** Says when a publication date filter leaves out outputs that carry no publication date. */
export function undatedOutputsNotice({
  published_from,
  published_to,
}: Pick<ProductQuery, 'published_from' | 'published_to'>): string | null {
  const inputs = [
    ...(published_from === null ? [] : ['published_from']),
    ...(published_to === null ? [] : ['published_to']),
  ];
  if (inputs.length === 0) return null;
  return `${listInWords(inputs)} ${inputs.length === 1 ? 'leaves' : 'leave'} out outputs without a publication date. Repeat the call without ${inputs.length === 1 ? 'it' : 'them'} to see undated outputs.`;
}

/** Names the projects without an output, when every output of the search is on the page. */
export function projectsWithoutNotice(
  page: ProductPage,
  projects: readonly AskedProject[],
  cursor: string | null,
): string | null {
  const isWhole = cursor === null && page.products.length === page.total;
  if (projects.length < 2 || !isWhole || page.total === 0) return null;
  const linked = linkedProjects(page);
  const without = projects.filter(({ id }) => !linked.has(id));
  return without.length > 0
    ? `None of these outputs is linked to ${listInWords(without.map(describeProject))}.`
    : null;
}

const NOT_NARROWED = {
  citation_class: null,
  open_access: null,
  peer_reviewed: null,
  programmes: [...OPENAIRE_PROGRAMMES],
  project_deliverables: null,
  published_from: null,
  published_to: null,
  resource_type: null,
  sdg: null,
  type: null,
} satisfies Partial<ProductQuery>;

/** Inputs that narrow a search and are set. `query` is one when something else gives the scope. */
function narrowingInputs(query: ProductQuery): string[] {
  const hasScope = query.project_ids.length > 0 || query.organization || query.author_orcid;
  const fields = Object.keys(NOT_NARROWED) as (keyof typeof NOT_NARROWED)[];
  return [
    ...(hasScope && query.query ? ['query'] : []),
    ...fields.filter((field) =>
      field === 'programmes'
        ? query.programmes.length < OPENAIRE_PROGRAMMES.length
        : query[field] !== null,
    ),
  ];
}

/** Why nothing is linked, and what to try, by what gave the scope. */
function unlinkedNotice(
  query: ProductQuery,
  projects: readonly AskedProject[],
  affiliation: Affiliation | null,
): string {
  const scopes = [
    ...(projects.length > 0 ? ['projects'] : []),
    ...(affiliation ? ['organization'] : []),
    ...(query.author_orcid ? ['author_orcid'] : []),
  ];
  if (scopes.length > 1) {
    return `No output matches ${listInWords(scopes)} together. Leave one of them out.`;
  }
  if (projects.length > 0) {
    return `OpenAIRE links no output to ${listInWords(projects.map(describeProject))}. It finds an output through the grant that authors and repositories name, so a recent project, or one whose papers do not name the grant, can have none here. For what the project reported itself, use euresearch_search_reports with projects.`;
  }
  if (affiliation) {
    return 'No output linked to an EU project has an author at this organization in OpenAIRE. For the projects it takes part in, use euresearch_search_projects with organizations.';
  }
  if (query.author_orcid) {
    return "No output linked to an EU project has this iD in OpenAIRE. Many records carry no iD, so try the author's surname and a subject in query.";
  }
  if (query.query && (productIdentifier(query.query) || /^PMC\d+$/i.test(query.query))) {
    return 'No output matches this search. A miss does not rule out a project link. Try the title or another identifier, such as the DOI or PMID.';
  }
  return 'No output matches. Every word of a query is required, so send fewer words, or put OR between alternatives.';
}

/** What to try after a search without results, with what there is without the narrowing filters. */
export async function zeroHitNotice(
  query: ProductQuery,
  projects: readonly AskedProject[],
  affiliation: Affiliation | null,
  call: CallScope,
): Promise<string> {
  const narrowing = narrowingInputs(query);
  if (narrowing.length === 0) return unlinkedNotice(query, projects, affiliation);
  const isScopedByQuery = !narrowing.includes('query');
  const unfiltered = await readOptional(
    'what there is without the filters',
    UNFILTERED_LIMIT_MS,
    call,
    (signal) =>
      getServices().openaire.searchProducts(
        {
          ...query,
          ...NOT_NARROWED,
          query: isScopedByQuery ? query.query : null,
          cursor: null,
          limit: 1,
        },
        { ...call, signal },
        { isOptional: true },
      ),
  );
  if (unfiltered === null) return 'No output matches all filters. Leave some of them out.';
  if (unfiltered.total === 0) return unlinkedNotice(query, projects, affiliation);
  return `No output matches all filters. Without ${listInWords(narrowing)} there ${unfiltered.total === 1 ? 'is' : 'are'} ${formatCount(unfiltered.total)}: ${formatCountsByType(unfiltered.counts_by_type)}.`;
}
