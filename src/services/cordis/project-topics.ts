/**
 * @fileoverview Reads the call topics of a CORDIS bundle.
 * @module services/cordis/project-topics
 */

import { codeKey, nameKey } from '@/services/text/normalize.js';
import { hasTable, RowsByProject, readTable } from './source-table.js';
import type { ZipArchive } from './zip-reader.js';

const TABLE = 'topics.csv';

export interface ProjectTopic {
  code: string;
  /** `codeKey()` of the code. */
  key: string;
  title: string | null;
}

export interface CallTopics {
  byProject: RowsByProject<ProjectTopic>;
  /**
   * One entry per key. FP2 to FP4 number the topics of each sub-programme from 1, so one code can
   * stand for several topics. The title of such a code is null: any one of them would be wrong for
   * the projects under the others.
   */
  topics: ProjectTopic[];
}

/** Reads `topics.csv`. Empty when the bundle has no such table. */
export function readCallTopics(zip: ZipArchive): CallTopics {
  const byProject = new RowsByProject<ProjectTopic>(TABLE);
  const topics = new Map<string, ProjectTopic>();
  if (!hasTable(zip, TABLE)) return { byProject, topics: [] };

  const ambiguous = new Set<string>();
  for (const row of readTable(zip, TABLE, ['topic', 'title', 'projectID'])) {
    const code = row.text('topic');
    if (!code) continue;
    const topic = { code, key: codeKey(code), title: row.text('title') };
    byProject.add(row.required('projectID'), topic);

    const known = topics.get(topic.key);
    if (!known?.title) topics.set(topic.key, topic);
    else if (topic.title && nameKey(topic.title) !== nameKey(known.title)) ambiguous.add(topic.key);
  }
  return {
    byProject,
    topics: Array.from(topics.values(), (topic) =>
      ambiguous.has(topic.key) ? { ...topic, title: null } : topic,
    ),
  };
}
