/**
 * @fileoverview Live portal sections of a call. Each search stands on its own, including when
 * the portal gives an incomplete result for another section of the same topic.
 * @module mcp-server/tools/topic-extras
 */

import { McpError } from '@cyanheads/mcp-ts-core/errors';
import { type PortalHit, portalFacets, searchPortal } from '@/services/calls/portal-search.js';
import {
  portalPartners,
  portalProjects,
  portalQuestions,
} from '@/services/calls/portal-topic-data.js';
import { portalTopicUrl } from '@/services/mirror/programmes.js';
import type { CallScope } from '@/services/mirror/types.js';
import type { CallSource } from './call-output.js';
import { nextOffset } from './count-limit.js';
import { usesPortalFunding } from './funded-topics.js';
import { countOf } from './money.js';
import { COVERAGE_THRESHOLD, offsetPastEndNotice } from './notices.js';
import type { TopicSections } from './topic-sections.js';

interface Options {
  largest: number;
  partners: { limit: number; offset: number } | null;
  questions: boolean;
}

type Read<T> = T | 'incomplete' | 'unavailable';

async function lookup<T>(request: Promise<T>, signal: AbortSignal): Promise<Read<T>> {
  try {
    return await request;
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof McpError) || error.data?.reason !== 'portal_search_unavailable')
      throw error;
    return error.data.incomplete === true ? 'incomplete' : 'unavailable';
  }
}

interface Results {
  partners?: Read<PortalHit[]>;
  projects?: Read<PortalHit[]>;
  questions?: Read<PortalHit[]>;
}

function projectGrants(
  topic: string,
  results: Read<PortalHit[]>,
  largest: number,
  notices: string[],
) {
  if (results === 'unavailable') {
    notices.push(`The portal project search was unavailable for ${topic}.`);
    return null;
  }
  if (results.length === 0) {
    notices.push(`The portal returned no matching projects for ${topic}.`);
    return null;
  }
  const grants = results === 'incomplete' ? null : portalProjects(topic, results, largest);
  if (!grants) {
    notices.push(
      `The portal returned incomplete project data for ${topic}, so no grants were counted.`,
    );
    return null;
  }
  const { published, in_scope } = grants.funding;
  if (published < in_scope * COVERAGE_THRESHOLD)
    notices.push(
      `For ${topic}, the portal publishes a grant amount for ${published} of ${in_scope} projects.`,
    );
  return grants;
}

function sectionsFor(
  topic: string,
  results: Results,
  countries: ReadonlyMap<string, string>,
  options: Options,
  notices: string[],
) {
  const sections: TopicSections = {};
  const { questions, partners } = results;
  if (questions) {
    const items = Array.isArray(questions) ? portalQuestions(topic, questions) : null;
    if (!items)
      notices.push(
        `The portal's answers to questions about ${topic} were ${questions === 'unavailable' ? 'unavailable' : 'incomplete'}.`,
      );
    sections.questions = items
      ? { status: items.length ? 'ok' : 'none_published', total: items.length, items }
      : { status: 'unavailable', total: null, items: [] };
  }
  if (partners && options.partners) {
    const result = Array.isArray(partners) ? portalPartners(topic, partners, countries) : null;
    if (!result) {
      notices.push(
        `Partner search results for ${topic} were ${partners === 'unavailable' ? 'unavailable' : 'incomplete'}.`,
      );
      sections.partner_search = { status: 'unavailable', total: null, announcements: [] };
    } else {
      const { offset, limit } = options.partners;
      const total = result.announcements.length;
      const announcements = result.announcements.slice(offset, offset + limit);
      const past = offsetPastEndNotice(offset, total);
      if (past) notices.push(`Partner search for ${topic}: ${past}`);
      if (result.excluded)
        notices.push(
          `Partner search for ${topic} excludes ${countOf(result.excluded, 'individual announcement', 'individual announcements')}. See ${portalTopicUrl(topic)}.`,
        );
      sections.partner_search = {
        status: total ? 'ok' : 'none_published',
        total,
        announcements,
        next_offset: nextOffset(offset, announcements.length, total),
      };
    }
  }
  return sections;
}

/** At most five simultaneous portal requests across all topics and sections, sharing the tool deadline. */
export async function readTopicExtras(
  records: readonly CallSource[],
  options: Options,
  call: CallScope,
) {
  const notices: string[] = [];
  const jobs: (() => Promise<void>)[] = [];
  let countries: ReadonlyMap<string, string> = new Map();
  if (options.partners && records.length)
    jobs.push(async () => {
      const facets = await lookup(portalFacets('partners', call), call.signal);
      const labels = typeof facets === 'string' ? undefined : facets.get('country');
      if (!labels?.size)
        notices.push('The portal could not identify countries for partner search.');
      else countries = labels;
    });
  const rows = new Map<string, Results>();
  for (const { topic, programme } of records) {
    const results: Results = {};
    rows.set(topic, results);
    const queue = (kind: keyof Results) =>
      jobs.push(async () => {
        results[kind] = await lookup(searchPortal({ kind, topic }, call), call.signal);
      });
    if (usesPortalFunding(programme)) queue('projects');
    if (options.questions) queue('questions');
    if (options.partners) queue('partners');
  }
  const pending = jobs.values();
  await Promise.all(
    Array.from({ length: Math.min(5, jobs.length) }, async () => {
      for (const job of pending) await job();
    }),
  );
  call.signal.throwIfAborted();
  const topics = new Map(
    [...rows].map(([topic, results]) => [
      topic,
      {
        funding: results.projects
          ? projectGrants(topic, results.projects, options.largest, notices)
          : null,
        sections: sectionsFor(topic, results, countries, options, notices),
      },
    ]),
  );
  return { notices, topics };
}
