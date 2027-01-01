/**
 * @fileoverview Rows of the topic `coverage` in `euresearch_list_reference`: the state of each
 * dataset of the local copy, its size on disk, and what each programme publishes.
 * @module mcp-server/tools/coverage-rows
 */

import {
  DATASETS,
  type Dataset,
  PROGRAMMES,
  PUBLISHED_VALUES,
  type PublishedValue,
  type PublishedValueKey,
  programmesWithout,
} from '@/services/mirror/programmes.js';
import {
  type BuildState,
  type DatasetId,
  type DatasetStatus,
  type MirrorStatus,
  PROGRAMME_CODES,
  type ProgrammeCode,
} from '@/services/mirror/types.js';
import type { ReferenceEntry } from '@/services/reference/types.js';
import { listInWords } from './notices.js';

/** Whether a dataset can be used, and if not, what it waits for. */
export const DATASET_STATES = [
  'loaded',
  'building',
  'queued',
  'failed',
  'not_loaded',
  'unavailable',
] as const;
export type DatasetState = (typeof DATASET_STATES)[number];

interface CoverageRow extends ReferenceEntry {
  /** Null for a row that is no dataset. */
  status: DatasetState | null;
}

/** Codes of rows about what is published start with this, since some are also names of inputs. */
const PUBLISHED = 'published';

const VALUES = Object.entries(PUBLISHED_VALUES) as [PublishedValueKey, PublishedValue][];

/** `2026-12-24 10:00 UTC` */
function minute(time: string): string {
  return `${new Date(time).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

function row(code: string, label: string, meaning: string): CoverageRow {
  return { code, count: null, label, meaning, parent: null, status: null };
}

// --- Datasets ---

function labelOf({ kind, programme }: Dataset): string {
  const name = programme === null ? '' : PROGRAMMES[programme].name;
  switch (kind) {
    case 'calls':
      return 'List of EU calls for proposals';
    case 'project_calls':
      return 'Calls for third parties run by EU-funded projects';
    case 'call_details':
      return 'Texts, conditions, and budgets of open and upcoming calls';
    case 'projects':
      return `Projects, participants, and money of ${name}`;
    case 'deliverables':
      return `Deliverables of ${name}`;
    case 'reports':
      return `Project reports of ${name}`;
  }
}

function stateOf({ build, loaded }: DatasetStatus, isAvailable: boolean): DatasetState {
  if (!isAvailable) return 'unavailable';
  if (loaded) return 'loaded';
  if (!build) return 'not_loaded';
  return build.state === 'running' ? 'building' : build.state;
}

/** What a build is doing. With a copy in use, the build is a refresh of it. */
function describeBuild(build: BuildState, isRefresh: boolean): string {
  switch (build.state) {
    case 'queued':
      return isRefresh ? 'A check for a newer source is due.' : 'Waits for its turn to load.';
    case 'running':
      return `${isRefresh ? 'A refresh' : 'Loading'} is at step ${build.step}.`;
    case 'failed':
      return `The last ${isRefresh ? 'refresh' : 'attempt'} failed at step ${build.step} (${build.code}): ${build.message} Next attempt ${minute(build.next_attempt_at)}.${isRefresh ? ' The older copy stays in use.' : ''}`;
  }
}

/** Names the values that all or most records of a programme lack. Each has a row that explains it. */
function missingValues(programme: ProgrammeCode): string {
  const missing = VALUES.filter(([key]) => programmesWithout(key, [programme]).length > 0);
  if (missing.length === 0) return '';
  const names = missing.map(([key]) => key).join(', ');
  return `All or most ${programme} records lack: ${names}. Set filter to ${PUBLISHED} for what each is.`;
}

function datasetRow(dataset: Dataset, status: DatasetStatus, isAvailable: boolean): CoverageRow {
  const { build, loaded } = status;
  const source = loaded?.source_last_modified;
  const sentences = [
    source ? `Source file of ${minute(source)}.` : '',
    loaded ? `Loaded ${minute(loaded.loaded_at)}.` : '',
    build ? describeBuild(build, loaded !== null) : '',
    isAvailable && !loaded && !build ? 'Loads when a call first needs it.' : '',
    dataset.kind === 'projects' && dataset.programme ? missingValues(dataset.programme) : '',
  ];
  return {
    code: dataset.id,
    label: labelOf(dataset),
    meaning: sentences.filter(Boolean).join(' ') || null,
    parent: null,
    count: loaded?.rows ?? null,
    status: stateOf(status, isAvailable),
  };
}

// --- What programmes publish ---

function publishedRow([key, value]: [PublishedValueKey, PublishedValue]): CoverageRow {
  const without = new Set(programmesWithout(key, PROGRAMME_CODES));
  const programmes = PROGRAMME_CODES.filter((programme) => !without.has(programme));
  const inputs =
    value.inputs.length > 0
      ? `Filters and groupings that need it: ${value.inputs.join(', ')}.`
      : null;
  return row(
    `${PUBLISHED}:${key}`,
    value.label,
    [`Published by ${listInWords(programmes)}.`, value.note, inputs].filter(Boolean).join(' '),
  );
}

function outputsRow(): CoverageRow {
  const programmes = PROGRAMME_CODES.filter((code) => PROGRAMMES[code].openAireStream !== null);
  return row(
    `${PUBLISHED}:outputs`,
    'Publications, datasets, and software of projects',
    `Read live from OpenAIRE, which covers ${listInWords(programmes)}.`,
  );
}

/** Every row, datasets first in the order they load. */
export function coverageRows({ datasets, disk_bytes, unavailable }: MirrorStatus): CoverageRow[] {
  const statuses = new Map(datasets.map((status) => [status.dataset, status]));
  const size =
    disk_bytes === null ? 'It cannot be read.' : `${(disk_bytes / 1e9).toFixed(2)} GB on disk.`;
  return [
    ...DATASETS.flatMap((dataset) => {
      const status = statuses.get(dataset.id);
      return status ? [datasetRow(dataset, status, unavailable === null)] : [];
    }),
    row('disk_size', 'Size of the local copy', size),
    ...VALUES.map(publishedRow),
    outputsRow(),
  ];
}

/** What needs attention: no usable copy at all, datasets that failed, and those still to come. Empty when nothing does. */
export function coverageNotice({ datasets, unavailable }: MirrorStatus): string[] {
  if (unavailable !== null) {
    return [
      unavailable,
      'Calls and projects can still be read by code with euresearch_get_calls and euresearch_get_projects, and outputs with euresearch_search_outputs.',
    ];
  }
  const withState = (state: BuildState['state'], isLoaded: boolean): DatasetId[] =>
    datasets
      .filter(({ build, loaded }) => build?.state === state && (loaded !== null) === isLoaded)
      .map(({ dataset }) => dataset);
  const say = (names: readonly DatasetId[], before: string) =>
    names.length === 0 ? [] : [`${before} ${listInWords(names)}.`];
  const loaded = datasets.filter((status) => status.loaded !== null).length;
  return [
    ...(loaded < datasets.length ? [`Loaded: ${loaded} of ${datasets.length} datasets.`] : []),
    ...say(
      withState('failed', false),
      'Failed, with no older copy to use (the row of each gives the cause and the next attempt):',
    ),
    ...say(withState('running', false), 'Loading now:'),
    ...say(withState('queued', false), 'Waiting to load:'),
    ...say(withState('failed', true), 'The last refresh failed, with an older copy in use:'),
  ];
}
