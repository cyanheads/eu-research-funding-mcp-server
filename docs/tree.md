# eu-research-funding-mcp-server - Directory Structure

Generated on: 2027-01-01 04:56:30

```text
eu-research-funding-mcp-server/
├── .claude-plugin/
│   └── plugin.json
├── .codex-plugin/
│   ├── mcp.json
│   └── plugin.json
├── .github/
│   ├── ISSUE_TEMPLATE/
│   │   ├── bug_report.yml
│   │   ├── config.yml
│   │   └── feature_request.yml
│   ├── workflows/
│   │   └── codeql.yml
│   ├── CODE_OF_CONDUCT.md
│   ├── CONTRIBUTING.md
│   ├── FUNDING.yml
│   └── SECURITY.md
├── .vscode/
│   ├── extensions.json
│   └── settings.json
├── changelog/
│   ├── 0.1.x/
│   └── template.md
├── docs/
│   └── design.md
├── framework-skills/
│   ├── add-app-tool/
│   │   └── SKILL.md
│   ├── add-prompt/
│   │   └── SKILL.md
│   ├── add-resource/
│   │   └── SKILL.md
│   ├── add-service/
│   │   └── SKILL.md
│   ├── add-skill/
│   │   └── SKILL.md
│   ├── add-test/
│   │   └── SKILL.md
│   ├── add-tool/
│   │   └── SKILL.md
│   ├── api-auth/
│   │   └── SKILL.md
│   ├── api-canvas/
│   │   └── SKILL.md
│   ├── api-config/
│   │   └── SKILL.md
│   ├── api-context/
│   │   └── SKILL.md
│   ├── api-errors/
│   │   └── SKILL.md
│   ├── api-linter/
│   │   └── SKILL.md
│   ├── api-mirror/
│   │   └── SKILL.md
│   ├── api-services/
│   │   ├── references/
│   │   │   ├── graph.md
│   │   │   ├── llm.md
│   │   │   └── speech.md
│   │   └── SKILL.md
│   ├── api-telemetry/
│   │   └── SKILL.md
│   ├── api-testing/
│   │   └── SKILL.md
│   ├── api-utils/
│   │   ├── references/
│   │   │   ├── formatting.md
│   │   │   ├── parsing.md
│   │   │   └── security.md
│   │   └── SKILL.md
│   ├── api-workers/
│   │   └── SKILL.md
│   ├── code-simplifier/
│   │   └── SKILL.md
│   ├── design-mcp-server/
│   │   └── SKILL.md
│   ├── field-test/
│   │   └── SKILL.md
│   ├── git-wrapup/
│   │   └── SKILL.md
│   ├── maintenance/
│   │   └── SKILL.md
│   ├── orchestrations/
│   │   ├── workflows/
│   │   │   ├── field-test-fix.md
│   │   │   ├── fix-wrapup-release.md
│   │   │   ├── greenfield-build.md
│   │   │   └── maintenance-release.md
│   │   └── SKILL.md
│   ├── polish-docs-meta/
│   │   ├── references/
│   │   │   ├── agent-protocol.md
│   │   │   ├── package-meta.md
│   │   │   ├── readme.md
│   │   │   └── server-json.md
│   │   └── SKILL.md
│   ├── release-and-publish/
│   │   └── SKILL.md
│   ├── release-pr-review/
│   │   └── SKILL.md
│   ├── report-issue-framework/
│   │   └── SKILL.md
│   ├── report-issue-local/
│   │   └── SKILL.md
│   ├── security-pass/
│   │   └── SKILL.md
│   ├── setup/
│   │   └── SKILL.md
│   ├── techniques/
│   │   ├── references/
│   │   │   └── outline-on-overflow.md
│   │   └── SKILL.md
│   └── tool-defs-analysis/
│       └── SKILL.md
├── scripts/
│   ├── build-changelog.ts
│   ├── build.ts
│   ├── check-dependency-specifiers.ts
│   ├── check-docs-sync.ts
│   ├── check-framework-antipatterns.ts
│   ├── check-skill-versions.ts
│   ├── check-skills-sync.ts
│   ├── clean-mcpb.ts
│   ├── clean.ts
│   ├── devcheck.ts
│   ├── install-otel.ts
│   ├── lint-mcp.ts
│   ├── lint-packaging.ts
│   ├── list-skills.ts
│   ├── release-github.ts
│   └── tree.ts
├── skills/
│   └── eu-research-funding-guide/
│       └── SKILL.md
├── src/
│   ├── config/
│   │   └── server-config.ts
│   ├── jobs/
│   │   └── build-dataset.ts
│   ├── mcp-server/
│   │   ├── tools/
│   │   │   ├── definitions/
│   │   │   │   ├── analyze-funding.tool.ts
│   │   │   │   ├── dataframe-describe.tool.ts
│   │   │   │   ├── dataframe-drop.tool.ts
│   │   │   │   ├── dataframe-query.tool.ts
│   │   │   │   ├── get-calls.tool.ts
│   │   │   │   ├── get-organization.tool.ts
│   │   │   │   ├── get-projects.tool.ts
│   │   │   │   ├── index.ts
│   │   │   │   ├── list-reference.tool.ts
│   │   │   │   ├── search-calls.tool.ts
│   │   │   │   ├── search-organizations.tool.ts
│   │   │   │   ├── search-outputs.tool.ts
│   │   │   │   ├── search-projects.tool.ts
│   │   │   │   └── search-reports.tool.ts
│   │   │   ├── answer-context.ts
│   │   │   ├── call-output.ts
│   │   │   ├── cohort-answer.ts
│   │   │   ├── cohort-figures.ts
│   │   │   ├── cordis-results.ts
│   │   │   ├── count-limit.ts
│   │   │   ├── coverage-rows.ts
│   │   │   ├── document-scope.ts
│   │   │   ├── funded-topics.ts
│   │   │   ├── funding-table.ts
│   │   │   ├── markdown-table.ts
│   │   │   ├── money.ts
│   │   │   ├── notices.ts
│   │   │   ├── optional-read.ts
│   │   │   ├── organization-links.ts
│   │   │   ├── page-output.ts
│   │   │   ├── plain-text.ts
│   │   │   ├── product-affiliation.ts
│   │   │   ├── product-notices.ts
│   │   │   ├── product-output.ts
│   │   │   ├── product-projects.ts
│   │   │   ├── project-detail.ts
│   │   │   ├── project-lookup.ts
│   │   │   ├── project-output.ts
│   │   │   ├── project-parts.ts
│   │   │   ├── text-blocks.ts
│   │   │   ├── topic-answers.ts
│   │   │   ├── topic-extras.ts
│   │   │   └── topic-sections.ts
│   │   └── instructions.ts
│   ├── services/
│   │   ├── calls/
│   │   │   ├── call-index.ts
│   │   │   ├── call-list.ts
│   │   │   ├── call-rows.ts
│   │   │   ├── call-search.ts
│   │   │   ├── call-text.ts
│   │   │   ├── call-vocabulary.ts
│   │   │   ├── calls-store.ts
│   │   │   ├── html-to-markdown.ts
│   │   │   ├── load-call-details.ts
│   │   │   ├── load-calls.ts
│   │   │   ├── portal-client.ts
│   │   │   ├── portal-fields.ts
│   │   │   ├── portal-search.ts
│   │   │   ├── portal-topic-data.ts
│   │   │   ├── project-calls.ts
│   │   │   ├── source-html.ts
│   │   │   ├── topic-details.ts
│   │   │   └── types.ts
│   │   ├── canvas/
│   │   │   ├── canvas-accessor.ts
│   │   │   ├── canvas-room.ts
│   │   │   ├── sql-functions.ts
│   │   │   ├── sql-guard.ts
│   │   │   ├── sql-query.ts
│   │   │   ├── sql-refusals.ts
│   │   │   ├── sql-size.ts
│   │   │   ├── stage-cohort.ts
│   │   │   ├── staged-context.ts
│   │   │   └── types.ts
│   │   ├── cohort/
│   │   │   ├── amount-coverage.ts
│   │   │   ├── applied-filters.ts
│   │   │   ├── cohort-advice.ts
│   │   │   ├── cohort-reads.ts
│   │   │   ├── cohort-rows.ts
│   │   │   ├── cohort-table.ts
│   │   │   ├── compile-cohort.ts
│   │   │   ├── filter-input.ts
│   │   │   ├── funding-groups.ts
│   │   │   ├── group-keys.ts
│   │   │   ├── organization-ranking.ts
│   │   │   ├── project-page.ts
│   │   │   ├── resolve-filters.ts
│   │   │   ├── result-cache.ts
│   │   │   ├── staged-rows.ts
│   │   │   ├── tally.ts
│   │   │   ├── types.ts
│   │   │   └── with-cohort.ts
│   │   ├── cordis/
│   │   │   ├── cordis-client.ts
│   │   │   ├── cordis-record.ts
│   │   │   ├── cordis-reference.ts
│   │   │   ├── cordis-rows.ts
│   │   │   ├── cordis-store.ts
│   │   │   ├── delete-documents.ts
│   │   │   ├── document-reads.ts
│   │   │   ├── load-deliverables.ts
│   │   │   ├── load-errors.ts
│   │   │   ├── load-participations.ts
│   │   │   ├── load-projects.ts
│   │   │   ├── load-reports.ts
│   │   │   ├── organization-identities.ts
│   │   │   ├── organization-profile.ts
│   │   │   ├── part-tree.ts
│   │   │   ├── programme-parts.ts
│   │   │   ├── project-records.ts
│   │   │   ├── project-topics.ts
│   │   │   ├── science-fields.ts
│   │   │   ├── share-sums.ts
│   │   │   ├── source-table.ts
│   │   │   ├── source-text.ts
│   │   │   ├── topic-funding.ts
│   │   │   ├── types.ts
│   │   │   └── zip-reader.ts
│   │   ├── mirror/
│   │   │   ├── build-failure.ts
│   │   │   ├── build-job.ts
│   │   │   ├── build-lock.ts
│   │   │   ├── build-queue.ts
│   │   │   ├── build-runner.ts
│   │   │   ├── data-files.ts
│   │   │   ├── dataset-loaders.ts
│   │   │   ├── download-files.ts
│   │   │   ├── download.ts
│   │   │   ├── live-answer.ts
│   │   │   ├── loaded-datasets.ts
│   │   │   ├── mirror-directory.ts
│   │   │   ├── mirror-errors.ts
│   │   │   ├── mirror-manager.ts
│   │   │   ├── one-copy.ts
│   │   │   ├── paths.ts
│   │   │   ├── programmes.ts
│   │   │   ├── read-ops.ts
│   │   │   ├── read-protocol.ts
│   │   │   ├── read-worker.ts
│   │   │   ├── reader-pool.ts
│   │   │   ├── reader-thread.ts
│   │   │   ├── schema.ts
│   │   │   ├── source-request.ts
│   │   │   ├── state-store.ts
│   │   │   ├── text-match.ts
│   │   │   └── types.ts
│   │   ├── openaire/
│   │   │   ├── openaire-auth.ts
│   │   │   ├── openaire-client.ts
│   │   │   ├── openaire-cursor.ts
│   │   │   ├── openaire-map.ts
│   │   │   ├── openaire-params.ts
│   │   │   ├── openaire-request.ts
│   │   │   ├── resource-type.ts
│   │   │   └── types.ts
│   │   ├── organizations/
│   │   │   ├── name-forms.ts
│   │   │   ├── openaire-records.ts
│   │   │   ├── organization-errors.ts
│   │   │   ├── organization-identities.ts
│   │   │   ├── organization-input.ts
│   │   │   ├── organization-resolver.ts
│   │   │   ├── organization-search.ts
│   │   │   └── types.ts
│   │   ├── reference/
│   │   │   ├── aliases.ts
│   │   │   ├── code-lookups.ts
│   │   │   ├── countries.ts
│   │   │   ├── country-names.ts
│   │   │   ├── reference-page.ts
│   │   │   ├── static-lists.ts
│   │   │   ├── suggestions.ts
│   │   │   ├── types.ts
│   │   │   └── vocabulary.ts
│   │   ├── text/
│   │   │   ├── amounts.ts
│   │   │   ├── city-names.ts
│   │   │   ├── dates.ts
│   │   │   ├── decode-entities.ts
│   │   │   ├── fts-query.ts
│   │   │   ├── input-limits.ts
│   │   │   ├── normalize.ts
│   │   │   ├── orcid.ts
│   │   │   ├── porter-stem.ts
│   │   │   ├── script-digits.ts
│   │   │   ├── snippet.ts
│   │   │   └── topic-code.ts
│   │   ├── expiring-cache.ts
│   │   ├── services.ts
│   │   └── start-services.ts
│   └── index.ts
├── tests/
│   ├── config/
│   │   └── server-config.test.ts
│   ├── fixtures/
│   │   ├── cordis.ts
│   │   ├── job-parent.ts
│   │   ├── openaire.ts
│   │   ├── portal.ts
│   │   ├── project-calls.ts
│   │   ├── redirect-fetch.ts
│   │   └── redirected-job.ts
│   ├── fuzz/
│   │   ├── openaire-paging.fuzz.test.ts
│   │   ├── text-search.fuzz.test.ts
│   │   └── tools.fuzz.test.ts
│   ├── helpers/
│   │   ├── calls-file.ts
│   │   ├── captured-text.ts
│   │   ├── cohort-answers.ts
│   │   ├── cohort.ts
│   │   ├── compiled.ts
│   │   ├── cordis-bundle.ts
│   │   ├── cordis-file.ts
│   │   ├── data-file.ts
│   │   ├── fake-builds.ts
│   │   ├── fake-delay.ts
│   │   ├── fake-openaire.ts
│   │   ├── fake-portal.ts
│   │   ├── fake-source.ts
│   │   ├── fake-worker.ts
│   │   ├── full-text.ts
│   │   ├── in-process-reader-pool.ts
│   │   ├── live-request.ts
│   │   ├── mirror.ts
│   │   ├── reads.ts
│   │   ├── sample-copy.test.ts
│   │   ├── sample-copy.ts
│   │   ├── shown-text.ts
│   │   ├── source-server.ts
│   │   ├── tool-server.ts
│   │   ├── typed-filters.ts
│   │   ├── unsaid-figures.ts
│   │   ├── unsaid.ts
│   │   ├── upstream.ts
│   │   └── zip-file.ts
│   ├── integration/
│   │   ├── build-job.int.test.ts
│   │   └── reader-worker.int.test.ts
│   ├── jobs/
│   │   └── build-dataset.test.ts
│   ├── mcp-server/
│   │   └── tools/
│   │       ├── definitions/
│   │       │   ├── analyze-funding.tool.test.ts
│   │       │   ├── cohort-tools.test.ts
│   │       │   ├── dataframe-tools.test.ts
│   │       │   ├── get-calls-extras.test.ts
│   │       │   ├── get-calls.tool.test.ts
│   │       │   ├── get-organization.tool.test.ts
│   │       │   ├── get-projects.tool.test.ts
│   │       │   ├── index.test.ts
│   │       │   ├── list-reference.tool.test.ts
│   │       │   ├── project-calls.test.ts
│   │       │   ├── search-calls.tool.test.ts
│   │       │   ├── search-organizations.tool.test.ts
│   │       │   ├── search-outputs.tool.test.ts
│   │       │   ├── search-projects.tool.test.ts
│   │       │   ├── search-reports.tool.test.ts
│   │       │   └── staging.test.ts
│   │       ├── answer-context.test.ts
│   │       ├── count-limit.test.ts
│   │       ├── markdown-table.test.ts
│   │       ├── money.test.ts
│   │       ├── notices.test.ts
│   │       ├── plain-text.test.ts
│   │       ├── project-output.test.ts
│   │       └── text-blocks.test.ts
│   └── services/
│       ├── calls/
│       │   ├── call-search.test.ts
│       │   ├── call-text.test.ts
│       │   ├── call-vocabulary.test.ts
│       │   ├── calls-store.test.ts
│       │   ├── html-to-markdown.test.ts
│       │   ├── load-call-details.test.ts
│       │   ├── load-calls.test.ts
│       │   ├── portal-client.test.ts
│       │   ├── portal-search.test.ts
│       │   ├── portal-topic-data.test.ts
│       │   ├── project-calls.test.ts
│       │   └── topic-details.test.ts
│       ├── canvas/
│       │   └── sql-query.test.ts
│       ├── cohort/
│       │   ├── funding-groups.test.ts
│       │   ├── money.test.ts
│       │   ├── organization-ranking.test.ts
│       │   ├── project-list.test.ts
│       │   ├── query-plan.test.ts
│       │   ├── resolve-filters.test.ts
│       │   ├── result-cache.test.ts
│       │   ├── selection.test.ts
│       │   └── staged-rows.test.ts
│       ├── cordis/
│       │   ├── cordis-client.test.ts
│       │   ├── cordis-record.test.ts
│       │   ├── cordis-reference.test.ts
│       │   ├── cordis-rows.test.ts
│       │   ├── cordis-store.test.ts
│       │   ├── document-reads.test.ts
│       │   ├── load-documents.test.ts
│       │   ├── load-participations.test.ts
│       │   ├── load-projects.test.ts
│       │   ├── organization-identities.test.ts
│       │   ├── organization-profile.test.ts
│       │   ├── private-data.test.ts
│       │   ├── project-records.test.ts
│       │   ├── reload.test.ts
│       │   ├── source-text.test.ts
│       │   ├── topic-funding.test.ts
│       │   └── zip-reader.test.ts
│       ├── mirror/
│       │   ├── build-failure.test.ts
│       │   ├── build-job.test.ts
│       │   ├── build-lock.test.ts
│       │   ├── build-queue.test.ts
│       │   ├── build-runner.test.ts
│       │   ├── download.test.ts
│       │   ├── local-copy.test.ts
│       │   ├── mirror-directory.test.ts
│       │   ├── mirror-manager.test.ts
│       │   ├── one-copy.test.ts
│       │   ├── paths.test.ts
│       │   ├── programmes.test.ts
│       │   ├── read-protocol.test.ts
│       │   ├── read-worker.test.ts
│       │   ├── reader-pool.test.ts
│       │   ├── reader-thread.test.ts
│       │   ├── source-request.test.ts
│       │   └── state-store.test.ts
│       ├── openaire/
│       │   ├── openaire-client.test.ts
│       │   ├── openaire-map.test.ts
│       │   ├── openaire-params.test.ts
│       │   └── openaire-request.test.ts
│       ├── organizations/
│       │   ├── organization-input.test.ts
│       │   ├── organization-lookup.test.ts
│       │   ├── organization-names.test.ts
│       │   └── organization-openaire.test.ts
│       ├── reference/
│       │   ├── aliases.test.ts
│       │   ├── countries.test.ts
│       │   ├── filter-lookups.test.ts
│       │   ├── reference-page.test.ts
│       │   ├── static-lists.test.ts
│       │   └── suggestions.test.ts
│       ├── text/
│       │   ├── dates.test.ts
│       │   ├── fts-query.test.ts
│       │   ├── normalize.test.ts
│       │   ├── orcid.test.ts
│       │   ├── porter-stem.test.ts
│       │   ├── snippet.test.ts
│       │   └── topic-code.test.ts
│       ├── expiring-cache.test.ts
│       └── services.test.ts
├── .dockerignore
├── .env.example
├── .gitattributes
├── .gitignore
├── .mcpbignore
├── AGENTS.md
├── biome.json
├── bun.lock
├── bunfig.toml
├── CHANGELOG.md
├── CLAUDE.md
├── devcheck.config.json
├── Dockerfile
├── LICENSE
├── manifest.json
├── mcp.json
├── package.json
├── plugin.json
├── README.md
├── server.json
├── tsconfig.build.json
├── tsconfig.json
├── tsconfig.scripts.json
└── vitest.config.ts
```

_Note: This tree excludes files and directories matched by .gitignore and default patterns._
