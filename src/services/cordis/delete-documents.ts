/**
 * @fileoverview Deletes a programme's documents of one kind from `cordis.sqlite`, before new ones
 * take their place.
 * @module services/cordis/delete-documents
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { documentKeyRange } from '@/services/mirror/programmes.js';
import type { DocKind, ProgrammeCode } from '@/services/mirror/types.js';

/** Deletes the documents with their texts and their entries in the full-text index. */
export function deleteDocuments(db: SqliteHandle, programme: ProgrammeCode, kind: DocKind): void {
  const { first, last } = documentKeyRange(programme, kind);
  db.prepare('DELETE FROM doc WHERE pk BETWEEN ? AND ?').run(first, last);
  db.prepare('DELETE FROM doc_text WHERE pk BETWEEN ? AND ?').run(first, last);
  db.prepare('DELETE FROM doc_fts WHERE rowid BETWEEN ? AND ?').run(first, last);
}
