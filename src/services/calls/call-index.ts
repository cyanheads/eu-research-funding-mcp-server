/**
 * @fileoverview Writes rows of `call_fts`, the full-text index of calls. The index keeps no text, so
 * a row can only be replaced whole, and both loaders write all of it.
 * @module services/calls/call-index
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { searchForm } from '@/services/text/normalize.js';
import { markdownToText } from './call-text.js';

interface CallIndexRow {
  call_title: string;
  /** Markdown, or null without a detail. Its words are indexed, not its link addresses. */
  description: string | null;
  keywords: readonly string[];
  pk: number;
  tags: readonly string[];
  title: string;
}

/** Returns a function that writes the row of one topic, in place of the one it had. */
export function callIndexWriter(
  db: SqliteHandle,
  table: 'call_fts' | 'project_call_fts' = 'call_fts',
): (row: CallIndexRow) => void {
  const replace = db.prepare(
    `INSERT OR REPLACE INTO ${table} (rowid, title, call_title, tags, description) VALUES (?, ?, ?, ?, ?)`,
  );
  return ({ pk, title, call_title, tags, keywords, description }) => {
    const words = [...new Set([...tags, ...keywords])].join('\n');
    replace.run(
      pk,
      searchForm(title),
      searchForm(call_title),
      searchForm(words),
      description && searchForm(markdownToText(description)),
    );
  };
}
