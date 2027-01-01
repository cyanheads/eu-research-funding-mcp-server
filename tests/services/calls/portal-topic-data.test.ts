/**
 * @fileoverview Checks the portal fields used for grants, questions and partner search.
 * @module tests/services/calls/portal-topic-data.test
 */

import { expect, it } from 'vitest';
import {
  portalPartners,
  portalProjects,
  portalQuestions,
} from '@/services/calls/portal-topic-data.js';

const topic = 'Test-2026-A';
const screen = 'https://ec.europa.eu/info/funding-tenders/opportunities/portal/screen';
const project = (id: string, amount: string[]) => ({
  reference: id,
  url: `${screen}/opportunities/projects-details/1/${id}/TEST`,
  metadata: {
    topicAbbreviation: [topic],
    projectId: [id],
    title: ['Study'],
    euContributionAmount: amount,
  },
});

it('adds whole grants in cents and ranks zero above unpublished amounts', () => {
  const grants = portalProjects(
    topic,
    [project('1', []), project('2', ['0']), project('3', ['0.1']), project('4', ['0.2'])],
    3,
  );
  expect(grants?.funding).toEqual({ kind: 'grant', grant_cents: 30, published: 3, in_scope: 4 });
  expect(grants?.largest.map((p) => p.id)).toEqual(['4', '3', '2']);
  expect(grants?.largest[0]).toMatchObject({ acronym: null, coordinator: null, country: null });
});

it('rejects duplicate grants under distinct references, inconsistent topics and invalid amounts', () => {
  const row = project('1', ['1']);
  expect(portalProjects(topic, [row, { ...row, reference: 'other' }], 10)).toBeNull();
  expect(portalProjects('OTHER', [row], 10)).toBeNull();
  expect(portalProjects(topic, [project('1', ['??'])], 10)).toBeNull();
  expect(portalProjects(topic, [project('1', ['999999999999999'])], 10)).toBeNull();
  expect(
    portalProjects(topic, [{ ...row, metadata: { ...row.metadata, projectId: ['1', '2'] } }], 10),
  ).toBeNull();
});

it('keeps the grant when the optional coordinator cannot be read', () => {
  const row = project('1', []);
  for (const participants of ['null', 'invalid', '[{"role":"participant"}]']) {
    expect(
      portalProjects(
        topic,
        [{ ...row, metadata: { ...row.metadata, participants: [participants] } }],
        10,
      )?.largest[0],
    ).toMatchObject({ coordinator: null, country: null });
  }
});

it('excludes general questions, keeps missing dates last and rejects unusable answers', () => {
  const row = {
    reference: '9',
    url: `${screen}/support/faq/9`,
    metadata: {
      keyword: ['other', topic],
      question: ['When?'],
      answer: ['<p>Now</p>'],
      status: ['1'],
    },
  };
  const newer = {
    reference: '10',
    url: `${screen}/support/faq/10`,
    metadata: { ...row.metadata, publicationDate: ['1787653407372'] },
  };
  expect(
    portalQuestions(topic, [row, { ...row, metadata: { ...row.metadata, keyword: [] } }, newer]),
  ).toEqual([
    { question: 'When?', answer: 'Now', archived: true, published: '2026-08-25', url: newer.url },
    { question: 'When?', answer: 'Now', archived: true, published: null, url: row.url },
  ]);
  for (const change of [
    { status: ['unknown'] },
    { answer: ['<p></p>'] },
    { question: [] },
    { answer: ['one', 'two'] },
  ]) {
    expect(
      portalQuestions(topic, [{ ...row, metadata: { ...row.metadata, ...change } }]),
    ).toBeNull();
  }
});

it('orders ties by reference and never guesses a country, kind or owner', () => {
  const row = {
    reference: '2',
    url: '',
    metadata: {
      type: ['ANNOUNCEMENT'],
      topics: [topic],
      announcementType: ['ORGANISATION'],
      expertise: ['Expertise_offer'],
      name: ['Lab'],
      pic: ['123456789'],
      country: ['99'],
      announcementSummary: ['Two'],
    },
  };
  const first = {
    ...row,
    reference: '1',
    metadata: { ...row.metadata, announcementSummary: ['One'] },
  };
  const page = portalPartners(topic, [row, first], new Map());
  expect(page?.announcements.map((a) => a.text)).toEqual(['One', 'Two']);
  expect(page?.announcements[0]).toMatchObject({ country: null, published: null });
  for (const change of [
    { expertise: ['unknown'] },
    { announcementType: [] },
    { announcementType: ['ORGANISATION', 'PERSON'] },
    { pic: [] },
    { topics: ['other'] },
  ]) {
    expect(
      portalPartners(topic, [{ ...row, metadata: { ...row.metadata, ...change } }], new Map()),
    ).toBeNull();
  }
});
