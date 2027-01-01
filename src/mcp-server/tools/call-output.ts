/**
 * @fileoverview The facts of a call topic as `euresearch_search_calls` and `euresearch_get_calls`
 * both return them: one schema, one mapping from what the services give, and one rendering.
 * @module mcp-server/tools/call-output
 */

import { z } from '@cyanheads/mcp-ts-core';
import { escapeMarkdownInline, markdownLink } from '@cyanheads/mcp-ts-core/utils';
import {
  CALL_OPERATORS,
  CALL_STAGES,
  CALL_STATUSES,
  type CallSummary,
} from '@/services/calls/types.js';
import { portalTopicUrl, projectCallUrl } from '@/services/mirror/programmes.js';
import { countOf, formatCount, formatEuros } from './money.js';
import { formatList, formatText } from './project-output.js';

/** Fields that every call a tool returns has. A tool adds its own with `.extend()`. */
export const CallFactsSchema = z.object({
  topic: z
    .string()
    .describe('EU topic code or project call number, accepted by euresearch_get_calls.'),
  run_by: z
    .enum(CALL_OPERATORS)
    .describe('eu for an EU topic, projects for a call run by an EU-funded project.'),
  project: z
    .object({
      id: z.string().describe('Grant number of the project running the call.'),
      acronym: z.string().describe('Acronym of the project.'),
      topic: z
        .string()
        .nullable()
        .describe('Original topic under which the project was funded, where published.'),
    })
    .optional()
    .describe('The project running a cascade funding call.'),
  title: z.string().nullable().describe('Title.'),
  call_code: z.string().nullable().describe('Code of the call that the topic belongs to.'),
  call_title: z.string().nullable().describe('Title of that call.'),
  programme: z
    .string()
    .nullable()
    .describe('Portal code of the EU programme, such as HORIZON, ERASMUS, or LIFE.'),
  programme_name: z.string().nullable().describe('Name of the programme.'),
  status: z
    .enum(CALL_STATUSES)
    .nullable()
    .describe(
      'As the portal gives it. open: takes proposals now. upcoming: announced and not open yet. closed: over. One that is open or upcoming with deadlines but no next_deadline is over too.',
    ),
  opens: z.string().nullable().describe('Day on which it opens or opened.'),
  next_deadline: z
    .string()
    .nullable()
    .describe(
      'Next deadline, as a day in Brussels. Null when every listed one has passed or none is listed.',
    ),
  deadlines: z.array(z.string()).describe('Every listed deadline, past ones included.'),
  stages: z
    .enum(CALL_STAGES)
    .nullable()
    .describe(
      'single: one full proposal. two: a short proposal by the first deadline, then a full one if invited. multiple_cutoffs: proposals are collected at each deadline. continuous: proposals are taken at any time until the deadline. Null when not known.',
    ),
  action_types: z
    .array(z.string())
    .describe(
      'Types of action, such as HORIZON-RIA. euresearch_list_reference explains them under topic action_types.',
    ),
  budget_eur: z
    .number()
    .nullable()
    .describe(
      'Budget in euros over all years. For project calls this covers the whole call. Null when missing, when the copy has no details or when the topics sharing an amount cannot be confirmed.',
    ),
  budget_shared: z
    .boolean()
    .describe(
      'True when other topics draw on the same budget, so budgets of topics must not be added up.',
    ),
  expected_grants: z
    .number()
    .nullable()
    .describe('Grants the call expects to award. Null for project calls and when not stated.'),
  grant_size_eur: z
    .object({
      min: z.number().nullable().describe('Smallest, in euros.'),
      max: z.number().nullable().describe('Largest, in euros.'),
    })
    .describe(
      'EU contribution expected for one grant. Both bounds are null for project calls and when not stated.',
    ),
  portal_url: z.string().describe('Page of the topic on the EU Funding & Tenders Portal.'),
});

type CallFacts = z.infer<typeof CallFactsSchema>;

/** What the call list always has and a live record can lack. */
type Omissible = 'call_code' | 'call_title' | 'programme' | 'programme_name' | 'status' | 'title';

/** The facts of a call as the services give them. */
export type CallSource = Omit<CallSummary, Omissible | 'summary'> & {
  [Field in Omissible]: CallSummary[Field] | null;
};

/** Whether every deadline of a call is past although the portal does not mark it closed. */
export function isLeftOpen({ deadlines, next_deadline, status }: CallSource): boolean {
  return status !== 'closed' && next_deadline === null && deadlines.length > 0;
}

/** Says which calls of an answer cannot be applied to any more although their status is another one. */
export function leftOpenNotice(calls: readonly CallSource[]): string | null {
  const over = calls.filter(isLeftOpen);
  if (over.length === 0) return null;
  const [are, them] = over.length === 1 ? ['is', 'it'] : ['are', 'them'];
  return `${countOf(over.length, 'call', 'calls')} here ${are} over although the portal still marks ${them} open or upcoming: every deadline that it gives is past.`;
}

/** The facts as tools return them. */
export function toCallFacts(call: CallSource): CallFacts {
  return {
    topic: call.topic,
    run_by: call.run_by ?? 'eu',
    ...(call.project && { project: call.project }),
    title: call.title,
    call_code: call.call_code,
    call_title: call.call_title,
    programme: call.programme,
    programme_name: call.programme_name,
    status: call.status,
    opens: call.opens,
    next_deadline: call.next_deadline,
    deadlines: call.deadlines,
    stages: call.stages,
    action_types: call.action_types,
    budget_eur: call.budget_eur,
    budget_shared: call.budget_shared,
    expected_grants: call.expected_grants,
    grant_size_eur: { min: call.min_grant_eur, max: call.max_grant_eur },
    portal_url: call.project_page ? projectCallUrl(call.project_page) : portalTopicUrl(call.topic),
  };
}

/** Said beside every answer that shows a deadline. */
export const DEADLINE_NOTICE =
  'Deadlines are dates in Brussels. Confirm the hour in the call on the portal.';

/** Heading text of a call: its topic code and title. */
export function formatCallHeading({ title, topic }: CallFacts): string {
  return `${escapeMarkdownInline(topic)}: ${formatText(title)}`;
}

function formatDeadlines({ deadlines, next_deadline }: CallFacts): string {
  if (deadlines.length === 0) return 'no deadline listed';
  const next = next_deadline === null ? 'no deadline left' : `next deadline ${next_deadline}`;
  const isListed = deadlines.length === 1 && deadlines[0] === next_deadline;
  return isListed ? next : `${next}; all deadlines: ${deadlines.join(', ')}`;
}

function formatGrantSize({ max, min }: CallFacts['grant_size_eur']): string {
  if (min === null && max === null) return 'not given';
  if (min === max) return formatEuros(min);
  if (min === null) return `up to ${formatEuros(max)}`;
  if (max === null) return `from ${formatEuros(min)}`;
  return `${formatEuros(min)} to ${formatEuros(max)}`;
}

/** A code and its name side by side. Names of programmes often end in the code in parentheses. */
function formatNamed(code: string | null, name: string | null): string {
  return code === name ? formatText(code) : `${formatText(code)}, ${formatText(name)}`;
}

/** Every field that {@link formatCallHeading} leaves out, as list items. */
export function formatCallFacts(call: CallFacts): string[] {
  const shared = call.budget_shared
    ? ' shared with other topics, so not to be added to theirs (budget_shared)'
    : '';
  const grants = call.expected_grants === null ? 'not given' : formatCount(call.expected_grants);
  return [
    `- Status: ${call.status ?? 'not published'}; ${formatDeadlines(call)}; opening day ${call.opens ?? 'not published'}; stages: ${call.stages ?? 'not known'}`,
    `- Budget: ${formatEuros(call.budget_eur, 'not given')}${shared}; grants expected: ${grants}; EU contribution per grant: ${formatGrantSize(call.grant_size_eur)}`,
    `- Programme: ${formatNamed(call.programme, call.programme_name)}; call: ${formatNamed(call.call_code, call.call_title)}`,
    `- Types of action: ${formatList(call.action_types, 'none listed')}`,
    `- Run by: ${call.run_by}${call.project ? `; ${formatText(call.project.acronym)} (${formatText(call.project.id)}), funded under topic ${formatText(call.project.topic)}` : ''}`,
    `- ${markdownLink('Portal page', call.portal_url)}`,
  ];
}
