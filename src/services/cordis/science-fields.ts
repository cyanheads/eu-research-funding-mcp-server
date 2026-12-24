/**
 * @fileoverview Loads the EuroSciVoc fields of science of a CORDIS bundle: the vocabulary itself and
 * which fields each project has.
 * @module services/cordis/science-fields
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';
import { nameKey } from '@/services/text/normalize.js';
import { hasTable, RowsByProject, readTable } from './source-table.js';
import type { ZipArchive } from './zip-reader.js';

const TABLE = 'euroSciVoc.csv';

export interface ScienceField {
  id: number;
  title: string;
}

/**
 * Reads `euroSciVoc.csv` and writes the fields it names to `field`, with every field above them, so
 * a broad field can be looked up even when no project is filed under it directly. Returns the fields
 * of each project. Empty when the bundle has no such table.
 *
 * A code such as `/23/53/373` and its path, `natural sciences/chemical sciences/electrochemistry`,
 * have one part per level. A code published without path and title counts as the nearest field above
 * it that has them.
 */
export function loadScienceFields(db: SqliteHandle, zip: ZipArchive): RowsByProject<ScienceField> {
  const byProject = new RowsByProject<ScienceField>(TABLE);
  if (!hasTable(zip, TABLE)) return byProject;

  const saveField = db.prepare<{ field_id: number }>(
    `INSERT INTO field (code, title, title_key, path) VALUES (?, ?, ?, ?)
     ON CONFLICT (code) DO UPDATE
       SET title = excluded.title, title_key = excluded.title_key, path = excluded.path
     RETURNING field_id`,
  );
  const fields = new Map<string, ScienceField>();
  const untitled: { code: string; projectId: string }[] = [];

  for (const row of readTable(zip, TABLE, ['euroSciVocCode', 'euroSciVocPath', 'projectID'])) {
    const code = row.required('euroSciVocCode');
    const projectId = row.required('projectID');
    const path = row.text('euroSciVocPath');
    if (!path) {
      untitled.push({ code, projectId });
      continue;
    }
    if (!fields.has(code)) {
      const codes = code.split('/').slice(1);
      const titles = path.split('/').map((title) => title.trim());
      if (codes.length !== titles.length) {
        throw row.unexpected('euroSciVocPath', `has not one part for each level of ${code}`);
      }
      for (const [level, title] of titles.entries()) {
        const levelCode = `/${codes.slice(0, level + 1).join('/')}`;
        if (fields.has(levelCode)) continue;
        const levelPath = titles.slice(0, level + 1).join('/');
        const saved = saveField.get(levelCode, title, nameKey(title), levelPath);
        if (saved) fields.set(levelCode, { id: saved.field_id, title });
      }
    }
    addField(byProject, projectId, fields.get(code));
  }

  for (const { code, projectId } of untitled) {
    addField(byProject, projectId, nearestAbove(fields, code));
  }
  return byProject;
}

function addField(
  byProject: RowsByProject<ScienceField>,
  projectId: string,
  field: ScienceField | undefined,
): void {
  if (field) byProject.add(projectId, field);
}

function nearestAbove(
  fields: ReadonlyMap<string, ScienceField>,
  code: string,
): ScienceField | undefined {
  for (let above = code; above !== ''; above = above.slice(0, above.lastIndexOf('/'))) {
    const field = fields.get(above);
    if (field) return field;
  }
  return;
}
