/**
 * @fileoverview Turns rows of `call_topic` and `call_detail` into the calls that reads return.
 * @module services/calls/call-rows
 */

import { callStages } from './portal-fields.js';
import type {
  BudgetLine,
  CallLink,
  CallStatus,
  CallSummary,
  CallUpdate,
  StoredCall,
} from './types.js';

/** Columns of `call_topic`, with the alias `t`, that {@link toCallSummary} reads. */
export const CALL_SUMMARY_COLUMNS = `
  t.pk, t.topic, t.title, t.call_code, t.call_title, t.programme, t.programme_name, t.status,
  t.opens, t.deadlines, t.deadline_model, t.action_types, t.budget_eur, t.budget_shared,
  t.expected_grants, t.min_grant_eur, t.max_grant_eur, t.summary`;

export interface CallSummaryRow {
  action_types: string;
  budget_eur: number | null;
  budget_shared: number;
  call_code: string;
  call_title: string;
  deadline_model: string | null;
  deadlines: string;
  expected_grants: number | null;
  max_grant_eur: number | null;
  min_grant_eur: number | null;
  opens: string | null;
  pk: number;
  programme: string;
  programme_name: string;
  status: CallStatus;
  summary: string | null;
  title: string;
  topic: string;
}

/**
 * Columns that {@link toStoredCall} reads: those of the summary, the rest of the topic, and its
 * detail with the alias `d`, which is all null for a topic without one.
 */
export const STORED_CALL_COLUMNS = `
  ${CALL_SUMMARY_COLUMNS}, t.mga, t.tags, t.keywords,
  d.description, d.conditions, d.support, d.budget, d.links, d.fetched_at`;

export interface StoredCallRow extends CallSummaryRow {
  budget: string | null;
  conditions: string | null;
  description: string | null;
  fetched_at: string | null;
  keywords: string;
  links: string | null;
  mga: string;
  support: string | null;
  tags: string;
}

/** Reads a JSON column. The loader wrote it from a list of the same type. */
export function listOf<T>(json: string): T[] {
  return JSON.parse(json) as T[];
}

/** The earliest deadline in a `deadlines` column on or after a day. The column lists them in order. */
export function nextDeadline(deadlines: string, today: string): string | null {
  return listOf<string>(deadlines).find((deadline) => deadline >= today) ?? null;
}

export function toCallSummary(row: CallSummaryRow, today: string): CallSummary {
  return {
    topic: row.topic,
    title: row.title,
    call_code: row.call_code,
    call_title: row.call_title,
    programme: row.programme,
    programme_name: row.programme_name,
    status: row.status,
    opens: row.opens,
    next_deadline: nextDeadline(row.deadlines, today),
    deadlines: listOf<string>(row.deadlines),
    stages: callStages(row.deadline_model),
    action_types: listOf<string>(row.action_types),
    budget_eur: row.budget_eur,
    budget_shared: row.budget_shared === 1,
    expected_grants: row.expected_grants,
    min_grant_eur: row.min_grant_eur,
    max_grant_eur: row.max_grant_eur,
    summary: row.summary,
  };
}

export function toStoredCall(row: StoredCallRow, updates: CallUpdate[], today: string): StoredCall {
  return {
    ...toCallSummary(row, today),
    description: row.description,
    conditions: row.conditions,
    support: row.support,
    budget: listOf<BudgetLine>(row.budget ?? '[]'),
    links: listOf<CallLink>(row.links ?? '[]'),
    detail_fetched_at: row.fetched_at,
    grant_agreement_types: listOf<string>(row.mga),
    tags: listOf<string>(row.tags),
    keywords: listOf<string>(row.keywords),
    updates,
  };
}
