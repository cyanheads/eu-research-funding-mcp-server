---
name: eu-research-funding-guide
description: Gates and workflows for the euresearch_* tools over EU calls, CORDIS projects, and OpenAIRE outputs. Covers which figure answers a money question, how to word a total that still moves, one institution with several records, what an empty or low answer proves, going from an open call to earlier winners, and judging what a project left behind. Use when finding EU grants or partners, or before quoting EU funding, a ranking, or an absence.
license: Apache-2.0
metadata:
  author: cyanheads
  version: "1.3"
---

## Scope

Calls for proposals of every EU grant programme, the research projects funded from FP1 (1984) to Horizon Europe with their participants and money, and the publications, intellectual property records, datasets, deliverables, reports, and CORDIS editorial articles linked to them. Keyless and read-only.

EU-funded projects also run calls for third parties. For programmes such as LIFE, Digital Europe and Erasmus+, look for winners on individual EU topics. The CORDIS project lists, rankings and totals cover research framework programmes only. Procurement, national grants, rejected proposals, success rates and actual payments are outside these sources here.

## Identifiers

| Identifier | Comes from | Goes to |
|:-----------|:-----------|:--------|
| CORDIS grant number (`101084323`) | A CORDIS project row, an acknowledgment in a paper, a CORDIS link | euresearch_get_projects, and `projects` of the search and analysis tools |
| `select` (a PIC, or `NAME [CC]` for a record without one) | euresearch_search_organizations, the candidates of an unclear name | Any organization input. It is never ambiguous, so prefer it to a name |
| Topic code (`HORIZON-CL5-2027-02-D2-06`) | euresearch_search_calls or euresearch_list_reference with `calls_and_topics` | euresearch_get_calls for a portal topic, or `topic` on project searches, partner rankings and totals for one exact code |
| Project call number | `topic` on a `run_by: projects` row | euresearch_get_calls. A shared portal link can name several calls. Choose by title, then send the individual number. `project.id` is the parent grant and `project.topic` its funding topic when known |
| ORCID iD | A researcher, a paper, or `author_orcids` in euresearch_search_outputs | `author_orcid` on that tool. Check the author before relying on an `orcid_pending` match. Project data cannot establish a person's grants |

## Gates

### Before quoting money

- **Pick the figure that the question asks for.** "What did the EU put into this field" is whole grants: set no participant filter. "What did this university, or Portugal, get" is shares: filter by `organizations` or `country`. A whole grant is never what one partner received, and `with_countries` or `with_organizations` count whole projects, not a country's or a partner's money.
- **A coordinator's share is not its grants.** `coordinated_grants_total_eur` adds up the whole budgets that an organization leads, most of which go to others.
- **Name the basis in print.** Net: "its own share of the grants". Gross: "the EU contribution recorded for it, which can include money for linked third parties". A mixed total rests on two measures, so give both parts, or one figure for FP7 and one for later programmes.
- **To check someone else's figure, compare it with both `published_columns`.** For the same H2020 and Horizon Europe grants the two CORDIS columns can differ by several percent, and people quote either. Say which one matches.
- **Say how many amounts the sum rests on** when `amounts_published` is well below `amounts_in_scope`. FP6 publishes a participant's amount for about 2% of its projects, and FP1 to FP5 for none, so a low total there says nothing about how much was given.
- **A programme that still signs grants has no final total.** Group by status, or give the date in `mirror_as_of`: "as of", never "in total". The commitment to a terminated project stays in the total, and `terminated` beside it shows how much that is.
- **Awards are booked when they are signed.** For a trend, group by signature year (H2020 and Horizon Europe) or start year (all), and don't read the current year, or a gap between two programmes, as a fall.

### Before naming an organization, or ranking several

- **One institution can have several records.** `left_out` and `related_pics` in a profile, and the filters that an answer repeats, list records that are not counted. Add one when it is the same legal body: a former PIC, or an early record under a variant spelling. Keep out a namesake, a sister institute, or a subsidiary, unless the question is about the group. Say which records a figure covers.
- **A shared word is not a shared owner.** Institut Pasteur in Paris and the Pasteur institutes of Lille or Tunis are separate bodies. Compare country, city, and type before adding any.
- **Rankings compare records, not institutions.** A group that takes part through one company per site ranks lower than one that uses a single record.
- **A linked third party or associated partner has a role of its own.** Group by role before saying that an organization "won" or "led" anything.

### Before writing "none" or "few"

- **"No EU funding" needs four checks**: the spelling (search by `name` and read the candidates), the programmes counted (`programmes_covered`), whether these programmes publish what you filtered on (euresearch_list_reference, topic coverage), and how recent the copy is. A grant signed in recent weeks can be missing from lists and still open by its number.
- **Try `match: any` before calling a subject unfunded.** The default reads titles, keywords, topics, and fields. `any` adds projects that only mention the words, so read a few before you count them. When you compare countries or years, keep the same setting throughout.
- **Fields of science have gaps.** About one Horizon Europe project in five has no field, so a total by field is a lower bound. Words find projects that a field misses, and the other way round.
- **Status is an administrative state.** SIGNED can stand on a project that ended years ago. For what was running on a day, use `active_on`. For an end window use `end_from` and `end_to`. An early termination counts on its actual date. Check `notice` for exclusions when dates are missing.

### Before saying what a project achieved

- **A deliverable's description can be a plan.** Many are copied from the proposal and written in the future tense. The file is the evidence; the description says what was promised.
- **OpenAIRE `publication` counts include project deliverables.** For articles, use `resource_type: "Article"`. Add `project_deliverables: false` to exclude records with any deliverable copy. Without an article filter the remaining publications can include data management plans. Inspect `resource_types` and `outputs.project_deliverables` before calling the total "papers".
- **Check both publication lists.** Use OpenAIRE from FP7. From Horizon 2020 onwards compare `cordis_results` in euresearch_get_projects with euresearch_search_outputs. Follow each grant's `cordis_results.next_offset` as `results_offset` and compare DOIs before combining lists. A patent filing records an association. Check the filing itself for ownership or award status, and keep different filings with the same title separate.
- **Check the citation comparison.** `outputs.most_cited` ranks the readable candidates from the first ten hits. For a wider comparison, page through euresearch_search_outputs and compare the returned counts. A citation class in the record can differ from the class used by the search index.
- **A linked publication can be about something else.** Authors acknowledge every grant they hold. Read titles or abstracts before you count papers "on" the subject.
- **Start from a paper.** Put its DOI or PMID in `query` and compare the returned `doi` and `pids` with the paper before following `projects`. A search can return other records or miss a link. For reuse, check the terms on the particular copy. `licences` can span several copies and include text-mining terms.
- **Missing is not undone.** Files can be confidential, late, or on the project's own site. Say "not published on CORDIS".
- **Reports are the project's own words.** Attribute claims of success to the project. For a long report, request `report_window: {}` with the grant number. Choose a section with a published length, then follow `report.window.next_offset` in `report_window.offset` for that section. Join the fragments verbatim before quoting a table or paragraph.
- **CORDIS editorial `articles` are distinct from project-written reports and deliverables.** They include Results in Brief, news, introductory descriptions, and Results Packs that cover several projects — check `kind` before treating an article as only about one project.

## Workflows

| Question | Route |
|:---------|:------|
| Which open calls fit us? | euresearch_search_calls by subject, then euresearch_get_calls with `conditions` and `questions`. Check whether an answer is archived before relying on it |
| Who won this before, and whom could we join? | The steps below |
| How much did X get, and is this claim right? | euresearch_get_organization for its records, then euresearch_analyze_funding on the `select` values that belong together, grouped by programme |
| Who leads this field in a country? | euresearch_search_organizations with the subject and `country`, by coordinated projects and again by EU contribution, since the two orders differ |
| What came of this project? | euresearch_get_projects with `deliverables`, `report` (reads a single report live when the local copy lacks it), `articles`, `cordis_results`, and `outputs`, then euresearch_search_outputs with its number |
| A history over several programmes | euresearch_search_projects with the PIC and the early records together; write "not published" where a project has no amount, and leave those out of the total |

**From an open call to its likely field.** Check the deadlines in Brussels. A topic can still be listed as open after its last deadline, and codes often change between rounds.

Read `partner_search` for current requests and offers first. Requests come first across pages. For more, pass a topic's `next_offset` as `partner_offset` with that topic. An organization can publish several announcements. Follow its PIC in euresearch_get_organization where CORDIS covers it. Treat the announcement as the organization's own statement.

For earlier rounds, find closed topics and check `funded.source`. For `portal`, use each winner's `portal_url`. A null `funded` value cannot establish that nobody won. For CORDIS projects, follow these steps.

1. Take two or three words of the subject from the call, and find earlier projects with euresearch_search_projects.
2. Check the topic titles against the call's aim. Pass each relevant code as `topic` with its programme to find the earlier grants. Keep punctuation and leading zeros. Use `call` for a wider search, since a prefix like `ERC-SG-PE1` also matches `ERC-SG-PE10`.
3. Send the grant numbers to euresearch_search_organizations as `projects`. Organizations with two or more are the core of the field; `partner_of` shows whom one of them works with.
4. Present them as organizations to approach. Having been funded before makes nobody available or eligible.

**For someone who won't lead.** Search with `run_by: ["projects"]` for cascade funding without joining a consortium. Open the call number in euresearch_get_calls. Read `beneficiary_administration` and `further_information` even when `description` is empty. The budget covers the call, so check the text for the amount per applicant.

For a consortium role, check `conditions` for minimum membership, country restrictions, funding rates, financial support to third parties and lump sums. Quote the terms and link to the call. Check `shared_with` before quoting a budget as a topic allocation. One expected grant is a forecast. Eligibility rests with the call and its contact point.

**SQL.** Where euresearch_analyze_funding offers to stage its projects, the answer carries a `canvas_id`. Call euresearch_dataframe_describe with it before the first query: it lists the columns and says which euro columns must not be added up after a join. Then use euresearch_dataframe_query for cross-tabs of three or more fields, medians, and networks of partners. Without that input there is no SQL: group by one or two fields and page through the lists.
