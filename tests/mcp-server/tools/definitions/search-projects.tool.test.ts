/**
 * @fileoverview Tests for the search for projects, from the arguments to both surfaces of the answer.
 * What it shares with the tools that take the same filters is tested in `cohort-tools.test.ts`.
 * @module tests/mcp-server/tools/definitions/search-projects.tool.test
 */

import { describe, expect, it } from 'vitest';
import { searchProjects } from '@/mcp-server/tools/definitions/search-projects.tool.js';
import { organizationsOver } from '../../../helpers/fake-openaire.js';
import { shownText } from '../../../helpers/shown-text.js';
import { type ToolServer, useToolServers } from '../../../helpers/tool-server.js';
import { unsaid } from '../../../helpers/unsaid.js';

const servers = useToolServers();

type Input = Partial<Parameters<typeof searchProjects.handler>[0]>;

/** Grant numbers in the order of the answer. */
async function ids(server: ToolServer, input: Input): Promise<string[]> {
  const { data } = await server.answer(searchProjects, input);
  expect(data.total).toBe(data.projects.length);
  return data.projects.map(({ id }) => id);
}

describe('a project', () => {
  it('has its facts and the participants that match in both surfaces', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchProjects, {
      query: 'battery',
      country: 'Germany',
      programmes: ['Horizon 2020'],
    });
    expect(data).toEqual({
      total: 1,
      offset: 0,
      projects: [
        {
          id: '800001',
          acronym: 'RECELL',
          title: 'Battery recycling',
          programme: 'H2020',
          programme_part: { code: 'H2020-EU.3.3.', title: 'Secure, clean and efficient energy' },
          topic: { code: 'H2020-INV-2019-1', title: 'Invented recycling' },
          call: 'H2020-INV-2019',
          funding_scheme: 'RIA',
          status: 'CLOSED',
          is_running: false,
          start_date: '2020-01-01',
          end_date: '2023-12-31',
          termination_date: null,
          signed_date: '2019-12-10',
          never_started: false,
          max_eu_contribution_eur: 4_000_000,
          total_cost_eur: 4_600_000,
          participant_count: 4,
          countries: ['BE', 'DE', 'FR', 'UK'],
          fields_of_science: ['electrochemistry', 'recycling'],
          grant_doi: '10.3030/800001',
          cordis_url: 'https://cordis.europa.eu/project/id/800001',
          coordinator: {
            pic: '900000001',
            name: 'EXAMPLE UNIVERSITY',
            country: 'BE',
            eu_contribution_eur: 2_500_000,
          },
          matched_participants: [
            {
              pic: '900000002',
              name: 'SAMPLE INSTITUTE',
              country: 'DE',
              role: 'participant',
              eu_contribution_eur: 1_000_000,
            },
          ],
          money_basis: 'net',
          matched_in: ['title'],
        },
      ],
      source: ['cordis_mirror'],
      applied_filters: {
        query: 'battery',
        match: 'focus',
        programmes: ['H2020'],
        country: 'DE',
        sort: 'relevance',
      },
      mirror_as_of: { 'projects:H2020': '2026-06-04' },
      programmes_covered: ['H2020'],
    });
    expect(text.replace(/\n{3,}/g, '\n\n')).toBe(`\
**1 project.** Shown: 1 to 1, from offset 0.

### 800001 RECELL: Battery recycling
- Matched participants (money_basis: net):
  - SAMPLE INSTITUTE (PIC 900000002, DE, participant): €1,000,000
- Coordinator: EXAMPLE UNIVERSITY (PIC 900000001, BE): €2,500,000 (money_basis: net)
- Programme: H2020; part: H2020-EU.3.3. (Secure, clean and efficient energy)
- Topic: H2020-INV-2019-1 (Invented recycling); call: H2020-INV-2019; scheme: RIA
- Status: CLOSED; running: no; 2020-01-01 to 2023-12-31; signed 2019-12-10
- Whole grant: €4,000,000; total cost: €4,600,000
- Participants: 4 organizations; countries: BE, DE, FR, UK
- Fields of science: electrochemistry, recycling
- Grant DOI: 10.3030/800001; [CORDIS page](<https://cordis.europa.eu/project/id/800001>)
- Query found in: title

**Source:** cordis_mirror
**Filters applied:**
- query: battery
- match: focus
- programmes: H2020
- country: DE
- sort: relevance

**Data as of:** projects:H2020 2026-06-04
**Programmes covered:** H2020`);
    expect(server.requests()).toEqual([]);
  });

  it('says what its amounts count, which depends on the programme', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchProjects, {
      organizations: ['900000001'],
      programmes: ['FP5', 'FP6', 'FP7', 'H2020'],
    });
    const shares = data.projects.map((project) => [
      project.id,
      project.money_basis,
      project.matched_participants?.map((participant) => participant.eu_contribution_eur),
    ]);
    // Newest first, and the one without a start date last.
    expect(shares).toEqual([
      ['800001', 'net', [2_500_000]],
      ['700001', 'gross', [2_000_000]],
      ['6001', 'gross', [600_000]],
      ['ZZK5-CT-2001-00001', 'not_published', [null]],
      ['6002', 'not_published', [null]],
    ]);
    expect(text).toContain('(PIC 900000001, BE, participant): not published\n');
    expect(text).toContain(
      'FIELD STATION NORTH (no PIC, NO): not published (money_basis: not_published)',
    );
    expect(unsaid(data, text)).toEqual([]);
  });

  it('that was terminated before it began still shows the whole grant', async () => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchProjects, { projects: ['800002'] });
    expect(data.projects).toMatchObject([
      {
        status: 'TERMINATED',
        is_running: false,
        termination_date: '2020-01-15',
        never_started: true,
        max_eu_contribution_eur: 100_000,
        total_cost_eur: null,
        topic: null,
        call: null,
        fields_of_science: [],
      },
    ]);
    expect(data.projects[0]).not.toHaveProperty('matched_participants');
    expect(data.projects[0]).not.toHaveProperty('matched_in');
    expect(text).toContain('2020-02-01 to 2022-01-31, terminated 2020-01-15 (never started);');
    expect(text).toContain('- Whole grant: €100,000; total cost: not published\n');
  });

  it.each([
    ['2025-08-31T21:59:00Z', true, 'yes'],
    ['2025-08-31T22:00:00Z', false, 'no'],
  ])('runs until its last day ends in Brussels, seen at %s', async (now, isRunning, word) => {
    const server = await servers.start({ now });
    const { data, text } = await server.answer(searchProjects, { projects: ['101000001'] });
    expect(data.projects[0]?.is_running).toBe(isRunning);
    expect(text).toContain(`; running: ${word}; 2022-09-01 to 2025-08-31;`);
  });

  it('shows what CORDIS published as text, whatever it holds', async () => {
    const title = '<b>Cells</b> | *now* [here](https://example.org)';
    const server = await servers.start({
      records: {
        projects: {
          HORIZON: [
            {
              id: '101',
              title,
              acronym: '`A_B`',
              participants: [{ name: '*X* | Y', country: 'BE' }],
            },
          ],
        },
      },
    });
    const { data, text } = await server.answer(searchProjects, { programmes: ['HORIZON'] });
    expect(data.projects).toMatchObject([
      { title, acronym: '`A_B`', coordinator: { name: '*X* | Y' } },
    ]);
    // Throws for anything that a Markdown reader would take as syntax.
    const [, heading = '', coordinator = ''] = /^### (.+)\n- Coordinator: (.+)$/m.exec(text) ?? [];
    expect(shownText(heading)).toBe(`101 \`A_B\`: ${title}`);
    expect(shownText(coordinator)).toMatch(/^\*X\* \| Y \(no PIC, BE\)/);
    expect(unsaid(data, text)).toEqual([]);
  });

  it('shows the country and role of a participant as text too', async () => {
    const participant = { name: 'EXAMPLE LAB', country: '[B](x)', role: '*lead*' };
    const server = await servers.start({
      records: { projects: { HORIZON: [{ id: '101', participants: [participant] }] } },
      openaire: organizationsOver([]),
    });
    const { text } = await server.answer(searchProjects, {
      programmes: ['HORIZON'],
      organizations: ['EXAMPLE LAB'],
    });
    const [, matched = ''] = /^ {2}- (.+)$/m.exec(text) ?? [];
    expect(shownText(matched)).toMatch(/^EXAMPLE LAB \(no PIC, \[B\]\(x\), \*lead\*\)/);
  });
});

describe('query', () => {
  it.each<[string, string, string[]]>([
    ['a phrase in curly quotes', '\u201chydrogen ferries\u201d', ['700001']],
    ['a phrase in the wrong order', '"ferries hydrogen"', []],
    ['an en dash between words', 'hydrogen\u2013ferries', ['700001']],
    ['a non-breaking space', 'hydrogen\u00a0ferries', ['700001']],
    ['another word form in capitals', 'FERRY', ['700001']],
    ['either of two words', '(ferry OR buses) hydrogen', ['700001', '6001']],
    ['a word left out', 'hydrogen NOT buses', ['700001']],
    ['a field of science', 'electrochemistry', ['101000001', '800001', '700001']],
  ])('takes %s', async (_, query, expected) => {
    const server = await servers.start();
    expect((await ids(server, { query })).sort()).toEqual(expected.toSorted());
  });

  it('counts projects that only mention the words when match is any, as the notice says', async () => {
    const server = await servers.start();
    const focus = await server.answer(searchProjects, { query: 'batteries' });
    const notice =
      '1 more project mentions these words only in the objective. Set match to any to include it.';
    expect(focus.data).toMatchObject({ total: 2, notice });
    expect(focus.text).toContain(`> ${notice}\n`);

    const any = await server.answer(searchProjects, { query: 'batteries', match: 'any' });
    expect(any.data).toMatchObject({ total: 3, applied_filters: { match: 'any' } });
    expect(any.data).not.toHaveProperty('notice');
    const added = any.data.projects.find(({ id }) => id === '101000002');
    expect(added?.matched_in).toEqual(['objective']);
    expect(any.text).toContain('- Query found in: objective\n');
  });
});

describe('sort', () => {
  it.each<[Input, string, string[]]>([
    [{ sort: 'eu_contribution' }, 'eu_contribution', ['101000001', '101000002', '800002']],
    [{}, 'start_date', ['101000002', '101000001', '800002']],
    // Without a query no project is more relevant than another.
    [{ sort: 'relevance' }, 'start_date', ['101000002', '101000001', '800002']],
    [{ query: 'quiet OR battery', sort: 'start_date' }, 'start_date', ['101000001', '800002']],
    [{ query: 'quiet' }, 'relevance', ['800002']],
  ])('%o is served as %s', async (input, sort, expected) => {
    const server = await servers.start();
    const projects = ['101000001', '101000002', '800002'];
    const { data, text } = await server.answer(searchProjects, { projects, ...input });
    expect(data.projects.map(({ id }) => id)).toEqual(expected);
    expect(data.applied_filters.sort).toBe(sort);
    expect(text).toContain(`- sort: ${sort}\n`);
  });
});

describe('without a result', () => {
  const NONE = 'No project meets these filters.';
  it.each<[string, Input, string, Input]>([
    [
      'a country',
      { query: 'hydrogen', country: 'FR' },
      `${NONE} Leave country out, and the other filters give results.`,
      { query: 'hydrogen' },
    ],
    [
      'partners by country',
      { country: 'BE', with_countries: ['NO', 'FR'] },
      `${NONE} Leave with_countries out, and the other filters give results.`,
      { country: 'BE' },
    ],
    [
      'a code',
      { call: 'HORIZON-INV-2021-01-09', country: 'BE' },
      `${NONE} No code starts with the value of call, so it was read as words of topic titles. Leave call out, and the other filters give results.`,
      { country: 'BE' },
    ],
    [
      'the start of a code',
      { call: 'HORIZON-INV-2021', query: 'hydrogen' },
      `${NONE} Leave call out, or send a shorter start of the code, and the other filters give results.`,
      { query: 'hydrogen' },
    ],
    [
      'the programmes',
      { query: 'hydrogen', programmes: ['H2020'] },
      `${NONE} Projects of other programmes meet the other filters. Change programmes to include them.`,
      { query: 'hydrogen' },
    ],
    [
      'the scope of the query',
      { query: 'turbine batteries' },
      `${NONE} 1 project mentions these words only in the objective. Set match to any to include it.`,
      { query: 'turbine batteries', match: 'any' },
    ],
  ])('says that %s is the reason, and what to change works', async (_, input, notice, changed) => {
    const server = await servers.start();
    const { data, text } = await server.answer(searchProjects, input);
    expect(data).toMatchObject({ total: 0, offset: 0, projects: [], notice });
    expect(text).toContain('**0 projects.** None shown at offset 0.');
    expect(text).toContain(`> ${notice}\n`);
    expect((await ids(server, changed)).length).toBeGreaterThan(0);
  });

  it('names the filters to loosen when no single one is the reason', async () => {
    const server = await servers.start();
    const { data } = await server.answer(searchProjects, {
      query: 'zeppelin',
      country: 'FR',
      role: 'coordinator',
    });
    expect(data.notice).toBe(
      `${NONE} Every word of query is required. Check the spelling, send fewer words, or put OR between alternatives. All filters have to hold at once. Loosen or leave out some of these: country, role.`,
    );
  });
});

it('gives pages that follow each other without a gap', async () => {
  const server = await servers.start();
  const pages = [];
  for (const offset of [0, 6, 12]) {
    // A fraction is rounded down.
    const input = { limit: 6.9, offset: offset + 0.5 };
    pages.push((await server.answer(searchProjects, input)).data);
  }
  expect(pages.map(({ next_offset, offset, total }) => [total, offset, next_offset])).toEqual([
    [15, 0, 6],
    [15, 6, 12],
    [15, 12, undefined],
  ]);
  const listed = pages.flatMap(({ projects }) => projects.map(({ id }) => id));
  expect(listed).toHaveLength(15);
  expect(new Set(listed).size).toBe(15);
});
