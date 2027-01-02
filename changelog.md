# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Entries are drafted with LLM assistance via [Chagent](https://github.com/kitschpatrol/chagent).

## [0.11.1] - 2027-01-02

### Maintenance

- Update the runtime dependencies `lognow` to `^0.9.1` and `@clack/prompts` to `^1.9.1`.
- Restore the `.agents/skills` and `.claude/skills` directories for scheduled dependency updates and update pnpm to 12.31.0 to fix skill directory creation in CI.
- Update `@kitschpatrol/shared-config` and `tsdown` and remove the minimum release age exemption for `mdat-plugin-cli-help@3.5.0`.
- Use named constants for terminal control characters in the progress display and tests to satisfy the new lint rule.
- Use `git merge-base --is-ancestor` to verify that release tags are on the default branch in the GitHub release workflow.
- Update the MIT license copyright notice to cover 2026–2027.

## [0.11.0] - 2026-12-22

### Changed

- Change the default Codex model from `gpt-6.2-sol` to `gpt-6.3-astra` in the CLI and library. The default Claude model remains `opus`.

### Documentation

- Update the CLI help and the README’s `--model` option to show the new Codex default.

### Maintenance

- Update the runtime CLI argument parser `yargs` to `^18.2.1`.
- Migrate the property tests to `fast-check` 5 and await each assertion.
- Update pnpm to 12.30.1 and refresh `mdat-plugin-cli-help` and `tsdown`.
- Use a pnpm peer dependency override for ESLint 10 with `eslint-plugin-jsx-a11y` 6, exempt `mdat-plugin-cli-help@3.5.0` from the minimum release age, and remove the explicit skill directory settings.

## [0.10.0] - 2026-12-06

### Added

- Link resolved GitHub issues in generated changelogs and credit third-party reporters. With an authenticated `gh` CLI, Chagent looks up issues in the same repository that commit messages mention or associated merged pull requests close.

### Changed

- **Breaking:** Extend the public `Evidence.kind` union with `issue`. Custom `AgentAdapter` implementations that handle evidence kinds exhaustively must handle the new variant.

### Documentation

- Document GitHub issue lookup and reporter credit, show an example changelog entry, and explain how to disable issue and pull request lookup with `--no-github`.
- Note in the README’s contributing guidance that `brewpub` publishes the Homebrew formula.

### Maintenance

- Query associated GitHub pull requests in pages of 10 per commit to limit the rate-limit cost of nested issue lookups.
- Extend tests to cover reporter attribution, batched issue lookups, lookup failures, and assignment of issue evidence to the corresponding releases.
- Update the runtime logging dependency `lognow` to `^0.8.10`.
- Update pnpm to 12.26.0 and refresh `brewpub`, `mdat-plugin-cli-help`, and `tsdown`.
- Update `actions/setup-node` to 7.2.0 in CI and the dependency-update workflow. Refresh the GitHub Actions for release notes, release publishing, repository metadata sync, and dependency-update pull requests.

## [0.9.0] - 2026-12-02

### Changed

- **Breaking:** Reject Windows `.cmd` and `.bat` tool shims whose resolved paths contain `^` or `%`.
- Identify Chagent in changelog drafting messages shown by the CLI and bumpp hook or passed to `onProgress` callbacks. Use a single space after the terminal spinner.

### Security

- Require `cross-spawn` 8 to fix a Windows batch-file command injection vulnerability (GHSA-ghv9-86vm-4v8m, [#1](https://github.com/kitschpatrol/chagent/pull/1)).

### Documentation

- Explain the choice of lowercase `changelog.md` in the README.
- Refresh the README’s contributing guidance on unsolicited pull requests and the tools used for linting, formatting, and README generation.

### Maintenance

- Update the runtime logging dependency `lognow` to `^0.8.9`.
- Update pnpm to 12.25.1 and refresh `@kitschpatrol/shared-config`, `fast-check`, and Vitest. Adopt shared lint and TypeScript defaults, remove the unused `esbuild` build permission, and use the types bundled with `cross-spawn`.
- Update the dependency-update workflow to use `github-action-skill-to-pr` 1.3.1 and add `.claude/skills` to pnpm’s configured skill directories.
- Add `npm-package` and `homebrew-formula` to the package keywords.

## [0.8.0] - 2026-11-18

### Added

- Add short CLI aliases `-a` for `--agent`, `-m` for `--model`, and `-e` for `--effort`.

### Changed

- Credit Chagent for LLM-assisted drafting in new changelog headers. Add the same credit to existing headers that link to Semantic Versioning, even when there are no new release entries.

### Documentation

- Simplify the README’s setup and CLI examples, document the new short flags, and add dedicated guides for configuration and workspaces, changelog generation, the TypeScript API and custom adapters, and release workflows with bumpp and `npm version`.

### Maintenance

- Include `docs/` and `changelog.md` in the published npm package.
- Test that short CLI flags override configured values and share cached results with their long forms.
- Test that adding attribution preserves existing changelog entries and CRLF line endings, and that repeated runs preserve line-wrapped attribution.

## [0.7.0] - 2026-11-18

### Changed

- Default to `gpt-6.2-sol` for Codex and the `opus` alias for Claude Code. The alias selects the latest Opus model available through your provider.

### Documentation

- Update the README, `--model` help, and configuration example to reflect the new defaults, and explain how Claude Code resolves `opus`.

### Maintenance

- Update pnpm to `12.21.0`.
- Update the agent protocol tests for both model defaults and check that the Codex invocation includes `--model`.

## [0.6.0] - 2026-11-12

### Fixed

- Follow Git ancestry when ordering releases and choosing comparison boundaries, so fork releases can follow an upstream version with higher SemVer precedence.
- Recognize pending fork version bumps and backfill missing reachable releases in package changelogs and workspace summaries without rewriting recorded entries.
- Validate Git release boundaries for every recorded changelog section, including older headings, before updating.

### Documentation

- Explain Git ancestry ordering, SemVer tie-breaking, fork releases, and historical backfills that preserve recorded section text.

### Maintenance

- Update the `@clack/prompts` runtime dependency to `^1.9.0`.
- Update tsdown to `^0.23.7` and pnpm to `12.18.0`, and remove shared-config release-age exceptions.
- Enable tsdown's bundled agent skill and configure package-provided skills to install only in `.agents/skills`.
- Normalize workspace test paths for Windows and expand regression coverage for release ordering, pending version bumps, and historical backfills.

## [0.5.0] - 2026-11-06

### Added

- Recognize short version tags and headings such as `v1` and `1.2`, normalize missing components to zero, and ignore floating short tags that follow more precise releases.
- Extend `--amend` to recognize `npm version` commits and configured tag patterns, with an exported `AmendOptions` type for `amendRelease(plan, options)`.
- Match new entries to the newest released section containing entries, exposing its writing conventions to custom adapters through `ReleaseRequest.styleReference`.

### Changed

- Write concise agent-generated repository highlights instead of copying package entries into root summaries, followed by maintained `Packages` links that advance from drafts to released sections.
- Validate citations against each release's Git range, accept independently researched commits and abbreviated hashes, and retain valid sources when other citations fail.
- **Breaking:** Revise untouched generated drafts to consolidate later changes while preserving edited drafts; custom adapters must handle the new `revise` request mode and `draft` evidence.

### Fixed

- Research changes in package-root `build`, `coverage`, `dist`, and `changelog` directories when they contain source, including releases whose only changes occur there.

### Documentation

- Document short version boundaries and configuration options for amending `npm version` releases.
- Explain root summaries, style references, citation validation, source-directory research, and generated-draft ownership in the usage and adapter guides.

## [0.4.0] - 2026-11-05

### Added

- Add `rootChangelog`, `--root-changelog`, and the exported `RootChangelog` type to select repository summaries, a full root-package changelog, or no root changelog.
- Add `skipPackage` globs and repeatable `--skip-package` flags to omit workspace changelogs and root-summary entries while retaining relevant dependency context; reject unmatched patterns.

### Fixed

- Match package releases to shared root releases by commit as well as version, preventing unrelated releases with identical version numbers from appearing together.

### Documentation

- Explain root changelog modes, rebuilding after mode changes, and skipping packages while preserving dependency context.

### Maintenance

- Apply a shared 15-second test timeout to accommodate slow Git process spawning on Windows.

## [0.3.0] - 2026-11-05

### Changed

- Exclude lockfile-only commits and resolution changes from changelog evidence across JavaScript, Python, Rust, Go, Ruby, PHP, and Deno, while retaining declared dependency changes and `npm-shrinkwrap.json`.

### Documentation

- Clarify that dependency entries describe declared requirements and omit lockfile-only resolution updates.

## [0.2.0] - 2026-11-05

### Changed

- **Breaking:** Replace `timeoutMs` with minute-based `timeout` in configuration and generation options, and change CLI `--timeout` from seconds to minutes; retain the 20-minute default.

### Fixed

- Pass review editor commands verbatim to `cmd.exe` on Windows so command and file-path quoting works correctly.
- Avoid researching package releases already recorded in a shared-version root changelog when generating a new version.

### Documentation

- Add a pre-1.0 development warning and update timeout help and examples to use minutes.

### Maintenance

- Exclude generated changelogs from ESLint and CSpell checks.
- Build before release-time changelog generation so the release script uses the current implementation.

## [0.1.0] - 2026-11-05

### Added

- Generate complete release histories and incremental `Unreleased` notes from Git tags for projects in any language, extending Keep a Changelog with `Documentation` and `Maintenance` categories.
- Research historical snapshots through installed, authenticated Codex or Claude Code CLIs, sharing sessions across releases and validating structured responses with one correction attempt.
- Preserve historical Markdown and handwritten drafts during generation, recognize linked or dated version headings at levels one through three, and promote `Unreleased` notes into releases.
- Add a changelog header note when stable minor or patch releases raise their minimum Node.js requirement, including pending releases.
- Generate package changelogs and linked root summaries for shared or independently versioned workspaces, using npm/pnpm declarations or configured directory globs and historical workspace dependencies.
- Provide dry-run diffs, interactive editor review, and complete history reconstruction through `--dry-run`, `--interactive`, `--editor`, and `--rebuild`.
- Show elapsed CLI progress and concise diagnostics, with `--verbose` for command and session details and cancellation that stops running agents.
- Export `generateChangelog`, `previewChangelog`, `reviewChangelog`, and `writeChangelog` with typed plans, custom `AgentAdapter` support, progress/logging hooks, and guarded writes that detect concurrent edits and roll back failures.
- Load typed repository configuration from TypeScript, JavaScript, JSON, or `package.json`, with `defineConfig`/`loadConfig` helpers and explicit CLI overrides for agent settings, caching, workspace discovery, and tag patterns.
- Enrich evidence with commit-associated PRs and release dates through `gh`, format release dates in local time, and fall back to local Git when GitHub is unavailable.
- Store disposable drafts and checkpoints under Git metadata to reuse completed sessions and research only newer commits, with `--no-cache` to disable reuse and persistence.
- Format written changelogs with the repository's own `@kitschpatrol/shared-config` or `@kitschpatrol/prettier-config`, retaining written content and reporting diagnostics if formatting fails.
- Provide `createBumppHook` through `@kitschpatrol/chagent/bumpp` to generate and optionally review changelogs before releases, including only those files alongside bumpp's version updates.
- Support explicit post-bump amendment through `--amend` and `amendRelease`, preserving unrelated staged work and tag annotations while refusing published releases, signed tags, and ambiguous commits.
- Ship an ESM TypeScript library and `chagent` executable with npm/npx and Homebrew installation, requiring Node.js `^24.16.0 || >=26.3.0`.

### Documentation

- Document installation, CLI and TypeScript examples, configuration, monorepos, bumpp and amendment workflows, agent requirements, and caching behavior.

### Maintenance

- Set up TypeScript builds, shared linting and formatting, integration and property tests, cross-platform CI, and npm, Homebrew, and GitHub release tooling.

[0.1.0]: https://github.com/kitschpatrol/chagent/releases/tag/v0.1.0
[0.2.0]: https://github.com/kitschpatrol/chagent/compare/v0.1.0...v0.2.0
[0.3.0]: https://github.com/kitschpatrol/chagent/compare/v0.2.0...v0.3.0
[0.4.0]: https://github.com/kitschpatrol/chagent/compare/v0.3.0...v0.4.0
[0.5.0]: https://github.com/kitschpatrol/chagent/compare/v0.4.0...v0.5.0
[0.6.0]: https://github.com/kitschpatrol/chagent/compare/v0.5.0...v0.6.0
[0.7.0]: https://github.com/kitschpatrol/chagent/compare/v0.6.0...v0.7.0
[0.8.0]: https://github.com/kitschpatrol/chagent/compare/v0.7.0...v0.8.0
[0.9.0]: https://github.com/kitschpatrol/chagent/compare/v0.8.0...v0.9.0
[0.10.0]: https://github.com/kitschpatrol/chagent/compare/v0.9.0...v0.10.0
[0.11.0]: https://github.com/kitschpatrol/chagent/compare/v0.10.0...v0.11.0
[0.11.1]: https://github.com/kitschpatrol/chagent/compare/v0.11.0...v0.11.1
