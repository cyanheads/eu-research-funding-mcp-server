<div align="center">
  <h1>@cyanheads/eu-research-funding-mcp-server</h1>
  <p><b>Find EU funding calls and research projects, total grants by recipient, and trace project outputs via MCP. STDIO or Streamable HTTP.</b>
  <div>13 Tools (12 on by default, 10 without SQL staging) • 1 Skill</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.1.1-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/eu-research-funding-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.5.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/eu-research-funding-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/eu-research-funding-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.4.4%2B-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/eu-research-funding-mcp-server/releases/latest/download/eu-research-funding-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22eu-research-funding-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Feu-research-funding-mcp-server%22%5D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

---

## Overview

EU research funding: which calls fit, who won before, how much an organization or a country was awarded, and what a project left behind. It reads the EU Funding & Tenders Portal, CORDIS, and the OpenAIRE Graph, needs no API key, and runs as a stdio process or a local Streamable HTTP server. Calls cover every EU grant programme on the portal; funded projects are those of the research framework programmes, FP1 (1984) to Horizon Europe. It ships the `eu-research-funding-guide` agent skill (`skill://eu-research-funding-guide/SKILL.md`) on choosing a money figure, joining an institution's records, and reading an empty answer.

| Question | Call |
|:---|:---|
| Which calls about batteries can we still apply to? | `euresearch_search_calls` with `{ "query": "battery" }` |
| What did this topic ask for, and what did it fund? | `euresearch_get_calls` with `{ "topics": ["HORIZON-CL5-2021-D2-01-03"] }` |
| How much was PIC 999993080 awarded, by programme? | `euresearch_analyze_funding` with `{ "organizations": ["999993080"], "group_by": ["programme"] }` |
| Which organizations do these four projects have in common? | `euresearch_search_organizations` with `{ "projects": ["815012", "955768", "101096923", "101136257"] }` |
| What did project 101084323 deliver? | `euresearch_get_projects` with `{ "projects": ["101084323"], "include": ["deliverables"] }` |

The first question downloads data; see [The local copy](#the-local-copy).

### Tools

13 tools are registered. 12 are on by default, since `euresearch_dataframe_drop` needs `EURESEARCH_DATAFRAME_DROP_ENABLED=true`. With `CANVAS_PROVIDER_TYPE=none`, as in the `.mcpb` bundle, the SQL tools are left out and 10 remain.

#### Calls

| Tool | Description |
|:---|:---|
| `euresearch_search_calls` | Find calls for proposals by subject, programme, deadline, type of action, or grant size |
| `euresearch_get_calls` | Read calls in full: text, deadlines, budget, grant size, conditions, updates, and the projects funded under the topic |

#### Projects and organizations

| Tool | Description |
|:---|:---|
| `euresearch_search_projects` | Find funded projects by subject, programme, call, scheme, country, organization, date, or grant size |
| `euresearch_get_projects` | Read projects: objective, consortium, money, and on request deliverables, report, outputs, and links |
| `euresearch_search_organizations` | Rank the organizations in a set of projects, an organization's partners, or find a PIC by name |
| `euresearch_get_organization` | One organization's profile across programmes: money, roles, latest projects, partners, identifiers |

#### Money

| Tool | Description |
|:---|:---|
| `euresearch_analyze_funding` | Total what the EU committed to a set of projects, grouped by up to two keys such as country, programme, field, or year |

#### Outputs and reports

| Tool | Description |
|:---|:---|
| `euresearch_search_outputs` | List the publications, datasets, and software that OpenAIRE links to FP7, Horizon 2020, and Horizon Europe projects |
| `euresearch_search_reports` | Search deliverable descriptions and report summaries published on CORDIS |

#### Reference

| Tool | Description |
|:---|:---|
| `euresearch_list_reference` | Decode codes and money fields, and see which datasets are loaded and how recent they are |

#### SQL

| Tool | Description |
|:---|:---|
| `euresearch_dataframe_describe` | List the tables and columns that `euresearch_analyze_funding` staged |
| `euresearch_dataframe_query` | Run one SQL `SELECT` over the staged tables |
| `euresearch_dataframe_drop` | Delete staged tables before they expire. Off by default |

## Capability reference

The project tools (`euresearch_search_projects`, `euresearch_search_organizations`, `euresearch_analyze_funding`) share their filters, so keep the arguments and a list, a ranking, and a total agree: `query` with `match`, `projects`, `programmes`, `programme_part`, `call`, `funding_scheme`, `field_of_science`, `policy_priority`, `status`, `active_on`, `start_from`/`start_to`, `signed_from`/`signed_to`, `min_eu_contribution_eur`/`max_eu_contribution_eur` (the whole grant), `organizations`, `country`, `place`, `activity_type`, `role`, `sme`, `with_countries`, and `with_organizations`. A list means any of its values; separate filters must all hold.

### `euresearch_search_calls` <sub>tool</sub>

- `query`, `status` (`open` and `upcoming` by default, `closed` on request), `programmes`, `action_type`, `deadline_from`/`deadline_to`, `min_grant_eur`/`max_grant_eur`, and `call` (start of a code or a portal link); up to 200 calls per page
- Returns deadlines, budget, grant size, and the start of each text, with `counts_by_programme` over all matches; `details_loaded` says how many open and upcoming calls have their text and budget loaded so far

---

### `euresearch_get_calls` <sub>tool</sub>

- `topics` takes topic codes or portal links; 5 are read per call and the rest return in `deferred`. `include` adds `conditions`, `support`, or `updates`
- Each entry has an `outcome` of `found`, `not_found`, or `unavailable`, with `nearest` codes unless found. Conditions are quoted, without a judgment on who is eligible

---

### `euresearch_search_projects` <sub>tool</sub>

- The shared filters, `sort` (`relevance`, `start_date`, `eu_contribution`), and up to 200 projects per page. `match: "focus"` (default) reads acronym, title, keywords, topic, and field; `"any"` also reads the objective
- Returns dates, status, whole grant, coordinator, and countries; with a participant filter, who matched and the EU contribution to each. An unclear organization name fails as `ambiguous_organization` with candidates

---

### `euresearch_get_projects` <sub>tool</sub>

- Grant numbers, grant DOIs, `cordis.europa.eu/project/id` links, or whole acronyms such as `HYFLEET:CUTE`; 10 per call. `include`: `deliverables` (Horizon 2020, Horizon Europe), `report` (FP6 onwards), `outputs` (FP7 onwards), `links`
- Each entry has an `outcome` of `found`, `ambiguous`, `not_found`, `loading`, or `unavailable`. A grant number that the local copy lacks is read live from CORDIS

---

### `euresearch_search_organizations` <sub>tool</sub>

- The shared filters plus `name`, `partner_of`, and `sort` (`projects`, `coordinated`, `eu_contribution`, `shared_projects`); up to 200 per page. Without `programmes` or `projects` it covers FP7, Horizon 2020, and Horizon Europe
- Returns for each its projects, how many it coordinates, and the EU contribution to it alone within the filters

---

### `euresearch_get_organization` <sub>tool</sub>

- `organization` takes a PIC, legal or short name, VAT number, or ROR ID, and returns `found`, `ambiguous` (up to 10 candidates), or `not_found`
- The profile has contribution by programme and role, latest projects, the 10 most frequent partners, ROR, ISNI, and Wikidata IDs where known, and related records that its figures do not count

---

### `euresearch_analyze_funding` <sub>tool</sub>

- The shared filters plus `group_by`, one or two of `programme`, `programme_part`, `call`, `topic`, `funding_scheme`, `field_of_science`, `policy_priority`, `status`, `start_year`, `signature_year`, `country`, `activity_type`, `role`, `sme`; up to 500 groups per page
- Every figure carries `money_basis`, `amounts_published`, and `amounts_in_scope`, with `terminated` shown beside the total; `groups_overlap` says when groups add up to more than the total
- `stage: true` copies the projects and participations counted into SQL tables, up to 65,000 projects or 350,000 participations (not offered without SQL staging)

---

### `euresearch_search_outputs` <sub>tool</sub>

- At least one of `projects` (5 per call), `organization` (where an author works), `author_orcid`, or `query`; filters for type, dates, open access, peer review, citation class, and Sustainable Development Goal; up to 100 per page with `cursor`
- Returns `counts_by_type` and `total_citations` over the whole search. `coverage: "not_covered"` means everything asked for predates FP7

---

### `euresearch_search_reports` <sub>tool</sub>

- `query`, or `projects` alone to list what they published (50 per call); `kind`, `programmes` (FP6, FP7, H2020, HORIZON), `deliverable_type`; up to 200 per page
- Deliverables (Horizon 2020, Horizon Europe) are searched by their description, not the text of the file; reports are searched in full and return a passage around the match

---

### `euresearch_list_reference` <sub>tool</sub>

- `topic`: `coverage`, `programmes`, `programme_parts`, `calls_and_topics`, `funding_schemes`, `fields_of_science`, `action_types`, `roles`, `activity_types`, `countries`, `money_fields`, `identifiers`, or `sources`; `filter` by words; up to 500 entries per page
- `coverage` gives each dataset's state (`loaded`, `building`, `queued`, `failed`, `not_loaded`, `unavailable`), age, and failure cause

---

### `euresearch_dataframe_describe` <sub>tool</sub>

- Takes the `canvas_id` from a staged result and lists the `projects` and `participations` tables with their columns
- `money_note` says which euro columns must not be added up after a join

---

### `euresearch_dataframe_query` <sub>tool</sub>

- One `SELECT` in DuckDB SQL, `WITH` included, of at most 10,000 characters; 100 rows by default, 1,000 or 2 MB at most, stopped after 20 seconds
- Read-only; `truncated` says when the query gives more rows than were returned

---

### `euresearch_dataframe_drop` <sub>tool</sub>

- Deletes one staged `canvas_id`. Registered only with `EURESEARCH_DATAFRAME_DROP_ENABLED=true`; staged tables expire on their own otherwise

## Reading the amounts

CORDIS publishes commitments, not payments. Every sum says what it counts in `money_basis`.

| `money_basis` | What the figure is | Where it comes from |
|:---|:---|:---|
| `grant` | The whole grant: the most the EU committed to the project | Every programme, when no participant filter or participant grouping applies |
| `net` | An organization's own share | Horizon 2020, Horizon Europe |
| `gross` | What the grant booked to the participant, including money for linked third parties | FP6, FP7 |
| `mixed` | Gross and net shares added, returned also as `gross_part_eur` and `net_part_eur` | A total that spans both |
| `not_published` | No amount in scope is published; the figure is null | |

| Programmes | Amount per participant |
|:---|:---|
| FP1 to FP5 | None |
| FP6 | For about 2% of projects (gross) |
| FP7 | Gross |
| Horizon 2020, Horizon Europe | Net |

Null means not published, never zero. `amounts_published` beside `amounts_in_scope` shows how much of a sum is missing. Share totals also return both CORDIS contribution columns in `published_columns`, to check a figure quoted on either one.

## The local copy

Calls and CORDIS data are downloaded from the official open-data files into SQLite on first use. Over stdio nothing is downloaded until a tool needs it, and only what it needs:

| First question | Download |
|:---|:---|
| Open calls | 17.5 MB, about half a minute |
| Horizon Europe projects | 38.6 MB |
| All framework programmes | 179 MB |
| Reports and deliverables | More, when first searched or read |

A complete copy takes about 2.1 GB on disk. Over HTTP everything is loaded at startup, one dataset after the other, while finished ones already answer. New versions are checked for once a day.

A call that needs a dataset still loading waits up to 40 seconds, then fails with `mirror_building`: repeat it. A question that names no programme is answered from those loaded and says which are still to come. Outputs come live from OpenAIRE, a topic can be read live from the portal, and a project can be read live from CORDIS by grant number before its dataset is loaded.

For HTTP or Docker, a host needs:

- A volume at `/usr/src/app/.mirror` (or the directory in `EURESEARCH_MIRROR_DIR`). Without it every new container downloads everything again
- 4 GB of free disk, since a new copy is written beside the old one
- 2 GB of memory while a dataset is loaded, far less afterwards

## Known limits

- CORDIS files are updated monthly at best. A newer grant can be read by its number but is missing from searches and totals
- Before Horizon 2020 there are no signature dates, and before FP7 almost no organization identifiers. FP1 to FP6 participations are matched to an organization by name and country, so a renamed or differently spelled institution stays separate; naming it returns its records as candidates, and several can be passed
- Outputs cover FP7, Horizon 2020, and Horizon Europe only
- 18% of Horizon Europe projects have no field of science, so a grouping by field has a group without one
- Some portal topic codes differ from the CORDIS ones (EIC Accelerator sub-codes), so a call's funded projects can come back empty
- Text search applies English stemming to every language
- Not covered: procurement tenders, national funders, rejected proposals, success rates, and calls that EU projects run for third parties

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

EU funding-specific:

- A local SQLite copy of the portal's call list and of CORDIS, refreshed from the official files; works under Bun and Node.js
- One set of filters for listing, ranking, and totalling projects
- Organizations resolved from a PIC, name, VAT number, or ROR ID, with OpenAIRE as a source of further names and identifiers
- Optional OpenAIRE service account for a higher hourly limit
- SQL over staged results with DuckDB

Agent-friendly output:

- Money with its basis: `money_basis`, `amounts_published`, and `amounts_in_scope` beside sums
- Provenance: `source`, `mirror_as_of`, `applied_filters`, and `programmes_covered` show what was read, how old it is, and what was counted
- Unclear names are never guessed: the answer or the error lists candidates with a `select` value for the next call, and lookups report an `outcome` per entry
- Typed error reasons with a next step, such as `mirror_building` and `ambiguous_organization`

## Getting started

Add it to Claude Code:

```sh
claude mcp add eu-research-funding-mcp-server -- npx -y @cyanheads/eu-research-funding-mcp-server
```

For other clients, add this to the MCP config file:

```json
{
  "mcpServers": {
    "eu-research-funding-mcp-server": {
      "command": "npx",
      "args": ["-y", "@cyanheads/eu-research-funding-mcp-server"]
    }
  }
}
```

With Bun, use `bunx @cyanheads/eu-research-funding-mcp-server`. It needs Node.js 24 or Bun 1.4.4, or newer.

No key is needed. Optionally, `OPENAIRE_CLIENT_ID` and `OPENAIRE_CLIENT_SECRET` from a free [OpenAIRE](https://graph.openaire.eu) service account raise its limit from 60 to 7,200 requests an hour, as OpenAIRE documents. For Docker or a source build, see [Running the server](#running-the-server).

## Configuration

| Variable | Description | Default |
|:---|:---|:---|
| `EURESEARCH_MIRROR_DIR` | Directory of the local copy | The user cache directory: `~/Library/Caches/eu-research-funding-mcp-server` (macOS), `~/.cache/eu-research-funding-mcp-server` (Linux, or under `XDG_CACHE_HOME`), `%LOCALAPPDATA%\eu-research-funding-mcp-server\Cache` (Windows) |
| `EURESEARCH_CLAMP_LIMITS` | Serve a count above its cap at the cap and say so. `false` makes it an error | `true` |
| `EURESEARCH_DATAFRAME_DROP_ENABLED` | Offer `euresearch_dataframe_drop` | `false` |
| `OPENAIRE_CLIENT_ID` | Client ID of an OpenAIRE service account. Set both or neither | none |
| `OPENAIRE_CLIENT_SECRET` | Client secret of the same account | none |
| `CANVAS_PROVIDER_TYPE` | SQL engine for staged tables: `duckdb`, or `none` to turn staging off | `duckdb` |
| `CANVAS_MAX_CANVASES_PER_TENANT` | Staged canvases at a time. A new one takes the place of the one unused longest. Without authentication all callers share them, so a server for many people needs more | `10` |
| `CANVAS_TTL_MS` | How long staged tables are kept after their last use, in milliseconds | `3600000` |
| `CANVAS_DEFAULT_MEMORY_LIMIT_MB` | Memory limit of the SQL engine for each canvas, in MB | `256` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http` | `stdio` |
| `MCP_HTTP_PORT` | HTTP server port | `3010` |
| `MCP_AUTH_MODE` | Authentication: `none`, `jwt`, or `oauth` | `none` |
| `MCP_LOG_LEVEL` | Log level (`debug`, `info`, `warning`, `error`, etc.) | `info` |
| `LOGS_DIR` | Directory for log files (Node.js only). A relative path resolves against the application root, which for an installed server is the server package's own directory | `<app-root>/logs` |
| `STORAGE_PROVIDER_TYPE` | Storage backend | `in-memory` |
| `OTEL_ENABLED` | Enable [OpenTelemetry](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry) | `false` |
| `MCP_USAGE_REPORTING` | **Off unless set to `true`.** Opt in to a daily summary of tool-call counts, failure types, and latency, sent to the server's author. Never includes argument values, results, or error messages. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports) | unset (off) |

See [`.env.example`](./.env.example) for every server setting and the common framework overrides.

### Usage reports

Usage reports (telemetry) are **off by default**. Nothing is sent unless you set `MCP_USAGE_REPORTING=true`, and `DO_NOT_TRACK` is respected: any value other than `0`, `false`, `no`, or `off` keeps reports off.

When on, the server sends a summary to `https://telemetry.cyanheads.com/v1/reports` once a day and at shutdown: tool-call counts, failure types, latency, the server and runtime versions, OS, and CPU architecture. It identifies the install only by a keyed hash of a random ID and never includes argument values, results, error messages, environment values, or hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Local development

Requires [Bun v1.4.4](https://bun.sh/) or higher (or Node.js v24+).

- **Clone and install**:

  ```sh
  git clone https://github.com/cyanheads/eu-research-funding-mcp-server.git
  cd eu-research-funding-mcp-server && bun install
  cp .env.example .env   # every setting is optional
  ```

- **Build and run the production version**:

  ```sh
  # One-time build
  bun run rebuild

  # Run the built server
  bun run start:http
  # or
  bun run start:stdio
  ```

- **Run checks and tests**:

  ```sh
  bun run devcheck  # Lints, formats, type-checks, and more
  bun run test      # Runs the test suite; the integration tests need a fresh rebuild
  ```

### Docker

```sh
docker run --rm -p 3010:3010 -v euresearch-mirror:/usr/src/app/.mirror ghcr.io/cyanheads/eu-research-funding-mcp-server:latest
```

The image defaults to HTTP transport, stateless session mode, and logs to `/var/log/eu-research-funding-mcp-server`. See [The local copy](#the-local-copy) for disk and memory. To run it over stdio from an MCP client, use `"command": "docker"` with `"args": ["run", "-i", "--rm", "-e", "MCP_TRANSPORT_TYPE=stdio", "-v", "euresearch-mirror:/usr/src/app/.mirror", "ghcr.io/cyanheads/eu-research-funding-mcp-server:latest"]`. To build locally, `docker build -t eu-research-funding-mcp-server .`; OpenTelemetry peer dependencies are installed by default, and `--build-arg OTEL_ENABLED=false` omits them.

## Project structure

| Directory | Purpose |
|:---|:---|
| `src/index.ts` | `createApp()` entry point |
| `src/config` | Server settings, parsed with Zod |
| `src/mcp-server` | Tool definitions (`tools/definitions/*.tool.ts`), shared output code, server instructions |
| `src/services` | The local copy (`mirror`), portal calls, CORDIS, OpenAIRE, project filters and totals (`cohort`), organizations, reference lists, SQL staging (`canvas`), text handling |
| `src/jobs` | The build job that loads one dataset in a process or thread of its own |
| `skills/` | The published `eu-research-funding-guide` skill |
| `tests/` | Unit, integration, and fuzz tests |
| `docs/design.md` | Design and the reasons for it |

## Development guide

See [`CLAUDE.md`](./CLAUDE.md) for development guidelines and architectural rules. The short version:

- Handlers throw, framework catches
- Use `ctx.log` for logging, `ctx.state` for storage
- Register new tools in `src/mcp-server/tools/definitions/index.ts`
- Parse upstream data, normalize it, and never fill in a missing field

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## Sources and terms

| Source | What it gives | Credit and terms |
|:---|:---|:---|
| [EU Funding & Tenders Portal](https://ec.europa.eu/info/funding-tenders/opportunities/portal) | Calls | © European Union. CC BY 4.0 unless marked otherwise; reuse under Commission Decision 2011/833/EU |
| [CORDIS](https://cordis.europa.eu) | Projects, participants, money, deliverables, reports | © European Union. Reuse with credit under Commission Decision 2011/833/EU |
| [OpenAIRE Graph](https://graph.openaire.eu) | Publications, datasets, software, citations, organization identifiers | OpenAIRE, CC BY |

Objectives and reports are written by the projects themselves, and the terms of their grant can limit reuse. This server reformats what the sources publish. It is not affiliated with or endorsed by the European Commission or OpenAIRE.

## License

This project is licensed under the Apache 2.0 License. See the [LICENSE](./LICENSE) file for details.
