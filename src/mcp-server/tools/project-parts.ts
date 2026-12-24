/**
 * @fileoverview Reads what `euresearch_get_projects` adds to a project on request: its deliverables,
 * its report, and its outputs. Each part has its own status, so one that is missing says why and
 * costs no other.
 * @module mcp-server/tools/project-parts
 */

import type { Deliverable, LiveProject, ProjectReport } from '@/services/cordis/types.js';
import { documentsDataset } from '@/services/mirror/programmes.js';
import type {
  CallScope,
  DatasetId,
  DocKind,
  LoadedDataset,
  ProgrammeCode,
} from '@/services/mirror/types.js';
import { OPENAIRE_PROGRAMMES, type ProductPage } from '@/services/openaire/types.js';
import { getServices } from '@/services/services.js';
import { readOptional } from './optional-read.js';
import type { FoundProject } from './project-lookup.js';

/** Longest a read of the local copy may take. */
const COPY_LIMIT_MS = 10_000;

/** Longest a live source may take. */
const LIVE_LIMIT_MS = 25_000;

/** Longest to wait for the titles of deliverables that the local copy has without them. */
const TITLES_LIMIT_MS = 10_000;

/** Outputs listed for a project, most cited first. */
const MOST_CITED = 5;

/**
 * Outputs to pick them from. OpenAIRE sorts by counts that can be far from the ones it returns, and
 * has put one with 32 citations before one with 871.
 */
const CITED_POOL = 10;

export const PROJECT_PARTS = ['deliverables', 'report', 'outputs', 'links'] as const;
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

/** The parts of one project. Those not asked for are left out. */
export interface ProjectParts {
  /** Datasets of the local copy whose content, or lack of it, is in the parts. */
  datasets: LoadedDataset[];
  deliverables?: { isLive: boolean; items: Deliverable[]; status: PartStatus };
  outputs?: { page: ProductPage | null; status: PartStatus };
  report?: { content: ProjectReport | null; status: PartStatus };
}

// --- Documents ---

/** What the local copy holds of a project's documents. A dataset is either loaded or has a status. */
interface HeldDocuments {
  content: { deliverables: Deliverable[]; report: ProjectReport | null };
  loaded: LoadedDataset[];
  /** Why a dataset cannot be read, `loading` or `unavailable`. Null for one that was read. */
  statusOf(dataset: DatasetId): 'loading' | 'unavailable' | null;
}

/** Reads the documents that are loaded and queues the others, without waiting for them. */
async function readHeldDocuments(
  { project }: FoundProject,
  kinds: readonly DocKind[],
  call: CallScope,
): Promise<HeldDocuments> {
  const { mirror, reader } = getServices();
  const wanted = kinds.flatMap((kind) => documentsDataset(kind, project.programme) ?? []);
  const none = { deliverables: [], report: null };
  if (wanted.length === 0) return { content: none, loaded: [], statusOf: () => null };

  const held = await readOptional('documents of a project', COPY_LIMIT_MS, call, async (signal) => {
    const { loaded, pending } = await mirror.ensure({ also: wanted }, { ...call, signal });
    if (loaded.length === 0) return { content: none, loaded, pending };
    const args = { kinds: [...kinds], project_ids: [project.id] };
    const { documents } = await reader.read('cordis.documents', args, signal);
    return { content: documents[0] ?? none, loaded, pending };
  });
  if (!held) return { content: none, loaded: [], statusOf: () => 'unavailable' };

  const { datasets } =
    held.pending.length > 0 ? await mirror.status(call.signal) : { datasets: [] };
  return {
    ...held,
    statusOf: (dataset) => {
      if (!held.pending.includes(dataset)) return null;
      const build = datasets.find((entry) => entry.dataset === dataset)?.build;
      return build?.state === 'failed' ? 'unavailable' : 'loading';
    },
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

function reportOf(
  programme: ProgrammeCode,
  held: HeldDocuments,
  record: LiveProject | null,
): NonNullable<ProjectParts['report']> {
  const { report } = held.content;
  const dataset = documentsDataset('report', programme);
  if (!dataset) return { status: 'not_covered', content: null };
  if (report) return { status: 'ok', content: report };
  if (record && !record.project.available.report) {
    return { status: 'none_published', content: null };
  }
  // A record that lists a report the loaded copy lacks is newer than the copy.
  const status = held.statusOf(dataset) ?? (record ? 'unavailable' : 'none_published');
  return { status, content: null };
}

async function readDocuments(
  found: FoundProject,
  kinds: readonly DocKind[],
  call: CallScope,
): Promise<ProjectParts> {
  const { programme } = found.project;
  const held = await readHeldDocuments(found, kinds, call);
  const parts: ProjectParts = { datasets: [] };
  let record = found.live;
  if (kinds.includes('deliverable')) {
    const dataset = documentsDataset('deliverable', programme);
    const missing = dataset && held.statusOf(dataset);
    if (missing) record ??= await readRecord(found, LIVE_LIMIT_MS, call);
    if (held.content.deliverables.length > 0) {
      record ??= await readRecord(found, TITLES_LIMIT_MS, call);
    }
    if (!dataset) {
      parts.deliverables = { status: 'not_covered', items: [], isLive: false };
    } else if (record) {
      const items = record.deliverables;
      parts.deliverables = { status: statusOfItems(items), items, isLive: true };
    } else {
      const items = held.content.deliverables;
      parts.deliverables = { status: missing ?? statusOfItems(items), items, isLive: false };
    }
  }
  if (kinds.includes('report')) parts.report = reportOf(programme, held, record);
  const isFromCopy: Record<DocKind, boolean> = {
    deliverable: parts.deliverables?.isLive === false,
    report: record === null || Boolean(parts.report?.content),
  };
  parts.datasets = held.loaded.filter(({ dataset }) =>
    kinds.some((kind) => isFromCopy[kind] && dataset === documentsDataset(kind, programme)),
  );
  return parts;
}

// --- Outputs ---

async function readOutputs(
  { project }: FoundProject,
  call: CallScope,
): Promise<NonNullable<ProjectParts['outputs']>> {
  const programme = OPENAIRE_PROGRAMMES.find((code) => code === project.programme);
  if (!programme) return { status: 'not_covered', page: null };
  const page = await readOptional('the outputs of a project', LIVE_LIMIT_MS, call, (signal) =>
    getServices().openaire.searchProducts(
      {
        author_orcid: null,
        citation_class: null,
        cursor: null,
        limit: CITED_POOL,
        open_access: null,
        organization: null,
        peer_reviewed: null,
        programmes: [programme],
        project_ids: [project.id],
        published_from: null,
        published_to: null,
        query: null,
        sdg: null,
        sort: 'citations',
        type: null,
      },
      { ...call, signal },
    ),
  );
  if (!page) return { status: 'unavailable', page };
  const byCitations = page.products.toSorted(
    (a, b) => (b.citation_count ?? -1) - (a.citation_count ?? -1),
  );
  return {
    // Records of a kind that this server does not list still count.
    status: page.total > 0 ? 'ok' : 'none_published',
    page: { ...page, products: byCitations.slice(0, MOST_CITED) },
  };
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
    readDocuments(found, kinds, call),
    include.has('outputs') ? readOutputs(found, call) : undefined,
  ]);
  return { ...documents, ...(outputs && { outputs }) };
}
