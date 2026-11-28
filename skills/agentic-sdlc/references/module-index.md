# Agentic SDLC — Module Index, Off the Default Path

The router Module Index (`SKILL.md`) lists the modules a Standard work item loads. This file lists the rest: scripts, CI templates, examples and the modules for upgrade, adoption, brownfield code and extensions. Load it when one of the triggers below applies; each stage skill also names the script it runs at its own step. The router's rule for a missing module applies here too: follow the router rule summary, record `module missing: <path>` in the PR body and continue.

| File | Load when |
|---|---|
| `references/upgrading.md` | Skill version changed; doctor WARN after an upgrade |
| `references/adoption.md` | Team rollout; existing Spec Kit, Kiro or OpenSpec folders |
| `references/brownfield.md` | Touching code without tests |
| `references/extension-interface.md` | Writing an extension; `ext-check` exit ≠ 0 (load none) |
| skill `security-hardening` | Regulated work; SSDF mapping |
| `templates/ci/agentic-sdlc.yml`, `ci/gitlab-ci.yml`, `ci/security.yml`, `CODEOWNERS`, `host-config/` | `project-context` CI and enforcement setup |
| `scripts/spec-lint.mjs`, `plan-graph.mjs`, `approval-check.mjs`, `audit-export.mjs` | Before Specify / Design sign-off; CI; audit |
| `scripts/preflight.mjs`, `run-ledger.mjs` | Build start; unattended runs; each loop round; after each session (usage) |
| `scripts/run-driver.mjs` (imports `run-ledger.mjs`, `guard.mjs`, `dod-gate.mjs`) | Unattended run across sessions, on explicit request only (`autonomous.md` §9) |
| `scripts/dod-gate.mjs`, `evidence.mjs`, `trace-check.mjs` | Completion claims; before Reviewer GO and Test sign-off; CI |
| `scripts/status.mjs`, `doctor.mjs`, `guard.mjs` | Router Step 0; setup check; host hooks |
| `scripts/metrics.mjs` (imports `run-ledger.mjs`) | Retro §Facts and trend rule (skill `retrospective` Steps 2, 5, 9) |
| `scripts/eval-check.mjs` | CI on `skills/*/evals`; after the opt-in eval workflow (`--results <dir>`) |
| `scripts/release-gate.mjs` | Release rehearse and rollout (skill `deployment-pipeline` Steps 7–8): canary plan from spec §Release & observability; per-stage advance (0) / hold (3) / roll back (1) / input (2); §Deploy log row |
| `templates/ci/deploy-canary.yml` | Automated canary with metric-triggered rollback (skill `deployment-pipeline` Steps 4 and 8) |
| `scripts/review-route.mjs` | Test stage Step 4 (skill `multi-axis-code-review`): host and model per lens; opt-in `review.secondModel` (`platforms.md` §5) |
| `scripts/ext-shims.mjs` (imports `ext-check.mjs`) | After adding or changing an extension; CI `agentic-sdlc/spec` (`ext-shims --check`, drift → 1) |
| `scripts/customize.mjs` (imports `ext-check.mjs`) | Writing an extension from a request (`references/extension-interface.md` §6) |
| `scripts/path-score.mjs` | Discover path score (issue-triage Step 5); Build file-bound and route-down check (`references/paths.md` §4) |
| `examples/paths/` | Path scoring cases; what Quick keeps; `path-score` test fixtures |
| `scripts/budget-check.mjs`, `ext-check.mjs` | CI on `skills/**`; before loading any extension |
| `scripts/lib/md.mjs`, `lib/git.mjs`, `lib/cli.mjs` | Imported by the scripts above |
| `examples/worked-example/` | Learning the Standard path; script test fixtures |
| `examples/extensions/` | Writing an extension: `security-headers-lens/` (lens), `migration-checker/` (agent) |

Scripts are dependency-free Node ≥ 18 ES modules. Exit codes: `0` pass · `1` check failed · `2` input missing or unparsable · `3` bound reached, escalate. `--json` prints a machine-readable result. Node absent → the method runs from the Markdown rules and `doctor` reports `enforcement: prompt-only`.
