/**
 * @fileoverview Stands in for the files of topics on the EU Funding & Tenders Portal.
 * @module tests/helpers/fake-portal
 */

import type { FetchMockRoute } from '@cyanheads/mcp-ts-core/testing';
import { htmlPage } from './upstream.js';

const TOPICS = 'https://ec.europa.eu/info/funding-tenders/opportunities/data/topicDetails/';

/** What the portal has for one topic. */
export interface PortalTopic {
  /** Validators that a `HEAD` request gives. The answers with content carry none. */
  etag?: string;
  /** The JSON of the topic's file, or null for a topic that the portal answers with 404. */
  file: object | null;
  lastModified?: string;
}

/** Address of a topic's file. Its name is the topic code in lower case. */
export function topicAddress(topic: string): string {
  return `${TOPICS}${topic.toLowerCase()}.json`;
}

/** The answer that the portal gives for one topic. An unknown one gets a page of HTML. */
export function answerTopic({ etag, file, lastModified }: PortalTopic, method: string): Response {
  if (!file) return htmlPage(404, 'Page not found');
  if (method !== 'HEAD') return Response.json(file);
  return new Response(null, {
    headers: {
      'content-type': 'application/json',
      ...(etag !== undefined && { etag }),
      ...(lastModified !== undefined && { 'last-modified': lastModified }),
    },
  });
}

/**
 * Routes for `installRoutes()` that answer for these topics, by their code. The object is read at
 * every request, so a test can change it. A topic that it does not hold gets no answer, which fails
 * the test.
 */
export function portalRoutes(topics: Readonly<Record<string, PortalTopic>>): FetchMockRoute {
  const find = (url: string) =>
    Object.entries(topics).find(([topic]) => topicAddress(topic) === url)?.[1];
  return {
    match: ({ url }) => find(url) !== undefined,
    respond: ({ method, url }) => answerTopic(find(url) ?? { file: null }, method),
  };
}
