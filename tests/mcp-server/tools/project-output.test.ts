/**
 * @fileoverview Tests for the facts of a project in tool output: the data matches its schema, and
 * the Markdown shows every one of them as published.
 * @module tests/mcp-server/tools/project-output.test
 */

import { describe, expect, it } from 'vitest';
import {
  formatCodeTitle,
  formatFlag,
  formatList,
  formatProjectFacts,
  formatProjectHeading,
  ProjectFactsSchema,
  toProjectFacts,
} from '@/mcp-server/tools/project-output.js';
import { quoteMarkdown, quotePlainText } from '@/mcp-server/tools/text-blocks.js';
import type { ProjectSummary } from '@/services/cordis/types.js';
import { shownText } from '../../helpers/shown-text.js';

const FULL: ProjectSummary = {
  acronym: 'INVENT1',
  call: 'HORIZON-CL5-2021-D2-01',
  coordinator: null,
  cost_cents: 250_000_050,
  countries: ['BE', 'EL'],
  end_date: '2025-08-31',
  fields_of_science: ['chemistry', 'electric energy'],
  funding_scheme: 'HORIZON-RIA',
  grant_cents: 207_378_125,
  grant_doi: '10.3030/101000001',
  id: '101000001',
  never_started: false,
  participant_count: 1234,
  programme: 'HORIZON',
  programme_part: { code: 'HORIZON.2.5', title: 'Climate, Energy and Mobility' },
  signed_date: '2022-05-12',
  start_date: '2022-09-01',
  status: 'SIGNED',
  termination_date: null,
  title: 'Invented cells in the field',
  topic: { code: 'HORIZON-CL5-2021-D2-01-11', title: 'Invented cells' },
};

const EMPTY: ProjectSummary = {
  ...Object.fromEntries(Object.keys(FULL).map((name) => [name, null])),
  countries: [],
  fields_of_science: [],
  id: 'ZZ*0001',
  never_started: false,
  participant_count: 0,
  programme: 'FP1',
  title: 'An early project',
} as unknown as ProjectSummary;

describe('toProjectFacts and their text', () => {
  it('give every fact of a full project', () => {
    const facts = toProjectFacts(FULL, '2024-01-01');
    expect(ProjectFactsSchema.strict().parse(facts)).toEqual(facts);
    expect(facts).toMatchObject({
      cordis_url: 'https://cordis.europa.eu/project/id/101000001',
      is_running: true,
      max_eu_contribution_eur: 2_073_781.25,
      total_cost_eur: 2_500_000.5,
    });
    expect(formatProjectHeading(facts)).toBe('101000001 INVENT1: Invented cells in the field');
    expect(formatProjectFacts(facts)).toEqual([
      '- Programme: HORIZON; part: HORIZON.2.5 (Climate, Energy and Mobility)',
      '- Topic: HORIZON-CL5-2021-D2-01-11 (Invented cells); call: HORIZON-CL5-2021-D2-01; scheme: HORIZON-RIA',
      '- Status: SIGNED; running: yes; 2022-09-01 to 2025-08-31; signed 2022-05-12',
      '- Whole grant: €2,073,781.25; total cost: €2,500,000.50',
      '- Participants: 1,234 organizations; countries: BE, EL',
      '- Fields of science: chemistry, electric energy',
      '- Grant DOI: 10.3030/101000001; [CORDIS page](<https://cordis.europa.eu/project/id/101000001>)',
    ]);
  });

  it('say what an early project does not publish', () => {
    const facts = toProjectFacts(EMPTY, '2024-01-01');
    expect(ProjectFactsSchema.strict().parse(facts)).toEqual(facts);
    expect(facts).toMatchObject({ is_running: null, max_eu_contribution_eur: null });
    expect(formatProjectHeading(facts)).toBe('ZZ\\*0001: An early project');
    expect(formatProjectFacts(facts)).toEqual([
      '- Programme: FP1; part: not published',
      '- Topic: not published; call: not published; scheme: not published',
      '- Status: not published; running: unknown; not published to not published; signed not published',
      '- Whole grant: not published; total cost: not published',
      '- Participants: 0 organizations; countries: none published',
      '- Fields of science: none published',
      '- Grant DOI: not published; [CORDIS page](<https://cordis.europa.eu/project/id/ZZ*0001>)',
    ]);
  });

  it.each([
    ['2024-01-10', '2022-09-01', ', terminated 2024-01-10; '],
    ['2022-08-01', '2022-09-01', ', terminated 2022-08-01 (never started); '],
  ])('show a termination on %s of a project from %s', (termination_date, start_date, shown) => {
    const never_started = termination_date <= start_date;
    const facts = toProjectFacts(
      { ...FULL, never_started, start_date, termination_date },
      '2024-06-01',
    );
    expect(facts).toMatchObject({ is_running: false, never_started, termination_date });
    expect(formatProjectFacts(facts).join('\n')).toContain(shown);
  });

  it.each([
    ['2022-08-31', null, false],
    ['2022-09-01', null, true],
    ['2025-08-31', null, true],
    ['2025-09-01', null, false],
    ['2024-01-10', '2024-01-10', true],
    ['2024-01-11', '2024-01-10', false],
    ['2025-09-01', '2026-01-01', false],
  ])('say on %s with a termination on %j whether it runs: %j', (today, termination_date, runs) => {
    expect(toProjectFacts({ ...FULL, termination_date }, today).is_running).toBe(runs);
  });

  it('show Markdown characters, pipes, backticks, and line breaks of every text as they are', () => {
    const odd = (name: string) =>
      `${name} | *a* _b_ \`c\` [d](http://e.example) <f> &amp; ~g~ \\ #h\n- i\n> j`;
    const facts = toProjectFacts(
      {
        ...FULL,
        acronym: odd('acronym'),
        call: odd('call'),
        countries: [odd('country')],
        fields_of_science: [odd('field one'), odd('field two')],
        funding_scheme: odd('scheme'),
        grant_doi: odd('doi'),
        id: odd('id'),
        programme_part: { code: odd('part code'), title: odd('part title') },
        status: odd('status'),
        title: odd('title'),
        topic: { code: odd('topic code'), title: odd('topic title') },
      },
      '2024-01-01',
    );
    const shown = shownText([formatProjectHeading(facts), ...formatProjectFacts(facts)].join('\n'));
    for (const name of ['acronym', 'call', 'country', 'field one', 'field two', 'scheme', 'doi']) {
      expect(shown).toContain(odd(name));
    }
    for (const name of ['id', 'part code', 'part title', 'status', 'title', 'topic code']) {
      expect(shown).toContain(odd(name));
    }
    expect(shown).toContain(odd('topic title'));
    expect(shown).toContain(facts.cordis_url);
  });
});

describe('single values', () => {
  it('show a code without a title alone, and flags and lists in words', () => {
    expect(formatCodeTitle({ code: 'A_*', title: null })).toBe('A\\_\\*');
    expect(formatCodeTitle(null)).toBe('not published');
    expect([true, false, null].map(formatFlag)).toEqual(['yes', 'no', 'unknown']);
    expect(formatList([])).toBe('none published');
  });
});

describe('block quotes', () => {
  /** What stands behind the marks of a block quote. Throws for a line outside it. */
  const inside = (quote: string) =>
    quote
      .split('\n')
      .map((line) => {
        if (!/^>(?: |$)/.test(line)) throw new Error(`A line left the quote: ${line}`);
        return line.replace(/^> ?/, '');
      })
      .join('\n');

  it('show plain text unchanged, with blank lines and leading marks', () => {
    const text =
      'First *line*\n\n> not a quote\n- not a list\n1. | nor a table |\n    indented\nend ';
    expect(shownText(inside(quotePlainText(text)))).toBe(text);
  });

  it('keep the formatting of Markdown, and hold every line', () => {
    const markdown = '## Scope\n\n- *one*\n\n| a | b |\n|---|---|';
    expect(inside(quoteMarkdown(markdown))).toBe(markdown);
    expect(quoteMarkdown('a\n\nb')).toBe('> a\n>\n> b');
  });
});
