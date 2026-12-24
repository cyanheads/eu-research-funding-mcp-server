/**
 * @fileoverview What the tools with cohort filters share: resolving the filters, reading the answer
 * from the same copy of the data, and saying what the answer covers and leaves out.
 * @module mcp-server/tools/cohort-answer
 */

import { resolveFilters } from '@/services/cohort/resolve-filters.js';
import type {
  AppliedFilters,
  CohortFilters,
  ProjectSearchValue,
  ResolvedCohort,
  ResolveOptions,
} from '@/services/cohort/types.js';
import { assertSameCopy, onOneCopy } from '@/services/mirror/one-copy.js';
import { programmesWithout } from '@/services/mirror/programmes.js';
import type { CachedOp, ReadArgs, ReadResult } from '@/services/mirror/read-ops.js';
import type { CallScope } from '@/services/mirror/types.js';
import { getServices } from '@/services/services.js';
import type { Source } from './answer-context.js';
import { formatCount } from './money.js';
import {
  filterNotices,
  joinedByNameNotice,
  joinNotices,
  listInWords,
  mirrorAsOf,
  type NoticeParts,
  pendingScopeNotice,
  undatedProjectsNotice,
} from './notices.js';

/** Reads that answer a tool's question over a cohort. */
type CohortOp = CachedOp | 'cordis.searchProjects';

// --- Reading ---

/**
 * Resolves the filters, waiting for the data they need, and answers from the cohort they select.
 * Runs once more when the data is replaced in between, since the keys in a cohort are only good for
 * one copy. `read` gets its answers from {@link readCohort}, {@link readKeptCohort}, or another read
 * that fails with `mirror_changed`.
 *
 * Rejects as `resolveFilters()` and `onOneCopy()` do.
 */
export function answerFromCohort<T>(
  filters: CohortFilters,
  call: CallScope,
  read: (cohort: ResolvedCohort) => Promise<T>,
  options?: ResolveOptions,
): Promise<{ answer: T; cohort: ResolvedCohort }> {
  return onOneCopy(async () => {
    const cohort = await resolveFilters(filters, call, options);
    return { cohort, answer: await read(cohort) };
  });
}

/** One read over a cohort. Rejects with `mirror_changed` when it saw another copy than the cohort's. */
export async function readCohort<Op extends CohortOp>(
  op: Op,
  args: ReadArgs<Op>,
  { signal }: CallScope,
): Promise<ReadResult<Op>> {
  const answer = await getServices().reader.read(op, args, signal);
  assertSameCopy(answer, args.cohort.revision);
  return answer;
}

/** {@link readCohort} for a ranking or a total, from memory when the same was asked before. */
export async function readKeptCohort<Op extends CachedOp>(
  op: Op,
  args: ReadArgs<Op>,
  call: CallScope,
): Promise<ReadResult<Op>> {
  const { results } = getServices();
  const kept = results.get(op, args, args.cohort.revision);
  if (kept) return kept;
  const answer = await readCohort(op, args, call);
  results.set(op, args, answer);
  return answer;
}

// --- Context of the answer ---

/** Says which projects a filter on the size of the grant cannot see. */
function grantSizeNotice(cohort: ResolvedCohort): string | null {
  const inputs = [
    ...(cohort.min_grant_cents === null ? [] : ['min_eu_contribution_eur']),
    ...(cohort.max_grant_cents === null ? [] : ['max_eu_contribution_eur']),
  ];
  const programmes = programmesWithout('grant_amount', cohort.programmes);
  if (inputs.length === 0 || programmes.length === 0) return null;
  return `${listInWords(inputs)} ${inputs.length === 1 ? 'leaves' : 'leave'} out projects without a published grant, which are most projects of ${listInWords(programmes)}.`;
}

/** Says that a name led to a record that can be a small part of the organization meant. */
function recordsWithoutPicNotice(records: readonly string[]): string | null {
  if (records.length === 0) return null;
  return `No PIC is published for ${records.join('; ')}. Such a record can hold only the early years of an institution whose main record has another name. To look for that one, use euresearch_search_organizations with fewer words in name.`;
}

const RELATED_INSTITUTES_NOTICE =
  'Institutes linked to a university are often registered as REC, which activity_type HES leaves out.';

interface CohortAnswer {
  /** The tool's own inputs that shape the answer, defaults included. */
  applied: AppliedFilters;
  /** Of the projects counted, those found only through records joined by name. */
  joined_projects: number;
  /** The tool's own sentences. Those on the scope and the filters come after the shared ones. */
  notices: NoticeParts;
  /** Projects matching non-date filters and known bounds, left out for lacking a required date. */
  undated_projects: number;
}

/** The fields of `enrichment` for an answer over a cohort, ready for `ctx.enrich()`. */
export function cohortContext(
  cohort: ResolvedCohort,
  { applied, joined_projects, notices, undated_projects }: CohortAnswer,
) {
  const source: Source[] = cohort.used_openaire ? ['cordis_mirror', 'openaire'] : ['cordis_mirror'];
  return {
    notice: joinNotices({
      ...notices,
      scope: [pendingScopeNotice(cohort.pending_programmes), ...[notices.scope].flat()],
      filters: [
        ...filterNotices(cohort),
        grantSizeNotice(cohort),
        undatedProjectsNotice(cohort, undated_projects),
        recordsWithoutPicNotice(cohort.records_without_pic),
        joinedByNameNotice(joined_projects),
        cohort.participant?.activity_type === 'HES' ? RELATED_INSTITUTES_NOTICE : null,
        ...[notices.filters].flat(),
      ],
    }),
    source,
    applied_filters: { ...cohort.applied_filters, ...applied },
    mirror_as_of: mirrorAsOf(cohort.loaded),
    programmes_covered: cohort.programmes,
  };
}

// --- Other filters to try ---

/** Says how many projects `match` keeps out. Null when it keeps none out. */
export function objectiveOnlyNotice(objectiveOnly: number, isEmpty = false): string | null {
  if (objectiveOnly === 0) return null;
  const [projects, them] =
    objectiveOnly === 1 ? ['project mentions', 'it'] : ['projects mention', 'them'];
  return `${formatCount(objectiveOnly)} ${isEmpty ? '' : 'more '}${projects} these words only in the objective. Set match to any to include ${them}.`;
}

/** What to do about the one filter without which there are results. */
export function relaxNotice(
  relax: NonNullable<ProjectSearchValue['relax']>,
  { call }: ResolvedCohort,
): string {
  switch (relax) {
    case 'programmes':
      return 'Projects of other programmes meet the other filters. Change programmes to include them.';
    case 'call':
      return call?.kind === 'words'
        ? 'No code starts with the value of call, so it was read as words of topic titles. Leave call out, and the other filters give results.'
        : 'Leave call out, or send a shorter start of the code, and the other filters give results.';
    default:
      return `Leave ${relax} out, and the other filters give results.`;
  }
}

/**
 * What to change when the filters select no project. A tool whose own answer lacks `relax` gets it by
 * reading `cordis.searchProjects` over the same cohort.
 */
export function noProjectsNotice(
  cohort: ResolvedCohort,
  { objective_only, relax }: Pick<ProjectSearchValue, 'objective_only' | 'relax'>,
): string {
  const others = Object.keys(cohort.applied_filters).filter(
    (input) => !['query', 'match', 'programmes'].includes(input),
  );
  const advice = [
    objectiveOnlyNotice(objective_only, true),
    relax && relaxNotice(relax, cohort),
  ].filter(Boolean);
  if (cohort.project_pks?.length === 0 && cohort.missing_projects.length === 0) {
    advice.push('projects has only blank entries. Send grant numbers, or leave it out.');
  }
  if (advice.length === 0) {
    if (cohort.query) {
      advice.push(
        'Every word of query is required. Check the spelling, send fewer words, or put OR between alternatives.',
      );
    }
    // An empty set of named projects is the reason by itself, and the notice names the numbers.
    if (others.length > 0 && cohort.project_pks?.length !== 0) {
      advice.push(
        `All filters have to hold at once. Loosen or leave out some of these: ${others.join(', ')}.`,
      );
    }
  }
  return ['No project meets these filters.', ...advice].join(' ');
}
