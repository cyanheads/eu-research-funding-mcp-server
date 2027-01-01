/**
 * @fileoverview Reads the portal's file of one topic into a {@link LiveCall}.
 *
 * Files of topics before 2021 differ from newer ones: their dates are text, their amounts numbers,
 * their deadline model also stands on each action, and they state no number or size of grants.
 * @module services/calls/topic-details
 */

import { z } from '@cyanheads/mcp-ts-core';
import { sumPublished } from '@/services/cordis/share-sums.js';
import { summarize } from './call-text.js';
import { htmlToMarkdown } from './html-to-markdown.js';
import {
  callStages,
  callStatus,
  distinctTexts,
  Line,
  leadingStatus,
  Notice,
  portalDate,
  programmeCode,
  readUpdates,
  sharedDeadlineModel,
} from './portal-fields.js';
import type { BudgetLine, CallLink, CallStatus, LiveCall } from './types.js';

const Text = Line.nullish();
const Html = z.string().nullish();
const DateValue = z.union([z.string(), z.number()]);
const Amount = z.union([z.string(), z.number()]).nullish();
const Named = z.object({ abbreviation: Text, description: Text });

const Action = z.object({
  status: Named.nullish(),
  types: z
    .array(
      z.union([
        z.object({ typeOfAction: Text }),
        Line.transform((typeOfAction) => ({ typeOfAction })),
      ]),
    )
    .nullish(),
  plannedOpeningDate: DateValue.nullish(),
  submissionProcedure: Named.nullish(),
  deadlineDates: z.array(DateValue).nullish(),
});

const BudgetAction = z.object({
  action: Line,
  deadlineModel: Text,
  budgetYearMap: z.record(Line, Amount).nullish(),
  expectedGrants: Amount,
  minContribution: Amount,
  maxContribution: Amount,
});

const Link = z.object({
  url: Text,
  criterionCode: Text,
  criterionDescription: Text,
  mgaCode: Text,
  mgaDescription: Text,
});

/** The part of a topic's file that is read. Everything but the topic code can be missing. */
export const TopicFile = z.object({
  TopicDetails: z.object({
    identifier: Line,
    title: Text,
    callIdentifier: Text,
    callTitle: Text,
    frameworkProgramme: Named.nullish(),
    topicMGAs: z.array(Named).nullish(),
    keywords: z.array(z.string()).nullish(),
    tags: z.array(z.string()).nullish(),
    actions: z.array(Action).nullish(),
    latestInfos: z.array(Notice).nullish(),
    budgetOverviewJSONItem: z
      .object({
        budgetTopicActionMap: z
          .record(z.string(), z.union([z.array(BudgetAction), BudgetAction]))
          .nullish(),
      })
      .nullish(),
    description: Html,
    conditions: Html,
    supportInfo: Html,
    links: z.array(Link).nullish(),
    callDetailsJSONItem: z.object({ latestInfos: z.array(Notice).nullish() }).nullish(),
  }),
});

type TopicDetails = z.infer<typeof TopicFile>['TopicDetails'];
type Action = z.infer<typeof Action>;
type BudgetAction = z.infer<typeof BudgetAction>;

function markdown(html: string | null | undefined): string | null {
  return htmlToMarkdown(html ?? '') || null;
}

/** A stated amount or number. The portal writes 0 for one that the call does not state. */
function stated(value: string | number | null | undefined): number | null {
  const number = Number(value ?? 0);
  return Number.isFinite(number) && number > 0 ? number : null;
}

// --- Dates and status ---

/** Every day among the dates, earliest first. Null without a date or when one of them cannot be read. */
function days(dates: readonly (string | number)[]): string[] | null {
  const read = dates.map(portalDate);
  if (read.length === 0 || read.includes(null)) return null;
  return [...new Set(read.filter((day) => day !== null))].sort();
}

function statusOf(action: Action): CallStatus | null {
  return callStatus(action.status?.abbreviation ?? '');
}

/** Opening day of the actions that share the topic's status, the first when they have several. */
function openingDay(actions: readonly Action[], status: CallStatus | null): string | null {
  const openings = actions
    .filter((action) => statusOf(action) === status)
    .flatMap(({ plannedOpeningDate }) => plannedOpeningDate ?? []);
  return days(openings)?.[0] ?? null;
}

// --- Budget ---

/** One amount per year of a call's budget that applies to a topic. */
interface BudgetEntry {
  /**
   * Actions of the topic. Each repeats the amounts of the entry, while the number and the size of
   * grants are the action's own: entries that many topics share state a different one for each.
   */
  own: BudgetAction[];
  /** Codes of the other topics whose actions the same amounts are for. */
  sharedWith: string[];
}

/**
 * The entries of a call's budget that apply to one topic. An entry holds every action that shares
 * its amounts. An action's text is the topic code, ` - `, and the type of action.
 */
function topicEntries(topic: string, entries: readonly BudgetAction[][]): BudgetEntry[] {
  const isOwn = ({ action }: BudgetAction) =>
    action.toLowerCase().startsWith(`${topic} - `.toLowerCase());
  return entries.flatMap((actions) => {
    const own = actions.filter(isOwn);
    if (own.length === 0) return [];
    const others = actions.filter((action) => !isOwn(action));
    return [{ own, sharedWith: distinctTexts(others.map(({ action }) => action.split(' - ')[0])) }];
  });
}

/**
 * One line per amount, by year, with those of no year last. Every action of an entry repeats its
 * amounts, so a topic with several types of action in one entry gets a line that names them all.
 */
function budgetLines(topic: string, entries: readonly BudgetEntry[]): BudgetLine[] {
  const lines = entries.flatMap(({ own, sharedWith }) => {
    const types = own.map(({ action }) => action.slice(`${topic} - `.length));
    const action = `${topic} - ${distinctTexts(types).join('; ')}`;
    return Object.entries(own[0]?.budgetYearMap ?? {}).flatMap(([year, value]) => {
      const amount = stated(value);
      if (amount === null) return [];
      const statedYear = year === '0' ? null : year;
      return [{ action, amount_eur: amount, shared_with: sharedWith, year: statedYear }];
    });
  });
  // The file has the entries in the order of their numbers, in which 2020 can come before 2018.
  return lines.sort((a, b) => (a.year ?? '9999').localeCompare(b.year ?? '9999'));
}

/** Sum of the known values, to the cent. Null when none is known. */
function sum(values: readonly (number | null)[]): number | null {
  const total = sumPublished(values);
  return total === null ? null : Math.round(total * 100) / 100;
}

/** The smallest and largest grant over the topic's actions. */
function grantSize(actions: readonly BudgetAction[]) {
  const smallest = actions.flatMap(({ minContribution }) => stated(minContribution) ?? []);
  const largest = actions.flatMap(({ maxContribution }) => stated(maxContribution) ?? []);
  return {
    min_grant_eur: smallest.length === 0 ? null : Math.min(...smallest),
    max_grant_eur: largest.length === 0 ? null : Math.max(...largest),
  };
}

// --- Lists ---

/** A submission page, labelled as the portal labels its button. None without a usable address. */
function submissionPage(link: z.infer<typeof Link>): CallLink[] {
  const { url } = link;
  if (!url || url.includes(' ')) return [];
  const named = [
    [link.criterionDescription, link.criterionCode],
    [link.mgaDescription, link.mgaCode],
  ].map(([name, code]) => distinctTexts([name, code && `[${code}]`]).join(' '));
  return [{ label: distinctTexts(named).join(', ') || url, url }];
}

/**
 * Notices of the topic and of its call. Files of topics before 2021 keep the call's notices, such as
 * its results, apart from the topic's, and newer files repeat them in both places.
 */
function notices({ latestInfos, callDetailsJSONItem }: TopicDetails): Notice[] | null {
  const ofCall = callDetailsJSONItem?.latestInfos;
  if (!latestInfos && !ofCall) return null;
  const all = [...(latestInfos ?? []), ...(ofCall ?? [])];
  return [...new Map(all.map((notice) => [JSON.stringify(notice), notice])).values()];
}

/** Resolve a sole object only against the exact call from the grant list. The action's own terms stay with its named topic. */
export function withCallBudget(
  live: LiveCall,
  listedCode: string,
  members: readonly string[],
): LiveCall {
  const candidate = live.candidate_budget;
  if (!candidate || !listedCode || listedCode.toLowerCase() !== live.call_code?.toLowerCase())
    return live;
  const codes = new Map(members.map((topic) => [topic.toLowerCase(), topic]));
  const key = live.topic.toLowerCase();
  if (!codes.has(key) || !codes.has(candidate.topic.toLowerCase())) return live;
  codes.delete(key);
  const shared_with = [...codes.values()];
  const budget = candidate.lines.map((line) => ({
    ...line,
    shared_with,
    action: shared_with.length ? `${listedCode} (call total)` : line.action,
  }));
  return {
    ...live,
    budget,
    budget_eur: sum(budget.map((line) => line.amount_eur)),
    budget_shared: budget.length > 0 && shared_with.length > 0,
  };
}

/** The topic as the portal's file gives it. */
export function readTopicDetails(topic: TopicDetails): LiveCall {
  const { actions, links, topicMGAs, keywords, tags } = topic;
  const statuses = actions?.map(statusOf).filter((status) => status !== null) ?? [];
  const status = leadingStatus(statuses);
  const callBudget = Object.values(topic.budgetOverviewJSONItem?.budgetTopicActionMap ?? {});
  const single =
    callBudget.length === 1 && !Array.isArray(callBudget[0]) ? callBudget[0] : undefined;
  const named = single?.action.split(' - ')[0];
  const entries = topicEntries(
    topic.identifier,
    callBudget.map((entry) => (Array.isArray(entry) ? entry : [entry])),
  );
  const own = entries.flatMap((entry) => entry.own);
  const budget =
    callBudget.length === 0 ? null : budgetLines(topic.identifier, single ? [] : entries);
  const updates = notices(topic);
  const deadlineModel = sharedDeadlineModel(
    own.length > 0
      ? own.map((action) => action.deadlineModel)
      : (actions ?? []).map((action) => action.submissionProcedure?.abbreviation),
  );
  const description = markdown(topic.description);
  return {
    topic: topic.identifier,
    title: topic.title || null,
    call_code: topic.callIdentifier || null,
    call_title: topic.callTitle || null,
    programme: programmeCode(topic.frameworkProgramme?.abbreviation ?? '') || null,
    programme_name: topic.frameworkProgramme?.description || null,
    status,
    opens: openingDay(actions ?? [], status),
    deadlines: days(actions?.flatMap(({ deadlineDates }) => deadlineDates ?? []) ?? []),
    deadline_model: deadlineModel,
    stages: callStages(deadlineModel),
    action_types: actions
      ? distinctTexts(
          actions.flatMap(
            ({ types }) => types?.map((type) => type.typeOfAction?.trim().split(' ')[0]) ?? [],
          ),
        )
      : null,
    grant_agreement_types: topicMGAs
      ? distinctTexts(topicMGAs.map(({ abbreviation }) => abbreviation))
      : null,
    budget,
    ...(single &&
      named &&
      single.action.includes(' - ') && {
        candidate_budget: {
          topic: named,
          lines: budgetLines(named, [{ own: [single], sharedWith: [] }]),
        },
      }),
    budget_eur: sum(budget?.map((line) => line.amount_eur) ?? []),
    budget_shared: budget?.some((line) => line.shared_with.length > 0) ?? false,
    expected_grants: sum(own.map((action) => stated(action.expectedGrants))),
    ...grantSize(own),
    keywords: keywords ? distinctTexts(keywords) : null,
    tags: tags ? distinctTexts(tags) : null,
    links: links ? links.flatMap(submissionPage) : null,
    updates: updates && readUpdates(updates, htmlToMarkdown),
    summary: summarize(description),
    description,
    conditions: markdown(topic.conditions),
    support: markdown(topic.supportInfo),
  };
}
