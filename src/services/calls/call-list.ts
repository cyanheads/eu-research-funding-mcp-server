/**
 * @fileoverview Reads the portal's list of calls, `grantsTenders.json`, into one record per topic.
 * @module services/calls/call-list
 */

import { readFileSync } from 'node:fs';
import { z } from '@cyanheads/mcp-ts-core';
import { type McpError, serializationError } from '@cyanheads/mcp-ts-core/errors';
import { brusselsDate } from '@/services/text/dates.js';
import { htmlToMarkdown } from './html-to-markdown.js';
import {
  callStatus,
  distinctTexts,
  isMoment,
  leadingStatus,
  Notice,
  oneLineText,
  programmeCode,
  readUpdates,
  sharedDeadlineModel,
} from './portal-fields.js';
import type { CallStatus, CallUpdate } from './types.js';

/** `type` of a grant in the list. The other records are tenders. */
const GRANT = 1;

const Coded = z.object({ abbreviation: z.string() });

/** Milliseconds since the epoch. */
const Moment = z.number().refine(isMoment);

const CallList = z.object({
  fundingData: z.object({ GrantTenderObj: z.array(z.looseObject({ type: z.unknown() })) }),
});

/** The part of a grant's record that is read. */
const GrantRecord = z.object({
  identifier: z.string().trim().min(1),
  title: z.string(),
  callIdentifier: z.string(),
  callTitle: z.string(),
  frameworkProgramme: z.object({ abbreviation: z.string(), description: z.string() }),
  programmeDivision: z.array(Coded).nullish(),
  status: z.object({ abbreviation: z.string() }).transform(({ abbreviation }, ctx) => {
    const status = callStatus(abbreviation);
    if (status) return status;
    ctx.addIssue({ code: 'custom', message: `Unknown status: ${abbreviation}` });
    return z.NEVER;
  }),
  plannedOpeningDateLong: Moment.nullish(),
  deadlineDatesLong: z.array(Moment).nullish(),
  deadlineModel: z.object({ abbreviation: z.string().nullish() }).nullish(),
  topicActions: z.array(Coded.extend({ description: z.string().nullish() })).nullish(),
  topicMGAs: z.array(Coded).nullish(),
  tags: z.array(z.string()).nullish(),
  keywords: z.array(z.string()).nullish(),
  latestInfos: z.array(Notice).nullish(),
});

type GrantRecord = z.infer<typeof GrantRecord>;

/** What the list holds. */
export interface CallListContent {
  /** Label of each type of action, by its code. */
  actionTypes: Map<string, string>;
  /** Every topic with a grant, by its code in lower case. */
  topics: Map<string, ListedTopic>;
}

/** What the list says about one topic. */
export interface ListedTopic {
  action_types: string[];
  call_code: string;
  call_title: string;
  /** Stated for topics before 2021 only. */
  deadline_model: string | null;
  deadlines: string[];
  keywords: string[];
  /** Codes of the model grant agreements. */
  mga: string[];
  opens: string | null;
  /** Codes of the programme's parts the topic belongs to. */
  parts: string[];
  programme: string;
  programme_name: string;
  status: CallStatus;
  tags: string[];
  title: string;
  topic: string;
  updates: CallUpdate[];
}

function unexpectedFormat(problem: string, cause?: unknown): McpError {
  return serializationError(
    `The call list has an unknown format: ${problem}.`,
    { reason: 'unexpected_format' },
    { cause },
  );
}

function readJson(filePath: string): unknown {
  const text = readFileSync(filePath, 'utf8');
  try {
    return JSON.parse(text);
  } catch (error) {
    throw serializationError(
      'The downloaded call list is not complete JSON.',
      { reason: 'corrupt_download' },
      { cause: error },
    );
  }
}

/** Records with one topic code, in the order of the list. */
type Repeated = [GrantRecord, ...GrantRecord[]];

/** The grants of the list by topic code in lower case. */
function readGrants(filePath: string): Map<string, Repeated> {
  const list = CallList.safeParse(readJson(filePath));
  if (!list.success) throw unexpectedFormat('it holds no list of records', list.error);
  const grants = new Map<string, Repeated>();
  for (const [index, record] of list.data.fundingData.GrantTenderObj.entries()) {
    if (record.type !== GRANT) continue;
    const grant = GrantRecord.safeParse(record);
    if (!grant.success) {
      const field = grant.error.issues[0]?.path.join('.');
      throw unexpectedFormat(`${field} of record ${index} is not as known`, grant.error);
    }
    const key = grant.data.identifier.toLowerCase();
    const repeated = grants.get(key);
    if (repeated) repeated.push(grant.data);
    else grants.set(key, [grant.data]);
  }
  if (grants.size === 0) throw unexpectedFormat('it holds no grants');
  return grants;
}

/** Conversions whose arguments come back many times over the list. */
interface Conversions {
  day(atMs: number): string;
  toMarkdown(html: string): string;
}

/**
 * One topic out of the records with its code. A topic is repeated for a later round or for another
 * type of action, so the records differ in dates, types of action, and deadline model. The topic
 * opens on the first day among the records that share its status.
 */
function combine(records: Repeated, { day, toMarkdown }: Conversions): ListedTopic {
  const [first] = records;
  const status = leadingStatus(records.map((record) => record.status)) ?? first.status;
  const openings = records
    .filter((record) => record.status === status)
    .flatMap(({ plannedOpeningDateLong }) => plannedOpeningDateLong ?? []);
  const deadlines = records.flatMap(({ deadlineDatesLong }) => deadlineDatesLong ?? []);
  const codes = (field: 'programmeDivision' | 'topicActions' | 'topicMGAs') =>
    distinctTexts(records.flatMap((record) => record[field] ?? []).map((of) => of.abbreviation));
  return {
    topic: first.identifier,
    title: oneLineText(first.title),
    call_code: oneLineText(first.callIdentifier),
    call_title: oneLineText(first.callTitle),
    programme: programmeCode(first.frameworkProgramme.abbreviation),
    programme_name: oneLineText(first.frameworkProgramme.description),
    status,
    opens: openings.length === 0 ? null : day(Math.min(...openings)),
    deadlines: [...new Set(deadlines.map((deadline) => day(deadline)))].sort(),
    deadline_model: sharedDeadlineModel(
      records.map((record) => record.deadlineModel?.abbreviation),
    ),
    action_types: codes('topicActions'),
    mga: codes('topicMGAs'),
    parts: codes('programmeDivision'),
    tags: distinctTexts(first.tags ?? []),
    keywords: distinctTexts(first.keywords ?? []),
    updates: readUpdates(first.latestInfos ?? [], toMarkdown),
  };
}

/**
 * Gives the topics of a programme one name, that of the topic that opens last. The portal has
 * renamed several programmes without changing their code.
 */
function shareProgrammeNames(topics: readonly ListedTopic[]): void {
  const newest = new Map<string, ListedTopic>();
  for (const topic of topics) {
    const known = newest.get(topic.programme);
    if (!known || (topic.opens ?? '') > (known.opens ?? '')) newest.set(topic.programme, topic);
  }
  for (const topic of topics) {
    topic.programme_name = newest.get(topic.programme)?.programme_name ?? topic.programme_name;
  }
}

function remembering<Key, Value>(compute: (key: Key) => Value): (key: Key) => Value {
  const known = new Map<Key, Value>();
  return (key) => {
    const value = known.get(key) ?? compute(key);
    known.set(key, value);
    return value;
  };
}

/** The label of each type of action. A code without one stands for itself. */
function actionTypeLabels(grants: Iterable<Repeated>): Map<string, string> {
  const labels = new Map<string, string>();
  for (const { topicActions } of [...grants].flat()) {
    for (const { abbreviation, description } of topicActions ?? []) {
      const code = oneLineText(abbreviation);
      const label = oneLineText(description ?? '');
      if (code && (label || !labels.has(code))) labels.set(code, label || code);
    }
  }
  return labels;
}

/**
 * Reads the list. Tenders are left out.
 *
 * Throws `SerializationError` with `data.reason` `corrupt_download` for a file that is not complete
 * JSON, or `unexpected_format` for one that holds something else than known grants.
 */
export function readCallList(filePath: string): CallListContent {
  const conversions: Conversions = {
    day: remembering((atMs: number) => brusselsDate(atMs)),
    toMarkdown: remembering(htmlToMarkdown),
  };
  const topics = new Map<string, ListedTopic>();
  const grants = readGrants(filePath);
  for (const [key, records] of grants) topics.set(key, combine(records, conversions));
  shareProgrammeNames([...topics.values()]);
  return { topics, actionTypes: actionTypeLabels(grants.values()) };
}
