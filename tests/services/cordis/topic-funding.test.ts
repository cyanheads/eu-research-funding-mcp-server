/**
 * @fileoverview Tests for what the projects under a call topic received: their number, the sum of
 * their grants, and the largest of them.
 * @module tests/services/cordis/topic-funding.test
 */

import { expect, it } from 'vitest';
import type { TopicFunding } from '@/services/cordis/types.js';
import type { SourceProject } from '../../helpers/cordis-bundle.js';
import { cordisOf, type Read, useSampleReads } from '../../helpers/reads.js';

const { read } = useSampleReads();

async function funding(topic: string, largest = 10, reads: Read = read): Promise<TopicFunding> {
  const { topics } = await reads('cordis.fundedByTopic', { largest, topics: [topic] });
  const [only, ...others] = topics;
  if (!only || others.length > 0) throw new Error('One topic has to give one answer.');
  return only;
}

it('gives the sum of whole grants and the projects behind it', async () => {
  expect(await funding('HORIZON-INV-2021-01-01')).toEqual({
    topic: 'HORIZON-INV-2021-01-01',
    projects: 1,
    funding: { kind: 'grant', grant_cents: 500_000_050, in_scope: 1, published: 1 },
    largest: [
      {
        id: '101000001',
        acronym: 'SEACELL',
        title: 'Solid batteries for ships',
        grant_cents: 500_000_050,
        coordinator: 'EXAMPLE UNIVERSITY',
        country: 'BE',
      },
    ],
  });
});

it.each(['horizon-inv-2021-01-01', ' “HORIZON–INV–2021–01–01” '])(
  'finds a topic typed as %j, and names it as asked',
  async (topic) => {
    expect(await funding(topic, 0)).toEqual({
      topic,
      projects: 1,
      funding: { kind: 'grant', grant_cents: 500_000_050, in_scope: 1, published: 1 },
      largest: [],
    });
  },
);

it('counts a project under each of its topics, not only the first', async () => {
  const ids = async (topic: string) => (await funding(topic)).largest.map(({ id }) => id);
  expect(await ids('ENERGY.2')).toEqual(['700001']);
  expect(await ids('ENERGY.1')).toEqual(['700001']);
});

it('has no sum when no project publishes its grant', async () => {
  const { funding: sums, projects } = await funding('1.1');
  expect(projects).toBe(2);
  expect(sums).toEqual({ kind: 'grant', grant_cents: null, in_scope: 2, published: 0 });
});

it.each([
  ['nobody was funded under', 'HORIZON-INV-2026-01-01'],
  ['only starts the code of one', 'HORIZON-INV-2021-01'],
  ['is the code of a call', 'H2020-INV-2019'],
  ['is no text', ''],
])('gives nothing for a topic that %s', async (_, topic) => {
  expect(await funding(topic)).toEqual({
    topic,
    projects: 0,
    funding: { kind: 'grant', grant_cents: null, in_scope: 0, published: 0 },
    largest: [],
  });
});

it('answers every topic in the order asked', async () => {
  const asked = ['ENERGY.1', 'NOTHING', 'SUSTDEV-1', 'ENERGY.1'];
  const { topics } = await read('cordis.fundedByTopic', { largest: 1, topics: asked });
  expect(topics.map(({ topic, projects }) => [topic, projects])).toEqual([
    ['ENERGY.1', 1],
    ['NOTHING', 0],
    ['SUSTDEV-1', 1],
    ['ENERGY.1', 1],
  ]);
});

it('lists the largest grants first and those without one last, while all of them are counted', async () => {
  const project = (
    id: string,
    ecMaxContribution: string,
    changes: Partial<SourceProject> = {},
  ) => ({
    id,
    ecMaxContribution,
    topics: [['INV-1', 'Invented cells']] as const,
    ...changes,
  });
  const reads = await cordisOf({
    projects: {
      HORIZON: [
        project('101000001', ''),
        project('101000002', '100'),
        project('101000003', '1000.50', {
          participants: [{ name: 'EXAMPLE UNIVERSITY', role: 'participant' }],
        }),
        project('101000004', '100'),
        project('101000005', '9', { topics: [['INV-10', 'Other cells']] }),
      ],
      H2020: [project('800001', '100')],
    },
  });
  const all = await funding('INV-1', 10, reads);
  expect(all.largest.map(({ id, grant_cents }) => [id, grant_cents])).toEqual([
    ['101000003', 100_050],
    ['800001', 10_000],
    ['101000002', 10_000],
    ['101000004', 10_000],
    ['101000001', null],
  ]);
  expect(all.largest[0]).toMatchObject({ coordinator: null, country: null });
  const three = await funding('INV-1', 3, reads);
  expect(three.largest).toEqual(all.largest.slice(0, 3));
  expect(three).toMatchObject({
    projects: 5,
    funding: { grant_cents: 130_050, in_scope: 5, published: 4 },
  });
});
