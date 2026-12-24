/**
 * @fileoverview Reads the programme parts (legal bases) of a CORDIS bundle: which part each project
 * is filed under, and which of its other parts lie below that one.
 * @module services/cordis/programme-parts
 */

import { unexpectedFormat } from './load-errors.js';
import { isPartBelow, partKey } from './part-tree.js';
import { RowsByProject, readTable } from './source-table.js';
import type { ZipArchive } from './zip-reader.js';

const TABLE = 'legalBasis.csv';

interface PartRow {
  code: string;
  /** `uniqueProgrammePart`, published from H2020 on. */
  isUnique: boolean;
}

/** One programme part of a project. */
export interface ProjectPart {
  code: string;
  /** The main part, or a recorded part below it. A cross-listed part does not count. */
  counted: boolean;
  isMain: boolean;
}

export interface ProgrammeParts {
  byProject: RowsByProject<PartRow>;
  /** Published title of each code. */
  titles: Map<string, string | null>;
}

/**
 * Reads `legalBasis.csv`. Throws `SerializationError`, reason `unexpected_format`, when the bundle has
 * none or one without records.
 */
export function readProgrammeParts(zip: ZipArchive): ProgrammeParts {
  const byProject = new RowsByProject<PartRow>(TABLE);
  const titles = new Map<string, string | null>();
  const columns = ['legalBasis', 'title', 'uniqueProgrammePart', 'projectID'] as const;
  for (const row of readTable(zip, TABLE, columns)) {
    const code = row.required('legalBasis');
    if (!titles.has(code)) titles.set(code, row.text('title'));
    byProject.add(row.required('projectID'), {
      code,
      isUnique: row.flag('uniqueProgrammePart') === 1,
    });
  }
  if (titles.size === 0) throw unexpectedFormat(`${TABLE} has no records.`);
  return { byProject, titles };
}

/**
 * The parts of one project, given its rows in file order. The main part is the first one flagged as
 * unique, or the first where the programme flags none.
 */
export function projectParts(rows: readonly PartRow[]): ProjectPart[] {
  const main = (rows.find((row) => row.isUnique) ?? rows[0])?.code;
  if (main === undefined) return [];
  const codes = new Set(rows.map((row) => row.code));
  return Array.from(codes, (code) => ({
    code,
    isMain: code === main,
    counted: code === main || isPartBelow(partKey(code), partKey(main)),
  }));
}
