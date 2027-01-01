/**
 * @fileoverview Topic-specific portal search results. A null result means the rows cannot support
 * a complete answer. Optional fields within a usable row stay null when missing.
 * @module services/calls/portal-topic-data
 */

import { z } from '@cyanheads/mcp-ts-core';
import type { TopicFunding } from '@/services/cordis/types.js';
import { PORTAL_SCREEN } from '@/services/mirror/programmes.js';
import { parseEuroCents } from '@/services/text/normalize.js';
import { htmlToMarkdown } from './html-to-markdown.js';
import { portalDate } from './portal-fields.js';
import type { PortalHit } from './portal-search.js';

/** A scalar field with conflicting values is unknown. Topic lists use membership instead. */
function single(values: readonly string[] | undefined): string | undefined {
  return values?.length === 1 ? values[0] : undefined;
}

const Participant = z.object({
  role: z.literal('coordinator'),
  legalName: z.string().nullish(),
  postalAddress: z
    .object({
      countryCode: z.object({ abbreviation: z.string().nullish() }).nullish(),
    })
    .nullish(),
});

/** Read only the coordinator's public name and country from the nested JSON. */
function coordinatorOf(text: string | undefined) {
  if (!text) return null;
  let rows: unknown;
  try {
    rows = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  if (!Array.isArray(rows)) return null;
  for (const row of rows) {
    const participant = Participant.safeParse(row);
    if (participant.success) return participant.data;
  }
  return null;
}

/** Aggregate for one portal topic, with links for projects outside CORDIS. */
export interface PortalFunding extends TopicFunding {
  largest: (TopicFunding['largest'][number] & { portal_url: string })[];
  source: 'portal';
}

/** Whole grants from every page, counted once per project before selecting the largest. */
export function portalProjects(
  topic: string,
  hits: readonly PortalHit[],
  largest: number,
): PortalFunding | null {
  const seen = new Set<string>();
  const projects: PortalFunding['largest'] = [];
  let total = 0;
  let published = 0;
  for (const { metadata: m, url } of hits) {
    const id = single(m.projectId);
    const title = single(m.title);
    if (
      !id ||
      !title?.trim() ||
      seen.has(id) ||
      !m.topicAbbreviation?.includes(topic) ||
      !url.startsWith(`${PORTAL_SCREEN}/opportunities/projects-details/`) ||
      url.split('/').at(-2) !== id
    )
      return null;
    seen.add(id);
    const amount = m.euContributionAmount?.[0]?.trim();
    if ((m.euContributionAmount?.length ?? 0) > 1 || (amount && !/^\d+(?:\.\d+)?$/.test(amount)))
      return null;
    const cents = amount ? parseEuroCents(amount) : null;
    if (cents !== null) {
      total += cents;
      if (!Number.isSafeInteger(total)) return null;
      published++;
    }
    const coordinator = coordinatorOf(single(m.participants));
    projects.push({
      id,
      title,
      acronym: single(m.acronym) || null,
      grant_cents: cents,
      portal_url: url,
      coordinator: coordinator?.legalName || null,
      country: coordinator?.postalAddress?.countryCode?.abbreviation || null,
    });
  }
  projects.sort(
    (a, b) => (b.grant_cents ?? -1) - (a.grant_cents ?? -1) || a.id.localeCompare(b.id),
  );
  return {
    topic,
    source: 'portal',
    projects: hits.length,
    funding: {
      kind: 'grant',
      grant_cents: published ? total : null,
      published,
      in_scope: hits.length,
    },
    largest: projects.slice(0, largest),
  };
}

/** Sort by instant before returning Brussels calendar days. Missing dates sort last. */
export function portalQuestions(topic: string, hits: readonly PortalHit[]) {
  const questions = [];
  for (const { metadata: m, url } of hits) {
    if (!m.keyword?.includes(topic)) continue;
    const question = single(m.question);
    const answer = htmlToMarkdown(single(m.answer) ?? '');
    const status = single(m.status);
    if (
      !question?.trim() ||
      !answer ||
      !(status === '0' || status === '1') ||
      !url.startsWith(`${PORTAL_SCREEN}/support/faq/`)
    )
      return null;
    const time = Number(single(m.publicationDate) ?? '');
    const published = portalDate(time);
    questions.push({
      time: published ? time : -1,
      item: { question, answer, published, archived: status === '1', url },
    });
  }
  return questions.sort((a, b) => b.time - a.time).map(({ item }) => item);
}

/** Organization announcements only. The search URL may point to the announcement ID or NA. */
export function portalPartners(
  topic: string,
  hits: readonly PortalHit[],
  countries: ReadonlyMap<string, string>,
) {
  let excluded = 0;
  const rows = [];
  for (const { metadata: m, reference } of hits) {
    if (!m.topics?.includes(topic) || single(m.type) !== 'ANNOUNCEMENT') return null;
    const owner = single(m.announcementType);
    if (owner === 'PERSON') {
      excluded++;
      continue;
    }
    const pic = single(m.pic);
    const organization = single(m.name);
    const text = single(m.announcementSummary);
    const expertise = single(m.expertise);
    if (
      owner !== 'ORGANISATION' ||
      !pic ||
      !/^\d{9}$/.test(pic) ||
      !organization?.trim() ||
      !text?.trim() ||
      !(expertise === 'Expertise_request' || expertise === 'Expertise_offer')
    )
      return null;
    const kind: 'request' | 'offer' = expertise === 'Expertise_request' ? 'request' : 'offer';
    const date = single(m.requestedDate) ?? '';
    const time = Date.parse(date);
    rows.push({
      reference,
      time: Number.isFinite(time) ? time : -1,
      item: {
        kind,
        organization,
        pic,
        country: countries.get(single(m.country) ?? '') ?? null,
        text,
        published: portalDate(date),
        url: `${PORTAL_SCREEN}/how-to-participate/org-details/${pic}`,
      },
    });
  }
  rows.sort(
    (a, b) =>
      Number(b.item.kind === 'request') - Number(a.item.kind === 'request') ||
      b.time - a.time ||
      a.reference.localeCompare(b.reference),
  );
  return { excluded, announcements: rows.map(({ item }) => item) };
}
