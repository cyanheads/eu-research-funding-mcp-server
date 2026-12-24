/**
 * @fileoverview Reads call topics for `euresearch_get_calls`: each from the portal, and from the
 * local copy where the portal fails or leaves something out. Each topic has its own outcome, so one
 * that cannot be read costs no other.
 * @module mcp-server/tools/topic-answers
 */

import { McpError } from '@cyanheads/mcp-ts-core/errors';
import type { LiveCall, StoredCall, StoredCallLookup } from '@/services/calls/types.js';
import type { CallScope, LoadedDataset } from '@/services/mirror/types.js';
import { getServices } from '@/services/services.js';
import { brusselsDate } from '@/services/text/dates.js';
import { readTopicCode } from '@/services/text/topic-code.js';
import type { CallSource } from './call-output.js';
import { mirrorAsOf } from './notices.js';
import { readOptional } from './optional-read.js';

/** Longest the local copy may take. It fills gaps, and is the answer when the portal fails. */
const COPY_LIMIT_MS = 10_000;

/** A call from either source, with every field that an answer can show. */
export type CallRecord = CallSource &
  Pick<
    StoredCall,
    | 'budget'
    | 'conditions'
    | 'description'
    | 'grant_agreement_types'
    | 'keywords'
    | 'links'
    | 'support'
    | 'tags'
    | 'updates'
  >;

/** What became of one requested entry. */
export type TopicAnswer = { requested: string } & (
  | {
      /** Day the record was read from the portal. */
      as_of: string;
      outcome: 'found';
      record: CallRecord;
      /** Where the record is from. `listed`: the portal lists the topic and has no details of it. */
      source: 'live' | 'copy' | 'listed';
    }
  | { guidance: string; nearest: string[]; outcome: 'not_found' | 'unavailable' }
);

export interface TopicAnswers {
  answers: TopicAnswer[];
  /** Datasets of the local copy that were read. */
  datasets: LoadedDataset[];
}

// --- Sources ---

/** The record is null for a topic that the portal does not know. */
type PortalAnswer = { isRead: true; record: LiveCall | null } | { error: McpError; isRead: false };

async function readPortal(code: string, call: CallScope): Promise<PortalAnswer> {
  try {
    return { isRead: true, record: await getServices().portal.getTopic(code, call) };
  } catch (error) {
    if (!(error instanceof McpError) || error.data?.reason !== 'portal_unavailable') throw error;
    call.context.log.warning('A topic could not be read from the portal.', { topic: code });
    return { error, isRead: false };
  }
}

interface StoredCalls {
  datasets: LoadedDataset[];
  /** Day of the call list. */
  listDate: string;
  lookups: ReadonlyMap<string, StoredCallLookup>;
}

/** The topics in the local copy. Null when it is not loaded, which is not waited for. */
async function readCopy(
  codes: readonly string[],
  today: string,
  call: CallScope,
): Promise<StoredCalls | null> {
  const { mirror, reader } = getServices();
  return await readOptional('the local copy of calls', COPY_LIMIT_MS, call, async (signal) => {
    const datasets = (await mirror.loaded(signal)).filter(
      ({ dataset }) => dataset === 'calls' || dataset === 'call_details',
    );
    const listDate = mirrorAsOf(datasets).calls;
    if (listDate === undefined) return null;
    const { lookups } = await reader.read('calls.get', { today, topics: [...codes] }, signal);
    return {
      datasets,
      listDate,
      lookups: new Map(lookups.map((lookup) => [lookup.requested, lookup])),
    };
  });
}

// --- One topic ---

/**
 * The live record, with what it leaves out taken from the call list. Texts, budget, and links come
 * from the live record alone, since the local copy only has them from an earlier state of the same
 * file.
 */
function completeRecord(live: LiveCall, stored: StoredCall | null, today: string): CallRecord {
  const deadlines = live.deadlines ?? stored?.deadlines ?? [];
  return {
    topic: live.topic,
    title: live.title ?? stored?.title ?? null,
    call_code: live.call_code ?? stored?.call_code ?? null,
    call_title: live.call_title ?? stored?.call_title ?? null,
    programme: live.programme ?? stored?.programme ?? null,
    programme_name: live.programme_name ?? stored?.programme_name ?? null,
    status: live.status ?? stored?.status ?? null,
    opens: live.opens ?? stored?.opens ?? null,
    deadlines,
    next_deadline: deadlines.find((deadline) => deadline >= today) ?? null,
    stages: live.stages ?? stored?.stages ?? null,
    action_types: live.action_types ?? stored?.action_types ?? [],
    grant_agreement_types: live.grant_agreement_types ?? stored?.grant_agreement_types ?? [],
    tags: live.tags ?? stored?.tags ?? [],
    keywords: live.keywords ?? stored?.keywords ?? [],
    updates: live.updates ?? stored?.updates ?? [],
    budget: live.budget ?? [],
    budget_eur: live.budget_eur,
    budget_shared: live.budget_shared,
    expected_grants: live.expected_grants,
    min_grant_eur: live.min_grant_eur,
    max_grant_eur: live.max_grant_eur,
    links: live.links ?? [],
    description: live.description,
    conditions: live.conditions,
    support: live.support,
  };
}

const NO_CODE =
  'This is no topic code, such as HORIZON-CL5-2027-02-D2-06, and no ec.europa.eu link to one. Send one code per entry, or find the topic with euresearch_search_calls.';

function unknownTopic(code: string, nearest: readonly string[]): string {
  if (nearest.some((topic) => topic.toUpperCase().startsWith(code))) {
    return 'No topic has exactly this code, but those in nearest start with it. List all of them with euresearch_search_calls and call set to this code, with closed in status for past ones.';
  }
  return nearest.length > 0
    ? 'The portal has no topic with this code. Check it against nearest, or find the topic by subject with euresearch_search_calls.'
    : 'The portal has no topic with this code. Find the topic by subject with euresearch_search_calls.';
}

function unreadTopic(copy: StoredCalls | null, nearest: readonly string[]): string {
  if (!copy) {
    return 'The portal could not be read, and there is no local copy of the calls to use instead. Repeat the call in a minute.';
  }
  return nearest.length > 0
    ? 'The portal could not be read, and the local copy does not have this topic. Check the code against nearest, or repeat the call in a minute.'
    : 'The portal could not be read, and the local copy does not have this topic. Check the code, or repeat the call in a minute.';
}

/** Without the part up to the first hyphen or point in common, codes only share a few letters. */
function withSameStart(code: string, nearest: readonly string[]): string[] {
  const [start = ''] = code.split(/[.-]/, 1);
  return nearest.filter((topic) => topic.toUpperCase().startsWith(start));
}

function answerTopic(
  requested: string,
  code: string,
  portal: PortalAnswer,
  copy: StoredCalls | null,
  today: string,
): TopicAnswer {
  const lookup = copy?.lookups.get(code);
  const stored = lookup?.call ?? null;
  const nearest = withSameStart(code, lookup?.nearest ?? []);
  if (portal.isRead && portal.record) {
    const record = completeRecord(portal.record, stored, today);
    return { requested, outcome: 'found', record, source: 'live', as_of: today };
  }
  if (stored && copy) {
    const { detail_fetched_at: fetchedAt } = stored;
    return {
      requested,
      outcome: 'found',
      record: stored,
      source: portal.isRead ? 'listed' : 'copy',
      as_of: fetchedAt === null ? copy.listDate : brusselsDate(Date.parse(fetchedAt)),
    };
  }
  return portal.isRead
    ? { requested, outcome: 'not_found', nearest, guidance: unknownTopic(code, nearest) }
    : { requested, outcome: 'unavailable', nearest, guidance: unreadTopic(copy, nearest) };
}

/**
 * Reads the topics that the entries name, all at once, in the order given.
 *
 * Rejects with `ServiceUnavailable`, reason `portal_unavailable`, when no entry can be answered
 * because the portal failed for every one of them and the local copy has none.
 */
export async function readTopics(
  entries: readonly string[],
  call: CallScope,
): Promise<TopicAnswers> {
  const today = brusselsDate();
  const codes = entries.map(readTopicCode);
  const [portal, copy] = await Promise.all([
    Promise.all(codes.map((code) => (code === null ? null : readPortal(code, call)))),
    readCopy(
      codes.filter((code) => code !== null),
      today,
      call,
    ),
  ]);
  const answers = entries.map((requested, index): TopicAnswer => {
    const code = codes[index];
    const answer = portal[index];
    return code && answer
      ? answerTopic(requested, code, answer, copy, today)
      : { requested, outcome: 'not_found', nearest: [], guidance: NO_CODE };
  });
  const failure = portal.find((answer) => answer?.isRead === false);
  if (failure?.isRead === false && answers.every(({ outcome }) => outcome === 'unavailable')) {
    throw failure.error;
  }
  return { answers, datasets: copy?.datasets ?? [] };
}
