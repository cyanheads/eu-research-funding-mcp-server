/**
 * @fileoverview Reads what the projects under a call topic received from `cordis.sqlite`.
 * @module services/cordis/topic-funding
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { codeKey } from '@/services/text/normalize.js';
import type { TopicFunding } from './types.js';

/** Projects filed under one topic. The parameter is the topic's `codeKey()`. */
const UNDER_TOPIC = `project_code l JOIN project p ON p.pk = l.project_pk
  WHERE l.code_key = ? AND l.kind = 'topic'`;

/** Answers `CordisStore.fundedByTopic` for one topic code, in any letter case. */
export function readTopicFunding(db: SqliteHandle, topic: string, largest: number): TopicFunding {
  const key = codeKey(topic);
  const sums = db
    .prepare<{ grant_cents: number | null; projects: number; published: number }>(
      `SELECT COUNT(*) AS projects, COUNT(p.grant_cents) AS published,
         SUM(p.grant_cents) AS grant_cents
       FROM ${UNDER_TOPIC}`,
    )
    .get(key);
  const { grant_cents = null, projects = 0, published = 0 } = sums ?? {};
  return {
    topic,
    projects,
    funding: { kind: 'grant', grant_cents, in_scope: projects, published },
    largest: db
      .prepare<TopicFunding['largest'][number]>(
        `SELECT t.id, t.acronym, t.title, t.grant_cents, o.name AS coordinator, x.country
         FROM (
           SELECT p.id, p.acronym, p.title, p.grant_cents, p.coord_pk, p.pk FROM ${UNDER_TOPIC}
           ORDER BY p.grant_cents DESC, p.pk LIMIT ?
         ) t
           LEFT JOIN participation x ON x.pk = t.coord_pk
           LEFT JOIN org o ON o.org_id = x.org_id
         ORDER BY t.grant_cents DESC, t.pk`,
      )
      .all(key, largest),
  };
}
