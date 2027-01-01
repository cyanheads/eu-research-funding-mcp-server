/**
 * @fileoverview Table definitions of the three SQLite files. The build job runs `CORDIS_DDL` and
 * `CALLS_DDL` inside its load transaction, and `STATE_DDL` runs on every open of `state.sqlite`.
 * Every statement is `IF NOT EXISTS`, so running one twice changes nothing.
 *
 * Conventions: money is integer euro cents in `cordis.sqlite` and euros in `calls.sqlite`, where
 * amounts are what a call text states. Dates are `YYYY-MM-DD` text, flags are 0 or 1, and an
 * unpublished value is NULL, never an empty string or a zero. Tables are STRICT, so a value of the
 * wrong type fails the load.
 * @module services/mirror/schema
 */

import type { SqliteHandle } from '@cyanheads/mcp-ts-core/mirror';

/** Names the directory the files live in. A change to any table raises it, and the copy is rebuilt. */
export const MIRROR_SCHEMA_VERSION = 2;

/**
 * Tokenizer of project, document, and call text: English stemming, accents ignored. What goes into
 * an index is `searchForm()` of the published text, and queries are folded the same way.
 */
const TEXT_TOKENIZER = 'porter unicode61 remove_diacritics 2';

/** Tokenizer of organization names: accents ignored, no stemming. */
const NAME_TOKENIZER = 'unicode61 remove_diacritics 2';

/** Datasets with a queryable copy, in both data files. The row is written with the data it describes. */
const LOADED_TABLE = `
CREATE TABLE IF NOT EXISTS loaded (
  dataset TEXT PRIMARY KEY,
  source_last_modified TEXT,
  source_etag TEXT,
  loaded_at TEXT NOT NULL,
  rows INTEGER NOT NULL,
  revision INTEGER NOT NULL
) STRICT;
`;

/**
 * `cordis.sqlite`. Keys of `project`, `project_text`, `project_fts`, and `participation` come from
 * `programmeKey()`, and keys of `doc`, `doc_text`, and `doc_fts` from `documentKey()`, so one key
 * range selects or deletes a programme.
 *
 * Columns with a derived form:
 * - `*_key` of a title or city is `nameKey()` of the published text, and of an organization's name
 *   `organizationKey()`. `acronym_key` is `acronymKey()`, `vat_key` is `vatKey()`, and `code_key` is
 *   `codeKey()`.
 * - `org.org_key` is the PIC, or `n:<name_key>|<country>` for an organization without one. A
 *   participant without a PIC and without a name is a row of its own, `u:<participation.pk>`. The
 *   `name_key` of a row without a name is empty, and it has no entry in `org_fts`.
 * - A search by words reads `org.name_key` and `org.short_names`: `short_key`, the newest one, and the
 *   keys of those older short names that `isUsualName()` keeps, each on its own line.
 * - `org.identity_key` is `name_key` through `withoutDigraphs()`.
 * - `org.identity_id` is the `org_id` of the record that stands for the organization, which is the
 *   record itself unless it was joined to one with a PIC. `org.project_count` counts the projects of
 *   the record alone. Both cover every loaded programme and change with each load.
 * - `topic.title` is NULL for a code that stands for several topics, as some do in FP2 to FP4.
 *   `project_topic.title` is the title published with that project.
 * - `participation.ord` is below 1 for some participants of FP7 who mostly left the project. They
 *   come after the others.
 * - `participation.share_cents` is `shareOf()`, and NULL throughout a project whose grant is above
 *   zero while every share is zero.
 * - `project.coord_pk` is the `participation.pk` of the first coordinator row. `n_part` counts
 *   participations and `n_org` distinct organizations.
 * - `project_part.counted` is 1 for the main part and recorded parts below it in the code tree.
 */
export const CORDIS_DDL = `
CREATE TABLE IF NOT EXISTS project (
  pk INTEGER PRIMARY KEY,
  prog TEXT NOT NULL,
  id TEXT NOT NULL UNIQUE,
  acronym TEXT,
  title TEXT NOT NULL,
  status TEXT,
  start_date TEXT,
  end_date TEXT,
  termination_date TEXT,
  signed_date TEXT,
  start_year INTEGER,
  signed_year INTEGER,
  grant_cents INTEGER,
  cost_cents INTEGER,
  scheme TEXT,
  topic TEXT,
  master_call TEXT,
  sub_call TEXT,
  main_part TEXT,
  never_started INTEGER NOT NULL DEFAULT 0,
  grant_doi TEXT,
  n_part INTEGER NOT NULL DEFAULT 0,
  n_org INTEGER NOT NULL DEFAULT 0,
  coord_pk INTEGER,
  updated TEXT,
  acronym_key TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS project_acronym ON project (acronym_key);
CREATE INDEX IF NOT EXISTS project_scheme ON project (scheme, prog);
CREATE INDEX IF NOT EXISTS project_start ON project (start_date, pk);

CREATE TABLE IF NOT EXISTS project_text (
  pk INTEGER PRIMARY KEY,
  keywords TEXT,
  objective TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS project_code (
  code_key TEXT NOT NULL,
  project_pk INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('topic', 'call')),
  PRIMARY KEY (code_key, project_pk, kind)
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS topic (
  code_key TEXT NOT NULL,
  prog TEXT NOT NULL,
  code TEXT NOT NULL,
  title TEXT,
  PRIMARY KEY (code_key, prog)
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS project_topic (
  project_pk INTEGER NOT NULL,
  code_key TEXT NOT NULL,
  title TEXT,
  PRIMARY KEY (project_pk, code_key)
) STRICT, WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS project_topic_code ON project_topic (code_key);

CREATE TABLE IF NOT EXISTS part (
  code TEXT PRIMARY KEY,
  title TEXT,
  prog TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS project_part (
  project_pk INTEGER NOT NULL,
  code TEXT NOT NULL,
  is_main INTEGER NOT NULL DEFAULT 0,
  counted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (project_pk, code)
) STRICT, WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS project_part_code ON project_part (code, counted);

CREATE TABLE IF NOT EXISTS field (
  field_id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  title_key TEXT NOT NULL,
  path TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS field_title ON field (title_key);

CREATE TABLE IF NOT EXISTS project_field (
  project_pk INTEGER NOT NULL,
  field_id INTEGER NOT NULL,
  PRIMARY KEY (project_pk, field_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS project_field_field ON project_field (field_id);

CREATE TABLE IF NOT EXISTS project_priority (
  project_pk INTEGER NOT NULL,
  priority TEXT NOT NULL CHECK (
    priority IN ('ai', 'biodiversity', 'clean_air', 'climate', 'digital_agenda')
  ),
  weight INTEGER NOT NULL,
  PRIMARY KEY (project_pk, priority)
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS org (
  org_id INTEGER PRIMARY KEY,
  pic TEXT UNIQUE,
  org_key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  identity_key TEXT NOT NULL,
  short_name TEXT,
  short_key TEXT,
  short_names TEXT,
  country TEXT,
  city TEXT,
  nuts TEXT,
  activity_type TEXT,
  sme INTEGER,
  website TEXT,
  vat_key TEXT,
  updated TEXT,
  project_count INTEGER NOT NULL DEFAULT 0,
  identity_id INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS org_identity ON org (identity_id);
CREATE INDEX IF NOT EXISTS org_identity_key ON org (identity_key);
CREATE INDEX IF NOT EXISTS org_name ON org (name_key);
CREATE INDEX IF NOT EXISTS org_short ON org (short_key);
CREATE INDEX IF NOT EXISTS org_vat ON org (vat_key);

CREATE TABLE IF NOT EXISTS participation (
  pk INTEGER PRIMARY KEY,
  project_pk INTEGER NOT NULL,
  org_id INTEGER NOT NULL,
  role TEXT NOT NULL,
  activity_type TEXT,
  sme INTEGER,
  country TEXT,
  city TEXT,
  city_key TEXT,
  nuts TEXT,
  net_cents INTEGER,
  gross_cents INTEGER,
  cost_cents INTEGER,
  share_cents INTEGER,
  ended INTEGER,
  ord INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS participation_project ON participation (project_pk);
CREATE INDEX IF NOT EXISTS participation_org ON participation (org_id, project_pk);
CREATE INDEX IF NOT EXISTS participation_country ON participation (country, project_pk);
CREATE INDEX IF NOT EXISTS participation_nuts ON participation (nuts);
CREATE INDEX IF NOT EXISTS participation_city ON participation (city_key);

CREATE TABLE IF NOT EXISTS doc (
  pk INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('deliverable', 'report')),
  project_id TEXT NOT NULL,
  type TEXT,
  title TEXT NOT NULL,
  period_from TEXT,
  period_to TEXT,
  url TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS doc_project ON doc (project_id, kind);

CREATE TABLE IF NOT EXISTS doc_text (
  pk INTEGER PRIMARY KEY,
  summary TEXT,
  work_performed TEXT,
  final_results TEXT
) STRICT;
${LOADED_TABLE}
CREATE VIRTUAL TABLE IF NOT EXISTS project_fts USING fts5(
  acronym, title, keywords, topic, field, objective,
  content='', contentless_delete=1, tokenize='${TEXT_TOKENIZER}'
);
CREATE VIRTUAL TABLE IF NOT EXISTS org_fts USING fts5(
  name, short_name,
  content='', contentless_delete=1, tokenize='${NAME_TOKENIZER}'
);
CREATE VIRTUAL TABLE IF NOT EXISTS doc_fts USING fts5(
  title, body,
  content='', contentless_delete=1, tokenize='${TEXT_TOKENIZER}'
);
`;

/**
 * `calls.sqlite`. JSON columns hold arrays, and `[]` when the source lists nothing. `budget` holds
 * `BudgetLine[]` and `links` holds `CallLink[]`.
 *
 * `call_topic.programme` has no year suffix, `topic_key` is the topic in lower case,
 * `budget_shared` is 1 when `budget_eur` holds money that other topics draw on too, and
 * `detail_loaded` is 1 once `call_detail` has a row for the topic. `call_topic_update.ord` counts
 * from 0 with the newest update first. Project calls have a separate index so their text never
 * changes EU topic relevance. Several project calls may share one project_page.
 */
export const CALLS_DDL = `
CREATE TABLE IF NOT EXISTS call_topic (
  pk INTEGER PRIMARY KEY,
  topic TEXT NOT NULL,
  topic_key TEXT NOT NULL,
  run_by TEXT NOT NULL DEFAULT 'eu' CHECK (run_by IN ('eu','projects')),
  project_id TEXT,
  project_acronym TEXT,
  project_topic TEXT,
  project_page TEXT,
  duration TEXT,
  beneficiary_administration TEXT,
  further_information TEXT,
  title TEXT NOT NULL,
  call_code TEXT NOT NULL,
  call_title TEXT NOT NULL,
  programme TEXT NOT NULL,
  programme_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'upcoming', 'closed')),
  opens TEXT,
  next_deadline TEXT,
  deadlines TEXT NOT NULL DEFAULT '[]',
  deadline_model TEXT,
  action_types TEXT NOT NULL DEFAULT '[]',
  mga TEXT NOT NULL DEFAULT '[]',
  tags TEXT NOT NULL DEFAULT '[]',
  keywords TEXT NOT NULL DEFAULT '[]',
  parts TEXT NOT NULL DEFAULT '[]',
  budget_eur REAL,
  budget_shared INTEGER NOT NULL DEFAULT 0,
  expected_grants INTEGER,
  min_grant_eur REAL,
  max_grant_eur REAL,
  summary TEXT,
  detail_loaded INTEGER NOT NULL DEFAULT 0,
  UNIQUE (run_by, topic_key)
) STRICT;
CREATE INDEX IF NOT EXISTS call_members ON call_topic(call_code COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS action_type (
  code TEXT PRIMARY KEY,
  label TEXT NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS call_detail (
  pk INTEGER PRIMARY KEY,
  description TEXT,
  conditions TEXT,
  support TEXT,
  budget TEXT NOT NULL DEFAULT '[]',
  links TEXT NOT NULL DEFAULT '[]',
  source_etag TEXT,
  source_last_modified TEXT,
  fetched_at TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS call_update (
  update_id INTEGER PRIMARY KEY,
  text TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS call_topic_update (
  call_pk INTEGER NOT NULL,
  ord INTEGER NOT NULL,
  update_id INTEGER NOT NULL,
  date TEXT,
  PRIMARY KEY (call_pk, ord)
) STRICT, WITHOUT ROWID;
${LOADED_TABLE}
CREATE VIRTUAL TABLE IF NOT EXISTS call_fts USING fts5(
  title, call_title, tags, description,
  content='', contentless_delete=1, tokenize='${TEXT_TOKENIZER}'
);
CREATE VIRTUAL TABLE IF NOT EXISTS project_call_fts USING fts5(
  title, call_title, tags, description,
  content='', contentless_delete=1, tokenize='${TEXT_TOKENIZER}'
);
`;

/**
 * `state.sqlite`: what is wanted, what is being built, and how the last attempt went. Times are
 * milliseconds since the epoch. A row in state `running` with no holder of the build lock belongs
 * to a build that died, and counts as queued. `meta` holds `last_used_at`.
 */
export const STATE_DDL = `
CREATE TABLE IF NOT EXISTS build (
  dataset TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK (state IN ('queued', 'running', 'failed', 'done')),
  step TEXT,
  requested_at INTEGER,
  checked_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER,
  error_code TEXT,
  error_message TEXT,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;
`;

/**
 * Whether a data file has its `loaded` table. A load creates the tables in its own transaction, so
 * until the first one commits there are none.
 */
export function hasLoadedTable(db: SqliteHandle): boolean {
  const table = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'loaded'")
    .get();
  return table !== undefined;
}

/** Revision of a data file: the highest in its `loaded` table, or 0 before the first load. */
export function fileRevision(db: SqliteHandle): number {
  const row = db
    .prepare<{ revision: number }>('SELECT COALESCE(MAX(revision), 0) AS revision FROM loaded')
    .get();
  return row?.revision ?? 0;
}
