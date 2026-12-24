/**
 * @fileoverview Counts the CORDIS projects under call topics, for tools about calls. They answer
 * without CORDIS too, so nothing here waits for it to load.
 * @module mcp-server/tools/funded-topics
 */

import type { TopicFunding } from '@/services/cordis/types.js';
import type { CallScope, DatasetId, LoadedDataset } from '@/services/mirror/types.js';
import { getServices } from '@/services/services.js';
import { readOptional } from './optional-read.js';

/** Longest the counts may take. They take milliseconds unless every reader is busy. */
const READ_LIMIT_MS = 1_000;

/**
 * Where CORDIS files the projects of a portal programme. It files Euratom's under Horizon Europe,
 * and covers no other programme of the portal.
 */
const DATASET_OF: ReadonlyMap<string | null, DatasetId> = new Map([
  ['HORIZON', 'projects:HORIZON'],
  ['EURATOM', 'projects:HORIZON'],
  ['H2020', 'projects:H2020'],
]);

export interface FundedTopics {
  /** Datasets that were counted. Empty when none was. */
  datasets: LoadedDataset[];
  /** Says that counts are missing although CORDIS may have them. Null otherwise. */
  notice: string | null;
  /** By topic code. A topic whose programme is not loaded, or not in CORDIS, has no entry. */
  topics: ReadonlyMap<string, TopicFunding>;
}

/** Reads what the projects under each topic received, with the `largest` ones of each. */
export async function readFundedTopics(
  calls: readonly { programme: string | null; topic: string }[],
  largest: number,
  call: CallScope,
): Promise<FundedTopics> {
  const covered = calls.flatMap(({ programme, topic }) => {
    const dataset = DATASET_OF.get(programme);
    return dataset === undefined ? [] : [{ dataset, topic }];
  });
  if (covered.length === 0) return { datasets: [], notice: null, topics: new Map() };

  const { mirror, reader } = getServices();
  const found = await readOptional('funded projects', READ_LIMIT_MS, call, async (signal) => {
    const loaded = new Map((await mirror.loaded(signal)).map((entry) => [entry.dataset, entry]));
    const topics = covered.filter(({ dataset }) => loaded.has(dataset)).map(({ topic }) => topic);
    const datasets = new Set(covered.map(({ dataset }) => dataset));
    if (topics.length === 0) return { datasets: [], topics: [] };
    const answer = await reader.read('cordis.fundedByTopic', { largest, topics }, signal);
    return { datasets: [...datasets].flatMap((id) => loaded.get(id) ?? []), topics: answer.topics };
  });
  return {
    datasets: found?.datasets ?? [],
    notice: found ? null : 'The projects funded under these topics could not be counted this time.',
    topics: new Map(found?.topics.map((funding) => [funding.topic, funding])),
  };
}
