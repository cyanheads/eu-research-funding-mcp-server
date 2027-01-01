/**
 * @fileoverview Finds the code in what a caller sends for a call: the code itself or its start, a
 * link to its page, or a heading that starts with it. Only the code goes on, never the link.
 * @module services/text/topic-code
 */

import { codeKey, decodePercent, withoutTrailing } from './normalize.js';

/** Characters of the codes on the portal. A few end in a hyphen, and a few have no digit. */
const CODE = /^[A-Z0-9][A-Z0-9.-]*$/;

/** The part of a portal address that comes before the code of a topic. */
const BEFORE_CODE = /^topic-?details$|^topics$/i;

/** Whether text cannot be mistaken for an ordinary word: `ERC-2027-STG` and `BBI.2018.SO1.D1`. */
function isUnmistakable(text: string): boolean {
  return CODE.test(text) && /\d/.test(text) && /[A-Z]/.test(text) && /[.-]/.test(text);
}

/** What stands between two words of a text or its Markdown. No code holds any of it. */
const BETWEEN_WORDS = /[\s()[\]{}<>"'`*_|]+/;

/** A code without the punctuation around it, or the file type of an address after it. */
function bareCode(text: string): string {
  const start = codeKey(text).replace(/^[([{<"'`*_|]+/, '');
  return withoutTrailing(start, '])}>"\'`*_|.,:;!?/').replace(/\.(?:HTML?|JSON)$/, '');
}

/** The text as a portal address, with or without its scheme, or null for anything else. */
function portalAddress(text: string): URL | null {
  const address = /^(?:[\w-]+\.)*ec\.europa\.eu\//i.test(text) ? `https://${text}` : text;
  if (!/^https?:\/\//i.test(address)) return null;
  const url = URL.parse(address);
  return url && /(?:^|\.)ec\.europa\.eu$/.test(url.hostname) ? url : null;
}

/** The code in the path, the query, or the `;name=value` parts of an address. */
function codeInAddress(url: URL): string | null {
  // Older project calls link to individual records by their Search API reference.
  const individual = /\/topicDetails\/(\d+)COMPETITIVE_CALLen\/?$/i.exec(url.pathname)?.[1];
  if (individual) return individual;
  const parts = `${url.pathname}/${url.search}/${url.hash}`.split(/[/;?&#=]/).map(decodePercent);
  const named = parts.find((_, at) => BEFORE_CODE.test(parts[at - 1] ?? ''));
  if (named && CODE.test(bareCode(named))) return bareCode(named);
  return parts.map(bareCode).findLast(isUnmistakable) ?? null;
}

/** The code that a heading such as `CODE: Title` starts with, or the one code among the words of a text. */
function codeInWords(text: string): string | null {
  const codes = text.split(BETWEEN_WORDS).map(bareCode).filter(isUnmistakable);
  const [heading] = /^\S+(?=:\s|\s+\p{Pd}\s)/u.exec(text) ?? [];
  const [first, another] = new Set(codes);
  const isFirst = heading !== undefined && first !== undefined && codeKey(heading).includes(first);
  return another === undefined || isFirst ? (first ?? null) : null;
}

/**
 * The topic code in a caller's text, in upper case. Null when it holds none, or several without
 * being a heading, since one entry stands for one topic.
 */
export function readTopicCode(input: string): string | null {
  const text = input.trim();
  const address = portalAddress(text);
  if (address) return codeInAddress(address);
  const code = bareCode(text);
  return CODE.test(code) ? code : codeInWords(text);
}

/** Project pages identify a group of calls. Their keys stay distinct from individual call numbers. */
export function projectPage(input: string): string | null {
  const address = portalAddress(input.trim());
  if (!address) return null;
  const parts = address.pathname.split(/[;/]/).map(decodePercent);
  const at = parts.findIndex((part) => part.toLowerCase() === 'competitive-calls-cs');
  const page = parts[at + 1];
  return at >= 0 && page && /^\d+$/.test(page) ? page : null;
}

/** A lookup key for get_calls only. Other tools take EU topic codes. */
export function readCallKey(input: string): string | null {
  const page = projectPage(input);
  return page ? `page:${page}` : readTopicCode(input);
}

/** True for both individual project call numbers and grouped portal pages. */
export function isProjectCallKey(key: string): boolean {
  return key.startsWith('page:') || /^\d+$/.test(key);
}

/**
 * What the codes that a filter asks for start with: the code in a portal link, else the text as a
 * code, without the asterisk that some callers put after it, or a slash. Empty when nothing is left.
 */
export function readCodeStart(input: string): string {
  const address = portalAddress(input.trim());
  return (address && codeInAddress(address)) ?? withoutTrailing(codeKey(input), '*/ ');
}

/** Literal CORDIS codes can include spaces, plus signs and final dots. Only portal links need parsing. */
export function exactTopicKey(input: string): string {
  const address = portalAddress(input.trim());
  return address ? (codeInAddress(address) ?? '') : codeKey(input);
}
