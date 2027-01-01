<div align="center">
  <h1>@cyanheads/eu-research-funding-mcp-server</h1>
  <p><b>Find EU funding calls, funded research projects, partners, grant totals, and publications (Funding & Tenders Portal, CORDIS, OpenAIRE) via MCP. STDIO or Streamable HTTP.</b>
  <div>12 Tools (+1 opt-in)</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.1.3-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/eu-research-funding-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.6.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/eu-research-funding-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/eu-research-funding-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.5.0%2B-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/eu-research-funding-mcp-server/releases/latest/download/eu-research-funding-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22eu-research-funding-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Feu-research-funding-mcp-server%22%5D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

<div align="center">

**Public Hosted Server:** [https://eu-research-funding.caseyjhand.com/mcp](https://eu-research-funding.caseyjhand.com/mcp)

</div>

---

## Overview

Find EU grants to apply for, see who won earlier ones, and add up what a country, field, or institution was awarded. The EU Funding & Tenders Portal lists calls. CORDIS covers research projects since 1984 and records their results. OpenAIRE links projects to publications, datasets, and software. No API key needed.

### Tools

| Tool | Description |
|:---|:---|
| `euresearch_search_calls` | Find EU and project-run calls by subject, programme, deadline, type of action, or grant size |
| `euresearch_get_calls` | Read call texts, deadlines, budgets, conditions, updates, Commission answers, partner announcements and awards |
| `euresearch_search_projects` | Find funded projects by subject, programme, call, country, organization, date, or grant size |
| `euresearch_get_projects` | Read a project's objective, consortium, money, deliverables, report, articles, publications, and intellectual property records |
| `euresearch_search_organizations` | Rank the organizations in a field, list an organization's partners, or find an organization's ID |
| `euresearch_get_organization` | Read one organization's record: money, roles, latest projects, and most frequent partners |
| `euresearch_analyze_funding` | Add up what the EU committed, by country, programme, field, year, or type of participant |
| `euresearch_search_outputs` | Find publications, datasets and software linked to EU projects, with citations, author ORCID iDs and licences |
| `euresearch_search_reports` | Search what projects reported: deliverable descriptions and report summaries |
| `euresearch_list_reference` | Look up codes, and see which data is loaded and how recent it is |
| `euresearch_dataframe_describe` | List the tables that `euresearch_analyze_funding` staged for SQL |
| `euresearch_dataframe_query` | Run a SQL `SELECT` over the staged tables |
| `euresearch_dataframe_drop` | Delete staged tables early (off by default) |

The Claude Desktop bundle has the first ten. The three SQL tools come with the npm, Docker, and source installs.

Ships with an agent skill, [`eu-research-funding-guide`](./skills/eu-research-funding-guide/SKILL.md).

### What you can ask

- "Which open Horizon Europe calls on battery recycling close in the next six months, and how large are the grants?"
- "What are the eligibility conditions and page limits of HORIZON-CL5-2027-02-D2-06?"
- "Which EU-funded projects have open calls for small teams, and how do we apply?"
- "Who is looking for partners on this topic, and what has the Commission said about eligibility?"
- "How much was Portugal awarded from Horizon Europe, year by year?"
- "Which universities has TU Delft worked with most on hydrogen?"
- "List the open-access papers from project 955768, most cited first."

## Capability reference

### `euresearch_search_calls` <sub>tool</sub>

- `run_by` defaults to `["eu"]`. Use `["projects"]` for cascade funding offered by EU-funded projects, or `["eu", "projects"]` for both. A project call's `topic` is its own number. `project.id` and `project.topic` identify the parent grant and its funding topic when known
- Search by `query`, `programmes`, `action_type`, `deadline_from`/`deadline_to`, `min_grant_eur`/`max_grant_eur`, or `call` (a code, the start of one, or a portal link); up to 200 calls per page
- `status` defaults to `open` and `upcoming`. Add `closed` for earlier calls, including topics past their last deadline in Brussels even if the portal still lists them as open or upcoming
- Search covers titles, tags, keywords, exact call and topic codes, and any indexed description. Many closed calls lack a description in the local copy
- Returns deadlines, budget, grant size, and the start of each text, with `counts_by_programme` over all matches
- With no query, `relevance` uses the default order for the selected statuses. Closed calls alone use `newest`, other selections use `deadline`

---

### `euresearch_get_calls` <sub>tool</sub>

- `topics` takes EU topic codes, project call numbers or portal links, five per call. The rest return in `deferred`. If a project page lists several calls, use a number from `nearest` to read one
- For EU topics, `include` accepts `conditions`, `support`, `updates`, `questions` (Commission answers, including archived entries) and `partner_search` (organization announcements, requests first)
- `partner_limit` defaults to 20 per topic and goes up to 100. When `has_more` is true, send the topic and its `partner_search.next_offset` as `partner_offset`. Announcements can include contact details published by the organization. Their claims are unverified
- Project calls include `duration`, `description`, `beneficiary_administration` and `further_information` when published. The budget covers the entire call
- Each entry has an `outcome` of `found`, `not_found`, or `unavailable`. Conditions are quoted, without a judgment on who is eligible
- `funded.source` identifies the source of awards. Horizon Europe, Euratom and Horizon 2020 use the [local CORDIS copy](#the-local-copy). Other EU programmes use the portal. Follow `portal_url` for those winners. A null `funded` value gives no count
- `budget_shared` flags amounts shared across topics. Check `shared_with` before adding budgets or quoting a topic allocation

---

### `euresearch_search_projects` <sub>tool</sub>

- Subject: `query`, `field_of_science`, `policy_priority`. `match: "focus"` (default) reads titles, acronyms, keywords, topics, and fields; `"any"` adds the objective
- Filter by `programmes`, `programme_part`, `funding_scheme`, or grant numbers in `projects`
- Use `topic` for one exact topic code or portal topic link. For example, `ERC-SG-PE1` selects mathematics without including `ERC-SG-PE10`. Use `call` for a code prefix or, if no code matches, words from a topic title. Set both to take the intersection
- Filter by `status`, `active_on`, `start_from`/`start_to`, `end_from`/`end_to` or `signed_from`/`signed_to`. End filters count the earlier of the planned end and termination, or whichever is published. Bounds include the whole day, month or year. A missing required date excludes a project and `notice` reports omissions
- `min_eu_contribution_eur` and `max_eu_contribution_eur` filter on the whole grant
- Participant: `organizations`, `country`, `place`, `activity_type`, `role`, `sme`. `with_countries` and `with_organizations` name partners that must all take part
- Returns dates, status, whole grant, coordinator, and countries, and with a participant filter the EU contribution to each match; up to 200 projects per page

---

### `euresearch_get_projects` <sub>tool</sub>

- `projects` takes grant numbers, grant DOIs, CORDIS links, or whole acronyms such as `HYFLEET:CUTE`, 10 per call; the rest return in `deferred`
- `include` adds `deliverables`, `report`, `articles` (CORDIS editorial summaries, news, and Results Packs), `cordis_results`, `outputs`, or `links`. The server checks the local copy for a report first. If the copy and the CORDIS record disagree about a report or deliverables, the response identifies the source that has them and dates the copy
- Request `"report_window": {}` for an outline with section lengths. To read part of a report, send `"report_window": {"section":"summary","limit":2000}` and continue with `report.window.next_offset` as `report_window.offset`. Lengths and offsets count Unicode code points. The other sections are `work_performed` and `final_results`
- `cordis_results` covers Horizon 2020 and Horizon Europe. It lists publications and intellectual property records in CORDIS order. Each grant has its own page of 20 by default, up to 200 with `results_limit`. Pass its `next_offset` as `results_offset` with that grant to continue. If the record or its result details cannot be read, follow the CORDIS link in the notice
- `has_more: true` means at least one grant offers another results page or report slice. Check each grant’s `next_offset` separately. `deferred` lists grant requests still to read
- `outputs` gives OpenAIRE totals, including `project_deliverables`, and up to five `most_cited` entries with their `resource_types`. The ranking compares readable records from the first ten hits by displayed citation count. Check `notice` for partial comparisons
- Each entry has an `outcome` of `found`, `ambiguous`, `not_found`, `loading`, or `unavailable`

---

### `euresearch_search_organizations` <sub>tool</sub>

- The filters of `euresearch_search_projects`, plus `partner_of` to rank one organization's partners and `name` to find a PIC, the EU's 9-digit ID; up to 200 per page
- `sort` by `projects`, `coordinated`, `eu_contribution`, or `shared_projects`. Covers FP7 onwards unless `programmes` or `projects` is set
- Returns each organization's projects, how many it coordinates, and the EU contribution to it alone, all within the filters

---

### `euresearch_get_organization` <sub>tool</sub>

- `organization` takes a PIC, legal or short name, VAT number, or ROR ID, and returns `found`, `not_found`, or `ambiguous` with up to 10 candidates
- The profile has money by programme and role, the 10 latest projects, the 10 most frequent partners, and ROR, ISNI, and Wikidata IDs
- `related_pics` and `left_out` list other records that may be the same institution. The figures leave them out

---

### `euresearch_analyze_funding` <sub>tool</sub>

- The filters of `euresearch_search_projects`, plus `group_by` with one or two of `programme`, `programme_part`, `call`, `topic`, `funding_scheme`, `field_of_science`, `policy_priority`, `status`, `start_year`, `signature_year`, `country`, `activity_type`, `role`, `sme`
- Up to 500 groups per page. `groups_overlap` says when groups add up to more than the total
- `stage: true` copies the projects and participations behind a total into SQL tables, up to 65,000 projects and 350,000 participations

`money_basis` says what a sum counts:

| `money_basis` | What is added up |
|:---|:---|
| `grant` | Whole grants, when no filter or grouping is about participants |
| `net` | Each participant's own share (Horizon 2020, Horizon Europe) |
| `gross` | What the grant books to each participant, including money for linked third parties (FP6, FP7) |
| `mixed` | Net and gross shares, with each part also returned on its own |
| `not_published` | Nothing: no amount is published, and the sum is null |

---

### `euresearch_search_outputs` <sub>tool</sub>

- Needs `projects` (5 per call), `organization` (where an author works), `author_orcid`, or `query`; up to 100 outputs per page, continued with `cursor`
- To find the grants linked to a paper, try its DOI, PMID or arXiv identifier in `query`. Check `doi` and `pids` on each hit. A text search can find other records and miss a link
- `author_orcids` relates iDs to the authors shown. Request `include: ["authors"]` for the complete list in OpenAIRE. A pending association needs independent confirmation
- `licences` collects distinct terms across copies. Check the copy you intend to reuse. A link can cover text mining alone
- Filter by `type`, `project_deliverables`, `resource_type`, `programmes`, `published_from`/`published_to` (undated outputs never match), `open_access`, `peer_reviewed`, `citation_class`, or `sdg`
- Use `"resource_type": "Article"` to find publications with an article copy. Add `"project_deliverables": false` to exclude any record with a deliverable copy. Each match keeps all its `resource_types`
- `citation_class` filters the OpenAIRE index. A notice counts records on this page whose class differs or is missing. `mirror_as_of` dates the CORDIS lookups used to resolve projects and affiliations
- `version` and `embargo_end_date` come from the deposited record. Use `access_right` for access status, even when the recorded date has passed
- Returns `counts_by_type` (`publication` includes project deliverables), `resource_types` per item, and `total_citations` over the whole search. Only outputs that OpenAIRE links to an EU project are found

---

### `euresearch_search_reports` <sub>tool</sub>

- `query`, or `projects` alone (50 per call) to list what they published. Narrow with `kind`, `programmes`, or `deliverable_type`; up to 200 per page
- Reports are searched in full and return a passage around the match. Deliverables are searched by description, not the text of the file

---

### `euresearch_list_reference` <sub>tool</sub>

- `topic`: `coverage`, `programmes`, `programme_parts`, `calls_and_topics`, `funding_schemes`, `fields_of_science`, `action_types`, `roles`, `activity_types`, `countries`, `money_fields`, `identifiers`, or `sources`
- `filter` narrows by words; up to 500 entries per page
- `coverage` gives the state and age of each dataset, and why one failed to load

---

### `euresearch_dataframe_describe` <sub>tool</sub>

- Takes the `canvas_id` of a staged result and lists the `projects` and `participations` tables with their columns
- `money_note` says which euro columns must not be added up after a join

---

### `euresearch_dataframe_query` <sub>tool</sub>

- One DuckDB `SELECT`, `WITH` included, of at most 10,000 characters; 100 rows by default, up to 1,000
- Read-only, with a 20-second timeout. For wide results, choose a smaller `limit`. When `truncated` is true, keep a stable `ORDER BY` and advance SQL `OFFSET` by `row_count`

---

### `euresearch_dataframe_drop` <sub>tool</sub>

- Offered only with `EURESEARCH_DATAFRAME_DROP_ENABLED=true`; staged tables expire on their own otherwise
- Deletes one `canvas_id` for everyone who uses it. `dropped` is `false` when nothing was staged under it

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

EU funding-specific:

- The same filters list projects, rank organizations, and add up money, so a list, a ranking, and a total agree
- Organizations are found by PIC, name, VAT number, or ROR ID, with further names and identifiers from OpenAIRE
- Searches and totals run on a [local copy](#the-local-copy) of the calls and CORDIS that the server downloads and updates itself
- SQL over the projects and participations behind a total, for cross-tabs, medians, and partner networks

Agent-friendly output:

- Money with its coverage: `amounts_published` and `amounts_in_scope` beside every sum of grants. A missing amount is null, never 0
- Provenance: `source`, `mirror_as_of`, `applied_filters`, and `programmes_covered` show what was read, how old it is, and what was counted
- Unclear names: `ambiguous_organization` lists the candidates, each with a `select` value to send next
- Typed error reasons with a next step, such as `mirror_building` and `unknown_code`

### Coverage

| Data | Published for |
|:---|:---|
| Calls for proposals | Calls run by EU-funded projects and every grant programme on the portal, such as Horizon Europe, Erasmus+, LIFE, and Digital Europe |
| Winners on a topic outside CORDIS | Projects listed by the portal in `euresearch_get_calls` |
| Projects and participants | The research framework programmes, FP1 (1984) to Horizon Europe |
| Whole grant of a project | FP5 onwards, and a minority of FP2 to FP4 projects |
| EU contribution per participant | FP7 onwards, and about 2% of FP6 projects |
| OpenAIRE publications, datasets, software | FP7 onwards |
| CORDIS publications and intellectual property records | Horizon 2020 and Horizon Europe |
| Reports | FP6 onwards |
| Deliverables | Horizon 2020 and Horizon Europe |
| CORDIS editorial articles | FP1 to Horizon Europe (individual project records) |

- Amounts are commitments, not payments
- CORDIS updates its files about once a month. A newer project can be read by its grant number but is missing from searches and totals
- Few organizations before FP7 have a PIC. They are matched by name and country, so one institution can have several records
- Procurement tenders, national funders, rejected proposals, and success rates are not covered

## Getting started

Connect to the hosted instance, no install:

```sh
claude mcp add --transport http eu-research-funding-mcp-server https://eu-research-funding.caseyjhand.com/mcp
```

Or run it locally. Add it to Claude Code:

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

It needs Node.js 24 or newer. The first question waits while its data downloads: 18 MB for open calls, 39 MB for Horizon Europe projects. See [The local copy](#the-local-copy).

If OpenAIRE turns requests away for going over its hourly limit, set `OPENAIRE_CLIENT_ID` and `OPENAIRE_CLIENT_SECRET` from a free [OpenAIRE service account](https://graph.openaire.eu/docs/apis/authentication/).

For Docker or a source build, see [Running the server](#running-the-server).

## The local copy

The server keeps the official data in SQLite. On the first run with schema `v2`, it loads a new copy beside `v1` so that project calls and decoded report text are searchable. Over stdio, datasets load on demand.

| Data | Download |
|:---|:---|
| EU calls | 18 MB, then about 5 MB of budgets and texts |
| Project calls | Separate daily search of the portal |
| Horizon Europe projects | 39 MB |
| Projects of all programmes | 179 MB |
| All reports and deliverables | 410 MB |
| Everything | About 2 GB on disk, plus space for the previous copy during an upgrade |

Over HTTP it loads everything at startup and answers from each part once it is loaded. See [Docker](#docker) for the disk and memory this needs.

- **While data loads:** a question waits up to 40 seconds, then fails with `mirror_building`. The download goes on, so ask again. If the question names no programme, the answer covers those already loaded and says which are missing
- **Available before the copy loads** — an EU call by topic code, a project by grant number (including deliverables, report, editorial articles, and CORDIS results), and the publications of a project. The server reuses up to ten CORDIS project records for ten minutes to serve subsequent pages
- **Updates:** checked for once a day
- **Location:** `EURESEARCH_MIRROR_DIR`, or by default `~/Library/Caches/eu-research-funding-mcp-server` on macOS, `~/.cache/eu-research-funding-mcp-server` on Linux, and `%LOCALAPPDATA%\eu-research-funding-mcp-server\Cache` on Windows
- **Removal** — stop the server and delete its `v2` and `downloads` folders, plus `v1` if still present

## Configuration

| Variable | Description | Default |
|:---|:---|:---|
| `EURESEARCH_MIRROR_DIR` | Directory of the [local copy](#the-local-copy), on a local disk | user cache directory |
| `EURESEARCH_CLAMP_LIMITS` | Serve a count above its cap at the cap and say so. `false` makes it an error | `true` |
| `EURESEARCH_DATAFRAME_DROP_ENABLED` | Offer `euresearch_dataframe_drop` | `false` |
| `OPENAIRE_CLIENT_ID` | Client ID of an OpenAIRE service account. Set both or neither | none |
| `OPENAIRE_CLIENT_SECRET` | Client secret of the same account | none |
| `CANVAS_PROVIDER_TYPE` | SQL engine for staged tables: `duckdb`, or `none` to turn staging off | `duckdb` |
| `CANVAS_MAX_CANVASES_PER_TENANT` | Staged results kept at a time; a new one replaces the one unused longest. Callers share them when there is no authentication | `10` |
| `CANVAS_TTL_MS` | How long staged tables are kept after their last use, in milliseconds | `3600000` |
| `CANVAS_DEFAULT_MEMORY_LIMIT_MB` | Memory limit of the SQL engine for each canvas, in MB | `256` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http` | `stdio` |
| `MCP_HTTP_PORT` | HTTP server port | `3010` |
| `MCP_SESSION_MODE` | HTTP session mode: `stateless`, `stateful`, or `auto` | `stateless` |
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

Requires [Bun v1.5.0](https://bun.sh/) or higher (or Node.js v24+).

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

The image defaults to HTTP transport, stateless session mode, and logs to `/var/log/eu-research-funding-mcp-server`. An HTTP server keeps the whole [local copy](#the-local-copy), so the host needs:

- A volume on a local disk, as above. Without it every new container downloads everything again
- 4 GB of free disk, since a new copy is written beside the old one
- 2 GB of memory while data loads, and far less afterwards

To run it over stdio from an MCP client, use `"command": "docker"` with `"args": ["run", "-i", "--rm", "-e", "MCP_TRANSPORT_TYPE=stdio", "-v", "euresearch-mirror:/usr/src/app/.mirror", "ghcr.io/cyanheads/eu-research-funding-mcp-server:latest"]`.

To build locally, `docker build -t eu-research-funding-mcp-server .`; OpenTelemetry peer dependencies are installed by default, and `--build-arg OTEL_ENABLED=false` omits them.

## Project structure

| Directory | Purpose |
|:---|:---|
| `src/index.ts` | `createApp()` entry point |
| `src/config` | Server settings, parsed with Zod |
| `src/mcp-server` | Tool definitions (`tools/definitions/*.tool.ts`), shared output code, server instructions |
| `src/services` | The local copy (`mirror`), calls, CORDIS, OpenAIRE, shared filters and totals (`cohort`), and SQL staging (`canvas`) |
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
| [EU Funding & Tenders Portal](https://ec.europa.eu/info/funding-tenders/opportunities/portal) | EU and project calls, topic awards, Commission answers and partner announcements | © European Union. CC BY 4.0 unless marked otherwise; reuse under Commission Decision 2011/833/EU |
| [CORDIS](https://cordis.europa.eu) | Projects, participants, money, deliverables, reports, editorial articles, publications, intellectual property records | © European Union. Reuse with credit under Commission Decision 2011/833/EU |
| [OpenAIRE Graph](https://graph.openaire.eu) | Publications, datasets, software, citations, organization identifiers | OpenAIRE, CC BY |

Objectives and reports are written by the projects themselves, and the terms of their grant can limit reuse. This server reformats what the sources publish. It is not affiliated with or endorsed by the European Commission or OpenAIRE.

## License

This project is licensed under the Apache 2.0 License. See the [LICENSE](./LICENSE) file for details.
