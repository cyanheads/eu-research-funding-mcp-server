/**
 * @fileoverview Loads a programme's deliverables into `cordis.sqlite`.
 * @module services/cordis/load-deliverables
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { cordisResultsUrl, documentKey } from '@/services/mirror/programmes.js';
import type { LoadResult, ProgrammeCode } from '@/services/mirror/types.js';
import { oneLineText, searchForm } from '@/services/text/normalize.js';
import { deleteDocuments } from './delete-documents.js';
import { unexpectedFormat } from './load-errors.js';
import { readTable } from './source-table.js';
import { NO_DESCRIPTION } from './source-text.js';
import { openZip } from './zip-reader.js';

const TABLE = 'projectDeliverables.csv';

/**
 * Loads the bundle `cordis-<programme>projectDeliverables-csv.zip` in place of every deliverable of
 * the programme. Its projects need not be loaded. `rows` counts deliverables.
 *
 * A deliverable published without a link points to the list of results on its project's CORDIS page.
 *
 * Follows the rules for loaders on {@link LoadResult}.
 */
export function loadDeliverables(
  db: SqliteHandle,
  filePath: string,
  programme: ProgrammeCode,
): LoadResult {
  const zip = openZip(filePath);
  try {
    deleteDocuments(db, programme, 'deliverable');
    const insertDoc = db.prepare(
      `INSERT INTO doc (pk, kind, project_id, type, title, url) VALUES (?, 'deliverable', ?, ?, ?, ?)`,
    );
    const insertSearchText = db.prepare('INSERT INTO doc_fts (rowid, title) VALUES (?, ?)');
    let rows = 0;
    for (const row of readTable(zip, TABLE, [
      'deliverableType',
      'description',
      'url',
      'projectID',
    ])) {
      const pk = documentKey(programme, 'deliverable', rows++);
      const projectId = row.required('projectID');
      const prose = row.prose('description');
      const description = prose && oneLineText(prose);
      insertDoc.run(
        pk,
        projectId,
        row.text('deliverableType'),
        description ?? NO_DESCRIPTION,
        row.address('url') ?? cordisResultsUrl(projectId),
      );
      if (description) insertSearchText.run(pk, searchForm(description));
    }
    if (rows === 0) throw unexpectedFormat(`${TABLE} has no deliverables.`);
    return { rows };
  } finally {
    zip.close();
  }
}
