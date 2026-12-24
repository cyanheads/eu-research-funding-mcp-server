/**
 * @fileoverview The error for an organization that is unclear or unknown, in words a caller can act
 * on. What the caller typed is in none of them, since it can be a VAT number.
 * @module services/organizations/organization-errors
 */

import { type McpError, notFound, validationError } from '@cyanheads/mcp-ts-core/errors';
import type { ProgrammeCode } from '@/services/mirror/types.js';
import type { OrganizationCandidate, OrganizationResolution } from './types.js';

/** The input that holds the organization. */
export interface OrganizationParameter {
  parameter: string;
  /** Programmes still to come, whose participants can be what is meant. */
  pending?: readonly ProgrammeCode[];
  /** Its place in a list, from 1, or null for an input that takes one organization. */
  position: number | null;
}

const OPENAIRE_UNREAD = ' OpenAIRE could not be read, so names that only it knows were not tried.';

/** Said when no organization to choose from has a PIC, as the main record of nearly every one has. */
export const NONE_WITH_PIC =
  'None of these has a PIC, so the main record can be missing here, often since its name is in its own language. euresearch_search_organizations with name set to one distinctive word finds it.';

export function hasNoPic(candidates: readonly OrganizationCandidate[]): boolean {
  return candidates.every(({ pic }) => pic === null);
}

function countOfProjects(count: number): string {
  return `${count} ${count === 1 ? 'project' : 'projects'}`;
}

/** A candidate as text, with what to pass back in front. */
export function describeCandidate(candidate: OrganizationCandidate): string {
  const { country, name, pic, project_count, select } = candidate;
  const projects = countOfProjects(project_count);
  if (pic === null) return `${select} (${projects})`;
  return `${select} (${country === null ? name : `${name}, ${country}`}, ${projects})`;
}

/** `ambiguous_organization` with its candidates, or `unknown_organization`. */
export function organizationError(
  resolution: Exclude<OrganizationResolution, { outcome: 'found' }>,
  { parameter, pending = [], position }: OrganizationParameter,
): McpError {
  const input =
    position === null ? `The value of ${parameter}` : `Value ${position} of ${parameter}`;
  const note = resolution.openaire === 'unavailable' ? OPENAIRE_UNREAD : '';
  if (resolution.outcome === 'not_found') {
    return notFound(`${input} matches no organization in the local copy.${note}`, {
      reason: 'unknown_organization',
      parameter,
    });
  }
  const { candidates, has_more } = resolution;
  const more = has_more
    ? ' More organizations fit. euresearch_search_organizations with name finds them.'
    : '';
  const incomplete = hasNoPic(candidates) ? ` ${NONE_WITH_PIC}` : '';
  const loading =
    pending.length > 0
      ? ` Still loading: ${pending.join(', ')}. When none of these is right, repeat the call in a minute.`
      : '';
  return validationError(
    `${input} does not name one organization for certain. Candidates: ${candidates.map(describeCandidate).join('; ')}.${incomplete}${more}${note}${loading}`,
    {
      reason: 'ambiguous_organization',
      parameter,
      candidates,
      // Only `organizations` takes several that count as one.
      ...(parameter !== 'organizations' && {
        recovery: {
          hint: 'Repeat the call with the select value of the organization you mean.',
        },
      }),
    },
    { literals: candidates.map(({ select }) => select) },
  );
}
