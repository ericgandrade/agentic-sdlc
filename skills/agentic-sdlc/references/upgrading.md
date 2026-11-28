# Upgrading

Load this file when the installed skill version changes or `doctor` reports a warning or failure after an upgrade. One section per release, newest first: what breaks, the commands to migrate and what `doctor` flags until the migration is done.

**Every upgrade, in order:**

1. Update the skills (`npx agentic-sdlc-method update`, or `/plugin update agentic-sdlc` in Claude Code).
2. Re-vendor the scripts: `project-context` vendor mode (`skills/project-context/references/vendoring.md`). Never patch `.agentic-sdlc/bin/`.
3. Run `node .agentic-sdlc/bin/doctor.mjs` and fix every `fail` before the next Build.
4. Open one context PR with the re-vendored `bin/` and any CI or block change; CODEOWNERS review applies.

`.agentic-sdlc/config.json`, `adoption.md`, `runs/`, `extensions/` and the text outside the AGENTS.md markers are never changed by an upgrade.

## 3.2.0

**Behaviour changes (minor release, migration path below):**

- **Evidence and trace gate GO.** The Reviewer's GO and the Test sign-off request require `evidence.mjs check` exit 0 (every AC green on the current fingerprint), `trace-check.mjs` exit 0 and the CI checks green. Record test runs with `evidence.mjs record -- <cmd>`; a run that changed the tree never counts.
- **Sign-offs are checked by script.** `approval-check.mjs` (SO01–SO10) runs in the CI `agentic-sdlc/approvals` job. A Test or Release approver who is the PR author is refused unless a valid waiver covers it (SO08); a Specify or Design approver may open the PR. `spec-lint` AP05 also refuses non-approval phrases (not approved, rejected, revoked, void, pending).
- **Host guard.** With the Claude Code template installed, `guard.mjs pre-tool` refuses, before the tool runs: a push other than the attended push of the current feature branch, a merge into the default branch, tags, publish and deploy (G01); code writes before a valid Design sign-off on Standard and Full (G02); writes to the method's config, CI, host-permission and instruction files (G03); a new approved sign-off row without a human approval turn in the last 15 minutes (G04). After the merge, re-vendor and CI changes run as a plan task whose `Files` list them, or by a person.
- **Trace.** The CI job `agentic-sdlc/trace` runs `trace-check`. Ops readings are now exit 1 (TR12), not a warning: no reading by release + 14 days, or a latest reading older than 14 days while the watch period is open.
- **Decisions on Standard.** New Standard and Full plans carry a seventh `## Tasks` column `Adds` and a `## Decisions` section; a task that adds a component, data model or integration with no `D-n` row fails `plan-graph` (`DECISION_MISSING`). A plan without the `Adds` column only warns `DECISIONS_UNKNOWN`, so approved plans keep their hash.
- **Path score.** The CI spec job runs `path-score.mjs --from-spec --diff`; a spec routed below its score fails.
- **Tokens.** `run-ledger --tokens` is still recorded but no longer enforced. `max_tokens` is enforced only when `run-ledger usage` has complete host usage coverage.
- **Extension interface 1.1.0 (backward compatible).** Every extension pinned to `^1.0.0` still passes `ext-check`. New point `agents` (kind `agent`, marker `<!-- ext:agents -->` in `references/agents.md`) with the optional manifest field `trigger`, and rules EX08 (brief shape) and EX09 (no push, merge, deploy, approval or sign-off authority; core `## Never` items kept). `ext-shims.mjs` writes per-host shims under `.agentic-sdlc/extensions/.shims/`, and the CI spec job runs `ext-shims --check`.
- The evidence fingerprint also ignores `.agentic-sdlc/audit/`, `.agentic-sdlc/metrics/` and `specs/NNN/trace.md`.
- New opt-in scripts that change nothing until used: `metrics.mjs`, `run-driver.mjs`, `review-route.mjs`, `release-gate.mjs` with `templates/ci/deploy-canary.yml`, `audit-export.mjs`, `customize.mjs`, `eval-check.mjs`.

**Migrate:**

```bash
# 1. re-vendor (adds evidence, approval-check, audit-export, guard, trace-check, path-score, metrics,
#    run-driver, ext-shims, customize, review-route, eval-check and release-gate)
#    project-context vendor mode → .agentic-sdlc/bin/
# 2. add what is missing
#    project-context adopt --upgrade   (Step 7c: host guard template for the host on the Platform: line;
#                                       Step 7b: CI files that are missing; an existing file is never overwritten)
#    merge the new steps of templates/ci/agentic-sdlc.yml (or gitlab-ci.yml) into an existing workflow by hand:
#    path-score and ext-shims --check in the spec job, approval-check in the approvals job, the trace job
# 3. with extensions: write the shims and commit .agentic-sdlc/extensions/.shims/
node .agentic-sdlc/bin/ext-shims.mjs
# 4. check
node .agentic-sdlc/bin/doctor.mjs
```

Make `agentic-sdlc/trace` a required check only after `trace-check.mjs` is vendored on the base branch.

**What `doctor` and CI flag until migrated:**

| Check | Before migrating | Fix |
|---|---|---|
| `vendored` | `fail`: `SHA256SUMS` does not list the new scripts, or old sums | Re-vendor |
| `enforcement` | `fail` when the block says `permissions: enforced` and no host permission config is present, or the `Platform:` host is `prompt-only`; the detail lists every detected host as `enforced` or `prompt-only` (`+ guard hook` for Claude Code) and always names antigravity, cursor and adal | `project-context adopt --upgrade` (Step 7c), or correct the `Enforcement:` line |
| `extensions` | `fail` on an extension that does not meet interface 1.1.0 (EX01–EX09) | Fix the rule `ext-check` names, or remove the extension |
| CI `ext-shims --check` | fails when the project has extensions and no committed shims | `node .agentic-sdlc/bin/ext-shims.mjs`, commit `.shims/` |
| CI approvals job | warns `approval-check.mjs not vendored` | Re-vendor on the base branch |
| `plan-graph` | warns `DECISIONS_UNKNOWN` on plans without the `Adds` column | None for approved plans; new plans use the template |

## 3.1.0

**Behaviour changes (minor release, migration path below):**

- **CI gates at adoption.** `project-context` adopt mode now installs the `agentic-sdlc/dod`, `agentic-sdlc/spec` and `agentic-sdlc/approvals` CI jobs, `security.yml` and `CODEOWNERS` on day 1 (repository write access only). Branch protection still waits for week 3 of the rollout. The Reviewer's GO requires those checks green.
- **Extensions load through `ext-check`.** Extension interface 1.0.0 (`references/extension-interface.md`). An extension that fails `ext-check` is not loaded.
- **`status.mjs`** replaces reading the Step 0 table by hand; stage skills end with `status.mjs --next`.
- **`dod-gate.mjs`** runs the `sdlc-dod` commands on the current fingerprint; `run-ledger task --state done` and `finish` run it and are refused while it is red.
- The vendored set adds `next-steps.json` and `help-topics.md` next to the scripts.

**Migrate:**

```bash
# 1. re-vendor (adds status, doctor, ext-check, dod-gate and the two data files)
#    project-context vendor mode → .agentic-sdlc/bin/
# 2. install the day-1 gates
#    project-context adopt --upgrade   (writes the CI jobs, security.yml and CODEOWNERS that are missing)
# 3. check
node .agentic-sdlc/bin/doctor.mjs
```

**What `doctor` flags until migrated:**

| Check | Before migrating | Fix |
|---|---|---|
| `vendored` | `fail`: `SHA256SUMS` does not list the new files, or old sums | Re-vendor |
| `enforcement` | `fail` when the block says `branch-protection` and no `agentic-sdlc` CI workflow exists | `project-context adopt --upgrade`, or correct the `Enforcement:` line |
| `extensions` | `fail` on an extension that does not meet interface 1.0.0 | Fix the rule `ext-check` names, or remove the extension |

## 3.0.1

No method change. The installer no longer registers the `claude-superskills` alias. Nothing to migrate; `doctor` flags nothing new.

## 3.0.0

**Breaking changes:**

- Repository, plugin and npm package renamed: plugin `agentic-sdlc` (skills appear as `/agentic-sdlc:<skill>`), npm package `agentic-sdlc-method`.
- Ten research and content skills moved to a separate package; the `research` and `content` bundles are removed.
- `executing-plans` 4.0.0: fresh context per task, test first, run ledger, bounded loops and `preflight`.
- `writing-plans` 3.2.0: plans are task graphs validated by `plan-graph`, with a hash-bound Design sign-off.
- Review checkpoints became the four named sign-offs (Specify, Design, Test, Release), each bound to a hash.

**Migrate:** reinstall with the new names (`npx agentic-sdlc-method`, or `/plugin install agentic-sdlc@agentic-sdlc`), then run `project-context` setup or adopt mode to write the AGENTS.md block, the `sdlc-dod` block and `.agentic-sdlc/bin/`.

**What `doctor` flags on a 2.x project:** `dod-block` fail (no block), `vendored` warn (not vendored) and `enforcement` warn (no `Enforcement:` line).
