/**
 * @fileoverview Fetches and stores the details of open and upcoming topics.
 * @module services/calls/load-call-details
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { requestContextService } from '@cyanheads/mcp-ts-core/utils';
import {
  type BuildLog,
  LIVE_REQUEST_BUDGET_MS,
  type LiveRequest,
  type LoadResult,
  type SourceVersion,
} from '@/services/mirror/types.js';
import { callIndexWriter } from './call-index.js';
import { listOf } from './call-rows.js';
import { callMembers } from './calls-store.js';
import { withCallBudget } from './topic-details.js';
import type { LiveCall, PortalClient } from './types.js';

interface CallDetailsOptions {
  readonly log: BuildLog;
  readonly portal: PortalClient;
  readonly signal: AbortSignal;
}

/** Topics read at the same time, with one request each at any moment. */
const MAX_REQUESTS = 6;

/** Topics in a row that fail before the portal counts as down and the rest are left for later. */
const FAILURES_IN_A_ROW = 12;

/**
 * Share of the topics that can fail in a run that counts as done. The file of a topic can stay
 * unreadable for as long as the topic is open, and the next day's run asks for it again.
 */
const TOLERATED_FAILURES = 0.02;

interface WantedTopic extends SourceVersion {
  call_code: string;
  call_title: string;
  detail_loaded: 0 | 1;
  keywords: string;
  pk: number;
  tags: string;
  title: string;
  topic: string;
}

/** Open and upcoming topics: those without a detail first, then by status and coming deadline. */
function wantedTopics(db: SqliteHandle): WantedTopic[] {
  return db
    .prepare<WantedTopic>(`
      SELECT t.pk, t.topic, t.title, t.call_code, t.call_title, t.tags, t.keywords, t.detail_loaded,
        d.source_etag AS etag, d.source_last_modified AS last_modified
      FROM call_topic t LEFT JOIN call_detail d ON d.pk = t.pk
      WHERE t.run_by='eu' AND t.status IN ('open', 'upcoming')
      ORDER BY t.detail_loaded, t.status, t.next_deadline IS NULL, t.next_deadline, t.pk
    `)
    .all();
}

/** Whether the stored detail was read from the file as it is now. */
function isCurrent(stored: WantedTopic, version: SourceVersion): boolean {
  if (stored.detail_loaded === 0) return false;
  if (version.etag !== null) return version.etag === stored.etag;
  return version.last_modified !== null && version.last_modified === stored.last_modified;
}

type StoreDetail = (topic: WantedTopic, call: LiveCall, version: SourceVersion) => void;

/** Returns a function that stores one topic's detail in a transaction of its own. */
function detailWriter(db: SqliteHandle): StoreDetail {
  const indexCall = callIndexWriter(db);
  const updateTopic = db.prepare(`
    UPDATE call_topic SET
      deadline_model = ?, budget_eur = ?, budget_shared = ?, expected_grants = ?,
      min_grant_eur = ?, max_grant_eur = ?, summary = ?, detail_loaded = 1
    WHERE pk = ?
  `);
  const replaceDetail = db.prepare(`
    INSERT OR REPLACE INTO call_detail (
      pk, description, conditions, support, budget, links, source_etag, source_last_modified,
      fetched_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  return ({ pk, title, call_title, tags, keywords }, call, version) => {
    db.transaction(() => {
      updateTopic.run(
        call.deadline_model,
        call.budget_eur,
        call.budget_shared ? 1 : 0,
        call.expected_grants,
        call.min_grant_eur,
        call.max_grant_eur,
        call.summary,
        pk,
      );
      replaceDetail.run(
        pk,
        call.description,
        call.conditions,
        call.support,
        JSON.stringify(call.budget ?? []),
        JSON.stringify(call.links ?? []),
        version.etag,
        version.last_modified,
        new Date().toISOString(),
      );
      indexCall({
        pk,
        title,
        call_title,
        tags: listOf<string>(tags),
        keywords: listOf<string>(keywords),
        description: call.description,
      });
    }, 'immediate');
  };
}

function countDetails(db: SqliteHandle): number {
  return (
    db
      .prepare<{ rows: number }>(
        "SELECT COUNT(*) AS rows FROM call_detail JOIN call_topic USING(pk) WHERE run_by='eu'",
      )
      .get()?.rows ?? 0
  );
}

/**
 * Brings the detail of every open and upcoming topic up to date, at most six requests at a time.
 * Topics whose file has not changed are skipped, and stored details of closed topics are kept.
 * `rows` counts the topics that have a detail afterwards.
 *
 * Unlike the loaders of downloaded files it is asynchronous and opens its own short transactions,
 * one per topic, so call it outside a transaction. What it stored stays when it fails or is stopped,
 * and the next run starts with the topics that have no detail yet.
 *
 * A topic that the portal does not know, or that cannot be read, keeps the detail it had. Rejects
 * with the portal client's error when more than 2% of the topics cannot be read, after trying the
 * others, and with the signal's reason when it aborts. Once 12 topics in a row have failed, the ones
 * not started yet are left out, and the run rejects.
 */
export async function loadCallDetails(
  db: SqliteHandle,
  { log, portal, signal }: CallDetailsOptions,
): Promise<LoadResult> {
  signal.throwIfAborted();
  const context = requestContextService.createRequestContext({ operation: 'loadCallDetails' });
  const topics = wantedTopics(db);
  const store = detailWriter(db);
  const counts = { stored: 0, unchanged: 0, unknown: 0, failed: 0 };
  let failuresInARow = 0;
  let firstFailure: unknown;

  const bringUpToDate = async (topic: WantedTopic): Promise<'stored' | 'unchanged' | 'unknown'> => {
    const request = (): LiveRequest => ({
      context,
      signal,
      deadlineAt: Date.now() + LIVE_REQUEST_BUDGET_MS,
    });
    // Asked before the file is read: if the file changes in between, the next run sees a new version.
    const version = await portal.getVersion(topic.topic, request());
    if (version === null) return 'unknown';
    if (isCurrent(topic, version)) return 'unchanged';
    const call = await portal.getTopic(topic.topic, request());
    if (call === null) return 'unknown';
    const resolved = call.candidate_budget
      ? withCallBudget(call, topic.call_code, callMembers(db, topic.call_code))
      : call;
    store(topic, resolved, version);
    return 'stored';
  };

  const queue = topics.values();
  const readTopics = async (): Promise<void> => {
    for (const topic of queue) {
      if (signal.aborted || failuresInARow >= FAILURES_IN_A_ROW) return;
      try {
        counts[await bringUpToDate(topic)] += 1;
        failuresInARow = 0;
      } catch (error) {
        if (signal.aborted) return;
        counts.failed += 1;
        failuresInARow += 1;
        firstFailure ??= error;
        log.warning('The detail of a topic could not be loaded.', {
          topic: topic.topic,
          problem: error instanceof Error ? error.message : String(error),
        });
      }
    }
  };
  await Promise.all(Array.from({ length: MAX_REQUESTS }, readTopics));

  signal.throwIfAborted();
  log.info('Call details checked.', { topics: topics.length, ...counts });
  const isPortalDown = failuresInARow >= FAILURES_IN_A_ROW;
  if (isPortalDown || counts.failed > topics.length * TOLERATED_FAILURES) throw firstFailure;
  return { rows: countDetails(db) };
}
