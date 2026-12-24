/**
 * @fileoverview Tests for tables: gaps, columns without a value, and text that could break a row.
 * @module tests/mcp-server/tools/markdown-table.test
 */

import { escapeMarkdownInline, markdownLink } from '@cyanheads/mcp-ts-core/utils';
import { describe, expect, it } from 'vitest';
import { type Column, markdownTable } from '@/mcp-server/tools/markdown-table.js';

interface Partner {
  city?: string;
  name: string;
  share?: string;
  sme?: string;
}

const COLUMNS: Column<Partner>[] = [
  { header: 'Name', cell: ({ name }) => escapeMarkdownInline(name) },
  { header: 'City', cell: ({ city }) => city ?? null },
  { header: 'Share', cell: ({ share }) => share ?? null, align: 'right' },
  { header: 'SME', cell: ({ sme }) => sme ?? null, isOptional: true },
];

describe('markdownTable', () => {
  it('shows each row, with a dash and its meaning for what is not published', () => {
    const rows = [
      { name: 'Alpha', city: 'Porto', share: '€1.00', sme: 'yes' },
      { name: 'Beta', share: '€0.00' },
    ];
    expect(markdownTable(COLUMNS, rows)).toBe(
      [
        '| Name | City | Share | SME |',
        '| :-- | :-- | --: | :-- |',
        '| Alpha | Porto | €1.00 | yes |',
        '| Beta | – | €0.00 | – |',
        '',
        '–: not published.',
      ].join('\n'),
    );
  });

  it('leaves out columns without a value, and names those that a reader would expect', () => {
    expect(
      markdownTable(COLUMNS, [
        { name: 'Alpha', city: 'Porto' },
        { name: 'Beta', city: 'Lyon' },
      ]),
    ).toBe(
      [
        '| Name | City |',
        '| :-- | :-- |',
        '| Alpha | Porto |',
        '| Beta | Lyon |',
        '',
        'Not published for any row: Share.',
      ].join('\n'),
    );
  });

  it('keeps a name with a bar or a line break in its cell', () => {
    const [, , row] = markdownTable(COLUMNS, [{ name: 'A|B\nC', city: 'Porto' }]).split('\n');
    expect(row).toBe('| A\\|B&#10;C | Porto |');
  });

  it('keeps the address of a link with a bar in its cell', () => {
    const [, , row] = markdownTable<Partner>(
      [{ header: 'Name', cell: ({ name }) => markdownLink(name, 'https://example.org/a|b') }],
      [{ name: 'A|B' }],
    ).split('\n');
    expect(row).toBe('| [A\\|B](<https://example.org/a\\|b>) |');
  });

  it('is empty without rows', () => {
    expect(markdownTable(COLUMNS, [])).toBe('');
  });
});
