/**
 * @fileoverview Loads the portal's list of calls into `calls.sqlite`.
 * @module services/calls/load-calls
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import type { LoadResult } from '@/services/mirror/types.js';
import { callIndexWriter } from './call-index.js';
import { type ListedTopic, readCallList } from './call-list.js';
import { callStages } from './portal-fields.js';
import type { CallUpdate } from './types.js';

/** Deletes the topics that the list no longer holds, with their details. */
function deleteOtherTopics(db: SqliteHandle, listed: ReadonlyMap<string, ListedTopic>): void {
  const stored = db
    .prepare<{ pk: number; topic_key: string }>('SELECT pk, topic_key FROM call_topic')
    .all();
  const deleteTopic = db.prepare('DELETE FROM call_topic WHERE pk = ?');
  const deleteDetail = db.prepare('DELETE FROM call_detail WHERE pk = ?');
  for (const { pk, topic_key } of stored) {
    if (listed.has(topic_key)) continue;
    deleteTopic.run(pk);
    deleteDetail.run(pk);
  }
}

/**
 * Returns a function that stores a topic and gives its key. It leaves the columns that a detail
 * fills as they are, but for the deadline model and the stages where the list states them.
 */
function topicWriter(db: SqliteHandle, today: string): (key: string, topic: ListedTopic) => number {
  const write = db.prepare<{ pk: number }>(`
    INSERT INTO call_topic (
      topic, topic_key, title, call_code, call_title, programme, programme_name, status, opens,
      next_deadline, deadlines, deadline_model, stages, action_types, mga, tags, keywords, parts
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (topic_key) DO UPDATE SET
      topic = excluded.topic,
      title = excluded.title,
      call_code = excluded.call_code,
      call_title = excluded.call_title,
      programme = excluded.programme,
      programme_name = excluded.programme_name,
      status = excluded.status,
      opens = excluded.opens,
      next_deadline = excluded.next_deadline,
      deadlines = excluded.deadlines,
      deadline_model = COALESCE(excluded.deadline_model, deadline_model),
      stages = COALESCE(excluded.stages, stages),
      action_types = excluded.action_types,
      mga = excluded.mga,
      tags = excluded.tags,
      keywords = excluded.keywords,
      parts = excluded.parts
    RETURNING pk
  `);
  return (key, topic) => {
    const row = write.get(
      topic.topic,
      key,
      topic.title,
      topic.call_code,
      topic.call_title,
      topic.programme,
      topic.programme_name,
      topic.status,
      topic.opens,
      topic.deadlines.find((deadline) => deadline >= today) ?? null,
      JSON.stringify(topic.deadlines),
      topic.deadline_model,
      callStages(topic.deadline_model),
      JSON.stringify(topic.action_types),
      JSON.stringify(topic.mga),
      JSON.stringify(topic.tags),
      JSON.stringify(topic.keywords),
      JSON.stringify(topic.parts),
    );
    if (!row) throw new Error(`Topic ${topic.topic} was not stored.`);
    return row.pk;
  };
}

/** Returns a function that stores a topic's updates. A text that many topics share is stored once. */
function updateWriter(db: SqliteHandle): (pk: number, updates: readonly CallUpdate[]) => void {
  db.exec('DELETE FROM call_topic_update');
  db.exec('DELETE FROM call_update');
  const ids = new Map<string, number>();
  const addText = db.prepare('INSERT INTO call_update (update_id, text) VALUES (?, ?)');
  const addUpdate = db.prepare(
    'INSERT INTO call_topic_update (call_pk, ord, update_id, date) VALUES (?, ?, ?, ?)',
  );
  return (pk, updates) => {
    for (const [ord, { date, text }] of updates.entries()) {
      let id = ids.get(text);
      if (id === undefined) {
        id = ids.size + 1;
        ids.set(text, id);
        addText.run(id, text);
      }
      addUpdate.run(pk, ord, id, date);
    }
  };
}

function storeActionTypes(db: SqliteHandle, labels: ReadonlyMap<string, string>): void {
  db.exec('DELETE FROM action_type');
  const add = db.prepare('INSERT INTO action_type (code, label) VALUES (?, ?)');
  for (const [code, label] of labels) add.run(code, label);
}

/** Descriptions of the stored details, by the topic's key. */
function storedDescriptions(db: SqliteHandle): Map<number, string> {
  const rows = db
    .prepare<{ description: string; pk: number }>(
      'SELECT pk, description FROM call_detail WHERE description IS NOT NULL',
    )
    .all();
  return new Map(rows.map(({ pk, description }) => [pk, description]));
}

/**
 * Loads `grantsTenders.json`: grants only, one topic per code with the deadlines of its repeated
 * records combined. `rows` counts topics.
 *
 * A topic that is already stored keeps its key, so its detail stays with it, and keeps what only a
 * detail gives: stages, budget, grant size, summary, and the description in the full-text index. The
 * list states the stages of topics before 2021 itself. A topic that the list no longer holds is
 * deleted with its detail.
 *
 * `today` is the day in Brussels that `next_deadline` is stored for.
 *
 * Follows the rules for loaders on {@link LoadResult}.
 */
export function loadCalls(db: SqliteHandle, filePath: string, today: string): LoadResult {
  const { topics, actionTypes } = readCallList(filePath);
  storeActionTypes(db, actionTypes);
  deleteOtherTopics(db, topics);
  const descriptions = storedDescriptions(db);
  const storeTopic = topicWriter(db, today);
  const storeUpdates = updateWriter(db);
  db.exec("INSERT INTO call_fts (call_fts) VALUES ('delete-all')");
  const indexCall = callIndexWriter(db);
  for (const [key, topic] of topics) {
    const pk = storeTopic(key, topic);
    storeUpdates(pk, topic.updates);
    indexCall({ ...topic, pk, description: descriptions.get(pk) ?? null });
  }
  return { rows: topics.size };
}
