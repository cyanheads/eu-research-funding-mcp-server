/**
 * @fileoverview Sentences that several tools put in their `notice`, and the order they come in.
 * @module mcp-server/tools/notices
 */

import type { ResolvedCohort } from '@/services/cohort/types.js';
import { PUBLISHED_VALUES } from '@/services/mirror/programmes.js';
import type {
  AmountCoverage,
  FundingSums,
  LoadedDataset,
  ProgrammeCode,
} from '@/services/mirror/types.js';
import { grantNumberForms } from '@/services/text/normalize.js';
import { countOf, formatCount } from './money.js';

/** A sum has a coverage notice when fewer of its amounts than this share are published. */
export const COVERAGE_THRESHOLD = 0.9;

type Sentences = string | null | undefined | readonly (string | null | undefined)[];

/** The parts of a notice, each one sentence or several. Empty ones are left out. */
export interface NoticeParts {
  /** What a filter leaves out or changes. */
  filters?: Sentences;
  /** Counts served at their cap. */
  limits?: Sentences;
  /** What a sum does not cover, or mixes. */
  money?: Sentences;
  /** Data still to come. */
  scope?: Sentences;
  /** What to try after an empty result. */
  zeroHits?: Sentences;
}

/** Joins the parts in the order every tool uses: scope, limits, money, filters, zero hits. Undefined when all are empty. */
export function joinNotices(parts: NoticeParts): string | undefined {
  const sentences = [parts.scope, parts.limits, parts.money, parts.filters, parts.zeroHits]
    .flat()
    .filter((sentence): sentence is string => Boolean(sentence));
  return sentences.length > 0 ? sentences.join(' ') : undefined;
}

const LIST = new Intl.ListFormat('en', { type: 'conjunction' });

/** `FP1, FP2, and FP3`. */
export function listInWords(items: readonly string[]): string {
  return LIST.format(items);
}

function isOrAre(items: readonly unknown[]): string {
  return items.length === 1 ? 'is' : 'are';
}

/** Names the programmes without a local copy so far, loading or failed. Null when there is none. */
export function pendingScopeNotice(pending: readonly ProgrammeCode[]): string | null {
  if (pending.length === 0) return null;
  return `${listInWords(pending)} ${isOrAre(pending)} not loaded yet, and results and totals do not include ${pending.length === 1 ? 'it' : 'them'}. The state of each is in euresearch_list_reference with topic coverage.`;
}

/** For outputs of several projects, listed side by side. */
export const SHARED_OUTPUT_NOTICE =
  'An output can belong to several projects, so counts do not add up across projects.';

/** For staged tables of a cohort with participant filters. */
export const FILTERED_PARTICIPATIONS_NOTICE =
  'The table participations holds only the rows that meet the participant filters, not whole consortia. To see the partners too, stage again and choose the projects with with_organizations or with_countries, which keep every participant.';

/** Explains a sum whose basis is `mixed`. */
export const MIXED_BASIS_NOTICE =
  "The gross part counts what each grant booked to the participant, including money for linked third parties. The net part counts each organization's own share. The two are not the same measure.";

/**
 * Says which programmes leave money out of a sum, with both counts. Those that publish nothing share
 * one sentence. Null when at least 90% of all amounts in scope are published, or nothing is in scope.
 */
export function amountCoverageNotice(
  kind: FundingSums['kind'],
  coverage: readonly AmountCoverage[],
): string | null {
  const total = (entries: readonly AmountCoverage[], field: 'in_scope' | 'published') =>
    entries.reduce((sum, entry) => sum + entry[field], 0);
  if (total(coverage, 'published') >= total(coverage, 'in_scope') * COVERAGE_THRESHOLD) return null;
  const [amount, row] = kind === 'grant' ? ['grant', 'project'] : ['participant amount', 'row'];
  const inRows = (count: number) => countOf(count, row, `${row}s`);
  const blank = coverage.filter(({ in_scope, published }) => published === 0 && in_scope > 0);
  const programmes = listInWords(blank.map(({ programme }) => programme));
  const blankRows = inRows(total(blank, 'in_scope'));
  const sentences = coverage
    .filter(({ in_scope, published }) => published > 0 && published < in_scope * COVERAGE_THRESHOLD)
    .map(({ programme, published, in_scope }) => {
      const share = published < in_scope / 2 ? 'most' : 'some';
      return `${programme} publishes a ${amount} on ${formatCount(published)} of ${inRows(in_scope)}, so this total leaves ${share} ${programme} money out.`;
    });
  if (blank.length === 1) {
    sentences.unshift(
      `${programmes} publishes no ${amount} on its ${blankRows}, so this total leaves all ${programmes} money out.`,
    );
  } else if (blank.length > 1) {
    sentences.unshift(
      `${programmes} publish no ${amount} on their ${blankRows}, so this total leaves all their money out.`,
    );
  }
  return sentences.join(' ');
}

/** What resolving the filters left out: unknown grant numbers, and programmes without a filtered value. */
export function filterNotices(
  cohort: Pick<ResolvedCohort, 'missing_projects' | 'unpublished'>,
): string[] {
  const notices = cohort.unpublished.map(({ input, value, programmes }) => {
    const { from } = PUBLISHED_VALUES[value];
    const subject = value === 'pic' ? `The PIC that ${input} resolved to is` : `${input} is`;
    return `${subject} published from ${from} on, so nearly all of ${listInWords(programmes)} is left out.`;
  });
  const { missing = [], unusable = [] } = Object.groupBy(cohort.missing_projects, (entry) =>
    grantNumberForms(entry).length > 0 ? 'missing' : 'unusable',
  );
  if (missing.length > 0) {
    notices.push(
      `${listInWords(missing)} ${isOrAre(missing)} not in the local copy and not counted. Read ${missing.length === 1 ? 'it' : 'them'} with euresearch_get_projects.`,
    );
  }
  if (unusable.length > 0) {
    const [are, it] =
      unusable.length === 1
        ? ['is not a grant number, which projects takes, and is', 'it']
        : ['are not grant numbers, which projects takes, and are', 'one'];
    notices.push(
      `${listInWords(unusable)} ${are} not counted. When ${it} is an acronym, euresearch_get_projects gives the number.`,
    );
  }
  return notices;
}

/** Says how many projects were matched to an organization by name alone. Null when none was. */
export function joinedByNameNotice(projects: number): string | null {
  if (projects === 0) return null;
  return `${countOf(projects, 'project is', 'projects are')} matched by name and country, since CORDIS lists the organization there without a PIC.`;
}

/** Cohort date filters, in schema order. */
const DATE_INPUTS = ['active_on', 'start_from', 'start_to', 'signed_from', 'signed_to'] as const;

/**
 * Says how many projects meeting the other filters were left out for lacking a required date.
 * Null when none was left out or no date filter is set.
 */
export function undatedProjectsNotice(
  cohort: Pick<
    ResolvedCohort,
    'active_on' | 'signed_from' | 'signed_to' | 'start_from' | 'start_to' | 'unpublished'
  >,
  projects: number,
): string | null {
  if (projects === 0) return null;
  const inputs = DATE_INPUTS.filter((field) => cohort[field] !== null);
  if (inputs.length === 0) return null;
  const hasUnpublishedSigned = cohort.unpublished.some(({ value }) => value === 'signature_date');
  const more = hasUnpublishedSigned ? 'more ' : '';
  const [noun, verb, is] =
    projects === 1 ? ['project', 'lacks', 'is'] : ['projects', 'lack', 'are'];
  return `${formatCount(projects)} ${more}${noun} ${verb} a published date required by ${listInWords(inputs)} and ${is} left out.`;
}

/** Explains an empty page past the last row. Null when the offset is inside the results or there are none. */
export function offsetPastEndNotice(offset: number, total: number): string | null {
  if (total === 0 || offset < total) return null;
  return `The offset is past the last result. There ${total === 1 ? 'is 1 result' : `are ${formatCount(total)} results`} in total.`;
}

/**
 * Says which of the years shown are not complete, since Horizon Europe still signs grants: that of
 * its data, and any later one. Null when none is shown, or the programme is not counted.
 */
export function incompleteYearsNotice(
  years: readonly string[],
  loaded: readonly LoadedDataset[],
): string | null {
  const date = mirrorAsOf(loaded)['projects:HORIZON'];
  if (date === undefined) return null;
  const open = [...new Set(years)].filter((year) => year >= date.slice(0, 4)).sort();
  if (open.length === 0) return null;
  return `Grants of HORIZON are still being signed and the data is as of ${date}, so ${listInWords(open)} ${isOrAre(open)} not complete, and a lower figure there is no sign of a decline.`;
}

/**
 * The date of the source file of each dataset, for `mirror_as_of`. It is the day it was loaded for
 * a dataset that has no single source file.
 */
export function mirrorAsOf(datasets: readonly LoadedDataset[]): Record<string, string> {
  return Object.fromEntries(
    datasets.map(({ dataset, source_last_modified, loaded_at }) => [
      dataset,
      new Date(source_last_modified ?? loaded_at).toISOString().slice(0, 10),
    ]),
  );
}
