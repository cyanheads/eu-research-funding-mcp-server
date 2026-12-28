/**
 * @fileoverview The projects whose outputs are asked for: each value as a project that exists, before
 * OpenAIRE is asked, which answers alike for one without outputs and one that never was.
 * @module mcp-server/tools/product-projects
 */

import { notFound } from '@cyanheads/mcp-ts-core/errors';
import type { CallScope, LoadedDataset, ProgrammeCode } from '@/services/mirror/types.js';
import { OPENAIRE_PROGRAMMES } from '@/services/openaire/types.js';
import { grantNumberForms } from '@/services/text/normalize.js';
import type { Source } from './answer-context.js';
import { lookUpProjects, type ProjectAnswer } from './project-lookup.js';

export interface AskedProject {
  acronym: string | null;
  id: string;
  /** Null when no source could be read, so that not even its existence is certain. */
  programme: ProgrammeCode | null;
}

/** The projects as numbers, or `unknown_project` for the first value that no project has. */
export async function findProjects(
  values: readonly string[],
  call: CallScope,
): Promise<{ projects: AskedProject[]; sources: Source[]; datasets: LoadedDataset[] }> {
  const answers = await Promise.all(lookUpProjects(values, call, { mayWait: false }));
  const projects = new Map(answers.map(toProject).map((project) => [project.id, project]));
  const isLive = (answer: ProjectAnswer) => answer.outcome === 'found' && answer.isLive;
  const datasets = answers.flatMap((answer) => answer.datasets);
  return {
    datasets,
    projects: [...projects.values()],
    sources: [
      ...(datasets.length > 0 ? (['cordis_mirror'] as const) : []),
      ...(answers.some(isLive) ? (['cordis_live'] as const) : []),
    ],
  };
}

function toProject(answer: ProjectAnswer): AskedProject {
  const { outcome, requested } = answer;
  if (outcome === 'found') {
    const { acronym, id, programme } = answer.project;
    return { acronym, id, programme };
  }
  if (outcome === 'ambiguous') {
    const { candidates } = answer;
    const listed = candidates.map(({ id, programme, title }) => `${id} (${programme}, ${title})`);
    throw notFound(
      `${requested} is the acronym of several projects, not a grant number: ${listed.join('; ')}.`,
      {
        reason: 'unknown_project',
        candidates,
        recovery: { hint: 'Repeat the call with the grant number of the project you mean.' },
      },
    );
  }
  const [number] = grantNumberForms(requested).filter((form) => !form.startsWith('0'));
  if (outcome === 'not_found' || number === undefined) {
    const guidance =
      answer.pending.length > 0
        ? 'No project of the programmes loaded so far has this acronym. Send the grant number instead, which needs no local copy.'
        : answer.guidance;
    throw notFound(`${requested}: ${guidance}`, { reason: 'unknown_project' });
  }
  return { acronym: null, id: number, programme: null };
}

export function describeProject({ acronym, id, programme }: AskedProject): string {
  const facts = [acronym, programme].filter(Boolean);
  return facts.length > 0 ? `${id} (${facts.join(', ')})` : id;
}

/** Whether OpenAIRE links outputs to projects of a programme. True for one that could not be read. */
export function isCovered(programme: ProgrammeCode | null): boolean {
  return programme === null || OPENAIRE_PROGRAMMES.some((code) => code === programme);
}
