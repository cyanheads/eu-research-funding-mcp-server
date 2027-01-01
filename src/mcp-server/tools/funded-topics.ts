/**
 * @fileoverview Counts the CORDIS projects under call topics, for tools about calls. They answer
 * without CORDIS too, so nothing here waits for it to load.
 * @module mcp-server/tools/funded-topics
 */

import type { TopicFunding } from '@/services/cordis/types.js';
import { projectProgrammes } from '@/services/mirror/programmes.js';
import type { CallScope, DatasetId, LoadedDataset } from '@/services/mirror/types.js';
import { getServices } from '@/services/services.js';
import { type CallSource, isLeftOpen } from './call-output.js';
import { listInWords } from './notices.js';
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

/** Only a known programme outside CORDIS uses the portal, even while a local dataset is loading. */
export function usesPortalFunding(programme: string | null): boolean {
  return programme !== null && !DATASET_OF.has(programme);
}

interface FundedTopics {
  /** Datasets that were counted. Empty when none was. */
  datasets: LoadedDataset[];
  /**
   * Says that counts are missing although CORDIS is likely to have some: every one when the read
   * failed, or those of a call that is over and whose programme is not loaded. A call that still
   * takes proposals has hardly any projects, which is no reason to load a programme. Null otherwise.
   */
  notice: string | null;
  /** By topic code. A topic whose programme is not loaded, or not in CORDIS, has no entry. */
  topics: ReadonlyMap<string, TopicFunding>;
}

/** Reads what the projects under each topic received, with the `largest` ones of each. */
export async function readFundedTopics(
  calls: readonly CallSource[],
  largest: number,
  call: CallScope,
): Promise<FundedTopics> {
  const covered = calls.flatMap((source) => {
    const dataset = DATASET_OF.get(source.programme);
    const isOver = source.status === 'closed' || isLeftOpen(source);
    return dataset === undefined ? [] : [{ dataset, isOver, topic: source.topic }];
  });
  if (covered.length === 0) return { datasets: [], notice: null, topics: new Map() };

  const { mirror, reader } = getServices();
  const found = await readOptional('funded projects', READ_LIMIT_MS, call, async (signal) => {
    const loaded = new Map((await mirror.loaded(signal)).map((entry) => [entry.dataset, entry]));
    const topics = covered.filter(({ dataset }) => loaded.has(dataset)).map(({ topic }) => topic);
    const datasets = [...new Set(covered.map(({ dataset }) => dataset))];
    const missing = datasets.filter(
      (id) => !loaded.has(id) && covered.some(({ dataset, isOver }) => isOver && dataset === id),
    );
    if (topics.length === 0) return { datasets: [], missing, topics: [] };
    const answer = await reader.read('cordis.fundedByTopic', { largest, topics }, signal);
    return {
      datasets: datasets.flatMap((id) => loaded.get(id) ?? []),
      missing,
      topics: answer.topics,
    };
  });
  return {
    datasets: found?.datasets ?? [],
    notice: found
      ? notLoadedNotice(found.missing)
      : 'The projects funded under these topics could not be counted this time.',
    topics: new Map(found?.topics.map((funding) => [funding.topic, funding])),
  };
}

/** Says which counts are missing for want of a local copy, and which call loads it. */
function notLoadedNotice(missing: readonly DatasetId[]): string | null {
  if (missing.length === 0) return null;
  const programmes = listInWords(projectProgrammes(missing));
  const [them, it] = missing.length === 1 ? ['that programme', 'it'] : ['those programmes', 'them'];
  return `The projects funded under topics of ${programmes} are not counted, since the local copy does not have ${them} yet. euresearch_search_projects with topic set to the code and programmes set to ${programmes} loads ${it} and lists them.`;
}
