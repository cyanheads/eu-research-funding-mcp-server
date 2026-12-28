/**
 * @fileoverview Publication instance labels from https://api.openaire.eu/vocabularies/dnet:publication_resource.json (terms[].englishName).
 * @module services/openaire/resource-type
 */

import { validationError } from '@cyanheads/mcp-ts-core/errors';
import { closestValues } from '@/services/reference/suggestions.js';
import { acronymKey } from '@/services/text/normalize.js';
import { PROJECT_DELIVERABLE_TYPE } from './types.js';

const LABELS = [
  'Annotation',
  'Article',
  'Audiovisual',
  'Bachelor thesis',
  'Bioentity',
  'Book',
  'Clinical Trial',
  'Collection',
  'Conference object',
  'Contribution for newspaper or weekly magazine',
  'Data Management Plan',
  'Data Paper',
  'Dataset',
  'Doctoral thesis',
  'Event',
  'External research report',
  'Film',
  'Image',
  'InteractiveResource',
  'Internal report',
  'Journal',
  'Lecture',
  'Master thesis',
  'Model',
  'Newsletter',
  'Other ORP type',
  'Other dataset type',
  'Other literature type',
  'Other software type',
  'Part of book or chapter of book',
  'Patent',
  'PhysicalObject',
  'Preprint',
  'Presentation',
  PROJECT_DELIVERABLE_TYPE,
  'Project milestone',
  'Project proposal',
  'Protein',
  'Report',
  'Research',
  'Research Activity',
  'Research Object',
  'Review',
  'Software',
  'Software Paper',
  'Sound',
  'Thesis',
  'UNKNOWN',
  'Virtual Appliance',
] as const;

/** One OpenAIRE instance label, including labels on copies of mixed publications. */
export type ResourceType = (typeof LABELS)[number];

const BY_NAME = new Map(LABELS.map((label) => [acronymKey(label), label]));
const SUGGESTIONS = LABELS.map((value) => ({ value, texts: [value] }));

/** Blank means unset. A miss throws unknown_resource_type with accepted spellings. */
export function resolveResourceType(value: string | undefined): ResourceType | null {
  if (!value?.trim()) return null;
  const label = BY_NAME.get(acronymKey(value));
  if (label) return label;
  const suggestions = closestValues(value, SUGGESTIONS, [
    'Article',
    'Conference object',
    'Data Management Plan',
  ]);
  throw validationError(
    `Unknown resource_type. Accepted labels include ${suggestions.join('; ')}.`,
    { reason: 'unknown_resource_type', parameter: 'resource_type', suggestions },
    { literals: suggestions },
  );
}
