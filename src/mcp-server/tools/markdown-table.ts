/**
 * @fileoverview Rows of an answer as a Markdown table, for lists where every row has the same few
 * short values.
 * @module mcp-server/tools/markdown-table
 */

export interface Column<Row> {
  align?: 'right';
  /** The value as inline Markdown, with source text already escaped. Null when none is published. */
  cell(row: Row): string | null;
  header: string;
  /** Leave the column out in silence when no row has a value, for one that most answers lack. */
  isOptional?: boolean;
}

const NO_VALUE = '–';

/**
 * A line break would end the row, and a bare pipe the cell. Text comes with its pipes escaped, but
 * the address of a link does not.
 */
const inOneCell = (cell: string) =>
  cell.replace(/\\?\n/g, '&#10;').replace(/(\\.)|\|/g, (_, escaped?: string) => escaped ?? '\\|');

const toRow = (cells: readonly string[]) => `| ${cells.join(' | ')} |`;

/**
 * A table with a dash for each null, and lines under it that explain the dash and name the columns
 * that were left out because no row has a value. Empty when there are no rows.
 */
export function markdownTable<Row>(columns: readonly Column<Row>[], rows: readonly Row[]): string {
  if (rows.length === 0) return '';
  const filled = columns.map((column) => ({ column, cells: rows.map((row) => column.cell(row)) }));
  const isBlank = (cells: readonly (string | null)[]) => cells.every((cell) => cell === null);
  const shown = filled.filter(({ cells }) => !isBlank(cells));
  const missing = filled
    .filter(({ cells, column }) => isBlank(cells) && !column.isOptional)
    .map(({ column }) => column.header);
  const hasGaps = shown.some(({ cells }) => cells.includes(null));
  const table = [
    toRow(shown.map(({ column }) => column.header)),
    toRow(shown.map(({ column }) => (column.align === 'right' ? '--:' : ':--'))),
    ...rows.map((_, index) => toRow(shown.map(({ cells }) => inOneCell(cells[index] ?? NO_VALUE)))),
  ].join('\n');
  const notes = [
    hasGaps ? `${NO_VALUE}: not published.` : '',
    missing.length > 0 ? `Not published for any row: ${missing.join(', ')}.` : '',
  ].filter(Boolean);
  return [table, notes.join(' ')].filter(Boolean).join('\n\n');
}
