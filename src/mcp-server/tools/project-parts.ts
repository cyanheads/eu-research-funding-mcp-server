/**
 * @fileoverview Reads what `euresearch_get_projects` adds to a project on request: its deliverables,
 * its report, CORDIS articles and results, and OpenAIRE outputs. Each part has its own status, so one that is
 * missing says why and costs no other.
 * @module mcp-server/tools/project-parts
 */

import type {
  Deliverable,
  LiveProject,
  ProjectArticle,
  ProjectReport,
} from '@/services/cordis/types.js';
import { documentsDataset } from '@/services/mirror/programmes.js';
import type { CallScope, DatasetId, DocKind, LoadedDataset } from '@/services/mirror/types.js';
import {
  OPENAIRE_PROGRAMMES,
  type OpenAireProgramme,
  PROJECT_DELIVERABLE_TYPE,
  type ProductPage,
  type ProductQuery,
} from '@/services/openaire/types.js';
import { getServices } from '@/services/services.js';
import { mirrorAsOf } from './notices.js';
import { readOptional } from './optional-read.js';
import type { FoundProject } from './project-lookup.js';

/** Longest a read of the local copy may take. */
const COPY_LIMIT_MS = 10_000;

/** Longest a live source may take. */
const LIVE_LIMIT_MS = 25_000;

/** Longest to wait for the titles of deliverables that the local copy has without them. */
const TITLES_LIMIT_MS = 10_000;

/** Longest to wait for an optional deliverable count from OpenAIRE. */
const DELIVERABLE_COUNT_LIMIT_MS = 10_000;

/**
 * Outputs to pick them from, since OpenAIRE sorts by counts that can be far from the ones it returns.
 */
const CITED_POOL = 10;

export const PROJECT_PARTS = [
  'deliverables',
  'report',
  'articles',
  'cordis_results',
  'outputs',
  'links',
] as const;
export type ProjectPart = (typeof PROJECT_PARTS)[number];

/** What can be said of a part. Only `ok` comes with content. */
export const PART_STATUSES = [
  'ok',
  'none_published',
  'loading',
  'not_covered',
  'unavailable',
] as const;
export type PartStatus = (typeof PART_STATUSES)[number];

/** OpenAIRE outputs of one project, with deliverable count status. */
export interface ProjectOutputsPart {
  /** True when the primary page did not hold every output and a follow-up count is needed. */
  needsDeliverableCount: boolean;
  page: ProductPage | null;
  /** Deliverables among publications, or null when not covered, unavailable, or unread. */
  project_deliverables: number | null;
  status: PartStatus;
}

/** The parts of one project. Those not asked for are left out. */
export interface ProjectParts {
  articles?: { isLive: boolean; items: ProjectArticle[]; status: PartStatus };
  /** Availability from the same snapshots as the documents and notices. */
  available: FoundProject['project']['available'];
  conflicts: string[];
  /** Datasets of the local copy whose content, or lack of it, is in the parts. */
  datasets: LoadedDataset[];
  deliverables?: { isLive: boolean; items: Deliverable[]; status: PartStatus };
  hasLiveRecord: boolean;
  outputs?: ProjectOutputsPart;
  report?: { content: ProjectReport | null; isLive: boolean; status: PartStatus };
  /** Only when requested and covered. Null when CORDIS could not supply a readable record. */
  results?: LiveProject['results'];
}

// --- Documents & CORDIS articles ---

/** What the local copy holds of a project's documents. */
interface HeldDocuments {
  content: { deliverables: Deliverable[]; report: ProjectReport | null };
  loaded: LoadedDataset[];
}

/** Why a dataset cannot be read, or null for one that was read. */
type StatusOf = (dataset: DatasetId) => 'loading' | 'unavailable' | null;

/** Reads the documents that are loaded, and queues nothing. Null when the copy cannot be read. */
async function readHeldDocuments(
  { project }: FoundProject,
  kinds: readonly DocKind[],
  wanted: readonly DatasetId[],
  call: CallScope,
): Promise<HeldDocuments | null> {
  const { mirror, reader } = getServices();
  const none = { deliverables: [], report: null };
  if (wanted.length === 0) return { content: none, loaded: [] };
  return await readOptional('documents of a project', COPY_LIMIT_MS, call, async (signal) => {
    const loaded = await mirror.loaded(signal);
    if (!loaded.some(({ dataset }) => wanted.includes(dataset)))
      return { content: none, loaded: [] };
    const args = { kinds: [...kinds], project_ids: [project.id] };
    const { documents, datasets } = await reader.read('cordis.documents', args, signal);
    return {
      content: documents[0] ?? none,
      loaded: datasets.filter(({ dataset }) => wanted.includes(dataset)),
    };
  });
}

/**
 * Queues the datasets that are missing, has those that are loaded checked for a newer version, and
 * says why each missing one cannot be read. Waits for no build.
 */
async function requestDatasets(
  datasets: readonly DatasetId[],
  { loaded }: HeldDocuments,
  call: CallScope,
): Promise<StatusOf> {
  const { mirror } = getServices();
  if (datasets.length === 0) return () => null;
  const isLoaded = (id: DatasetId) => loaded.some(({ dataset }) => dataset === id);
  const status = await readOptional('the state of the documents', COPY_LIMIT_MS, call, (signal) =>
    mirror
      .ensure({ also: datasets }, { ...call, signal })
      .then(() => (datasets.every(isLoaded) ? null : mirror.status(signal))),
  );
  return (id) => {
    if (isLoaded(id)) return null;
    const build = status?.datasets.find(({ dataset }) => dataset === id)?.build;
    return !status || build?.state === 'failed' ? 'unavailable' : 'loading';
  };
}

function statusOfItems(items: readonly unknown[]): PartStatus {
  return items.length > 0 ? 'ok' : 'none_published';
}

/** The live record of a project from the local copy, or null when CORDIS does not give it in time. */
async function readRecord(
  { project }: FoundProject,
  limitMs: number,
  call: CallScope,
): Promise<LiveProject | null> {
  return await readOptional('the live record of a project', limitMs, call, (signal) =>
    getServices().cordis.getProject(project.id, { ...call, signal }),
  );
}

/** One project's live report from CORDIS, or null when CORDIS does not give it in time. */
async function readLiveReport(
  reportId: string,
  projectId: string,
  call: CallScope,
): Promise<ProjectReport | null> {
  return await readOptional('the live report of a project', LIVE_LIMIT_MS, call, (signal) =>
    getServices().cordis.getReport(reportId, projectId, { ...call, signal }),
  );
}

function reportOf(
  dataset: DatasetId | null,
  { content: { report } }: HeldDocuments,
  record: LiveProject | null,
  liveReport: ProjectReport | null,
  statusOf: StatusOf,
): NonNullable<ProjectParts['report']> {
  if (!dataset) return { status: 'not_covered', content: null, isLive: false };
  if (report) return { status: 'ok', content: report, isLive: false };
  if (liveReport) return { status: 'ok', content: liveReport, isLive: true };
  if (record && !record.project.available.report) {
    return { status: 'none_published', content: null, isLive: true };
  }
  // A record that lists a report the loaded copy lacks is newer than the copy.
  const status = statusOf(dataset) ?? (record ? 'unavailable' : 'none_published');
  return { status, content: null, isLive: false };
}

function deliverablesOf(
  dataset: DatasetId | null,
  { content }: HeldDocuments,
  record: LiveProject | null,
  statusOf: StatusOf,
): NonNullable<ProjectParts['deliverables']> {
  if (!dataset) return { status: 'not_covered', items: [], isLive: false };
  const live = record && (record.deliverables.length > 0 || content.deliverables.length === 0);
  const items = live ? record.deliverables : content.deliverables;
  const missing = record ? null : statusOf(dataset);
  return { status: missing ?? statusOfItems(items), items, isLive: Boolean(live) };
}

function articlesOf(record: LiveProject | null): NonNullable<ProjectParts['articles']> {
  if (!record) return { status: 'unavailable', items: [], isLive: false };
  return { status: statusOfItems(record.articles), items: record.articles, isLive: true };
}

/**
 * Reads the CORDIS-backed parts of a project, sharing at most one
 * live `getProject` fetch across them. When the local copy lacks a report (unloaded or stale beside
 * a live record), reads that single report live so no bulk report bundle is queued unless the live
 * read fails.
 */
async function readDocuments(
  found: FoundProject,
  kinds: readonly DocKind[],
  include: ReadonlySet<ProjectPart>,
  call: CallScope,
): Promise<ProjectParts> {
  const { programme } = found.project;
  const wantResults =
    include.has('cordis_results') &&
    (programme === 'FP7' || programme === 'H2020' || programme === 'HORIZON');
  const datasetOf = (kind: DocKind) =>
    kinds.includes(kind) ? documentsDataset(kind, programme) : null;
  const deliverables = datasetOf('deliverable');
  const report = datasetOf('report');
  const wanted = [deliverables, report].filter((dataset) => dataset !== null);

  const read = await readHeldDocuments(found, kinds, wanted, call);
  const held: HeldDocuments = read ?? { content: { deliverables: [], report: null }, loaded: [] };
  const isLoaded = (id: DatasetId) => held.loaded.some(({ dataset }) => dataset === id);
  let record = found.live;
  const needsLiveRecord =
    include.has('articles') ||
    wantResults ||
    (deliverables !== null && !isLoaded(deliverables)) ||
    (report !== null && !isLoaded(report));
  if (needsLiveRecord) {
    record ??= await readRecord(found, Math.max(0, call.deadlineAt - Date.now()), call);
  } else if (held.content.deliverables.length > 0) {
    record ??= await readRecord(found, TITLES_LIMIT_MS, call);
  }

  const reportId = report !== null && !held.content.report ? (record?.reportId ?? null) : null;
  const liveReport = reportId ? await readLiveReport(reportId, found.project.id, call) : null;

  const isReportAnsweredLive =
    liveReport !== null || (record !== null && !record.project.available.report);
  const isAnswered = (id: DatasetId) =>
    record !== null && (id === deliverables || (id === report && isReportAnsweredLive));
  const needed = wanted.filter((id) => isLoaded(id) || !isAnswered(id));
  const statusOf: StatusOf = read ? await requestDatasets(needed, held, call) : () => 'unavailable';

  const parts: ProjectParts = {
    available: { ...found.project.available },
    conflicts: [],
    datasets: [],
    hasLiveRecord: record !== null,
  };
  if (kinds.includes('deliverable')) {
    parts.deliverables = deliverablesOf(deliverables, held, record, statusOf);
  }
  if (kinds.includes('report')) {
    parts.report = reportOf(report, held, record, liveReport, statusOf);
  }
  if (wantResults) parts.results = record?.results ?? null;
  if (include.has('articles')) {
    parts.articles = articlesOf(record);
  }
  const isFromCopy = (id: DatasetId) =>
    record === null ||
    (id === report && Boolean(parts.report?.content) && parts.report?.isLive === false) ||
    (id === deliverables && parts.deliverables?.isLive === false);
  parts.datasets = held.loaded.filter(({ dataset }) => isFromCopy(dataset));
  // A refresh between the project lookup and the document read can change both presence and date.
  if (report && isLoaded(report)) parts.available.report = held.content.report !== null;
  if (deliverables && isLoaded(deliverables))
    parts.available.deliverables = held.content.deliverables.length > 0;
  if (record) {
    for (const kind of ['report', 'deliverable'] as const) {
      const field = kind === 'report' ? 'report' : 'deliverables';
      const copied = parts.available[field];
      const listed = record.project.available[field];
      if (!copied && listed !== null) parts.available[field] = listed;
      // A grant missing from the project copy cannot establish a local absence.
      if (found.live && !copied) continue;
      if (copied === null || listed === null || copied === listed) continue;
      const id = documentsDataset(kind, programme);
      const copy =
        held.loaded.find(({ dataset }) => dataset === id) ??
        found.documentDatasets.find(({ dataset }) => dataset === id);
      if (!copy) continue;
      if (!parts.datasets.some(({ dataset }) => dataset === id)) parts.datasets.push(copy);
      const source = copied ? 'only the local copy' : 'only the live CORDIS record';
      parts.conflicts.push(
        `For ${found.project.id}, ${source} lists the ${field} (local copy dated ${mirrorAsOf([copy])[copy.dataset]}).`,
      );
    }
  }
  return parts;
}

// --- Outputs ---

function projectOutputsQuery(
  projectId: string,
  programme: OpenAireProgramme,
  overrides: Pick<ProductQuery, 'limit' | 'project_deliverables'>,
): ProductQuery {
  return {
    author_orcid: null,
    citation_class: null,
    cursor: null,
    open_access: null,
    organization: null,
    peer_reviewed: null,
    programmes: [programme],
    project_ids: [projectId],
    published_from: null,
    published_to: null,
    query: null,
    resource_type: null,
    sdg: null,
    sort: 'citations',
    type: null,
    ...overrides,
  };
}

async function readOutputs(
  { project }: FoundProject,
  call: CallScope,
): Promise<ProjectOutputsPart> {
  const programme = OPENAIRE_PROGRAMMES.find((code) => code === project.programme);
  if (!programme) {
    return {
      status: 'not_covered',
      page: null,
      project_deliverables: null,
      needsDeliverableCount: false,
    };
  }
  const page = await readOptional('the outputs of a project', LIVE_LIMIT_MS, call, (signal) =>
    getServices().openaire.searchProducts(
      projectOutputsQuery(project.id, programme, { limit: CITED_POOL, project_deliverables: null }),
      { ...call, signal },
    ),
  );
  if (!page) {
    return {
      status: 'unavailable',
      page: null,
      project_deliverables: null,
      needsDeliverableCount: false,
    };
  }
  let project_deliverables: number | null;
  let needsDeliverableCount = false;
  if (page.total === 0 || page.counts_by_type.publication === 0) {
    project_deliverables = 0;
  } else if (page.total === page.products.length && page.unreadable === 0) {
    project_deliverables = page.products.filter(({ resource_types }) =>
      resource_types.includes(PROJECT_DELIVERABLE_TYPE),
    ).length;
  } else {
    project_deliverables = null;
    needsDeliverableCount = true;
  }
  const byCitations = page.products.toSorted(
    (a, b) => (b.citation_count ?? -1) - (a.citation_count ?? -1),
  );
  return {
    // Records of a kind that this server does not list still count.
    status: page.total > 0 ? 'ok' : 'none_published',
    page: { ...page, products: byCitations },
    project_deliverables,
    needsDeliverableCount,
  };
}

/**
 * Fills `outputs.project_deliverables` for projects whose primary outputs page did not already
 * hold every output. Run after all primary `readProjectParts` calls in a batch have settled so
 * optional deliverable counts never queue ahead of required primary outputs reads.
 *
 * Rejects only when the call is cancelled.
 */
export async function readDeliverableCounts(
  targets: readonly { outputs: ProjectOutputsPart; project: FoundProject['project'] }[],
  call: CallScope,
): Promise<void> {
  await Promise.all(
    targets.map(async ({ outputs, project }) => {
      if (!outputs.needsDeliverableCount) return;
      const programme = OPENAIRE_PROGRAMMES.find((code) => code === project.programme);
      if (!programme) return;
      const countPage = await readOptional(
        'the deliverable count of a project',
        DELIVERABLE_COUNT_LIMIT_MS,
        call,
        (signal) =>
          getServices().openaire.searchProducts(
            projectOutputsQuery(project.id, programme, { limit: 1, project_deliverables: true }),
            { ...call, signal },
            { isOptional: true },
          ),
      );
      outputs.needsDeliverableCount = false;
      outputs.project_deliverables = countPage?.total ?? null;
    }),
  );
}

/** Reads the parts asked for. Rejects only when the call is cancelled. */
export async function readProjectParts(
  found: FoundProject,
  include: ReadonlySet<ProjectPart>,
  call: CallScope,
): Promise<ProjectParts> {
  const kinds: DocKind[] = [
    ...(include.has('deliverables') ? (['deliverable'] as const) : []),
    ...(include.has('report') ? (['report'] as const) : []),
  ];
  const [documents, outputs] = await Promise.all([
    readDocuments(found, kinds, include, call),
    include.has('outputs') ? readOutputs(found, call) : undefined,
  ]);
  return { ...documents, ...(outputs && { outputs }) };
}
