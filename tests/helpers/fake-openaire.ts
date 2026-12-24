/**
 * @fileoverview A product search that behaves as OpenAIRE's does: the order by date, whole pages
 * only, the limit on how far they reach, and its refusals.
 * @module tests/helpers/fake-openaire
 */

import { answerPage, errorAnswer, productRecord } from '../fixtures/openaire.js';
import { paramsOf } from './upstream.js';

export interface FakeProduct {
  /** Null for a product without a date. */
  date: string | null;
  id: string;
  /** Replace fields of the record. */
  record?: Record<string, unknown>;
}

/** The names that OpenAIRE's refusal of an unknown parameter lists, as far as this server needs them. */
const KNOWN_PARAMETERS = new Set([
  'accessRightLabel',
  'authorId',
  'citationCountClass',
  'fromPublicationDate',
  'includeStats',
  'instanceType',
  'isPeerReviewed',
  'page',
  'pageSize',
  'relFundingLevel0Id',
  'relOrganizationId',
  'relProjectCode',
  'rorId',
  'sdgLabel',
  'search',
  'sortBy',
  'toPublicationDate',
  'type',
]);

/** Whether a product record has any instance typed "Project deliverable". */
function hasDeliverableInstance(record: Record<string, unknown> | undefined): boolean {
  const instances = record?.instances;
  if (!Array.isArray(instances)) return false;
  return instances.some(
    (instance) =>
      typeof instance === 'object' &&
      instance !== null &&
      typeof (instance as { type?: unknown }).type === 'string' &&
      (instance as { type: string }).type.trim() === 'Project deliverable',
  );
}

/** Matches OpenAIRE's `instanceType` filter, where quotes around multi-word values are required. */
export function matchesInstanceType(
  record: Record<string, unknown> | undefined,
  filter: string | undefined,
): boolean {
  if (filter === undefined) return true;
  if (filter === '"Project deliverable"') return hasDeliverableInstance(record);
  if (filter === 'NOT "Project deliverable"') return !hasDeliverableInstance(record);
  return false;
}

/** Latest first. Products without a date come last, and equal dates keep the order of the list. */
function newestFirst(a: FakeProduct, b: FakeProduct): number {
  if (a.date === b.date) return 0;
  if (a.date === null) return 1;
  if (b.date === null) return -1;
  return a.date < b.date ? 1 : -1;
}

/** Answers product searches from a list. An order other than by date is the order of the list. */
export function searchOver(products: readonly FakeProduct[]): (request: Request) => Response {
  const byDate = products.toSorted(newestFirst);
  return (request) => {
    const params = paramsOf(request);
    const unknown = Object.keys(params).find((name) => !KNOWN_PARAMETERS.has(name));
    if (unknown) return errorAnswer(400, `Unknown parameter: ${unknown}`);
    const page = Number(params.page);
    const pageSize = Number(params.pageSize);
    if (page * pageSize > 10_000) {
      return errorAnswer(400, 'Page * pageSize must be less than or equal to 10000');
    }
    const { fromPublicationDate: from, instanceType, sortBy = '' } = params;
    const ordered = sortBy.startsWith('publicationDate DESC') ? byDate : products;
    const found = ordered.filter(
      (item) =>
        (!from || (item.date !== null && item.date >= from)) &&
        matchesInstanceType(item.record, instanceType),
    );
    const results = found
      .slice((page - 1) * pageSize, page * pageSize)
      .map(({ date, id, record }) => productRecord({ id, publicationDate: date, ...record }));
    const countsByType: Record<string, number> = {
      publication: 0,
      dataset: 0,
      software: 0,
      other: 0,
    };
    for (const item of found) {
      const type = typeof item.record?.type === 'string' ? item.record.type : 'publication';
      if (type in countsByType) countsByType[type] = (countsByType[type] ?? 0) + 1;
    }
    const stats = { countsByType, totalCitationsCount: 7 };
    return answerPage(results, {
      numFound: found.length,
      page,
      pageSize,
      ...(params.includeStats === 'true' && stats),
    });
  };
}

/** The words of a name as OpenAIRE compares them: in any letter case, with every accent counted. */
function wordsOf(name: string): string[] {
  return (
    name
      .normalize('NFC')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  );
}

/**
 * Answers organization searches from records in OpenAIRE's own form, in the order given. `legalName`
 * finds each record with a name that has all of the words, and `pid` those with the identifier in
 * whichever register it is.
 */
export function organizationsOver(
  records: readonly Record<string, unknown>[],
): (request: Request) => Response {
  const namesOf = ({ alternativeNames, legalName, legalShortName }: Record<string, unknown>) =>
    [legalName, legalShortName, alternativeNames].flat().filter((name) => typeof name === 'string');
  const identifiersOf = ({ pids }: Record<string, unknown>) =>
    ((pids ?? []) as { value: string }[]).map(({ value }) => value);
  return (request) => {
    const { legalName, page: _page, pageSize: _size, pid, ...others } = paramsOf(request);
    const [unknown] = Object.keys(others);
    const isOrganizationSearch = new URL(request.url).pathname.endsWith('/organizations');
    if (unknown || !isOrganizationSearch || (legalName ?? pid) === undefined) {
      return errorAnswer(400, `Unknown parameter: ${unknown}`, '/graph/v3/organizations');
    }
    const words = wordsOf(legalName ?? '');
    const found = records.filter((record) =>
      pid === undefined
        ? namesOf(record).some((name) => words.every((word) => wordsOf(name).includes(word)))
        : identifiersOf(record).includes(pid.replaceAll('"', '')),
    );
    return answerPage(found);
  };
}
