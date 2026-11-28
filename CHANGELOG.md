# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

---

## [3.2.0] - 2026-11-28

The gates the method describes now run as scripts on the Standard path, with a migration path, so this is a minor release.

### Added
- **`evidence.mjs record/check`** (`verification-gate` 1.1.0): `record -- <cmd>` runs a command and appends `{name, cmd, acs, exit, stdoutSha256, tail, fingerprint, at, agent}` to `.agentic-sdlc/evidence/ledger.jsonl`; a run that changed the tree never counts. `check [--ac AC-n]` reports each AC green, red, stale or missing and exits 1 unless all are green on the current fingerprint. A torn last line is ignored and repaired by the next `record`.
- **`approval-check.mjs`** (rules SO01–SO10): verifies each reached sign-off (role, person, explicit words, rev, 12-hex hash, head SHA or tag, time) and refuses a Test or Release approver who is the PR author unless a valid waiver covers it. The CI `agentic-sdlc/approvals` jobs run it from the base branch. **`audit-export.mjs`** writes a JSON and CSV bundle with the hashes and SSDF tags to `.agentic-sdlc/audit/`.
- **Host-enforced authority guard** (`project-context` 1.4.0, Step 7c): `guard.mjs pre-tool` is a `PreToolUse` hook that fails closed. It refuses pushes outside the attended feature-branch push, merges into the default branch, tags, publish and deploy (G01), code writes before a valid Design sign-off on Standard and Full (G02), writes to the method's own config, CI, host-permission and instruction files (G03), and a new approved sign-off row without a human approval turn recorded in the last 15 minutes (G04). `guard.mjs human-turn` records each prompt for `UserPromptSubmit`. Host config templates for Claude Code, Copilot CLI, Codex, OpenCode and Gemini CLI live in `templates/host-config/`; `doctor` reports each host `enforced` or `prompt-only` and names Antigravity, Cursor and AdaL as hosts without controls.
- **`trace-check.mjs`** (rules TR01–TR15): follows AC → plan task → commit `Refs:` → acceptance test → PR Trace row → release notes → ops reading, stage by stage, and fails on any orphan, an AC filter that selects 0 tests or is not anchored, or an ops reading older than 14 days. `--write` records `specs/NNN/trace.md`. The CI job `agentic-sdlc/trace` runs it.
- **Decisions on Standard** (`writing-plans` 3.3.0): a seventh `## Tasks` column `Adds` marks tasks that add a component, data model or integration; each needs a `D-n` row in `## Decisions`, and on Full that row links an ADR. `plan-graph` fails `ADDS_INVALID`, `DECISION_MISSING`, `DECISION_ADR`, `DECISION_ROW` and `DECISION_COLUMNS`.
- **`path-score.mjs`** and **`examples/paths/`** (`issue-triage` 1.1.0): the path rubric as code (size, risk and the known file count). `--from-spec` refuses a route-down and `--diff` flags a Build file-bound escalation. Six example cases are run by the tests, so they cannot drift. The CI spec job runs it.
- **`metrics.mjs`** (`retrospective` 1.1.0): lead time, change-failure rate, loop rounds, escalations and reverts per cycle from git and local records, with no per-person data. `--record --cycle` appends to `.agentic-sdlc/metrics/history.jsonl`; the trend rule exits 1 until the retro carries the required action.
- **`run-driver.mjs`** (`executing-plans` 4.1.0): unattended multi-session Build runs. It freezes the task queue at start, holds one run at a time with a lock and cooperative abort, writes intent before each launch, stops stalled sessions, refuses a resume after a policy-layer change, never pushes, and accepts a task as done only when the ledger, a green DoD gate, a clean tree and a changed task file agree.
- **Token telemetry**: `run-ledger usage` reads host usage per session (a Claude Code transcript or a generic usage JSON) and never estimates. Each task and the run carry coverage `complete`, `partial` or `unavailable`; absence is never 0. The PR and `status` show tokens with the coverage label.
- **Extension interface 1.1.0** (backward compatible): a new `agents` point with an optional `trigger`, rules EX08 (brief shape) and EX09 (an extension never grants push, merge, deploy or sign-off authority). `ext-shims.mjs` writes deterministic per-host shims and `--check` fails on drift; `customize.mjs` writes a pinned extension skeleton and runs `ext-check`; `status.mjs --topic extensions` lists the installed extensions. New example `examples/extensions/migration-checker/`.
- **`review-route.mjs`** (`multi-axis-code-review` 1.1.0): an opt-in `review.secondModel` key in `.agentic-sdlc/config.json` runs one of lenses L2–L4 on a second model; L1 stays on the primary. The routed lens's findings carry the model; triage is unchanged.
- **`eval-check.mjs`** (rules EV01–EV07, `skill-creator` 2.2.0) validates every `evals.json` and trigger-eval set, with floors for the `agentic-sdlc` bundle and, with `--results`, a pass-rate threshold. The `skill-creator` trigger-eval runner now reads every tool call to the end of the run instead of stopping at the first non-`Skill` call. `.github/workflows/evals.yml` runs the model evals on manual dispatch only, when an API key is set.
- **`release-gate.mjs`** (`deployment-pipeline` 1.1.0): `plan` derives the canary stages and watch windows from spec §Release & observability; `check` decides rollback (exit 1), hold (exit 3) or advance (exit 0) from a metric reading and its baseline and can append the §Deploy log row. `templates/ci/deploy-canary.yml` blocks before any deploy without a Release sign-off bound to the tag and, on rollback, runs the spec's rollback and verify commands and fails the run.

### Changed
- **Token diet** (`agentic-sdlc` 2.3.0): `default-path.json` entries may name a section (`path#Heading`) and nine references now load by section; duplicated rules became pointers. Scripts, CI templates, examples and the other non-default rows moved from the router to the new `references/module-index.md`. The default path went from 120,907 to 112,385 proxy tokens; the budget is locked at 112,478 and may not rise. No rule, bound or sign-off was removed.
- **GO and the Test sign-off** require `evidence check` exit 0, `trace-check` exit 0 and the repository's CI checks green on the reviewed SHA.
- **SO08 scope**: approver = PR author is refused for the Test and Release sign-offs only; a Specify or Design approver may open the PR.
- **`spec-lint` AP05** also refuses non-approval phrases (not approved, rejected, revoked, void, pending) in the exact words.
- **Push rule of the guard**: attended mode may push the current feature branch; the default branch, tags, `--all`, `--mirror`, deletions, `+` refspecs and any push during an open unattended run are refused.
- **`run-ledger --tokens`** is still recorded but no longer enforced; `max_tokens` is enforced only on complete host usage coverage.
- Ops readings fail `trace-check` (exit 1) instead of warning: no reading by release + 14 days, or a latest reading older than 14 days while the watch period is open.
- The evidence fingerprint also ignores `.agentic-sdlc/audit/`, `.agentic-sdlc/metrics/` and `specs/NNN/trace.md`, so the audit bundle, the metrics history and the trace record never stale an evidence row.

### Migration
Existing adopters:
1. Update the skills, then re-vendor the scripts (`project-context` vendor mode). This adds `evidence`, `approval-check`, `audit-export`, `guard`, `trace-check`, `path-score`, `metrics`, `run-driver`, `ext-shims`, `customize`, `review-route`, `eval-check` and `release-gate`.
2. Run `project-context adopt --upgrade`. It adds the host guard template for the detected host (Step 7c) and the CI files that are missing; it never overwrites an existing file. Merge the new steps of `templates/ci/agentic-sdlc.yml` (or `gitlab-ci.yml`) into an existing workflow by hand.
3. With extensions, run `node .agentic-sdlc/bin/ext-shims.mjs` and commit `.agentic-sdlc/extensions/.shims/`, or the CI step `ext-shims --check` fails.
4. Run `node .agentic-sdlc/bin/doctor.mjs` and fix every `fail`.
5. New Standard and Full plans add the `Adds` column and `## Decisions`. Approved plans keep their hash and only warn `DECISIONS_UNKNOWN`. Details: `skills/agentic-sdlc/references/upgrading.md`.

## [3.1.0] - 2026-11-27

Behaviour changes with a migration path, so this is a minor release.

### Added
- **Extension interface 1.0.0** (`agentic-sdlc` 2.2.0): three extension points (`review.lenses`, `dod.checks`, `templates`), a manifest that names the interface range it needs and pins its entry file by SHA-256, precedence project > team > core, and one marker line per point in the core files. `ext-check.mjs` validates every extension (rules EX01–EX07) and lists the valid ones per point; CI runs it on the shipped example `examples/extensions/security-headers-lens/`. Extensions load only from the repository, and an extension that fails `ext-check` is not loaded.
- **`status.mjs`**, the "what now?" command: it applies the router Step 0 table to the artifacts and prints the state, the file:line evidence and at most 3 next steps from `references/next-steps.json`. `--next` prints only the next step; `--topic` prints a short help topic from `references/help-topics.md`. A test fails when the router table and the data file drift. Every stage skill now closes with `status.mjs --next`.
- **`doctor.mjs`**: seven ordered setup checks (Node, vendored checksums, `sdlc-dod` block, DoD commands on the PATH, brownfield code map age, `Enforcement:` line against the CI and host permission files present, extensions), each with its fix command. It writes `.agentic-sdlc/doctor.json` and reports `enforcement: enforced | prompt-only` and `ci: present | absent`. `references/upgrading.md` lists the breaking changes, migration commands and `doctor` findings per release.
- **`dod-gate.mjs`**: runs every `sdlc-dod` command and every `dod.checks` extension in the current worktree and records `{name, cmd, exit, stdoutSha256, fingerprint, agent}`. `dod-gate check` fails on a red, missing or stale record.
- **Default-path token budget**: `budget-check --default-path` sums `ceil(chars / 4)` over the 57 files the Standard path loads (`references/default-path.json`) and fails above the 3.0.1 baseline of 121,502 tokens. The budget may never rise.
- **CI**: a `method-scripts` job runs the method's script tests on Node 18, the word and default-path budgets, and `ext-check`.

### Changed
- **CI gates at adoption** (`project-context` 1.3.0): setup and adopt install the `agentic-sdlc/dod`, `agentic-sdlc/spec` and `agentic-sdlc/approvals` jobs, `security.yml` and `CODEOWNERS` on day 1, with write access only. Branch protection and required checks stay in week 3 (`deployment-pipeline`). A new `upgrade` mode installs what an older adoption is missing. Setup, adopt and refresh end with `doctor`.
- **Review**: the Reviewer's GO requires the repository's CI checks green on the reviewed SHA, or waived. A gate that blocks wrongly is waived with the existing waiver procedure, never deleted. The PR body gains an SSDF line.
- **`run-ledger`**: `task --state done` and a DONE `finish` run `dod-gate` in-process and are refused while it is red.
- **`executing-plans` 4.0.1**: Step 5 names the real default, which is parallel when eligible (`references/parallel-tasks.md` §1) and sequential otherwise.
- **Honest index**: the router Module Index lists only shipped files. Planned files move to `references/artifacts.md` §Later-release files with a target version, and router lines marked † go from 14 to 1. Default-path tokens go from 121,502 to 121,372.
- The evidence fingerprint and `preflight`'s clean-tree check also ignore `.agentic-sdlc/doctor.json`, so running `doctor` never blocks the next Build.
- The CI templates (`agentic-sdlc.yml`, `gitlab-ci.yml`) run `ext-check` in the `agentic-sdlc/spec` job with the base-branch checker, so an adopter's CI refuses an invalid or re-pinned extension.

### Migration
Existing adopters:
1. Update the skills, then re-vendor the scripts (`project-context` vendor mode). This adds `status`, `doctor`, `ext-check`, `dod-gate` and the two data files `next-steps.json` and `help-topics.md`.
2. Run `project-context adopt --upgrade`. It installs the CI jobs, `security.yml` and `CODEOWNERS` that are missing and never overwrites an existing file.
3. Run `node .agentic-sdlc/bin/doctor.mjs`. It lists whatever is still missing, with the command that fixes it. Details: `skills/agentic-sdlc/references/upgrading.md`.



## [3.0.1] - 2026-11-25

### Changed
- The installer no longer registers a `claude-superskills` command alias, and `scripts/uninstall.sh` no longer removes a `claude-superskills` global package: that npm name will be reused for a separate skills package.

### Fixed
- Installer: the Claude Cowork package step built its GitHub URL from the npm package name (`agentic-sdlc-method`) instead of the repository name (`agentic-sdlc`), so `npx agentic-sdlc-method` ended with "Request failed with status code 404" on machines with Claude Cowork. `lib/cowork.js` now reads the repository name from `lib/core/downloader.js`. Skills were installed correctly before the error.



## [3.0.0] - 2026-11-25

### Fixed
- Publishing: the npm workflow uses Node 24 and npm Trusted Publishing (OIDC) with provenance, keeps `NPM_TOKEN` as a fallback, checks that the tag matches the package version, and runs the version, documentation and script test gates before publishing; `npm test` is a real smoke test.
- End-to-end test findings: preflight never compares a stale coverage summary; `plan.md` Loop ledger rows no longer change the evidence fingerprint; without a PR host the Test sign-off binds to the fingerprint; `run-ledger finish` refuses a BLOCKED close with open tasks unless `--confirm-blocked`, and `--no-red` is accepted only with `--state done`; `plan-graph --check-approval` cross-checks the `approvals.md` register; library profile checks package contents and has a no-registry route; quickstart aligned with the naming, branch, adoption-ledger and Verification-table rules.
- All 14 Minor dogfood findings (F02, F03, F06, F07, F12, F13, F15, F17, F20, F24, F26, F28, F29, F30).
- Static QA: `skill-creator` description in third person; worked example gains its threat model (`spec-lint` 0 warnings); broken README links; `cli-installer` dead modules and invalid `main` removed; `validate-workflows.sh` skips cleanly without PyYAML.
- Red acceptance tests no longer block Standard and Full Build: they live on `at/NNN-slug` and join the feature branch in the Test stage, once green (dogfood finding F18; re-tested end to end).
- The evidence fingerprint ignores record files (`specs/*/` review, approvals, hand-off, impediments, release notes, archived run ledger), so committing them no longer stales Verification rows; release notes re-run every AC at the release commit (F10, F27).
- Artifact-only commits are exempt from the Trace "every commit names a task" rule; `run-ledger` records Test-stage PR review-fix rounds and rulings after `finish` (F21, F22).
- A package or library release profile replaces the service-only rollout, rehearsal and alert rows (F16, F25).
- The review record and Test sign-off without a PR host are defined in one place (F09, F11); the public-API risk trigger covers library exports (F14).
- `preflight` compares coverage with `coverage_min` (`coverage-floor` check); `dod-block.md` adds a dependency-free `node:test` coverage example (F04, F05).
- `run-ledger check` treats acceptance-test files as in-plan; single-AC test filters can no longer match `AC-10` for `AC-1` (F19, F23).
- Vendoring locates the skill from an env var, a repository checkout or the plugin cache and writes the `missing:` line itself (F08).

### Breaking Changes
- **Repository renamed to `agentic-sdlc`** (was `claude-superskills`; GitHub redirects the old URL). The Claude Code plugin is now `agentic-sdlc`: install with `/plugin marketplace add ericgandrade/agentic-sdlc` and `/plugin install agentic-sdlc@agentic-sdlc`; skills appear as `/agentic-sdlc:<skill>`. The old plugin name started with `claude-`, which `claude plugin validate` rejects. The npm package is renamed to **`agentic-sdlc-method`** (`npx agentic-sdlc-method`); `claude-superskills` stops at v2.0.8 for this project.
- **Ten skills moved to [knowledge-superskills](https://github.com/ericgandrade/knowledge-superskills):** `deep-research`, `webpage-reader`, `us-program-research`, `youtube-summarizer`, `audio-transcriber`, `pptx-translator`, `document-converter`, `storytelling-expert`, `mckinsey-strategist` and `prompt-engineer`. claude-superskills now has 23 skills focused on the Agentic SDLC. The `research` and `content` bundles are removed; `essential` drops `prompt-engineer`. `doctor` no longer checks Python, Whisper and ffmpeg.
- **`executing-plans` v4.0.0** replaces the v2 batch-and-checkpoint flow. Each plan task runs in a fresh context, test-first (red output recorded before green), with a fresh reviewer per task, a run ledger, bounded loops (red-green 3, build-test 5, review-fix 3, debug 3) and a `preflight` check. Parallel execution is limited to file-disjoint tasks. The ledger is copied into the PR. Agents report one status: `DONE`, `DONE_WITH_CONCERNS`, `BLOCKED`, `NEEDS_CONTEXT` or `CANNOT_VERIFY`.
- **`writing-plans` v3.2.0** now produces a task graph (`| ID | Title | AC | Blocked by | Files | Size |`) that `plan-graph` validates. Inside the Agentic SDLC, plans live at `specs/NNN-slug/plan.md` and need a hash-bound Design sign-off; standalone plans stay in `docs/plans/`.
- **Approval vocabulary.** Review checkpoints in `brainstorming`, `grill-me`, `writing-plans`, `executing-plans` and `senior-solution-architect` are now the four named human sign-offs: Specify (Product Owner), Design (Tech Lead), Test (human reviewer) and Release (Release Owner). Each one is recorded with a revision and hash, and it voids when the file is edited.

### Added
- **Agentic SDLC** — a 20-skill method that follows the software development life cycle with AI agents. It has 7 stages (Discover, Specify, Design, Build, Test, Release, Operate), 4 human sign-offs and 3 paths (Quick, Standard, Full) chosen by a path score. One rule runs through it: every requirement is proven.
  - **`agentic-sdlc` v2.1.0** — the router, which plays the Scrum Master. It contains:
    - 13 functional agent briefs: Scrum Master, Analyst, Product Manager, UX Designer, Planner, Architect, Developer, Test Engineer, Reviewer, Security Auditor, Tech Writer, Release Engineer and SRE.
    - Reference modules for lifecycle, governance (RACI), paths, loops, review, verification, security, release and operations, retrospective, brownfield, autonomous runs, platforms and adoption.
    - Artifact templates: spec, ux, plan, acceptance tests, PR body, release notes, runbook, ops record, postmortem, retro, threat model, code map, CI and CODEOWNERS.
    - Dependency-free Node ≥ 18 scripts with `node --test` suites: `spec-lint`, `plan-graph`, `preflight`, `run-ledger` and `budget-check`.
    - A worked example that carries one change through every stage and doubles as the scripts' test fixture.
    - A Quickstart that runs one Quick-path bug fix end to end.
  - **New stage skills (v1.0.0):**
    - Discover: `issue-triage`.
    - Specify and Design (brownfield): `codebase-modernization`.
    - Specify and Test: `security-hardening` (STRIDE threat model, with a NIST SSDF practice mapping).
    - Build: `test-driven-development`, `systematic-debugging`.
    - Test: `test-strategy`, `verification-gate`, `multi-axis-code-review`.
    - Release: `deployment-pipeline`, `shipping-and-handover`.
    - Operate: `operations-and-incidents`, `retrospective`.
  - **New foundation skills:**
    - `project-context` v1.2.0: verified agent context, the `sdlc-dod` Definition of Done, code map and adoption ledger.
    - `spec-driven-development` v2.1.0: `spec.md` with `AC-n` acceptance criteria, an AC rubric, an NFR catalog, revise mode, a doubt pass and format mapping for Spec Kit, Kiro, OpenSpec, AI-DLC and BMad.
- **`agentic-sdlc` bundle** (20 skills, in Discover → Operate order): `npx claude-superskills --bundle agentic-sdlc -y`.
- **`docs/guides/agentic-sdlc.md`** — reference guide covering stages, sign-offs, agents, paths and artifacts. Its appendices map the method to IEC 62304, ISO/IEC/IEEE 12207 and NIST SSDF (work products only, with no compliance claims) and cover moving over from Spec Kit, Kiro, AI-DLC and BMad.
- **`THIRD_PARTY_NOTICES.md`** — credits for Superpowers, Matt Pocock's skills, Addy Osmani's agent-skills and the BMad Method (all MIT). It also lists Spec Kit, AWS AI-DLC, OpenSpec and Kiro, whose ideas and folder conventions are mapped but whose text is not reused.

### Changed
- Skill count goes from 18 to **33**.
- Deepened to the Agentic SDLC standard:
  - `brainstorming` v3.1.0: techniques catalog, kill criteria, assumption audit, round budget.
  - `grill-me` v2.2.0: question bank, glossary and ADR capture, closing summary contract.
  - `senior-solution-architect` v2.3.0: design it twice, deep modules, ADR lifecycle, escalation rulings.
  - `writing-plans` v3.2.0: 12-check self-review, two-way coverage check, fresh-context plan review.
- **`agent-skill-orchestrator` v2.2.0** proposes the `agentic-sdlc` router as the first option for software-delivery requests.
- **Bundles:**
  - `essential` (9) now includes the `agentic-sdlc` router.
  - `planning` (7) adds `spec-driven-development` and `project-context`.
  - `all` now has 33 skills.
  - `docs/bundles/bundles.md` was rewritten to match `bundles.json`.
- README, CLAUDE.md, the installer README, the getting-started and skill-anatomy guides, npm and marketplace metadata now describe the 33 skills and the Agentic SDLC.

### Fixed
- **`plan-graph`** — a file-conflict edge now holds the later task back until the earlier one is done, so a frontier never dispatches two tasks that share a file.

---

## [2.0.8] - 2026-05-11

### Added
- ☢️ Nuke option added to the main installer screen — available as a top-level action ("What would you like to do?") alongside "Install / Update skills", so users can trigger a full nuclear uninstall directly from `npx claude-superskills` without needing to know the `uninstall --nuclear` command

## [2.0.7] - 2026-05-12

### Fixed
- GitHub Copilot CLI skills now install to `~/.copilot/skills/` (the correct personal skills directory) instead of the previously wrong `~/.github/skills/`. The `/skills list` command in Copilot CLI reads from `~/.copilot/skills/` — skills were silently installed to an ignored path.
- `copilot.js` installer now auto-migrates managed skills from the old `~/.github/skills/` location on each run.
- Nuclear uninstall now cleans both `~/.copilot/skills/` and the legacy `~/.github/skills/`.
- Updated all documentation, skill files, and CLAUDE.md references.



### Changed
- `deep-research` upgraded to v2.3.0 with Standard/Verbose/Exhaustive research modes, friendly agent names with live status notifications, mandatory Methodology section, per-source deep-dives, four-layer sub-question expansion, Executive Summary, Background/Context, Stakeholder map, Timeline, Devil's Advocate, and Appendices sections

## [2.0.5] - 2026-05-11

### Added
- New features...



## [2.0.4] - 2026-05-11

### Added
- New features...



## [2.0.3] - 2026-05-10

### Added
- Upgraded `deep-research` to v2.2.0 with native and dense/frontier research modes, frontier-model recommendation, parallel agent topology, evidence ledger, confidence/gap analysis, and optional Markdown report saving.
- Added `deep-research` reference files for report templates, agent topology, and evidence ledger guidance.


## [2.0.2] - 2026-05-10

### Fixed
- Remove dangerous fallback in `uninstallManagedSkills()` that could delete skills from other packages when managed skills list was empty
- Delete dead code `lib/commands/uninstall.js` (was never called, had wrong platform paths)

### Added
- Nuclear uninstall option (`--nuclear` flag and interactive menu choice) with type-to-confirm safety gate — removes ALL skills from ALL platforms across all packages

---

## [2.0.1] - 2026-05-10

### Removed
- **`scripts/install-skills.sh`** — deprecated symlink-based installer (2 platforms only); replaced by `local-install.sh`
- **`scripts/setup-global-skills.sh`** — pointed to in-repo platform dirs gitignored since v1.10.4
- **`scripts/check-tools.sh`** — detected only 2/8 platforms; superseded by `cli-installer/lib/detector.js`
- **`scripts/update-main-readme.sh`** — only printed a snippet to stdout, no actual file modification
- **`scripts/generate-catalog.js`** — duplicate of `generate-catalog.py`; no npm script referenced it
- **`scripts/generate-skills-index.js`** — duplicate of `generate-skills-index.py` + read from `.github/skills/` (gitignored)

### Fixed
- **`scripts/local-install.sh`** — corrected Codex path (`~/.codex/vendor_imports/…` → `~/.codex/skills`) and Antigravity path (`~/.agent/skills` → `~/.gemini/antigravity/skills`)
- **`scripts/uninstall.sh`** — corrected Copilot path (`~/.copilot/skills` → `~/.github/skills`), OpenCode path (`~/.opencode/skills` → `~/.agent/skills`), added missing Antigravity/Cursor/AdaL platform dirs (now covers all 8)
- **`scripts/install.sh`** — updated platform count from 5→8; added Antigravity, Cursor, AdaL detection to `detect_ai_tools()`
- **`skills/audio-transcriber/README.md`** — replaced reference to removed `install-skills.sh` with `local-install.sh`
- **`.claude-plugin/plugin.json`** — corrected description from "63 skills" to "18 skills"

---

## [2.0.0] - 2026-05-08

### Breaking Changes
- Removed 6 Obsidian skills → now available at `npx obsidian-superskills` (github.com/ericgandrade/obsidian-superskills)
- Removed 20 career/resume skills → now available at `npx career-superskills` (github.com/ericgandrade/career-superskills)
- Removed 8 product/strategy skills → now available at `npx product-superskills` (github.com/ericgandrade/product-superskills)
- Removed 9 design/UI skills → now available at `npx design-superskills` (github.com/ericgandrade/design-superskills)
- Removed 2 company-branded content skills (a deck generator and a web generator) → moved to a private repository

### Removed
- Deleted low-value skills: `ai-native-product`, `docling-converter` and one retired method skill

### Changed
- claude-superskills is now a focused core: 18 skills across meta/orchestration, planning, research, and content
- Added `grill-me` to the planning bundle (added in v1.25.1)



## [1.25.1] - 2026-05-08

### Added
- **grill-me skill v1.0.0**: Relentless Socratic interview to stress-test any plan or design. Walks down every branch of the decision tree one question at a time, provides a recommended answer per question, and resolves decisions with dependencies. Explores the codebase instead of asking when answers are available there. Added to the `planning` bundle.



## [1.25.0] - 2026-04-30

### Added

- **Branded web skill**: generated company-branded web pages and components (4 stacks, 5 page types). Removed from this repository later.

---

## [1.24.0] - 2026-04-30

### Added

- **ui-ux-pro-max skill**: comprehensive design intelligence skill with 50+ UI styles, 161 color palettes, 57 font pairings, UX guidelines, searchable CSV databases, and stack-specific best practices for React, Next.js, Vue, Svelte, Angular, Astro, Flutter, SwiftUI, React Native, and HTML/Tailwind. Includes Python search scripts and 30 data files. Absorbed from `nextlevelbuilder/ui-ux-pro-max-skill` (MIT).
- **design skill**: full design suite supporting logo generation (55 styles, Gemini AI), corporate identity programs (50 deliverables + CIP mockups), HTML presentations (Chart.js), banner design (22 styles), icon design (15 styles SVG), and social photo generation.
- **design-system skill**: create and maintain design systems with three-layer token architecture (primitive, semantic, component tokens), CSS variables, spacing/typography scales, and brand-compliant presentation slides.
- **brand skill**: brand identity guidance covering brand voice definition, visual identity standards, messaging frameworks, asset management, brand consistency reviews, color palette management, and typography specifications.
- **ui-styling skill**: UI styling with shadcn/ui components (Radix UI + Tailwind), utility-first CSS, responsive layouts, accessible components, dark mode, and canvas-based visual designs.
- **slides skill**: strategic HTML presentations with Chart.js data visualizations, design tokens, responsive layouts, copywriting formulas (AIDA, PAS, etc.), and contextual slide strategies for pitches, reports, and education.
- **banner-design skill**: design banners in 22 art direction styles (minimalist, gradient, glassmorphism, neon, retro, geometric, etc.) for Facebook, Twitter/X, LinkedIn, YouTube, Instagram, Google Display, web heroes, and print.
- **ui-ux bundle**: new curated bundle containing all 7 UI/UX skills.
- **all bundle**: extended with all 7 new UI/UX skills (56 → 63 total).

## [1.23.0] - 2026-04-07

### Added

- **Branded deck skill**: generated and re-branded PowerPoint presentations in a company visual identity. Removed from this repository later.

## [1.22.0] - 2026-04-03

### Added

- **webpage-reader skill**: extracts clean Markdown from URLs using the Defuddle CLI. Supports metadata-only mode, batch URL processing, and custom output paths.
- **mermaid-diagram skill**: generates Mermaid diagram syntax (flowchart, sequence, class, state, ER, mindmap, Gantt, pie, quadrant) from plain-language descriptions. 12 diagram types supported.
- **excalidraw-diagram skill**: creates hand-drawn style diagrams in Excalidraw JSON format. Supports architecture sketches, concept maps, user flows, C4 context diagrams, and org charts. Output embeds in Obsidian or opens at excalidraw.com.
- **obsidian-markdown skill**: comprehensive Obsidian Flavored Markdown reference — wikilinks, embeds, callouts, frontmatter properties, block IDs, and all Obsidian-specific syntax extensions.
- **obsidian-links skill**: creates, validates, repairs, and analyzes wikilinks in Obsidian vaults. Includes broken link detection, orphan discovery, auto-linking, and Map of Content builder.
- **obsidian-frontmatter skill**: creates, validates, standardizes, and repairs YAML frontmatter properties in Obsidian notes. Covers tags, aliases, dates, custom properties, and Dataview-compatible schema.
- **obsidian-automation skill**: automates Obsidian vault tasks using the Obsidian CLI (Local REST API), shell scripts, and Templater. Batch note creation, bulk frontmatter updates, vault maintenance, and integration with external tools.
- **obsidian-note-builder skill**: builds complete, knowledge-graph-ready Obsidian notes from raw content. Extracts entities, inserts wikilinks, applies note templates (atomic, meeting, reference, project), and supports Zettelkasten atomicity.
- **obsidian-canvas skill**: creates freeform visual workspaces using Obsidian Canvas JSON format. Supports hub-and-spoke, column, linear, and Kanban layout patterns. Output is a ready-to-save `.canvas` file.
- **obsidian bundle**: new curated bundle containing `obsidian-markdown`, `obsidian-links`, `obsidian-frontmatter`, `obsidian-automation`, `obsidian-note-builder`, `obsidian-canvas`.
- **content bundle**: extended with `webpage-reader`, `mermaid-diagram`, `excalidraw-diagram`.
- **research bundle**: extended with `webpage-reader`.

### Fixed

- **validate-skill-yaml.sh**: fixed false positive when SKILL.md body contains YAML code examples (e.g., showing how to write frontmatter with `tags:`, `---` delimiters). Validator now uses `awk` to extract only the first frontmatter block, ignoring code examples in the body.

---

## [1.21.8] - 2026-03-22

### Added

- **document-converter skill**: converts Office documents to PDF, performs PDF operations (merge, split, rotate, encrypt/decrypt, OCR) using local free tools — LibreOffice, ghostscript, pdftk, tesseract, imagemagick. No API key, no cost, works offline on macOS, Linux, and Windows.

### Removed

- **cloudconvert-converter skill**: replaced by `document-converter`. Removed CloudConvert dependency, API key requirement, paid tier, and rate limits.
- **CloudConvert MCP server** (`mcp-servers/cloudconvert/`): removed entirely. MCP server infrastructure (`mcp-installer.js`) kept as empty stub for future servers.

---

## [1.21.7] - 2026-03-20

### Changed

- **Installer UX clarification**: when all detected CLI platforms are already up to date, the installer now explicitly calls out Claude Cowork as a manual packaging target and lists platforms that are not installed on the machine, so users understand nothing will be changed there
- **Prompt wording**: refined the no-op follow-up prompt to clarify that the action applies only to CLI-installed platforms, reducing confusion when Cowork is also selected


## [1.21.6] - 2026-03-20

### Added

- **Claude Cowork packaging flow**: the installer now detects Claude Desktop/Cowork, offers Cowork as a manual-upload target, generates a plugin zip, and prints explicit replace-the-old-version update instructions

### Changed

- **Cowork command surface**: added `package-cowork` / `cowork` as a direct command for generating the Cowork plugin package without running the full install flow
- **Installer documentation**: documented the Cowork update flow and clarified that the current support level is validated on macOS, with Windows/Linux detection implemented as best-effort heuristics pending end-to-end validation

### Fixed

- **Detection table completeness**: the installer table now includes Claude Cowork alongside Cursor IDE and AdaL CLI, keeping detected tools aligned with actual installer support
- **Windows/Linux Cowork detection heuristics**: expanded common install/data path checks so Cowork-capable Claude Desktop installs are more likely to be detected outside macOS

## [1.21.5] - 2026-03-20

### Fixed

- **Gemini CLI version detection**: the installer now extracts the installed Homebrew Gemini CLI version from the resolved binary path when `gemini --version` is slow or non-responsive, so Gemini shows `0.34.0` instead of generic `Detected`
- **Version table rendering**: normalized multiline and noisy version outputs before rendering, so tools like Antigravity no longer break the table layout with Electron error lines or extra metadata

## [1.21.4] - 2026-03-20

### Fixed

- **Validate workflow updated to current architecture**: removed legacy mirrored-skill sync assumptions and replaced them with version/doc consistency checks plus a guard against tracked platform skill directories
- **YAML validation updated to current SKILL.md contract**: `scripts/validate-skill-yaml.sh` now requires `name`, `description`, and `license`, and rejects legacy fields such as `version`, `author`, `tags`, and `risk`
- **Release follow-up**: supersedes the failed `v1.21.3` tag attempt, which did not publish to npm

## [1.21.3] - 2026-03-20

### Fixed

- **Documentation consistency hardening**: corrected stale installer, marketplace, contribution, versioning, and quality docs that still described mirrored in-repo platform skill directories as active source
- **Release validation**: added `scripts/check-doc-consistency.sh` and updated `scripts/verify-version-sync.sh` plus `scripts/pre-publish-check.sh` to catch version drift and stale public metadata before release
- **Authoring workflow scripts**: updated `scripts/create-skill.sh`, `scripts/update-main-readme.sh`, `scripts/check-tools.sh`, and `scripts/install-skills.sh` to use `skills/` as the repository source of truth
- **Legacy guidance cleanup**: refreshed affected skill READMEs and marked archived reference material as historical so maintainers are no longer directed to deprecated mirrored workflows

## [1.21.2] - 2026-03-20

### Added

- **pptx-translator v2.8.0 — interactive output filename choice (Step 1.5)**: After the Step 1 confirmation, the skill now presents 3 filename options:
  1. Original filename + target language suffix (default, e.g. `proposta_comercial_fr.pptx` for PT→FR)
  2. AI translates the filename stem to the **target language** (e.g. `proposition_commerciale_fr.pptx` for PT→FR; `revisão_trimestral_pt.pptx` for EN→PT) — never hardcoded to English
  3. Custom name — free-form input, normalized to `.pptx` with spaces replaced by `_`
- **pptx-translator evals.json**: Added 2 new evals (ids 6 and 7) covering the 3 filename options across PT→FR and EN→PT language pairs

---

## [1.21.1] - 2026-03-19

### Fixed

- **Gemini CLI version detection**: Replaced `execFileSync` (which threw on non-TTY environments) with `spawnSync` capturing both stdout and stderr — eliminates "Unknown" version display
- **MCP "already up-to-date" noise**: Suppressed redundant `ℹ️  MCP config already up-to-date` messages that appeared on every run even when no changes occurred
- **README sync**: Fixed `pptx-translator` version (v2.6.0 → v2.7.0) and skill count claim ("45 Universal Skills" → "46 Universal Skills")

---

## [1.21.0] - 2026-03-19

### Changed

**Token Economy Pass — 5 major skills optimized:**
- **agent-skill-orchestrator**: Removed ~2,200 words of JavaScript pseudocode (6 non-executable functions); replaced with concise prose + scoring table; truncated verbose examples; removed 6 zero-value appendix sections; ~46% reduction (4,841 → 2,600 words)
- **agent-skill-discovery**: Removed JavaScript pseudocode functions (`discoverMCPTools`, `searchResources`), PLATFORM_CONFIGS object, Platform Support block; truncated examples; removed 5 appendix sections; ~50% reduction (3,005 → 1,500 words)
- **skill-creator**: Removed redundant JSON schema blocks, UI description sections, duplicate closing summary; ~39% reduction (4,586 → 2,809 words)
- **abx-strategy**: Removed ASCII art boxes, duplicate tables, "When to Use This Skill" and "Using This Skill with Claude" sections, merged KPI tables; ~29% reduction (3,394 → 2,420 words)
- **youtube-summarizer**: Truncated verbose Examples 2 and 4

**Parallelization — 13 skills upgraded with named sub-agents:**
- **interview-prep-generator**: Added `StoryBanker` (parallel STAR story generation per bullet) + 5 named prep agents for parallel interview prep
- **deep-research**: Added 6 `ResearchScout` agents for parallel query execution
- **salary-negotiation-prep**: Added 7 `SalaryScout` agents + `CompCalculator` for parallel market research
- **job-description-analyzer**: Added `RequirementExtractor`, `KeywordExtractor`, `GapAnalyzer`, `RedFlagDetector` for parallel JD analysis
- **mckinsey-strategist**: Added `SWOTAnalyst`, `VRIOAnalyst`, `SevenSAnalyst`, `SecondOrderAnalyst`, `ImpactMatrixAnalyst` for parallel framework analysis
- **audio-transcriber**: Added `TopicExtractor`, `ActionExtractor`, `DecisionExtractor` + batch mode pattern
- **resume-tailor**: Added `SummaryTailor`, `SkillsTailor`, `ExperienceTailor`, `EducationTailor` for parallel section tailoring
- **resume-ats-optimizer**: Added 5 named analyzer agents (`HardSkillsAnalyzer`, `SoftSkillsAnalyzer`, `IndustryAnalyzer`, `FormattingAuditor`, `KeywordDensityChecker`) for parallel ATS analysis
- **offer-comparison-analyzer**: Added 8 agents (`CashAnalyzer`, `EquityAnalyzer`, `BenefitsAnalyzer`, `PerksAnalyzer`, `GrowthScorer`, `WorkLifeScorer`, `CultureScorer`, `RiskScorer`) for parallel offer analysis
- **senior-solution-architect**: Added `C4-Context`, `C4-Container`, `C4-Component`, `AdrGenerator` for parallel C4 diagram generation
- **cloudconvert-converter**: Added `FileConverter` agent per file for batch mode parallel conversion
- **docling-converter**: Added `DoclingConverter` agent per file for batch mode parallel document processing
- **agent-skill-discovery**: Added `PluginScanner`, `SkillScanner`, `McpScanner`, `RepoScanner` parallel scanning strategy

**Career Skills Cleanup — 18 skills cleaned:**
- Removed double YAML frontmatter block (legacy `---name:` block with invalid version/author/category/risk/platforms fields) from all 18 career skills
- Removed `## When to Use This Skill` and `## Core Capabilities` sections (zero decision value for agent execution)



## [1.20.10] - 2026-03-19

### Changed
- **pptx-translator v2.7.0: SlideTranslator agent identity** — translation sub-agents now named `SlideTranslator` (visible in platform logs and Claude Code UI); classifier sub-agent named `SlideClassifier`; agents launched with `description="SlideTranslator — slides X-Y/TOTAL"` on Claude Code
- **pptx-translator v2.7.0: Haiku model for Claude Code** — SlideTranslator agents automatically use `model="haiku"` on Claude Code (mechanical JSON-in/JSON-out translation); SlideClassifier keeps session default; reduces per-slide cost ~20x
- **pptx-translator v2.7.0: Economy Mode hint** — one-time tip before confirmation box showing cheapest invocation per platform (Gemini: `--model gemini-2.0-flash`, Codex: `--model gpt-4o-mini`, OpenCode config, Cursor/Copilot/AdaL UI)
- **pptx-translator v2.7.0: minified JSON payloads** — manifest and translation JSON serialized without indentation, reducing input tokens ~30% on large presentations



## [1.20.9] - 2026-03-19

### Fixed
- **detector: Gemini CLI version showing as "Unknown"** — `detectGemini()` was using `spawnSync` for fallback paths, which returns empty stdout when the subprocess environment lacks Homebrew; switched to `execFileSync` with an augmented PATH (`/opt/homebrew/bin:/usr/local/bin:$PATH`) so Gemini's own `--version` command resolves its runtime dependencies correctly; version now reports correctly (e.g. `0.34.0`)



## [1.20.8] - 2026-03-19

### Fixed
- **pptx-translator v2.6.0: batched parallel execution (universal)** — replaced single-agent-per-slide with batches of 3 slides launched simultaneously; eliminates Gemini CLI `_recoverFromLoop` aborts caused by exceeding ~25 session turns; works uniformly across all 8 platforms without platform detection; 18 slides = 6 batches × 3 agents instead of 18 simultaneous agents
- **pptx-translator v2.6.0: consolidated Step 5** — integrity check + cleanup + final summary now execute in a single Python script (one tool call), reducing final-step turns from 3 to 1



## [1.20.7] - 2026-03-19

### Fixed
- **pptx-translator v2.5.0: 8 improvements from code review** — removed `langdetect` dependency entirely (only `python-pptx` required); classifier prompt now explicitly instructs agent to save to `/tmp/pptx_classify_output.json`; added fallback to translate-all-with-text when classifier returns invalid JSON; added batching note for >50-slide presentations; fixed multiline table cell write-back (per-paragraph, same fix as speaker notes in v2.3); removed unused imports (`pptx.util.Pt`, `lxml.etree`); added classifier temp files to cleanup; documented classifier failure in error table
- **pptx-translator v2.4.0: AI-native language classification** — replaced all hardcoded regex patterns and `langdetect` calls with a dedicated AI classifier sub-agent; model receives all slide texts and returns `needs_translation` per slide using native language understanding; works for any language pair with zero hardcoded patterns; agents self-validate using language understanding instead of `langdetect`
- **pptx-translator v2.3.0: 3-layer detection, progress gauge, multiline notes** — replaced single-regex with 3-layer strategy (expanded regex → langdetect on concatenated blocks → conservative fallback); added non-blocking per-slide progress gauge; agents receive explicit validation script; multiline speaker notes now split by `\n` and mapped back to individual paragraphs



## [1.20.6] - 2026-03-19

### Fixed
- **skill version analysis: all 46 skills showing as newer/unknown** — `readSkillVersion()` in `skill-diff.js` and `getSkillVersion()` in `skill-versions.js` were reading `version` from SKILL.md frontmatter, which is intentionally absent (adding it causes Claude Code loading failures); both functions now fall back to parsing the `| Version | X.Y.Z |` row from `README.md` Metadata table



## [1.20.5] - 2026-03-19

### Fixed
- **pptx-translator: false-negative slide skip (langdetect misclassification)** — replaced `detect_slide_language()` (per-slide langdetect) with `has_source_language_content()` (per-block regex); Portuguese slide titles with brand names were misclassified as Catalan ("ca") and skipped untranslated; fix uses accented-char + PT stop-word patterns evaluated per block
- **pptx-translator: mixed-language slides incorrectly skipped** — a slide is now skipped only when ZERO text blocks match the source language; previously any misclassification of the concatenated slide text caused the entire slide to be skipped
- **pptx-translator: redundant backup in Safe mode** — removed `_backup_{timestamp}.pptx` creation from Safe mode; output is always a new file so the original is already preserved; backup is now created only in YOLO mode before overwriting the original



## [1.20.4] - 2026-03-19

### Fixed
- **detector: Gemini CLI not detected on macOS Homebrew** — `detectGemini()` now falls back to common install paths (`/opt/homebrew/bin/gemini`, `/usr/local/bin/gemini`, `~/.local/bin/gemini`, `~/go/bin/gemini`) when `gemini` is not in the npx PATH; final fallback checks `~/.gemini` directory for real Gemini CLI content (excluding antigravity-only installs)



## [1.20.3] - 2026-03-19

### Fixed
- **pptx-translator: GROUP shapes not traversed** — extraction and write-back now use recursive `iter_shapes()` that descends into MSO_SHAPE_TYPE.GROUP; nested text boxes are now fully extracted and translated
- **pptx-translator: write-back lookup key collision** — changed from `shape_id` to `(parent_id, shape_id)` composite key to prevent collisions between children of different group shapes
- **pptx-translator: validation ignores table cells** — per-slide validation now counts both text runs and table cell blocks for accurate completeness reporting
- **pptx-translator: agents launched in sequential rounds** — skill now explicitly instructs all agents to be launched in a single parallel block
- **pptx-translator: pass-through overhead for already-translated slides** — slides already in the target language are now skipped entirely via langdetect; no agent launched
- **pptx-translator: excessive confirmations** — consolidated to one config confirmation; dependency install is silent with `--user`; no mid-workflow prompts
- **pptx-translator: proper nouns translated** — added explicit rule with examples (Accenture, Microsoft, Azure, personal names, acronyms) to never translate proper nouns
- **pptx-translator: per-slide validation moved inside each agent** — translate → validate → retry happens inside each parallel agent; Step 5 is now a lightweight file integrity check only
- **pptx-translator: improvised debug shell commands** — added explicit rule prohibiting preview/debug shell commands not in the workflow specification



## [1.20.2] - 2026-03-19

### Fixed
- **Security: command injection in pip installer** — replaced execSync(string) with spawnSync(cmd, [args]) in requirements-installer.js
- **Security: bash script execution without validation** — added stat.isFile() and ownership check before running skill install scripts
- **Security: --break-system-packages removed** — pip installs now use --user only
- **Security: path traversal in skill names** — added isValidSkillName() and assertSafePath() in all 8 platform installers
- **Security: path traversal in zip extraction** — zip entries validated against targetDir before extraction
- **Security: YAML unsafe load** — yaml.load() now uses FAILSAFE_SCHEMA
- **Security: cache integrity** — .cache-complete marker now stores skillCount as JSON
- **Security: auto-push postversion hook removed** — package.json no longer auto-pushes on npm version
- **Performance: detector timeout** — execSync calls have 3s timeout; removed slow npm list -g fallbacks
- **Bug: release.js invalid regex** — fixed SyntaxError in footer replacement regex

---

## [1.20.1] - 2026-03-19

### Fixed
- **youtube-summarizer SKILL.md** — aligned with README.md by adding 3-mode environment detection (Mode A: Python/CLI, Mode B: WebFetch for sandboxed environments, Mode C: manual paste when YouTube is blocked); previously the SKILL.md only described the Python path with no fallback

---

## [1.20.0] - 2026-03-19

### Added
- New `pptx-translator` skill: translate PowerPoint presentations between any language pair with parallel sub-agent slide-by-slide translation, full validation sub-routine (completeness, language detection, notes, file integrity), backup/YOLO mode, and speaker notes support
- EVALs and trigger-evals for `pptx-translator` (5 test cases, 20 trigger queries)

---

## [1.19.2] - 2026-03-06

### Fixed
- **SKILL.md version alignment** — Updated `version` field in 20 career skill `SKILL.md` frontmatter files from `1.0.0` to `2.0.0` to match each skill's `README.md` Metadata table
- **Main README skill table** — All 45 skills now listed with `v2.0.0`; 12 missing career skills added; empty Product Management & Strategy section populated with 7 skills; skill count badge corrected to 45

### Closed
- GitHub Roadmap issues #2, #3, #4 — Gemini CLI, OpenCode, and Codex platform support confirmed implemented since v1.13.x

---

## [1.19.1] - 2026-03-06

### Changed
- **All 45 skill READMEs** updated to Skill 2.0 — each README now reflects actual skill functionality, includes a `## What's New in v2.0` section (Progress Tracking, EVals, Error Handling, Standardized description), bumps skill version to `2.0.0`, and lists all 8 AI CLI platforms
- **Tier 1 rewrites** (8 skills): `ai-native-product`, `product-architecture`, `product-delivery`, `product-discovery`, `product-leadership`, `product-operating-model`, `product-strategy` — replaced generic "Strategic planning and execution" placeholder content with accurate, skill-specific documentation
- **Tier 2 expansions** (20 skills): all career skills plus `brainstorming`, `creative-portfolio-resume`, `career-changer-translator` — expanded minimal 21-line READMEs to full documentation with When to Use, What is Included, Typical Invocations, and What's New in v2.0
- **Tier 3 updates** (17 skills): all other skills — added evals references, What's New in v2.0, version bump to 2.0.0, and all-8-platform coverage

---

## [1.19.0] - 2026-03-06

### Added
- **`evals/evals.json`** for all 45 skills — 2-3 realistic test cases per skill with concrete prompts, expected outputs, and verifiable assertions, following the Anthropic skill-creator EVals schema
- **`evals/trigger-eval.json`** for all 45 skills — 20 queries per skill (10 should-trigger / 10 should-not-trigger) for description optimization and trigger accuracy benchmarking
- **`scripts/optimize-all-skills.sh`** — batch eval runner that scans all skills, validates evals presence, and reports readiness status

### Changed
- **Progress Tracking sections** added to all 45 `SKILL.md` files — 4-phase gauge bars (`[████░░░░░░░░░░░░░░░░] N% — Phase X/Y: Description`) show workflow progress during skill execution
- **All SKILL.md descriptions** standardized to the required format: `"This skill should be used when the user [verb]..."` — fixed grammar, truncation, and broken phrasing across all 45 skills
- **Error Handling tables** (`| Error | Likely Cause | Action |`) added to 19 skills with external dependencies or complex workflows: `youtube-summarizer`, `audio-transcriber`, `docling-converter`, `executing-plans`, `deep-research`, `us-program-research`, `executive-resume-writer`, `resume-tailor`, `linkedin-profile-optimizer`, `interview-prep-generator`, `salary-negotiation-prep`, `job-description-analyzer`, `cover-letter-generator`, `academic-cv-builder`, `career-changer-translator`, `tech-resume-optimizer`, `resume-formatter`, `resume-version-manager`, `offer-comparison-analyzer`

---

## [1.18.1] - 2026-03-06

### Changed
- **`skill-creator` (v2.0.0):** Major rewrite incorporating the full Anthropic official skill-creator framework. Now supports both creating new skills AND improving existing ones. Added: EVals framework (with-skill + baseline subagent runs, grader/analyzer/comparator agents, benchmark.json, eval-viewer browser UI), Description Optimization loop (`scripts/run_loop.py` with 60/40 train/test split, Claude extended thinking, max 5 iterations), Blind A/B comparison, and packaging. All scripts, agents, and eval-viewer copied verbatim from the Anthropic official skill-creator plugin. SKILL.md adapted with claude-superskills-specific conventions (frontmatter rules, skill output path, 8-platform coverage, version checklist).

### Added
- `skills/skill-creator/agents/grader.md` — evaluates assertions against execution transcripts
- `skills/skill-creator/agents/analyzer.md` — benchmark pattern analysis + blind comparison post-hoc analysis
- `skills/skill-creator/agents/comparator.md` — blind A/B rubric scoring (content + structure, 1-5 scale)
- `skills/skill-creator/references/schemas.md` — JSON schemas for evals.json, grading.json, benchmark.json, etc.
- `skills/skill-creator/references/claude-superskills-conventions.md` — rules for contributing to claude-superskills
- `skills/skill-creator/scripts/` — 9 Python scripts: run_loop.py, run_eval.py, improve_description.py, aggregate_benchmark.py, generate_report.py, package_skill.py, quick_validate.py, utils.py, __init__.py
- `skills/skill-creator/eval-viewer/generate_review.py` — browser review server (Outputs + Benchmark tabs)
- `skills/skill-creator/eval-viewer/viewer.html` — viewer HTML template
- `skills/skill-creator/assets/eval_review.html` — trigger eval review/edit UI

### Notes
- Based on [Anthropic official skill-creator](https://github.com/anthropics/claude-plugins-official/tree/main/plugins/skill-creator) — scripts and agents included verbatim

---

## [1.18.0] - 2026-03-06

### Added
- **CloudConvert MCP Server** (`mcp-servers/cloudconvert/`) — 8 MCP tools covering file conversion (200+ formats), PDF operations (OCR, merge, split, rotate, encrypt/decrypt), upload/download, and format discovery. Integrates with all 8 platforms via auto-generated MCP config files.
- **`cloudconvert-converter` skill** — orchestration skill for CloudConvert with full error handling (quota limits, invalid API key, unsupported formats, timeouts, network errors), free tier warnings, sandbox guidance, and comparison with pandoc/docling.
- **`cli-installer/lib/mcp-installer.js`** — shared MCP config writer: merges server entries into each platform's JSON config without overwriting other tools.
- **EVals** (`skills/cloudconvert-converter/evals/evals.json`) — 5 test cases with assertions for trigger accuracy and workflow correctness.

### Changed
- `cli-installer/lib/commands/install.js` — calls `registerMcpServers` after skill installation to auto-register the CloudConvert MCP for all detected platforms.
- `.claude-plugin/plugin.json` — added `mcpServers.cloudconvert` entry for Claude Code native plugin.
- `bundles.json` — added `cloudconvert-converter` to `content` and `all` bundles.

### Notes
- CloudConvert API key must be configured manually post-install (no installer prompt).
  See `mcp-servers/cloudconvert/README.md` for setup instructions.
- Free tier: 10 conversion minutes/day. Use `CLOUDCONVERT_SANDBOX=true` for testing.

---

## [1.17.1] - 2026-03-05

### Removed
- **`pptx-to-markdown`**: Removed due to excessive dependency footprint (python-pptx, pptx2png, Apache POI). Complexity and install burden outweighed the value. Alternatives: use `docling-converter` for PowerPoint content extraction.

---

## [1.17.0] - 2026-03-04

### Added
- **`pptx-to-markdown` (v1.0.0):** Deep PowerPoint-to-Markdown converter using a 4-pass pipeline — python-pptx text extraction, Apache POI 5.3.0 high-fidelity slide rendering, and dual AI vision passes (explicit + implicit visual content). Features real-time progress gauges, 12 eval gates, 3-level error handling (FATAL/WARN/INFO), and guaranteed temp cleanup via `try/finally`.

---

## [1.16.0] - 2026-03-04

### Added
- **`senior-solution-architect` (v1.0.0):** Unified authority for C4 modeling, Architecture Decision Records (ADRs), and system design reviews. Combines Clean Architecture, Hexagonal, and DDD patterns.
- **`startup-growth-strategist` (v1.0.0):** Integrated authority for market sizing (TAM/SAM/SOM), unit economics, competitive analysis, and Go-To-Market strategy for founders.
- **Architecture bundle:** New curated bundle grouping `senior-solution-architect` and `product-architecture`.
- **Startup bundle:** New curated bundle grouping `startup-growth-strategist`, `product-strategy`, and `abx-strategy`.

### Changed
- **Release automation:** Added `scripts/release.js` to synchronize all 5 critical version files atomically.
- **CLAUDE.md:** Updated architecture tree and Skill Types to reflect all 44 skills.

## [1.15.4] - 2026-03-01

### Fixed
- **Metadata Consistency:** Re-synced all 42 skill versions after metadata structural changes.
- **Index Generation:** Fixed script to correctly parse metadata from README.md tables.

## [1.15.2] - 2026-03-01

### Fixed
- **Claude Code Compatibility:** Adopted minimal YAML frontmatter across all skills to fix "malformed YAML frontmatter" errors.
- **Metadata Management:** Moved detailed metadata (version, author, tags) to README.md files.

## [1.15.0] - 2026-03-01

### Added
- **Career & Professional Growth Bundle:** 20 new comprehensive frameworks for job seekers and professionals.
- **Product Management & Strategy Bundle:** 8 new frameworks.

## [1.14.0] - 2026-03-01

### Added
- **Product Management & Strategy Bundle:** 8 new comprehensive frameworks.
  - `abx-strategy` (v1.0.0): Account-Based Everything (ABX) GTM strategies.
  - `ai-native-product` (v1.0.0): Design AI-native product features and capabilities.
  - `product-architecture` (v1.0.0): Define scalable product architecture and modules.
  - `product-delivery` (v1.0.0): Optimize product delivery and execution workflows.
  - `product-discovery` (v1.0.0): Continuous product discovery and user research.
  - `product-leadership` (v1.0.0): Establish product leadership and team alignment.
  - `product-operating-model` (v1.0.0): Define the product operating model and processes.
  - `product-strategy` (v1.0.0): Craft cohesive product strategy and roadmaps.

## [1.13.10] - 2026-03-01

### Fixed
- **Installer Improvement:** Added robust executable path detection for Antigravity. Supports automatic `agy` alias, standard application paths (macOS, Windows, Linux), and fallback via skills directory (~/.gemini/antigravity/skills/). This fixes issues where the installer failed to find Antigravity on machines without the binary in the `PATH`.
