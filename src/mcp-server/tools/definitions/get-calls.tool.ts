/**
 * @fileoverview Reads calls for proposals in full, with the projects that were funded under them.
 * @module mcp-server/tools/definitions/get-calls.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline, markdownLink } from '@cyanheads/mcp-ts-core/utils';
import type { TopicFunding } from '@/services/cordis/types.js';
import { startCall } from '@/services/services.js';
import { centsToEuros } from '@/services/text/amounts.js';
import { LinkText, MAX_LISTED_VALUES, MAX_NAMED_RECORDS } from '@/services/text/input-limits.js';
import { readCallKey } from '@/services/text/topic-code.js';
import { CONTEXT_FIELDS, CONTEXT_TRAILER } from '../answer-context.js';
import {
  CallFactsSchema,
  DEADLINE_NOTICE,
  formatCallFacts,
  formatCallHeading,
  leftOpenNotice,
  toCallFacts,
} from '../call-output.js';
import { applyCountLimit, applyListLimit, applyOffset } from '../count-limit.js';
import { readFundedTopics } from '../funded-topics.js';
import { FundingSchema, formatCount, formatEuros, formatFunding, toFunding } from '../money.js';
import { joinNotices, listInWords, mirrorAsOf } from '../notices.js';
import { formatList, formatText } from '../project-output.js';
import { quoteMarkdown } from '../text-blocks.js';
import { readTopics, type TopicAnswer } from '../topic-answers.js';
import { readTopicExtras } from '../topic-extras.js';
import { formatTopicSections, TopicSectionsSchema } from '../topic-sections.js';

const MAX_TOPICS = 5;

/** Projects listed for a topic, largest grants first. */
const LARGEST_PROJECTS = 10;

/** Parts of a call that are long and not always wanted. */
const SECTIONS = ['conditions', 'support', 'updates', 'questions', 'partner_search'] as const;
type Section = (typeof SECTIONS)[number];

type FoundAnswer = Extract<TopicAnswer, { outcome: 'found' }>;

// --- Output ---

const FundedSchema = z.object({
  source: z
    .enum(['cordis', 'portal'])
    .describe('cordis for H2020, HORIZON and EURATOM. portal for other programmes.'),
  projects: z.number().describe('Projects the source files under this topic.'),
  funding: FundingSchema.describe('Their whole grants together.'),
  largest: z
    .array(
      z
        .object({
          id: z
            .string()
            .describe('Grant number. For CORDIS projects, use in euresearch_get_projects.'),
          portal_url: z.string().optional().describe('Project page for grants from the portal.'),
          acronym: z.string().nullable().describe('Acronym.'),
          title: z.string().describe('Title.'),
          coordinator: z.string().nullable().describe('Organization that coordinates it.'),
          country: z.string().nullable().describe('EU country code of the coordinator.'),
          max_eu_contribution_eur: z
            .number()
            .nullable()
            .describe('The whole grant in euros, for all participants together.'),
        })
        .describe('A project.'),
    )
    .describe(
      'The 10 largest grants. For CORDIS, euresearch_search_projects with topic set to this code lists all.',
    ),
});

/** What a call that was found has beside its outcome. */
const FoundCallSchema = CallFactsSchema.extend({
  ...TopicSectionsSchema.shape,
  duration: z.string().nullable().optional().describe('For project calls, duration as published.'),
  beneficiary_administration: z
    .string()
    .nullable()
    .optional()
    .describe('For project calls, how proposals are assessed and managed, in Markdown.'),
  further_information: z
    .string()
    .nullable()
    .optional()
    .describe(
      'For project calls, additional information and application instructions in Markdown.',
    ),
  description: z
    .string()
    .nullable()
    .describe(
      "The call's own text in Markdown: expected outcome and scope. Null when the record read has none.",
    ),
  budget: z
    .array(
      z
        .object({
          year: z.string().nullable().describe('Budget year. Null when not stated.'),
          amount_eur: z.number().describe('Amount in euros.'),
          action: z
            .string()
            .describe('Topic code and types of action, or the call code for a shared call total.'),
          shared_with: z
            .array(z.string())
            .describe(
              'Other topics that draw on this same amount, which must not be added to theirs. Empty when it is for this topic alone.',
            ),
        })
        .describe('One amount of one year.'),
    )
    .describe(
      'Budget by year. Empty without a confirmed allocation and for project calls, whose whole budget is in budget_eur.',
    ),
  grant_agreement_types: z
    .array(z.string())
    .describe('Model grant agreements, such as HORIZON-AG-LS for a lump sum.'),
  tags: z.array(z.string()).describe('Tags on the portal.'),
  keywords: z.array(z.string()).describe('Keywords on the portal.'),
  links: z
    .array(
      z
        .object({
          label: z.string().describe('Type of action and grant agreement it is for.'),
          url: z.string().describe('Address.'),
        })
        .describe('A submission page.'),
    )
    .describe('Pages to start a proposal on. Empty when submission is not open.'),
  updates_count: z.number().describe('Notices on the call. Put updates in include to read them.'),
  latest_update: z.string().nullable().describe('Day of the newest notice.'),
  conditions: z
    .string()
    .nullable()
    .optional()
    .describe('Conditions as the call states them, in Markdown. Only when included.'),
  support: z
    .string()
    .nullable()
    .optional()
    .describe('Documents and contacts for applicants, in Markdown. Only when included.'),
  updates: z
    .array(
      z
        .object({
          date: z.string().nullable().describe('Day of the notice.'),
          text: z.string().describe('The notice as written, in Markdown.'),
        })
        .describe('A notice.'),
    )
    .optional()
    .describe('Notices, newest first. Only when included.'),
  funded: FundedSchema.nullable().describe(
    'Projects funded under this EU topic. Null for project calls, an unknown programme, a missing CORDIS copy, or a portal search without a complete, nonempty result.',
  ),
  served_from: z
    .enum(['live', 'daily_copy'])
    .describe('live: read from the portal just now. daily_copy: from the local copy.'),
  as_of: z.string().describe('Day on which this record was read from the portal.'),
});

type FoundCall = z.infer<typeof FoundCallSchema>;

const CallSchema = FoundCallSchema.partial().extend({
  requested: z.string().describe('The entry of topics that this answers.'),
  outcome: z
    .enum(['found', 'not_found', 'unavailable'])
    .describe(
      'found: the fields of the call are there. not_found: the entry identifies no single call. For shared pages, guidance lists the choices. unavailable: no usable source for this call.',
    ),
  nearest: z
    .array(z.string())
    .optional()
    .describe(
      'Unless found: up to 5 similar topic codes, or every call number for a shared project link.',
    ),
  guidance: z.string().optional().describe('Unless found: what is wrong and what to do next.'),
});

type CallEntry = z.infer<typeof CallSchema>;

function toFunded({
  funding,
  largest,
  projects,
  source,
}: TopicFunding & { source?: 'portal' }): z.infer<typeof FundedSchema> {
  return {
    source: source ?? 'cordis',
    projects,
    funding: toFunding(funding),
    largest: largest.map(({ grant_cents, ...project }) => ({
      ...project,
      max_eu_contribution_eur: centsToEuros(grant_cents),
    })),
  };
}

function toFoundCall(
  { as_of, record, source }: FoundAnswer,
  funding: (TopicFunding & { source?: 'portal' }) | undefined,
  include: ReadonlySet<Section>,
): FoundCall {
  const { conditions, support, updates } = record;
  return {
    ...toCallFacts(record),
    ...(record.project_details ?? {}),
    description: record.description,
    budget: record.budget,
    grant_agreement_types: record.grant_agreement_types,
    tags: record.tags,
    keywords: record.keywords,
    links: record.links,
    updates_count: updates.length,
    latest_update: updates[0]?.date ?? null,
    ...(include.has('conditions') && { conditions }),
    ...(include.has('support') && { support }),
    ...(include.has('updates') && { updates }),
    funded: funding ? toFunded(funding) : null,
    served_from: source === 'live' ? 'live' : 'daily_copy',
    as_of,
  };
}

// --- Notices ---

/** Says which calls come from the local copy and what is missing from them. */
function copyNotices(found: readonly FoundAnswer[]): (string | null)[] {
  const isTextless = ({ record }: FoundAnswer) =>
    record.description === null && record.conditions === null;
  const say = (answers: readonly FoundAnswer[], sentence: (topics: string) => string) =>
    answers.length === 0 ? null : sentence(listInWords(answers.map(({ record }) => record.topic)));
  const copied = found.filter(({ source }) => source === 'copy');
  const listed = found.filter(({ source }) => source === 'listed');
  return [
    say(
      found.filter(({ source }) => source === 'unreadable'),
      (topics) =>
        `The topic files cannot be read for ${topics}. The local copy may lack details or recent changes. Check the portal page for the full call.`,
    ),
    say(
      found.filter(({ source }) => source === 'unsupported'),
      (topics) =>
        `The portal uses an unsupported format for ${topics}. The local copy may lack details or recent changes. Check the portal page for the full call.`,
    ),
    say(
      copied,
      (topics) =>
        `The portal could not be read, so this comes from the local copy, which can miss the latest changes: ${topics}.`,
    ),
    say(
      copied.filter(isTextless),
      (topics) =>
        `The local copy has no text, conditions, or budget of ${topics}. Repeat the call in a minute to read them from the portal.`,
    ),
    say(
      listed.filter((answer) => !isTextless(answer)),
      (topics) =>
        `The portal gives no details of these at present, so they come from the local copy: ${topics}.`,
    ),
    say(
      listed.filter(isTextless),
      (topics) =>
        `The portal lists ${topics} without details, so there is no text, budget, or conditions to return.`,
    ),
  ];
}

/** Some records have no text. Their conditions link to the document that has it. */
function textlessNotice(
  found: readonly FoundAnswer[],
  include: ReadonlySet<Section>,
): string | null {
  const topics = found.flatMap(({ record: { conditions, description, topic } }) =>
    description === null && conditions !== null ? [topic] : [],
  );
  if (topics.length === 0) return null;
  const conditions = include.has('conditions')
    ? 'The conditions link'
    : 'The conditions, which include adds, link';
  return `The portal gives no text for ${listInWords(topics)}. ${conditions} to the call document that has it.`;
}

function nothingFundedNotice(calls: readonly CallEntry[]): string | null {
  const topics = calls.flatMap(({ funded, topic }) => (funded?.projects === 0 && topic) || []);
  if (topics.length === 0) return null;
  return `No project is published under ${listInWords(topics)} yet. For earlier calls on the subject use euresearch_search_projects with words from the title.`;
}

// --- Rendering ---

function formatBudget({ action, amount_eur, shared_with, year }: FoundCall['budget'][number]) {
  const others =
    shared_with.length > 0
      ? `; the same amount is also for ${formatList(shared_with, 'none')}`
      : '';
  const when = year === null ? 'without a year' : escapeMarkdownInline(year);
  return `- Budget ${when}: ${formatEuros(amount_eur)} for ${escapeMarkdownInline(action)}${others}`;
}

function formatFunded(funded: FoundCall['funded']): string[] {
  if (!funded) return ['- Funded projects: not counted'];
  const { funding, largest, projects } = funded;
  if (projects === 0) {
    return [
      `- Funded projects: none published yet (money_basis: ${funding.money_basis}, source: ${funded.source})`,
    ];
  }
  const which = projects > largest.length ? `the ${largest.length} largest` : 'largest first';
  return [
    `- Grant source: ${funded.source}`,
    `- Funded projects: ${formatCount(projects)}, whole grants together ${formatFunding(funding)}; ${which}:`,
    ...largest.map((project) => {
      const { acronym, coordinator, country, id, max_eu_contribution_eur, title } = project;
      const name = acronym === null ? '' : ` ${escapeMarkdownInline(acronym)}`;
      const grant = project.portal_url
        ? markdownLink(id, project.portal_url)
        : escapeMarkdownInline(id);
      return `  - ${grant}${name}: ${escapeMarkdownInline(title)}; ${formatEuros(max_eu_contribution_eur)}; coordinator ${formatText(coordinator)} (${formatText(country)})`;
    }),
  ];
}

function formatSection(title: string, text: string | null | undefined): string[] {
  if (text === undefined) return [];
  return ['', `### ${title}`, '', text === null ? 'None in this record.' : quoteMarkdown(text)];
}

function formatUpdates(updates: FoundCall['updates']): string[] {
  if (!updates) return [];
  const notices = updates.flatMap(({ date, text }) => [
    '',
    `**${date ?? 'No date'}**`,
    '',
    quoteMarkdown(text),
  ]);
  return ['', '### Updates', ...(notices.length > 0 ? notices : ['', 'None.'])];
}

function formatFoundCall(call: FoundCall): string[] {
  const latest = call.latest_update === null ? '' : `, latest ${call.latest_update}`;
  const origin =
    call.served_from === 'live' ? 'live from the portal' : 'daily_copy, the local copy';
  return [
    ...formatCallFacts(call),
    ...call.budget.map(formatBudget),
    `- Grant agreements: ${formatList(call.grant_agreement_types, 'none')}`,
    ...call.links.map(({ label, url }) => `- Start a proposal: ${markdownLink(label, url)}`),
    `- Tags: ${formatList(call.tags, 'none')}; keywords: ${formatList(call.keywords, 'none')}`,
    `- Updates: ${formatCount(call.updates_count)}${latest}`,
    `- Read: ${origin}, as of ${call.as_of}`,
    ...(call.duration === undefined ? [] : [`- Duration: ${formatText(call.duration)}`]),
    ...(call.run_by === 'projects' ? [] : formatFunded(call.funded)),
    ...formatSection('Text of the call', call.description),
    ...formatSection('Beneficiary administration', call.beneficiary_administration),
    ...formatSection('Further information', call.further_information),
    ...formatSection('Conditions', call.conditions),
    ...formatSection('Support', call.support),
    ...formatUpdates(call.updates),
    ...formatTopicSections(call),
  ];
}

function isFound(entry: CallEntry): entry is CallEntry & FoundCall {
  return entry.outcome === 'found';
}

function formatEntry(entry: CallEntry): string {
  const { guidance, nearest, outcome, requested } = entry;
  const heading = isFound(entry)
    ? formatCallHeading(entry)
    : `${escapeMarkdownInline(requested)}: ${outcome}`;
  const isRenamed = isFound(entry) && entry.topic !== requested;
  const askedFor = isRenamed ? `, asked for as ${escapeMarkdownInline(requested)}` : '';
  return [
    `## ${heading}`,
    ...(isFound(entry) ? [`- Outcome: ${outcome}${askedFor}`] : []),
    ...(guidance ? [escapeMarkdownInline(guidance)] : []),
    ...(nearest?.length ? [`- Nearest codes: ${formatList(nearest, 'none')}`] : []),
    ...(isFound(entry) ? formatFoundCall(entry) : []),
  ].join('\n');
}

export const getCalls = tool('euresearch_get_calls', {
  title: 'Read EU calls for proposals',
  description:
    'Read EU calls for proposals in full by topic code or portal link, including deadlines, budget by year, grant size, submission pages and projects funded under the topic. Set include for conditions (eligibility, page limits, funding rules), support documents, updates, Commission answers (questions) or organizations seeking partners (partner_search). For cascade funding, send the project call number or portal link to read its daily copy with duration, administration and application instructions. Find open, upcoming and closed calls with euresearch_search_calls.',
  annotations: { readOnlyHint: true, openWorldHint: true },
  input: z.object({
    topics: z
      .array(LinkText)
      .min(1)
      .max(MAX_NAMED_RECORDS)
      .describe(
        'Topic codes in any letter case, such as HORIZON-CL5-2027-02-D2-06, project call numbers, or links to their pages on ec.europa.eu. A shared project link gives the call numbers to choose from. The first 5 are read and the rest come back in deferred.',
      ),
    include: z
      .array(z.enum(SECTIONS))
      .max(MAX_LISTED_VALUES)
      .default([])
      .describe(
        'Add conditions, support documents or dated updates such as evaluation results. For EU topics, questions adds all Commission answers and partner_search adds organization announcements with unverified text.',
      ),
    partner_limit: z
      .number()
      .min(1)
      .default(20)
      .describe(
        'Organization announcements per topic with partner_search. Default 20, at most 100.',
      ),
    partner_offset: z
      .number()
      .min(0)
      .default(0)
      .describe('Announcements to skip on each topic, from partner_search.next_offset.'),
  }),
  output: z.object({
    has_more: z
      .literal(true)
      .optional()
      .describe(
        'At least one topic has more partner announcements. Pass its partner_search.next_offset as partner_offset. Independent of deferred topics.',
      ),
    calls: z
      .array(CallSchema.describe('A topic with its outcome.'))
      .describe('One entry per topic read, in the order asked.'),
    deferred: z
      .array(z.string())
      .describe('Entries of topics that were not read. Send them in another call.'),
  }),
  enrichment: {
    notice: CONTEXT_FIELDS.notice,
    source: CONTEXT_FIELDS.source,
    mirror_as_of: CONTEXT_FIELDS.mirror_as_of,
  },
  enrichmentTrailer: {
    notice: CONTEXT_TRAILER.notice,
    source: CONTEXT_TRAILER.source,
    mirror_as_of: CONTEXT_TRAILER.mirror_as_of,
  },
  errors: [
    {
      reason: 'unsupported_topic_format',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The topic files use an unsupported format and there is no stored copy.',
      retryable: false,
      recovery: 'Read the topic on the EU Funding & Tenders Portal.',
      thrownBy: 'service',
    },
    {
      reason: 'portal_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The portal gave no live answer for any topic and there is no stored copy of them.',
      retryable: true,
      recovery: 'Try again in a minute, or find the topic with euresearch_search_calls.',
    },
    {
      reason: 'limit_above_cap',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A count is above its cap, on a server set to refuse it rather than lower it.',
      retryable: false,
      recovery: 'Lower the value to the cap named in this message.',
    },
  ],

  async handler(input, ctx) {
    const call = startCall(ctx);
    // A topic that is named twice, in whatever form, is read once.
    const byCode = Map.groupBy(input.topics, (entry) => readCallKey(entry) ?? entry);
    const entries = [...byCode.values()].flatMap(([entry]) => entry ?? []);
    const { deferred, notice, read } = applyListLimit(entries, MAX_TOPICS, 'topics');
    const include = new Set(input.include);
    const partners = include.has('partner_search')
      ? applyCountLimit(input.partner_limit, 100, 'partner_limit')
      : null;
    const { answers, datasets } = await readTopics(read, call);

    const found = answers.filter((answer) => answer.outcome === 'found');
    const records = found.map(({ record }) => record);
    const eu = records.filter((record) => record.run_by !== 'projects');
    const questions = include.has('questions');
    const [funded, extras] = await Promise.all([
      readFundedTopics(eu, LARGEST_PROJECTS, call),
      readTopicExtras(
        eu,
        {
          largest: LARGEST_PROJECTS,
          questions,
          partners: partners && {
            limit: partners.limit,
            offset: applyOffset(input.partner_offset),
          },
        },
        call,
      ),
    ]);
    const calls = answers.map((answer): CallEntry => {
      if (answer.outcome !== 'found') return answer;
      const { outcome, record, requested } = answer;
      const extra = record.run_by === 'projects' ? undefined : extras.topics.get(record.topic);
      const funding = extra ? (extra.funding ?? funded.topics.get(record.topic)) : undefined;
      return { requested, outcome, ...toFoundCall(answer, funding, include), ...extra?.sections };
    });
    ctx.enrich({
      notice: joinNotices({
        scope: [
          ...copyNotices(found),
          funded.notice,
          ...extras.notices,
          eu.length !== records.length && (questions || partners)
            ? 'Questions and partner search apply only to EU topics and are omitted for project calls.'
            : null,
        ],
        limits: [
          notice,
          partners?.notice
            ? `Partner search: at most ${partners.limit} announcements per topic were returned for the requested ${input.partner_limit}.`
            : null,
        ],
        filters: [
          leftOpenNotice(records),
          textlessNotice(found, include),
          found.length > 0 ? DEADLINE_NOTICE : null,
        ],
        zeroHits: nothingFundedNotice(calls),
      }),
      source: funded.datasets.length > 0 ? ['portal', 'cordis_mirror'] : ['portal'],
      mirror_as_of: mirrorAsOf([...datasets, ...funded.datasets]),
    });
    ctx.log.info('Read calls.', { asked: read.length, found: found.length });
    const more = calls.some((entry) => entry.partner_search?.next_offset !== undefined);
    return { calls, deferred, ...(more && { has_more: true as const }) };
  },

  format: ({ calls, deferred, has_more }) => [
    {
      type: 'text',
      text: [
        ...calls.map(formatEntry),
        ...(has_more
          ? ['**has_more: true** — Continue each topic with its partner_search.next_offset.']
          : []),
        ...(deferred.length > 0
          ? [`**Not read yet, in deferred:** ${formatList(deferred, 'none')}`]
          : []),
      ].join('\n\n'),
    },
  ],
});
