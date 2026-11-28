# Agentic SDLC v3.1 → v3.4 Improvement Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use `executing-plans` to implement this plan task by task, test first. Phases are ordered and each ends with an exit gate. Tasks marked ∥ touch disjoint files and may run in parallel.

**Goal:** close every gap found by the independent round-3 re-score (85.0 ±2.7, first of ten, not "Superior" because C15 sits below the benchmark median) and by the market-learnings review, **without making the method heavier for a real team**.

**Scope decision (owner, 2026-11-27).** The plan has no pilot, external test or independent re-score. Everything that can be built and verified in the repository is done here; the owner will try the method on a real project of their own.

**Release decision (owner, 2026-11-28).** One minor release, v3.2.0, covers Phases 3–5. Rows 3.6 and 4.9 and a Phase 5 release are merged into it; there is no v3.3.0 or v3.4.0 for this plan.

**Objective and tie-break (grill Q1).** Two objectives, in this order:
1. **Adoptable by a real team**: time to first merged change, ceremony per feature, tokens per feature, escaped defects.
2. **Keep first place** under the frozen rules.

When an item raises the score but adds ceremony or tokens with no measured benefit for the team, it ships as opt-in (template, Full path or extension) and stays off the Standard path.

**Architecture:** every new mechanism is a dependency-free Node ≥ 18 ES module in `skills/agentic-sdlc/scripts/`, built on `lib/cli.mjs` (exit codes and `--json`), `lib/git.mjs` (fingerprints) and `lib/md.mjs` (sections, `contentHash`). Each one is tested with `node --test` against temporary repos from `scripts/test/helpers.mjs`, and called by a mandatory step on the default path.
- **Exit codes:** 0 pass · 1 check failed · 2 input missing or unparsable · 3 bound reached.
- **Output:** a script replaces prose. The agent runs the check and reads a short result instead of reading a long reference.

**Tech stack:** Node ≥ 18 (no npm dependencies in method scripts) · Markdown skills · GitHub Actions and GitLab CI templates · host permission configs from `skills/agentic-sdlc/references/platforms.md` §Agents, tools and permissions.

**Inputs:**
- `docs/research/scoring/round3-independent/`: scores, lenses, audit;
- `docs/plans/2026-11-25-roadmap-v3.md`: D1–D12, G1–G8, the v3.2 and v3.3 rows;
- the round-3 audit's per-criterion "what is missing" list.

**Out of scope:** changing the frozen methodology v1 or rubric v2; any new score claim; porting the scripts to another language (grill Q2).

**Ownership (grill Q9):** the maintainer owns every phase and reviews every PR. Executing agents implement one task per fresh context. Durations assume one maintainer with agents and are estimates.

---

## Phase 0 · Foundations (2–3 days, v3.0.2)

### Task 0.1 · Run the method's own tests in CI

The 127 script tests in `skills/agentic-sdlc/scripts/test/` are not run by any CI job today. `cli-installer` `npm test` only checks the installer.

**Files:**
- Modify: `.github/workflows/validate.yml`. Add this job:

```yaml
  method-scripts:
    name: Method scripts (node --test)
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '18'
      - run: node --test skills/agentic-sdlc/scripts/test/*.test.mjs
      - run: node skills/agentic-sdlc/scripts/budget-check.mjs skills/agentic-sdlc
```

**Steps:**
1. Add the job and push the branch. Expected: the job is green.
2. Prove that it blocks: break one assertion locally, run `node --test skills/agentic-sdlc/scripts/test/*.test.mjs` and expect FAIL. Revert the assertion.
3. Commit: `ci: run the method's script tests and budgets on every PR`.

### Task 0.2 · Default-path token budget (grill Q4) ∥

Every later task adds text, so the plan needs a guard before it starts.

**Files:**
- Create: `skills/agentic-sdlc/references/default-path.json`. It is the ordered list of files the Standard path requires (T2 + T3), taken from the round-3 `lenses.json` `L5.T3` list with repository-relative paths.
- Modify: `skills/agentic-sdlc/scripts/budget-check.mjs` to add `--default-path`. It sums tokens with the proxy `ceil(chars / 4)` over that list, de-duplicated, and compares the sum against `BUDGETS.defaultPathTokens`. The budget starts at the measured baseline and may never rise.
- Test: `skills/agentic-sdlc/scripts/test/budget-check.test.mjs`.

**Tests first:**
- a fixture under budget → exit 0;
- a fixture over budget → exit 1 with `DEFAULT_PATH`;
- a missing listed file → exit 2;
- a duplicated entry is counted once.

**Steps:**
1. Write the tests; expect FAIL.
2. Implement the flag; expect PASS.
3. Record the baseline in §Baseline below.
4. Wire `--default-path` into the CI job of Task 0.1.
5. Commit.

**Rule for every later task:** a PR that raises the default-path total must remove at least as many tokens elsewhere, or move the new text behind a trigger.

### Task 0.3 · Owner decisions (no code)

| Decision | Default if not decided in 3 days |
|---|---|
| Merge the round-3 story branch `docs/independent-rescore` | Merge |
| The P1–P28 pattern list on `docs/roadmap-runtime-loop` | Keep as generic patterns with no source attribution |

**Recorded 2026-11-27 (owner had not decided; defaults assumed, nothing executed):**
- `docs/independent-rescore`: not merged; it stays as a reference branch. The round-3 files cited below are read from it at `b09f1ac`.
- `docs/roadmap-runtime-loop`: untouched; its patterns stay generic, with no source attribution.

### Baseline (recorded 2026-11-27 on `origin/main` @ `22c649f`, v3.0.1)

| Measure | Value | How |
|---|---|---|
| Script tests | 132 (the plan draft said 127; 132 measured) | `node --test skills/agentic-sdlc/scripts/test/*.test.mjs` summary |
| Default-path tokens (proxy) | 121,502 over 57 files (T2 2 + T3 55) | `budget-check --default-path --json`; pinned as `BUDGETS.defaultPathTokens` |
| Reference values from round 3 (tiktoken o200k_base) | T1 4,114 · T2 6,546 · T3 118,364 | `docs/research/scoring/round3-independent/tokens.json` (branch `docs/independent-rescore` @ `b09f1ac`) |
| † items in the router Module Index | 14 lines (23 † characters) | `grep -c "†" skills/agentic-sdlc/SKILL.md` |
| First-path words | 3,432 / 3,700 | `budget-check` |

**CI note:** `validate.yml` runs on pull requests to `main` and pushes to `main` only. Pushes to a feature branch run no job, so "CI green" for this plan's branch is confirmed only once a pull request is opened. Until then every job's commands are run locally.

---

## Phase 1 · v3.1.0 "Superior and easier" (about 2 weeks)

Only items that unlock the verdict or reduce friction (grill Q1).

### Task 1.1 · Versioned extension interface (C15 2 → 3, possibly 5; unlocks S4)

**Files:**
- Create: `skills/agentic-sdlc/references/extension-interface.md`. It defines:
  - interface version `1.0.0`;
  - three extension points: `review.lenses`, `dod.checks`, `templates`;
  - the manifest schema;
  - precedence project > team > core;
  - attach markers `<!-- ext:review.lenses -->` placed in `references/review.md`, `references/verification.md` and `templates/`.
- Create: `skills/agentic-sdlc/scripts/ext-check.mjs`.
- Create: `skills/agentic-sdlc/examples/extensions/security-headers-lens/extension.json` and `lens.md`.
- Test: `skills/agentic-sdlc/scripts/test/ext-check.test.mjs`.
- Modify:
  - `references/review.md` and `references/verification.md`: add the markers;
  - router `SKILL.md` Module Index: remove the † on these rows;
  - `.github/workflows/validate.yml`: `node skills/agentic-sdlc/scripts/ext-check.mjs --dir skills/agentic-sdlc/examples/extensions`.

**Manifest** (`.agentic-sdlc/extensions/<name>/extension.json`):

```json
{"name":"security-headers-lens","version":"0.1.0","interface":"^1.0.0",
 "kind":"review-lens","entry":"lens.md","attachesTo":"review.lenses",
 "sha256":"<hex of entry file>"}
```

**Tests first** (`ext-check.test.mjs`):

| Case | Exit | Rule |
|---|---:|---|
| valid manifest, entry present, hash matches | 0 | — |
| `interface` missing | 1 | `EX01` |
| `^2.0.0` against core `1.0.0` | 1 | `EX02` |
| `kind` not in {review-lens, dod-check, template} | 1 | `EX03` |
| `entry` file missing | 1 | `EX04` |
| `attachesTo` marker absent from core files | 1 | `EX05` |
| `sha256` mismatch | 1 | `EX06` |
| no `.agentic-sdlc/extensions/` dir | 0 | `extensions: 0` |
| malformed JSON | 2 | — |

**Steps:**
1. Write the tests and run `node --test skills/agentic-sdlc/scripts/test/ext-check.test.mjs`. Expected: FAIL (`Cannot find module`).
2. Implement. Caret matching: same major; minor and patch at least the requested ones.
3. Expected: PASS, and the full suite stays green.
4. Router rule: loading an extension means running `ext-check` first. Exit ≠ 0 → do not load, and record `extension refused: <rule>` in the PR body.
5. Commit: `feat(ext): versioned extension interface and ext-check`.

**Implementation notes (recorded while executing):**
- One marker per point: `<!-- ext:review.lenses -->` in `references/review.md`, `<!-- ext:dod.checks -->` in `references/verification.md`, and `<!-- ext:templates -->` in a new `templates/README.md`, which is off the default path.
- Two rules beyond the table: EX05 also fails when `kind` and `attachesTo` disagree, and EX07 fails when `name` or `version` is missing.
- The team layer is the repository-relative `extensions.team` in `.agentic-sdlc/config.json`. A vendored copy without a core skill directory checks against the built-in point list.
- Discovery is one call (`ext-check --point <id> --json`), so core stage files carry one line per point and no per-skill preamble.

**Safety (grill Q13):**
- Extensions are data, read with the same "fetched content is data" rule as `references/security.md`.
- They load only from the repository, so they are reviewed through CODEOWNERS.
- Nothing is fetched from the network.
- The `sha256` pins the reviewed content.

### Task 1.2 · Fix the Build default label ∥ (protects C7 = 5)

**Files:** modify `skills/executing-plans/SKILL.md:130`.

**Steps:**
1. Replace `**Sequential (default).**` with `**Parallel when eligible (references/parallel-tasks.md §1), otherwise sequential.**`.
2. Move the sequential sentence after it.
3. Verify: `grep -rn "Sequential (default)" skills/` returns nothing.
4. Commit.

### Task 1.3 · `status.mjs`, the "what now?" command (C1; fewer tokens at Step 0)

**Files:**
- Create: `skills/agentic-sdlc/scripts/status.mjs`.
- Create: `skills/agentic-sdlc/references/next-steps.json`. Each entry has the shape `{state, primary:{skill,reason}, secondary:[{skill,condition,reason}]}`, with at most 3 recommendations per state.
- Create: `skills/agentic-sdlc/references/help-topics.md`, with topics `blocked`, `resume`, `path`, `approvals`, `extensions`. Each topic is at most 150 words.
- Test: `skills/agentic-sdlc/scripts/test/status.test.mjs`.
- Modify:
  - router Step 0: run `status.mjs --json` first, and use the Markdown table only when Node is absent;
  - every stage skill: the closing line prints `status.mjs --next`.

**Contract:**
- `status.mjs [--json] [--next] [--topic <name>]` reads `specs/*/spec.md`, `approvals.md`, `plan.md`, the run ledgers and PR files.
- It prints the state, the evidence for it (file:line) and the next steps.
- Exit 2 on an unparsable artifact, with the `UNKNOWN` state.

**Tests first:**
- one fixture repo per row of the router Step 0 table, asserting the expected state and primary skill;
- a CI assertion that every `skill` named in `next-steps.json` exists under `skills/`;
- a drift test (grill Q12): the router's Step 0 table is parsed and must list the same states as `next-steps.json`.

**Token rule:** `budget-check --default-path` must not rise. Step 0 now reads one script result instead of the state table.

**Implementation notes (recorded while executing):**
- Each spec folder gets a row of the table. The earliest open stage wins (ties go to the lowest `NNN`), retro actions are checked across all retros, and a missing AGENTS.md block always wins.
- Row 2 ("No spec") is reported when no `specs/*/spec.md` exists and no retro action is open, because a script cannot see an unrecorded request.
- Row 7 has no PR-host signal locally. It is detected when every task has a commit and no `release-notes.md` exists. `evidenceFresh` says whether the `## Verification` rows of `review.md` or `pr-body.md` are all on the current fingerprint. Only `review.md` is excluded from the fingerprint, so a committed `pr-body.md` row goes stale on its next edit.
- The stage-skill closing line is the short `**Close.** End with the \`status.mjs --next\` output.`, and a test enforces it on all 19 stage skills. Offsets: the platform-directory list in `executing-plans` Step 0 now points to `platforms.md` §2, plus the removed † prose.
- `next-steps.json` and `help-topics.md` are vendored next to the scripts (`project-context` Step 7, `references/vendoring.md`).

### Task 1.4 · `doctor.mjs` + `references/upgrading.md` (C1 4 → 5) ∥

**Files:** create `scripts/doctor.mjs`, `scripts/test/doctor.test.mjs` and `references/upgrading.md`. Modify `skills/project-context/SKILL.md` (setup ends with `doctor`).

**Checks, in order (each `ok` / `warn` / `fail`, each printing the command that fixes it):**
1. Node ≥ 18.
2. Vendored scripts match `.agentic-sdlc/bin/SHA256SUMS`.
3. The `sdlc-dod` block parses.
4. Each DoD command resolves on the PATH.
5. `docs/codemap.md` is at most 90 days old (brownfield only).
6. The `Enforcement:` line matches reality: CI files present, and host permission config present.
7. Extensions pass `ext-check`.

Behaviour:
- Writes `.agentic-sdlc/doctor.json`.
- Exit 1 on any `fail`.
- Reports `enforcement: prompt-only` when Node or the host config is absent (grill Q2, Q6).

**Tests first:** one passing and one failing fixture per check.

**`upgrading.md`:** one section per release from 3.0.0, with the breaking changes, the migration commands and what `doctor` will flag.

### Task 1.5 · Gates on day 1, branch protection in week 3 (C11 → 5; C3 and C10 backup; grill Q3)

**Decision:**
- At **adoption**, `project-context` installs the CI jobs `agentic-sdlc/dod`, `agentic-sdlc/approvals`, `security.yml` (gitleaks, osv-scanner) and `CODEOWNERS`. These need repository write access, not admin rights.
- Reviewer rule: GO requires these checks to be green.
- **Branch protection** still waits for week 3, because it needs admin rights and is the strongest step.
- Teams without Node locally still get the gates, because CI runs them (grill Q2).

**Files:** modify:
- `skills/project-context/SKILL.md` (adopt mode, steps for the CI files);
- `skills/project-context/references/enforcement-setup.md`;
- `skills/agentic-sdlc/references/adoption.md` §2 (the rollout table: gates on day 1; branch protection, Full path and unattended runs in week 3);
- `skills/agentic-sdlc/references/review.md` (GO requires green CI checks);
- `skills/agentic-sdlc/templates/pr-body.md` (an SSDF mapping line);
- the worked example and the quickstart.

**Verify:**
- `./scripts/validate-skill-content.sh skills/project-context/`;
- `./scripts/validate-skill-content.sh skills/agentic-sdlc/`;
- the trigger evals in `skills/project-context/evals/` still pass;
- the default-path budget does not rise.

**Implementation notes (recorded while executing):**
- The day-1 set is the existing template's `agentic-sdlc/dod`, `agentic-sdlc/spec` and `agentic-sdlc/approvals` jobs. `approval-check` stays Phase 3; the approvals job runs `plan-graph --check --check-approval`.
- `project-context` gains Step 7b and an `upgrade` mode (`adopt --upgrade`) for repositories adopted before 3.1. Existing CI files are never overwritten.
- The `Enforcement:` line stays `prompt-only` until week 3, because checks that are not required block nothing.
- The skill description is unchanged, so the trigger routing is too. `skill-creator`'s runner was tried on the trigger evals, but it counts any first tool call other than `Skill` or `Read` as "not triggered", so its numbers are not meaningful in a host that loads tools on demand.

**Rollback (grill Q11):** a gate that blocks wrongly is waived with the existing waiver procedure (`references/governance.md` §6: owner ≠ requester, expiry ≤ 30 days). It is never deleted.

### Task 1.6 · `dod-gate.mjs` (C3 4 → 5)

**Files:**
- Create: `scripts/dod-gate.mjs` and `scripts/test/dod-gate.test.mjs`.
- Modify: `scripts/run-ledger.mjs` (`task --state done` and `finish` call the gate in-process); `references/verification.md`; router index.

**Contract:**
- Reads the `sdlc-dod` block.
- Runs each command in the current worktree.
- Records `{name, cmd, exit, stdoutSha256, fingerprint, agent:{host, model}}`. The agent context comes from the learnings review: AI context inside the evidence.
- Exit 0 only if every command exits 0 on the **current** fingerprint.
- A green result from an older fingerprint counts as stale → exit 1.

**Tests first:**
- all green → 0;
- one red → 1, naming the command;
- no block → 2;
- a file edited after green → 1 `STALE`;
- `run-ledger task --state done` is refused (exit 1) while the gate is red, and accepted once it is green.

**Implementation notes (recorded while executing):**
- `dod-gate run` writes `.agentic-sdlc/evidence/dod-gate.json`, a path the fingerprint excludes. `dod-gate check` fails with `NO_RECORD`, `RED` or `STALE`, and `STALE` also covers a DoD command added or changed after the record.
- `run-ledger task --state done` and a DONE `finish` run the gate fresh in-process, so ledger events never make that result stale. A standalone `check` does go stale after ledger writes, because `.agentic-sdlc/runs/` still counts in the fingerprint. Run `dod-gate` right before a claim.
- The agent context comes from `AGENTIC_SDLC_HOST` and `AGENTIC_SDLC_MODEL` (`unknown` when unset); there is no host detection.
- Extension `dod.checks` that pass `ext-check` run as extra rows (`ext:<name>:<key>`).
- The CI template's `agentic-sdlc/dod` job is unchanged. It reads the DoD from the base branch and enforces the coverage floor, which is stronger than running `dod-gate` on the PR head.

### Task 1.7 · Honest index ∥

**Files:** router `SKILL.md` Module Index and `references/artifacts.md` §Later-release files.

**Steps:**
1. Remove the † from every item shipped in Phase 1.
2. Move the remaining items to a "Planned" table with the target version, out of the router body. This also saves T2 tokens.

**Verify:** the † count is lower than the Phase 0 baseline.

### Task 1.8 · Release v3.1.0 (grill Q8)

**Steps:**
1. Run `node scripts/release.js minor`.
2. Update every file in the CLAUDE.md version table.
3. Write the CHANGELOG entry, with a **migration** section: existing adopters run `project-context adopt --upgrade`, and `doctor` lists what is missing.
4. Update README "What's in".
5. Confirm `validate.yml` is green.

### Phase 1 exit gate

- [x] All CI jobs green, including `method-scripts`, `ext-check` and the default-path budget.
- [x] `doctor` PASS on two fixture projects, one Node and one non-Node with CI.

---

## Phase 3 · v3.2.0 "Enforced" (about 30 days)

| # | Task | Criterion | Contract | Tests first |
|---|---|---|---|---|
| 3.1 | `evidence.mjs record/check` | C4 → 5 | `record -- <cmd>` runs the command and appends `{cmd, exit, stdoutSha256, fingerprint, at, agent}` to `.agentic-sdlc/evidence/ledger.jsonl`. `check [--ac AC-n]` exits 1 unless each AC's test has a green row on the current fingerprint. Reviewer GO and Test sign-off require `check` exit 0. **Tamper note (grill Q14):** the local ledger protects against mistakes; CI re-runs the DoD on its own and is the source of truth against tampering. Unattended runs protect the ledger path (G5) | pass; stale; missing AC; torn last line ignored; other invalid line → 2 |
| 3.2 | `approval-check.mjs` + `audit-export.mjs` | C10 → 5 | Verifies each sign-off row (role, person, exact words, rev, 12-hex `contentHash`, time) against the artifact, runs on every PR, and rejects approver = PR author unless a waiver applies. Optional: a sign-off can be recorded as a signed commit with an `Approved-by:` trailer, an idea from the learnings review. `audit-export` writes a JSON and CSV bundle with the hashes and SSDF tags | hash mismatch; missing role; silence not approval; approver = author |
| 3.3 | Host-enforced authority guard | C8 → 5 · F21 → 2 | `project-context` writes host configs for the 5 hosts with concrete controls in `platforms.md` (Claude Code `permissions.deny` + a blocking `PreToolUse` hook; Copilot CLI `--deny-tool`; Codex `sandbox_mode`; OpenCode `permission`; Gemini `tools.exclude`). The other 3 hosts are reported as `prompt-only` by `doctor`, never silently (grill Q6). Three interactive gates: (a) the hook records each real human turn, and a sign-off without one is refused; (b) code writes are blocked before a valid Design sign-off on Standard/Full; (c) the method's own config and instruction files are protected. Never use one exit code for two states | refused push (red) and allowed read (green); sign-off with no human turn refused; code write before approval refused; edit of a protected path refused |
| 3.4 | `trace-check.mjs` | C9 → 5 | Follows AC → task → `Refs:` trailer → test name → PR trace row → release notes → ops record. Writes `specs/NNN/trace.md`. Exit 1 on an orphan, on a test filter selecting 0 tests, or on an ops reading older than 14 days. CI job `agentic-sdlc/trace` | each orphan type; zero-test filter; stale ops reading |
| 3.5 | Decisions on Standard | F6 → 2 | `plan.md` `## Decisions` is required on Standard for any task that adds a component, data model or integration. `plan-graph --check` exit 1 when such a task has no decision row | plan without decisions on a new component → 1 |
| 3.6 | Release v3.2.0 | — | As in Task 1.8 | — |

Release note: one minor release v3.2.0 covers Phases 3–5; rows 3.6 and 4.9 and a Phase 5 release are merged into it (owner, 2026-11-28).

**Task 3.6 implementation notes (recorded while executing):**

- `release.js minor` bumped package, plugin, README, cli-installer README and CLAUDE.md to 3.2.0. `npm version` staged `package.json` and its lock through the `"version": "git add -A"` script; they were unstaged. The index scripts needed PyYAML and were re-run after the skill README bumps.
- `upgrading.md`: the `## 3.1.0` heading, replaced when the Task 4.3 stub was added, was restored above its body; the 3.2.0 section now covers every Phase 3–5 behaviour change.
- `project-context` mode row 4 (upgrade) now names Step 7c, and the Step 7c push wording matches G01 (the attended feature-branch push is allowed).
- `adopt --upgrade` never overwrites an existing CI workflow, so the new template steps (path-score, ext-shims --check, approval-check, the trace job) are merged by hand; CHANGELOG and `upgrading.md` say so.
- Skill bumps follow the owner's list. Also changed in Phases 3–5 but not bumped: `operations-and-incidents`, `security-hardening`, `spec-driven-development`, `systematic-debugging`, `test-driven-development`.

**Task 3.1 implementation notes (recorded while executing):**

- `--ac` is repeatable and accepts comma lists; `lib/cli.mjs` `parseArgs` keeps only the last value of a flag, so `evidence.mjs` collects `--ac` itself.
- The latest row on the current fingerprint decides an AC: a later failing run overrides an earlier pass (a flaky test is not green). Rows only on older fingerprints, passing or failing, are `stale`; no ledger means every AC is `missing` (exit 1). Exit 2 is reserved for unparsable input.
- `record` computes the fingerprint before and after the command. A change marks the row `treeChanged`, exits 1 and never counts as green (the manual "discard and repeat" rule).
- A torn last line is ignored by `check` and cut off by the next `record` before it appends, so a crash never turns into a permanent exit 2.
- `tail` is the last 40 lines of stdout followed by stderr; `stdoutSha256` hashes stdout only. `check` reuses `specAcIds` from `plan-graph.mjs` (retired ACs skipped).
- The manual steps moved from `verification.md` §4 to `platforms.md` §4 (off the default path); the default-path total fell from 121,383 to 121,249 tokens; `multi-axis-code-review`, `test-signoff-prep.md` and `executing-plans` Exit now name `evidence check` / `evidence record` too.

**Task 3.2 implementation notes (recorded while executing):**

- Rules are `SO01`–`SO10` (not `AC..`, which reads like AC-n). Each stage binds what its template records: Specify rev + spec hash; Design plan rev + plan hash + spec hash (`planHash`, `contentHash`); Test the head SHA (`--head`) or the 12-hex fingerprint; Release the tag. Release and Test rows have no rev or hash column, so "rev + 12-hex hash" applies only to Specify and Design.
- The Test row binds only in a no-host review record (`review.md`, `docs/reviews/*.md`). A PR body without a filled row reports `host` (branch protection holds the review), so CI on GitHub stays green before the human review. `pending` counts as not reached until release notes exist. Full needs two distinct Test approvers in a review record.
- Approver = author applies to the Test and Release sign-offs (the code); a Specify or Design approver may open the PR. A row matches on a normalized full name (`lrocha` = `L. Rocha`) or an `@login` in Person. Only a valid waiver whose Gate waived names the author or self-approval covers it. Waiver rules come from the new `spec-lint` export `waiverFindings`, with column matching anchored so `Owner (≠ requester)` is no longer read as the requester column. An invalid or expired waiver in any record read fails `SO09`.
- Silence vocabulary: `spec-lint` exports `EXPLICIT_YES` and a new `NOT_APPROVAL` list (governance §2 "never counts", plus not approved, rejected, revoked, void, pending). Unfilled template cells (`<…>`) count as pending.
- `fingerprint` now also excludes `.agentic-sdlc/audit/`, because an untracked bundle staled every evidence row (test added). The `audit-export` CSV carries no timestamp (`generatedAt` is in the JSON only), so it is byte-stable. The SSDF tags are a static map from `ssdf-mapping.md`.
- GitLab has no predefined MR-author variable. The job uses `${MR_AUTHOR:-$GITLAB_USER_LOGIN}` and marks it ADAPT. The default-path total fell from 121,249 to 121,186 tokens.

**Task 3.3 implementation notes (recorded while executing):**

- Hook contract from https://code.claude.com/docs/en/hooks: with `--host claude-code`, `pre-tool` always exits 0. A deny or a guard error is printed as `hookSpecificOutput.permissionDecision: "deny"`, and an error's reason starts with `guard error:`. An allow prints nothing (normal permission flow). The guard never emits `"allow"`, because that would skip the prompt and the deny rules. The template sets `onFailure: "block"`, so a crash or timeout also blocks. Without `--host`, the exit codes are 0 allow · 1 deny · 2 unparsable.
- Rules `G01`–`G04` plus `G00` (guard error). G02 blocks a code write while any unreleased Standard or Full item lacks a valid Design sign-off (`approvalState`). An unknown Path counts as Standard. Paths in an approved plan's Files and the acceptance-test Map stay writable, so parallel items do not block each other. The guard scans the items with `approvalState` directly instead of calling `detectState`, which avoids a full fingerprint and `git log` on every write.
- G03 also covers `.agentic-sdlc/runs/human-turns.jsonl` (otherwise the agent could forge a turn), shell writes (redirects, `cp`/`mv`/`tee`/`rm`, `sed -i`) to protected paths, any shell command that names the turn log (readers excepted), and `guard.mjs human-turn` run from the shell. A hook session only counts its own turns. An approved plan that lists a path lifts G03 (S20), except for the turn log. G04 compares the approved sign-off rows before and after the simulated Edit, MultiEdit or Write. Shell writes that add a sign-off row and obfuscated interpreter writes are not caught; CI `approval-check` is the backstop.
- `git push` follows `agents/developer.md`: attended mode may push the current feature branch; the default branch, tags, `--all`, `--mirror`, deletes, `+` refspecs and any push during an open unattended run are refused. Upgrade and re-vendor writes to `bin/` and host files become a human step or a plan task that lists them (project-context Step 7c).
- The templates live in `templates/host-config/`, not `templates/hosts/`: a user-level `Write(**/hosts)` deny rule (meant for `/etc/hosts`) matched the directory. `doctor` check 6 adds `hosts[]` (per host `enforced` / `prompt-only`, with `+ guard hook` for Claude Code) and always names antigravity, cursor and adal. A Platform host with no controls fails a `permissions: enforced` claim.
- The default-path total is unchanged at 121,190 tokens. The router Module Index row and the governance §7 "Host guard" row were offset by trims in governance §1 and §7.

**Task 3.4 implementation notes (recorded while executing):**

- Rules are `TR01`–`TR15`: task (TR01–TR03), commit (TR04–TR06), test map (TR07–TR09), PR Trace (TR10), release notes (TR11), ops reading (TR12), filter lookahead and anchor (TR13, TR14), zero-test ledger tail (TR15). A test name or filter that only matches `AC-2` through `AC-20` never counts. The evidence ledger is repository-wide, so TR13–TR15 read only the rows whose command names a file listed in the item's Map, and never the rows of Quick `#n` items. pytest `-k` filters are not checked.
- The checks follow the stage: tasks once `plan.md` or a code commit exists; commits, tests and PR Trace once `<base>..HEAD` holds a code commit; release notes once the file exists; ops once the Release sign-off is approved. A spec-only or plan-only PR therefore passes, and `agentic-sdlc/trace` can be required. Only code commits count for "AC has a commit". Artifact commits (verification.md §5 exemption plus the `acceptance-tests.md` File column) are listed but exempt. Merge commits are skipped (`log({ noMerges })`), because CI checks out a merge commit.
- TR12 ends: no reading by release + 14 days fails, and a latest reading older than 14 days fails only while `## Watch period result` is not `closed…`. Otherwise every released spec would stay red. The release date comes from the `ops.md` header, else the Deploy log, else the approval date. `sre.md`, `ops-record.md` and `operations-and-incidents` changed from "WARN, FAIL at the retro" to exit 1. The retro-overdue clause that `retrospective.md` gave trace-check was dropped (R9 and `status.mjs` cover it).
- Worked example: there is no `--commits` flag. The test copies the folder into a `.work` repo and replays the 8 commits listed in its PR body. It passes on 2026-12-07 and fails TR12 on 2026-12-20 (no `ops.md`). Its AC filters were rewritten to `-t "^AC-n(?![0-9])"`. `spec.md` and `plan.md` were not touched (their hashes bind sign-offs).
- `trace.md` joined the fingerprint record files (git.test). `lib/git.mjs` gained `commitFiles`. Quick items (no spec folder) still fill the PR Trace by hand. The manual steps moved to `platforms.md` §4. GO (`review.md` §4) now names `trace-check` exit 0 and `trace`. The default-path total fell from 121,190 to 120,909 tokens.

**Task 3.5 implementation notes (recorded while executing):**

- The marker is a seventh `## Tasks` column `Adds` (`component`, `data model`, `integration`, comma list, or `—`), not a title tag: `plan-graph` already reads columns by name, and a column can be validated. An empty or unknown cell fails `ADDS_INVALID`.
- `## Decisions` is `| ID | Decision | Task(s) | Options considered | ADR |` with `D-n` IDs, placed after `## Goal and architecture`. A marked task with no row naming it fails `DECISION_MISSING`. On Full the row must link `docs/adr/NNNN-slug.md` (format only), else `DECISION_ADR`. Malformed rows fail `DECISION_ROW`, a missing column fails `DECISION_COLUMNS`, and a `none — <reason>` line means zero rows. Quick stays exempt; `PATH_QUICK` already rejects a Quick plan.
- The check runs in `analyze`, so it fails every run (exit 1) and blocks `--write` as well as `--check`, like `NO_AC`. It is wired through writing-plans Step 5 and the existing CI job `agentic-sdlc/approvals` (`--check`); no new job.
- Backward compatibility: a Standard or Full plan without the `Adds` column only warns `DECISIONS_UNKNOWN` (exit unchanged), because approved plans cannot be edited without voiding their Design sign-off. Known gap: an author can drop the column. The template and writing-plans make it mandatory for new plans. `graph.json` is unchanged (no `adds` in nodes), so committed graphs stay current. The `done-state warnings` test now also expects `DECISIONS_UNKNOWN`.
- Worked example: not edited (approved hash). T1 (new serializer file in `api-export`) and T3 (new export route in `api-reports`) plausibly qualify; T2 modifies `api-auth`. Its header already records a no-ADR reason. It passes with `DECISIONS_UNKNOWN`. Adding decisions there needs a new plan revision and a new Design sign-off. The `writing-plans` example `007-api-rate-limit` and the 6-column headers in `task-brief.md` and `developer.md` were also left unchanged. `approval-check`, `approvalState` and `status` read only `## Approvals`, so a `Decision` column elsewhere is never taken for a sign-off (test added).
- The default-path total moved from 120,909 to 120,907 tokens: the template's Loop ledger comment now points to `loops.md`, plan-format dropped an unused `†` footnote and two sentences, and the comment advice now matches the template (comments may stay).

**Dependencies (grill Q16):** 3.3 needs 1.4 (`doctor` reports enforcement); 3.1 needs 1.6 (shared fingerprint record); 3.2 needs 1.5 (the CI approvals job).

---

## Phase 4 · v3.3.0 "Autonomous and lean" (60–90 days)

| # | Task | Lens / criterion | Contract and conditions |
|---|---|---|---|
| 4.1 | Token diet | L5: T3 from 118k (round-3 tiktoken) to ≤ 60k | Orchestration skills become human-triggered only, which takes them out of T1. The router body stays ≤ 2.5k tokens. References are loaded by section anchor, not as whole files. Subagent briefs are ≤ 400 words. The model is chosen per role (documented in `platforms.md`). Measure before and after with `budget-check --default-path`, and confirm in the next re-score with tiktoken |
| 4.2 | `run-driver.mjs` (A4) | L3 A3 → A4 · F18 → 2 | **Conditional on demand for unattended runs (grill Q7).** Implements D1–D12 and G1–G8 from the v3 roadmap, plus four rules: (a) the task queue is frozen at run start, and CLI flags may only narrow it; (b) one run at a time, with a lock and cooperative abort; (c) setup commands run in their own process group; (d) a task counts as done only if its task file changed since launch. It always writes a human report plus clean `--json`, and ships only with 3.3. Tests: refused push; kill between "intent written" and "session launched", then resume; torn ledger line; stall; changed policy layer on resume; protected path touched |
| 4.3 | Full extension interface | C15 → 5 (if 1.1 stopped at 3) | Adds agents by trigger, then extension points for DoD checks and templates. Generated per-host shims are drift-checked in CI. `status.mjs --topic extensions` lists the installed extensions. A `customize` helper writes a correct override from a plain-language request |
| 4.4 | `metrics.mjs` | C16 → 5 | Lead time, change-failure rate, loop rounds and reverts per cycle, from git and CI. Keeps a history file and applies the retro trend rule by script. No per-person metrics |
| 4.5 | `path-score.mjs` + `examples/paths/` | C14 → 5 | The path rubric as code, plus examples or evals showing that Quick keeps evidence, review and trace |
| 4.6 | Token telemetry | F32 → 2 | Reads host session usage per task into `run-ledger`. Absence is not zero: coverage is labelled complete, partial or unavailable. Reported in the PR |
| 4.7 | Evals with thresholds | F34 → 2 | Runs `evals.json` with the `skill-creator` runner in CI against a pass threshold and publishes the results. A skill that does not beat the bare model is retired |
| 4.8 | Optional: reviewers on a different model | C5 robustness | One review lens may run on a second model when the host allows it. Opt-in |
| 4.9 | Release v3.3.0 | — | — |

Release note: one minor release v3.2.0 covers Phases 3–5; rows 3.6 and 4.9 and a Phase 5 release are merged into it (owner, 2026-11-28).

**Task 4.1 implementation notes (recorded while executing):**

- Measurement: `default-path.json` entries may be `path#Heading` (one entry per section; heading, body and subsections counted; a whole-file entry wins; a missing section exits 2). Prompt briefs get an advisory 400-word row (WARN only). Proxy total 120,907 → 112,478 tokens; `BUDGETS.defaultPathTokens` is locked at 112,478. The ≤ 60k target is not reached: the four stage `SKILL.md` files, agents, prompts and templates alone total about 60k and are loaded whole, so further cuts would remove rules.
- Section-anchored (loader text and entry changed together): `artifacts.md`, `paths.md`, `security.md`, `release-ops.md`, `modes.md`, `resume-and-isolation.md`, `ac-rubric.md`, `weakened-bar-guard.md`, `fix-loop-and-escalation.md`. `artifacts.md` keeps §AGENTS.md block because the `sdlc-dod` key and ratchet rules are stated only there. Left out sections load on their own trigger (brownfield, compliance, package profile, inline/unattended/prompt-only modes, resume, Quick path, EARS, examples). Rules stated only in an intro were moved into a kept section first. `governance.md`, `rules.md`, `verification.md`, `review.md`, `loops.md` and `tdd.md` stay whole: their non-default parts are small or carry failure behaviour.
- De-duplicated: router sign-off definition and path table (→ `governance.md` §1, `paths.md` §3), the `multi-axis-code-review` severity table (→ `review.md` §3), the `spec-driven-development` approval steps (→ `governance.md` §2), the `executing-plans` bounds table (→ `loops.md` §1, §7). The product-manager pointer `release-ops.md §Indicator` named no existing section; it now points to §Intake.
- Router: 3,722 → 3,154 tokens, about 2,950 without frontmatter (1,803 words). Scripts, CI templates, examples, upgrade, adoption, brownfield and extension rows moved to the new `references/module-index.md`, which the router Module Index names; later scripts are listed there. The ≤ 2.5k target is not met: the 9-row Step 0 table, the Stage table, the Critical Rules and the remaining triggers need the rest.
- Dropped: human-triggered orchestration skills. A field such as `disable-model-invocation` passes `validate-skill-yaml.sh` (it only rejects eight named fields) but contradicts the CLAUDE.md rule that frontmatter holds only `name`, `description` and `license`. Not cut: the 10 default-path prompts (453–966 words). Each one is the whole input of a fresh-context subagent, so its checks cannot become pointers; the dispatched text block alone is 62–670 words, and the rest of each file is the controller's dispatch rules.
- Model per role: guidance table in `platforms.md` §5 (tiers, no vendor), off the default path.

**Task 4.2 implementation notes (recorded while executing):**
- Source of the IDs: on this branch `docs/plans/2026-11-25-roadmap-v3.md` has no D1–D12 or G1–G8. They come from the roadmap revision in commit `7920625` ("v3.1 design notes: the unattended driver", branch `docs/roadmap-runtime-loop`), which was never merged. Code and tests cite them from there. Merge that revision, or point this row at it.
- Built: D1 no model call. D3 exit 126/127 is an environment fault and uses no attempt. D5 intent before launch, idempotent resume. D6 atomic `queue.json` and an fsync'd journal whose torn tail is dropped. D9 activity signature plus a separate session cap. D12 report and exit codes 0/1/2/3, with the state in `stop`. G1 env allowlist for sessions and setup commands, forge tokens removed. G2 push URLs rewritten through `GIT_CONFIG_*`; an explicit `pushurl` fails the start. G3 the driver's own git runs without a shell, hooks or fsmonitor. G4 control-plane snapshot per session. G5 the guard's protected list (now exported), case-insensitive, plan Files excepted. G7 driver preflight (guard hook must be committed). G8 per-layer hashes; a changed layer refuses resume until `--accept-policy`.
- Partial, deviating or not built: D2 runs ledger done after the intent → DoD gate green now → clean tree → task Files changed (rule d) → launch commit is an ancestor; the "fresh final review" rule is replaced by the DoD gate (no per-task review record exists). D4 has only the attempt counter (no phases, defer policy or group skip). D6 deviation: a torn *ledger* line exits 2 untouched instead of being ignored, because `autonomous.md` §6 and the run-ledger corrupt-ledger test require that; a session killed mid-append therefore needs human repair. D7, D8: one worktree per run from `run-ledger start`; driver state lives outside it in the main checkout (P1). D10, D11: session exit is the turn-end signal; no hook relay, no nudges. D12 has no termination hook. G6: one adapter, `claude -p` with flags marked "verify against host docs", never executed in tests; `--launcher` is the custom adapter. G8: no layered merge or strict schema.
- Rule (d) and halts: a refused "done" claim cannot be undone in the append-only ledger, so the driver halts the run with `authority` and the rule in the detail. That is the closest existing reason, and adding an 11th would edit the default-path halt list. Spent attempts and stalls halt with `budget`. The driver never acknowledges a halt, and it calls `finish` only when every plan task is done; otherwise it leaves the run open and resumable.
- Wiring: `autonomous.md` §9, a `modes.md` §4 row, and one clause in executing-plans Step 7; the duplicated budget list there became a pointer, so that file is 17 characters shorter (about −4 tokens). Also a `module-index.md` row and an artifacts.md Artifact-table row. No Later-release row existed. CI already runs the suite.
- Tests: 12 in `run-driver.test.mjs` (about 30 s), all against `fixtures/run-driver/fake-session.mjs`; no real agent CLI is started.

---

**Task 4.4 implementation notes (recorded while executing):**
- `metrics.mjs` reads only git and local records. Lead time runs from the first `Refs: Tn` commit on the merged branch to the first-parent merge commit; squash and fast-forward merges are not measured.
- Change-failure rate comes from the `specs/*/ops.md` "Change failed" row (an open window is pending, outside the denominator). Without that row: rollback, a SEV1/SEV2 postmortem, or a revert/hotfix commit naming the item.
- Loop rounds and escalations come from the archived `run-ledger.jsonl` files of the cycle's items; a done task with no round event counts 1.
- `--record --cycle` appends to `.agentic-sdlc/metrics/history.jsonl` (excluded from the fingerprint). Duplicate labels exit 2; a torn last line is handled as in `evidence.mjs`.
- The trend rule follows `retrospective.md`: CFR > 15% twice in a row, or lead time > 1.5 × the median of the previous 3 cycles. Exit 1 until the retro has a Change row naming the metric and an `RA-` action from it.
- No per-person data: author and committer are never read (a test asserts it). Deployment frequency and time to restore stay manual.

**Task 4.5 implementation notes (recorded while executing):**
- `path-score.mjs` reuses `sizeRoute`, `riskRoute`, `TRIGGER_ALIASES` and `PATH_RANK` from spec-lint (now exported); it adds only the size bands, the file count rules and a code-map reader.
- A known file count also routes the item (≤ 3 Quick, ≤ 15 Standard, else Full), so a scored path never fails its own Build check; the rubric alone allowed 4–5 files at Quick.
- Missing inputs default to Standard but never below a known route.
- `--from-spec` reads the spec through spec-lint's `lintFile`; `--diff` adds uncommitted and untracked files; components come from code-map `deploy` units, or `--components` without a map.
- `examples/paths/` holds 6 cases whose `path-score` blocks are run by the test; the paths.md §2 scored-examples table is pinned too.
- Wired into issue-triage Step 5, paths.md §1/§4, the router Step 1 and the CI spec job (`--from-spec --diff`, guarded, base-branch checker).

**Task 4.3 implementation notes (recorded while executing):**
- Interface 1.1.0 (minor): new point `agents` (kind `agent`, marker in `references/agents.md`), optional manifest `trigger`, and rules EX08 (brief shape) and EX09 (no human-reserved authority; core `## Never` kept). `^1.0.0` extensions still pass (tested).
- EX09 scans only `## May do` and `## Tools`, for grant verb phrases. On the shipped briefs it refuses exactly Developer (attended push) and Release Engineer (deploy) as overrides: an extension adds checks and never grants authority.
- Without the core skill directory (a vendored bin), the grant scan and the new-agent rule still run. A `CORE_AGENTS` list, drift-tested, marks core overrides whose `## Never` cannot be compared there.
- `checkExtensions` adds a per-extension `valid` flag; `ext-shims` and `status --topic extensions` use it to separate valid from refused extensions.
- `ext-shims` output is deterministic (sorted, LF, no timestamp). With no valid extension no shim is expected, so `--check` passes in repos without extensions; the CI templates run it in the spec job.
- `customize` resolves from the current directory like `ext-check`. `--force --from` re-pins and keeps the version, interface and trigger.

**Task 4.6 implementation notes (recorded while executing):**
- `run-ledger usage` reads only a usage file it is given (a Claude Code transcript or generic JSON) and never estimates. Absence is labelled `unavailable`, never 0.
- `max_tokens` counts host usage only and is enforced only when coverage is complete; otherwise it is reported as not enforceable. The self-reported `--tokens` counter is no longer enforced.
- Transcript lines are deduplicated by `message.id` (observed behaviour, not documented).
- `run-driver` ingests per session through driver-chosen paths; the default `claude -p` launcher writes none yet, so its runs report `unavailable`.
- The usage path sits outside the worktree but the session's process tree can still write to it, so the numbers are not tamper-proof.
- "complete" means complete over the sessions recorded: in attended mode, ingest every session.

**Task 4.7 implementation notes (recorded while executing):**
- Scope (owner decision: no external tests, no model or API key in CI): trigger evals only. Pass rates are not published. The retire rule is guidance in `skill-creator/SKILL.md` Step 4.3. No skill was retired. Nothing runs `evals.json` output evals or compares a skill with the bare model in CI; that needs the with/without-skill grading workflow.
- Runner fix: `run_eval.py` kept only the first tool call, so `ToolSearch`/`Bash`/`Glob` first meant 0/12 positives on `project-context`. `TriggerDetector` now reads to the final `result` event or the timeout. Matching is exact: temporary command, bare name or `<plugin>:<skill>` for `Skill`; command file or `/<skill>/SKILL.md` for `Read`. `--eval-set` takes a list or `{"queries": [...]}`. Tested with 11 stdlib `unittest` cases on recorded stream-json fixtures.
- `eval-check.mjs` (EV01–EV07) needs no model. Floors: 3 evals; 16 trigger queries; each side ≥ 25%, so an always/never-trigger description scores ≤ 0.75 < 0.8. Floors fail only skills in the `agentic-sdlc` bundle; `agent-skill-discovery` and `skill-creator` (2 evals each) are listed only.
- `--results <dir> --threshold 0.8` reads runner output; EV06 fails a pass rate under the threshold, EV07 a bundle skill with no result file.
- Opt-in model run: `.github/workflows/evals.yml`, `workflow_dispatch` only, every step skipped when `ANTHROPIC_API_KEY` is unset; never on PR or push.

## Phase 5 · v3.4.0 (more than 90 days)

| # | Task | Notes |
|---|---|---|
| 5.1 | CD template with canary and metric-triggered rollback | C12 → 5; reads `## Release & observability` from the spec |

---

**Task 4.8 implementation notes (recorded while executing):**
- Opt-in key `review.secondModel {lens, host, model}` in `.agentic-sdlc/config.json`; absent → every lens on the primary. One lens only, L2–L4.
- L1 stays on the primary (RR02, exit 1): its confirmed Critical ends the round before L2–L4, so one model reads the spec in every round; the primary Reviewer still verifies every second-model finding.
- `review-route.mjs` prints per lens `subagent` (same host with a model override), `process` (separate read-only CLI run) or `primary` with the reason for Antigravity, Cursor and AdaL. Unknown lens or host → 1; malformed config → 2.
- Wired into `multi-axis-code-review` Step 4: exit ≠ 0 dispatches nothing; a routed lens carries `model: <id>` on its findings and in its Lenses-row Context cell; merge, dedup and triage unchanged. Zero net chars in that SKILL.md.
- Per-host commands and read-only settings are in `platforms.md` §5. Codex, OpenCode and Claude flags checked with `--help`; Gemini and Copilot from their documented options.

**Task 5.1 implementation notes (recorded while executing):**
- `release-gate.mjs plan` derives stages from spec §Release & observability: each exposure maps to the first release-ops row with equal or higher exposure, watch = max(spec, row minimum); a flag-only rollout is one 100% stage. No invented 10/50/100 default.
- `check` order follows deployment-strategies §4: rollback (alert fired, spec threshold, baseline + 0.5 pp or × 1.10) beats hold (window, < 100 events, gap > 5 min, no value, `--require-baseline`) beats advance; exit 0 advance/closed · 1 rollback · 3 hold · 2 input.
- `--log` inserts the §Deploy log row after the table and replaces the template placeholder; a test proves `approval-check` stays green after the append.
- `templates/ci/deploy-canary.yml`: the plan job blocks before any deploy without a Release sign-off bound to the tag, with a placeholder baseline, or when 2 × watch exceeds MAX_JOB_MINUTES (24 h watches need a self-hosted runner). Every stage job uses environment `production`; exit 1 runs the spec rollback and verify commands and fails the run.
- Known limit: `check` judges the spec alert metric and its baseline only; p95 for a non-latency alert and open SEV1/SEV2 stay with `prompts/stage-reader.md`.
- Each stage job uploads its own Deploy log row as an artifact; the Release Engineer merges the rows into the release notes.

## Not doing (grill Q15)

| Item | Why not |
|---|---|
| Named personas with icons, greetings and per-agent menus | Token cost on the heaviest default path; a persona that persists across stages breaks the fresh-context separation of duties. The useful part, help that reads state and recommends the next step, ships as `status.mjs` (1.3) |
| Porting the scripts to Python or .NET | It doubles maintenance. CI runs the gates for non-Node teams, and `doctor` reports `prompt-only` locally |
| A rules file without an engine | A rule with no script that runs it is a promise, not a gate |
| A minimum number of review findings | Zero findings is a valid outcome; a quota invites invented findings |
| Per-person metrics, or identity in telemetry by default | Privacy, and misuse as individual ranking |
| Branch protection on day 1 | Needs admin rights and is the most disruptive step; it stays in week 3 |

---

## Appendix A · Grill log

Each question was asked against the draft and answered from the code or the round-3 evidence. The answer changed the plan where marked. The 2026-11-27 scope decision at the top supersedes the answers that relied on a pilot or a re-score (Q1, Q5, Q7, Q9, Q10, Q18).

| # | Question | Answer | Plan change |
|---|---|---|---|
| Q1 | Score first or a usable method first? | Usability first, score second. Tie-break: ceremony without measured benefit goes opt-in | Pilot moved from the end to Phase 2, right after v3.1 |
| Q2 | Node dependency for Python/.NET teams? | Keep Node. It is optional locally (Markdown fallback) and CI runs the gates. Node counts as a standard toolchain for the C15 anchor | Gates run in CI from day 1 (1.5); `doctor` reports `prompt-only`; no port |
| Q3 | Do day-1 gates hurt adoption? | CI jobs and CODEOWNERS on day 1 need only write access. Branch protection needs admin rights and stays in week 3 | Task 1.5 split that way; waivers for false positives |
| Q4 | Every new script adds text: won't tokens grow? | Yes, unless guarded. `budget-check` already enforces word budgets | Task 0.2: default-path token budget in CI that may never rise; rule for every PR |
| Q5 | Is round 4 by the same AI tooling credible? | It is comparable with round 3, not external | Round 4 plus an open call for external scorers at the Phase 1 exit; external re-score in Phase 5 |
| Q6 | Authority guard on 8 hosts? | Concrete controls exist for 5 in `platforms.md`. The other 3 are reported `prompt-only` | Task 3.3 scoped to 5 hosts, with explicit degradation |
| Q7 | Is the A4 runner worth L-size effort when it moves no L1 point? | Only if the pilot shows demand, and only together with the guard | 4.2 is conditional on the pilot |
| Q8 | Do day-1 gates break existing adopters (semver)? | Behaviour change with a migration path → minor | Migration section in 1.8; `doctor` flags gaps |
| Q9 | Who owns what for a solo maintainer? | Maintainer owns and reviews; one agent per task; pilot leads own metrics | Ownership line in the header |
| Q10 | How do we know it worked, beyond the score? | Pre-registered pilot thresholds | Task 2.1 |
| Q11 | What if a gate is too strict? | Use the existing waiver procedure; never delete a gate | Rollback note in 1.5 |
| Q12 | Do `status.mjs` and the router's Step 0 table drift? | They would. The data file is the source and a test compares them | Drift test in 1.3 |
| Q13 | Can extensions inject instructions? | Treated as data, repository-only, CODEOWNERS-reviewed, pinned by hash | `sha256` in the manifest, `EX06` |
| Q14 | Can an agent forge the evidence ledger? | Locally yes. CI re-runs the DoD and is the source of truth | Tamper note in 3.1; G5 protection when unattended |
| Q15 | Which market learnings are left out, and why? | Personas, quotas, rules without an engine, per-person metrics | §Not doing |
| Q16 | Hidden dependencies between tasks? | 3.3 needs 1.4; 3.1 needs 1.6; 3.2 needs 1.5 | Dependency line in Phase 3 |
| Q17 | Attribution for adapted ideas? | Describe mechanisms, never copy text; credit MIT sources in `THIRD_PARTY_NOTICES.md` when code is adapted | Applies to every task |
| Q18 | What if round 4 still scores C15 = 2? | The anchor needs a documented mechanism, not default-path use. The shipped example and validator make it hard to miss | Example extension in 1.1; worked example mentions it |
| Q19 | How are tokens measured without a non-standard tokenizer in the repo? | A chars/4 proxy in CI for the trend; tiktoken only in independent re-scores | Task 0.2 baseline table |

The grill ends when no branch is open. Remaining risks have mitigations above: host APIs may change (`platforms.md` is the only table to edit), and the method still scores well partly because it was built against this rubric (stated in every score report).
