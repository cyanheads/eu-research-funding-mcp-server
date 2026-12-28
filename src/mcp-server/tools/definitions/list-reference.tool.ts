/**
 * @fileoverview Lists the codes and terms that the other tools take and return, and the state of the
 * local copy.
 * @module mcp-server/tools/definitions/list-reference.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { PROJECT_DATASETS, projectProgrammes } from '@/services/mirror/programmes.js';
import type { CallScope, LoadedDataset } from '@/services/mirror/types.js';
import { findCountry } from '@/services/reference/countries.js';
import { pageOfEntries } from '@/services/reference/reference-page.js';
import { STATIC_LISTS } from '@/services/reference/static-lists.js';
import {
  CORDIS_REFERENCE_TOPICS,
  type CordisReferenceTopic,
  type ReferenceArgs,
  type ReferencePage,
  STATIC_REFERENCE_TOPICS,
  type StaticReferenceTopic,
} from '@/services/reference/types.js';
import { getServices, startCall } from '@/services/services.js';
import { brusselsDate } from '@/services/text/dates.js';
import { ShortText } from '@/services/text/input-limits.js';
import { nameKey } from '@/services/text/normalize.js';
import { CONTEXT_FIELDS, CONTEXT_TRAILER, type Source } from '../answer-context.js';
import { applyCountLimit, applyOffset, nextOffset } from '../count-limit.js';
import {
  coverageNotice,
  coverageRows,
  DATASET_STATES,
  type DatasetState,
} from '../coverage-rows.js';
import { formatCount } from '../money.js';
import { joinNotices, mirrorAsOf, offsetPastEndNotice, pendingScopeNotice } from '../notices.js';
import { formatPage, PAGE_FIELDS } from '../page-output.js';

const MAX_ENTRIES = 500;

const TOPICS = [
  'coverage',
  ...CORDIS_REFERENCE_TOPICS,
  'action_types',
  ...STATIC_REFERENCE_TOPICS,
] as const;
type Topic = (typeof TOPICS)[number];

type PageArgs = Omit<ReferenceArgs<string>, 'topic'>;

/** A page of one topic's rows, and what the answer says about them. */
interface TopicPage extends ReferencePage {
  datasets: LoadedDataset[];
  notice?: string | string[] | null;
  source: Source;
  /** State by code, for the topic that has one. */
  states?: ReadonlyMap<string, DatasetState | null>;
}

// --- Topics ---

/** The state of the local copy, which is there whether or not anything is loaded. */
async function readCoverage(args: PageArgs, { signal }: CallScope): Promise<TopicPage> {
  const status = await getServices().mirror.status(signal);
  const rows = coverageRows(status);
  const page = pageOfEntries(rows, args);
  const listed = new Set(page.entries.map(({ code }) => code));
  return {
    ...page,
    source: 'static',
    datasets: status.datasets.flatMap(({ dataset, loaded }) =>
      loaded && listed.has(dataset) ? [loaded] : [],
    ),
    notice: coverageNotice(status),
    states: new Map(rows.map(({ code, status: state }) => [code, state])),
  };
}

async function readActionTypes(args: PageArgs, call: CallScope): Promise<TopicPage> {
  const { mirror, reader } = getServices();
  const { loaded } = await mirror.ensure({ all: ['calls'] }, call);
  const page = await reader.read(
    'calls.reference',
    { ...args, topic: 'action_types', today: brusselsDate() },
    call.signal,
  );
  return { ...page, source: 'portal', datasets: loaded };
}

async function readProjectCodes(
  topic: CordisReferenceTopic,
  args: PageArgs,
  call: CallScope,
): Promise<TopicPage> {
  const { mirror, reader } = getServices();
  const { loaded, pending } = await mirror.ensure({ any: PROJECT_DATASETS }, call);
  const page = await reader.read('cordis.reference', { ...args, topic }, call.signal);
  return {
    ...page,
    source: 'cordis_mirror',
    datasets: loaded,
    notice: pendingScopeNotice(projectProgrammes(pending)),
  };
}

function isIn<T extends Topic>(topics: readonly T[], topic: Topic): topic is T {
  return (topics as readonly Topic[]).includes(topic);
}

async function readTopic(topic: Topic, args: PageArgs, call: CallScope): Promise<TopicPage> {
  if (isIn<StaticReferenceTopic>(STATIC_REFERENCE_TOPICS, topic)) {
    const country = topic === 'countries' && args.filter ? findCountry(args.filter) : null;
    const page = pageOfEntries(STATIC_LISTS[topic], args, country?.code);
    return { ...page, source: 'static', datasets: [] };
  }
  if (isIn<CordisReferenceTopic>(CORDIS_REFERENCE_TOPICS, topic)) {
    return await readProjectCodes(topic, args, call);
  }
  return topic === 'coverage' ? await readCoverage(args, call) : await readActionTypes(args, call);
}

/** What `count` counts, for the topics that have one. Coverage says it in its rows. */
const COUNTED: Partial<Record<Topic, string>> = {
  programmes: 'Counts are projects.',
  programme_parts:
    'Counts are projects, with those of every lower part, so counts of different levels do not add up.',
  calls_and_topics:
    'Counts are projects funded under each code. For calls to apply to use euresearch_search_calls.',
  funding_schemes: 'Counts are projects.',
  fields_of_science:
    'Counts are projects, with those of every narrower field. A project can have several fields, so counts do not add up.',
  action_types:
    'Counts are calls open now, so a code that only upcoming or closed calls use has 0.',
};

const NO_ENTRY =
  'Nothing passes the filter. Every word of it has to be in the code or the label, so send one distinctive word, or leave filter out to list the topic.';

export const listReference = tool('euresearch_list_reference', {
  title: 'Look up EU funding codes and data coverage',
  description:
    'Look up the codes and terms that the other euresearch tools take and return, and see what data is there. Topic coverage gives the state of each dataset of the local copy: how old it is, whether it is still loading, why it failed and when the next attempt is, and which framework programmes publish which values. Look there on mirror_building or mirror_failed, or when something seems to be missing. The other topics list codes with their labels: programmes, programme parts, call topics, funding schemes, fields of science, and types of action, each with how often it occurs, and roles, types of participant, countries, money fields, identifiers, and sources.',
  annotations: { readOnlyHint: true, openWorldHint: false },
  input: z.object({
    topic: z
      .enum(TOPICS)
      .describe(
        'What to list. coverage: state and dates of the data. programmes, programme_parts, calls_and_topics, funding_schemes, fields_of_science: codes of funded projects, for the filters of the project tools. action_types: types of action of calls. roles, activity_types, countries: values about participants. money_fields: what each amount counts. identifiers: forms of the codes that name projects, organizations, and calls. sources: where the data is from and its licence.',
      ),
    filter: ShortText.optional().describe(
      'Words that all have to be in the code or the label, whole or in part, such as battery or HORIZON.2.5. A country is also found by its ISO code or its name in another EU language.',
    ),
    limit: z
      .number()
      .min(1)
      .default(50)
      .describe('Entries to return. Default 50, at most 500 per call.'),
    offset: z.number().min(0).default(0).describe('Entries to skip, from next_offset.'),
  }),
  output: z.object({
    ...PAGE_FIELDS,
    entries: z
      .array(
        z
          .object({
            code: z.string().describe('Code or name, as inputs take it.'),
            label: z.string().describe('Title. The code again where none is published.'),
            meaning: z
              .string()
              .nullable()
              .describe('Explanation, or null when the label says it all.'),
            parent: z.string().nullable().describe('Code one level up. Null at the top.'),
            count: z
              .number()
              .nullable()
              .describe(
                'Projects with the code, or with one below it. For action_types: calls open now. For coverage: records loaded. Null where nothing is counted.',
              ),
            status: z
              .enum(DATASET_STATES)
              .nullable()
              .describe(
                'State of a dataset in topic coverage, else null. loaded: in use, also while it is refreshed. building: loading now. queued: waits to load. failed: the last attempt failed, and meaning gives the cause and the next one. not_loaded: loads when a call first needs it. unavailable: this server can keep no local copy.',
              ),
          })
          .describe('One code or term, or one dataset in topic coverage.'),
      )
      .describe(
        'Ordered by code, but calls_and_topics and action_types by count, and coverage with datasets first.',
      ),
  }),
  enrichment: {
    notice: CONTEXT_FIELDS.notice,
    source: CONTEXT_FIELDS.source,
    applied_filters: CONTEXT_FIELDS.applied_filters,
    mirror_as_of: CONTEXT_FIELDS.mirror_as_of,
  },
  enrichmentTrailer: {
    notice: CONTEXT_TRAILER.notice,
    source: CONTEXT_TRAILER.source,
    applied_filters: CONTEXT_TRAILER.applied_filters,
    mirror_as_of: CONTEXT_TRAILER.mirror_as_of,
  },
  errors: [
    {
      reason: 'mirror_building',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'A needed dataset is still loading after the wait. loaded and loading name the datasets.',
      retryable: true,
      thrownBy: 'service',
      recovery:
        'Repeat this call in 30 seconds. Progress is in euresearch_list_reference with topic coverage.',
    },
    {
      reason: 'mirror_failed',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The last build of a needed dataset failed and no earlier copy exists.',
      retryable: true,
      thrownBy: 'service',
      recovery:
        'See euresearch_list_reference with topic coverage for the cause and the next attempt.',
    },
    {
      reason: 'mirror_unavailable',
      code: JsonRpcErrorCode.ConfigurationError,
      when: 'This server cannot keep a local copy.',
      retryable: false,
      thrownBy: 'service',
      recovery:
        'This server has no local copy, and only its operator can fix that. Use euresearch_get_projects with a grant number, euresearch_get_calls with a topic code, or euresearch_search_outputs.',
    },
    {
      reason: 'empty_query',
      code: JsonRpcErrorCode.ValidationError,
      when: 'filter has no letters or digits.',
      retryable: false,
      recovery: 'Send at least one word in filter, or leave filter out to list the topic.',
    },
    {
      reason: 'limit_above_cap',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A count is above its cap, on a server set to refuse it rather than lower it.',
      retryable: false,
      thrownBy: 'service',
      recovery: 'Lower the value to the cap named in this message.',
    },
  ],

  async handler(input, ctx) {
    const call = startCall(ctx);
    const { topic } = input;
    const { limit, notice: limitNotice } = applyCountLimit(input.limit, MAX_ENTRIES);
    const offset = applyOffset(input.offset);
    const filter = input.filter?.trim() || null;
    if (filter !== null && nameKey(filter) === '') {
      throw ctx.fail('empty_query', 'filter has no letters or digits.');
    }
    const { datasets, entries, notice, source, states, total } = await readTopic(
      topic,
      { filter, limit, offset },
      call,
    );
    ctx.enrich({
      notice: joinNotices({
        scope: notice,
        limits: [limitNotice, offsetPastEndNotice(offset, total)],
        filters: entries.length > 0 ? COUNTED[topic] : null,
        zeroHits: total === 0 ? NO_ENTRY : null,
      }),
      source: [source],
      applied_filters: { topic, ...(filter !== null && { filter }) },
      mirror_as_of: mirrorAsOf(datasets),
    });
    ctx.log.info('Listed reference entries.', { returned: entries.length, topic, total });
    return {
      total,
      offset,
      next_offset: nextOffset(offset, entries.length, total),
      entries: entries.map(({ code, count, label, meaning, parent }) => ({
        code,
        label,
        meaning,
        parent,
        count,
        status: states?.get(code) ?? null,
      })),
    };
  },

  format: (result) => {
    const entries = result.entries.map(({ code, count, label, meaning, parent, status }) => {
      const facts = [
        label === code ? null : escapeMarkdownInline(label),
        status === null ? null : `status ${status}`,
        count === null ? null : `${status === null ? 'count' : 'records'} ${formatCount(count)}`,
        parent === null ? null : `under ${escapeMarkdownInline(parent)}`,
      ].filter((fact) => fact !== null);
      const explained = meaning === null ? '' : `. ${escapeMarkdownInline(meaning)}`;
      return `- **${escapeMarkdownInline(code)}**: ${facts.join('; ')}${explained}`;
    });
    const page = formatPage(result, entries.length, ['entry', 'entries']);
    return [{ type: 'text', text: [page, entries.join('\n')].filter(Boolean).join('\n\n') }];
  },
});
