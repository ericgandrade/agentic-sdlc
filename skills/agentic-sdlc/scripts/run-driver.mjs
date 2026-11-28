#!/usr/bin/env node
// run-driver — outer runner for unattended Build runs (autonomy A3 → A4): one fresh agent session per task,
// several sessions per run, state persisted on disk. Dependency-free Node >= 18.
// Exit codes: 0 run DONE (or the narrowed queue done) · 1 refused or blocked · 2 input missing or ledger
// corrupt (NEEDS_HUMAN) · 3 paused and resumable (halt, environment fault, abort, session bound).
//
// Design IDs come from the v3 roadmap driver notes (D1–D12 control loop, G1–G8 authority guard) and the
// plan row rules (a)–(d) of Task 4.2. What each one maps to is listed in --help and in the plan notes.
// The driver makes no model call (D1): it judges every session from the run ledger, git and the DoD gate.
//
// Process groups (rule c): sessions and setup commands (run-ledger, preflight, dod-gate) are spawned with
// detached: true, which on POSIX makes each child the leader of a new process group; a kill signals the
// whole group (process.kill(-pid)). On Windows detached opens a new console instead, and the driver kills
// the tree with `taskkill /pid <pid> /T /F`.

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync,
  statSync, truncateSync, writeSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXIT, InputError, parseArgs, report, run } from './lib/cli.mjs';
import { extractFencedBlocks, normalize } from './lib/md.mjs';
import { BUDGET_DEFAULTS, ensureRunsDir, inPlan, loadLedger, readPlanTasks } from './run-ledger.mjs';
import { BLOCK_FILES, blockOf, isProtected } from './guard.mjs';
import { gateCommands } from './dod-gate.mjs';

const SCRIPTS = dirname(fileURLToPath(import.meta.url));
const LEDGER = join(SCRIPTS, 'run-ledger.mjs');
const PREFLIGHT = join(SCRIPTS, 'preflight.mjs');
const DODGATE = join(SCRIPTS, 'dod-gate.mjs');

export const DEFAULTS = Object.freeze({ maxAttempts: 2, stallMin: 15, sessionMin: 90, setupMin: 30, graceMs: 2000 });
// G6 adapter for Claude Code. Flags follow the host's headless mode; verify them against the host docs
// before the first real run. The brief goes on stdin, never on argv (G1, P4).
export const CLAUDE_TEMPLATE = Object.freeze(['claude', '-p', '--output-format', 'json', '--permission-mode', 'acceptEdits']);
const ENV_ALLOW = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TERM', 'TMPDIR', 'TZ', 'SYSTEMROOT', 'COMSPEC', 'PATHEXT', 'WINDIR', 'SDLC_NOW'];
const ADAPTER_ENV = { 'claude-code': ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR'], custom: [] };
export const FORGE_TOKENS = Object.freeze([
  'GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'GITLAB_TOKEN', 'GL_TOKEN', 'CI_JOB_TOKEN',
  'BITBUCKET_TOKEN', 'GITEA_TOKEN', 'AZURE_DEVOPS_EXT_PAT', 'SYSTEM_ACCESSTOKEN',
]);
const PUSH_PREFIXES = ['/', '.', 'https://', 'http://', 'ssh://', 'git://', 'file://', 'git@'];
const RUN_PATHS = ['.agentic-sdlc/runs/', '.agentic-sdlc/evidence/', '.agentic-sdlc/preflight.json', '.agentic-sdlc/doctor.json'];
const HOST_FILES = ['.claude/settings.json', '.codex/config.toml', 'opencode.json', '.gemini/settings.json', '.github/agents'];
const PERSONAL_FILES = ['.claude/settings.local.json'];
const METHOD_FILES = ['.agentic-sdlc/config.json', '.agentic-sdlc/bin'];
const WALK_SKIP = new Set(['.git', 'node_modules', 'dist', 'build', 'target', 'coverage', '.next', '.venv', '__pycache__']);
const CLOSED = new Set(['done', 'dropped', 'split', 'rerouted', 'handover']);
const RUN_ID = /^[a-z0-9][a-z0-9-]{0,40}$/;
const NULL_HOOKS = process.platform === 'win32' ? 'NUL' : '/dev/null';
export const CRASH_EXIT = 70;

const HELP = `run-driver — unattended Build runs, one fresh agent session per task (autonomy A4)

Usage: node run-driver.mjs start --plan specs/NNN-slug/plan.md [--run <id>] [--tasks T2,T3] [--max-sessions n]
                              [--launcher "<command>"] [--pass-env NAME,…] [--max-attempts n] [--stall-min m]
                              [--session-min m] [--setup-min m] [--steal-stale] [--max-tasks n …] [--json]
       node run-driver.mjs resume --run <id> [--tasks T3] [--max-sessions n] [--accept-policy] [--steal-stale] [--json]
       node run-driver.mjs abort  --run <id> [--json]
       node run-driver.mjs status --run <id> [--json]

start   preflight (G7: no explicit pushurl, DoD commands configured, guard hook for the default launcher),
        run-ledger start --mode unattended (worktree, sign-off check), then the task queue is frozen in
        .agentic-sdlc/runs/<id>/queue.json with the policy-layer hashes (G8) and the control-plane snapshot (G4).
resume  the queue may only narrow (--tasks), never grow (rule a). A changed policy layer refuses the resume
        until --accept-policy re-baselines it. A halted ledger is never acknowledged by the driver.
abort   writes .agentic-sdlc/runs/<id>/abort; the driver stops before the next session (rule b).
status  queue, attempts, last journal record and lock holder; changes nothing.

Per task (sequential, graph order): abort file? → ledger status → run-ledger resume + preflight in their own
process group → journal "intent" (D5) → one session → journal "exited" → outcome contract (D2) → next task.
Session launcher: default (adapter claude-code) ${CLAUDE_TEMPLATE.join(' ')} < brief  — verify the flags against the
host docs; it requires the guard.mjs pre-tool hook in .claude/settings.json. --launcher "<cmd>" runs a custom command
(adapter custom) through the shell in the worktree with the brief on stdin and SDLC_RUN, SDLC_TASK,
SDLC_BRIEF_FILE, SDLC_SCRIPTS, SDLC_MAIN in the environment.
Environment (G1): only ${ENV_ALLOW.slice(0, 6).join(', ')}, … , adapter keys and --pass-env names pass; forge tokens
(${FORGE_TOKENS.slice(0, 3).join(', ')}, …) are always removed, also from setup commands. Push block (G2): every push
URL is rewritten to an unusable scheme, credential.helper is empty, GIT_SSH_COMMAND=false (accident
protection, not protection against a hostile agent).
Done (D2, rule d), first failing rule decides: ledger status done since the intent · DoD gate green now ·
clean tree · the task's plan Files changed since launch · launch commit is an ancestor · no protected path.
A refused claim halts the run (run-ledger halt --reason authority). A protected path (guard.mjs list, case-
insensitive, plan Files excepted) or a control-plane change halts it too (G4, G5).
Stall (D9): no change of the activity signature (session output, worktree mtimes, ledger, HEAD) for
--stall-min (default ${DEFAULTS.stallMin}) or a session longer than --session-min (default ${DEFAULTS.sessionMin}) → the
process group is killed and the attempt counts; --max-attempts (default ${DEFAULTS.maxAttempts}) spent → halt budget.
Exit 126/127 or a launcher that cannot start is an environment fault (D3): paused, no attempt used.
Tokens: the launcher copies the host transcript to $SDLC_TRANSCRIPT_FILE or writes {input, output, cacheRead,
cacheWrite} to $SDLC_USAGE_FILE; after each session the driver runs run-ledger usage. No file → that session
is recorded unavailable (never 0). The default launcher writes neither yet.
The driver never pushes, never acknowledges a halt and calls run-ledger finish only when every plan task is done.
Report: .agentic-sdlc/runs/<id>/report.md and report.json (main checkout) at every stop; lock
.agentic-sdlc/runs/driver.lock (pid + run; a dead pid needs --steal-stale).
Exit: 0 DONE or queue done · 1 refused or blocked · 2 input missing, ledger corrupt · 3 paused (halt, env fault, abort, bound).`;

// ---------------------------------------------------------------------------------------------
// Small helpers

const sha = (data) => createHash('sha256').update(data).digest('hex');
const posix = (p) => p.split('\\').join('/');
const isoNow = () => new Date().toISOString();
const list = (v) => (v === undefined || v === true ? [] : String(v).split(',').map((s) => s.trim()).filter(Boolean));

function num(flags, key, dflt) {
  if (flags[key] === undefined) return dflt;
  const n = Number(flags[key]);
  if (!Number.isFinite(n) || n <= 0) throw new InputError(`--${key} is a positive number`);
  return n;
}

function need(flags, key) {
  const v = flags[key];
  if (v === undefined || v === true || String(v).trim() === '') throw new InputError(`--${key} is required`);
  return String(v);
}

// D6: snapshots via temp file + fsync + rename; the journal is append + fsync.
function atomicWrite(path, text) {
  const tmp = `${path}.tmp-${process.pid}`;
  const fd = openSync(tmp, 'w');
  writeSync(fd, text);
  fsyncSync(fd);
  closeSync(fd);
  renameSync(tmp, path);
}

function appendSync(path, line) {
  const fd = openSync(path, 'a');
  writeSync(fd, line);
  fsyncSync(fd);
  closeSync(fd);
}

// D6: a torn last line (the driver died mid-write) is dropped; any other invalid line is an error.
export function readJournal(path) {
  if (!existsSync(path)) return { records: [], torn: false };
  const text = readFileSync(path, 'utf8');
  const lines = text.split('\n');
  const records = [];
  let torn = false;
  lines.forEach((l, i) => {
    if (!l.trim()) return;
    try {
      records.push(JSON.parse(l));
    } catch {
      if (i === lines.length - 1) { torn = true; return; }
      throw new InputError(`corrupt driver journal ${path}: line ${i + 1} is not JSON`);
    }
  });
  return { records, torn, keep: torn ? text.lastIndexOf('\n') + 1 : text.length };
}

// G1: environment from an allowlist; forge tokens removed last; G2 push block through git's env config.
export function sessionEnv(source, passEnv = [], adapter = 'custom', extra = {}) {
  const env = {};
  for (const k of [...ENV_ALLOW, ...(ADAPTER_ENV[adapter] || []), ...passEnv]) if (source[k] !== undefined) env[k] = source[k];
  const kv = PUSH_PREFIXES.map((v) => ['url.sdlc-push-blocked://.pushInsteadOf', v]);
  kv.push(['credential.helper', '']);
  Object.assign(env, extra, { GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'false', GIT_CONFIG_COUNT: String(kv.length) });
  kv.forEach(([k, v], i) => { env[`GIT_CONFIG_KEY_${i}`] = k; env[`GIT_CONFIG_VALUE_${i}`] = v; });
  for (const k of FORGE_TOKENS) delete env[k];
  return env;
}

// G1 also covers setup and verify commands: the run's --pass-env names pass, forge tokens never do.
let PASS_ENV = [];
const SETUP_ENV = () => sessionEnv(process.env, PASS_ENV);

// G3: the driver's own git — no shell, hooks path to a location that cannot hold hooks, fsmonitor off,
// environment from the allowlist (no GIT_DIR / GIT_WORK_TREE redirects).
function hgit(args, cwd, { allowFail = false } = {}) {
  const r = spawnSync('git', ['-c', `core.hooksPath=${NULL_HOOKS}`, '-c', 'core.fsmonitor=false', ...args], { cwd, encoding: 'utf8', env: SETUP_ENV(), maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0 && !allowFail) throw new InputError(`git ${args[0]} failed in ${cwd}: ${(r.stderr || '').trim()}`);
  return r.status === 0 ? r.stdout : '';
}

function mainRoot(cwd) {
  const r = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd, encoding: 'utf8', env: SETUP_ENV() });
  if (r.status !== 0) throw new InputError(`not inside a git repository: ${cwd}`);
  return dirname(r.stdout.trim());
}

const alive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
};

// Rule (c): kill a whole process group (POSIX) or process tree (Windows).
function killGroup(pid, signal = 'SIGTERM') {
  if (!pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try { process.kill(-pid, signal); } catch { /* group gone */ }
}

// Rule (c): a setup command in its own process group, killed as a group on timeout.
function runGroup(file, args, { cwd, timeoutMs }) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [file, ...args], { cwd, env: SETUP_ENV(), detached: true, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    let timedOut = false;
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    const t = setTimeout(() => { timedOut = true; killGroup(child.pid, 'SIGKILL'); }, timeoutMs);
    child.on('error', (e) => { clearTimeout(t); done({ code: null, out, err: e.message, timedOut }); });
    child.on('close', (code) => {
      clearTimeout(t);
      killGroup(child.pid, 'SIGKILL'); // stragglers left in the group
      done({ code: timedOut ? null : code, out, err, timedOut });
    });
  });
}

const parseJson = (s) => { try { return JSON.parse(s); } catch { return null; } };

// ---------------------------------------------------------------------------------------------
// Lock (rule b)

const lockPath = (main) => join(main, '.agentic-sdlc', 'runs', 'driver.lock');

function acquireLock(main, id, steal) {
  ensureRunsDir(main);
  const p = lockPath(main);
  let stolen = null;
  for (let i = 0; i < 2; i++) {
    try {
      const fd = openSync(p, 'wx');
      writeSync(fd, JSON.stringify({ pid: process.pid, run: id, at: isoNow() }));
      fsyncSync(fd);
      closeSync(fd);
      return { ok: true, stolen };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    const held = parseJson(existsSync(p) ? readFileSync(p, 'utf8') : '') || {};
    if (alive(held.pid)) {
      return { ok: false, reason: `REFUSED: .agentic-sdlc/runs/driver.lock is held by pid ${held.pid} for run ${held.run}; one run at a time (stop it with: run-driver abort --run ${held.run})` };
    }
    if (!steal) {
      return { ok: false, reason: `REFUSED: stale lock .agentic-sdlc/runs/driver.lock (pid ${held.pid ?? '?'} for run ${held.run ?? '?'} is not running); confirm no driver runs, then add --steal-stale` };
    }
    stolen = held;
    rmSync(p, { force: true });
  }
  return { ok: false, reason: 'REFUSED: could not take .agentic-sdlc/runs/driver.lock' };
}

function releaseLock(main) {
  const p = lockPath(main);
  const held = existsSync(p) ? parseJson(readFileSync(p, 'utf8')) : null;
  if (held && held.pid === process.pid) rmSync(p, { force: true });
}

// ---------------------------------------------------------------------------------------------
// Policy layers (G8) and control-plane snapshot (G4)

function fileSig(root, rel) {
  const p = join(root, rel);
  let st;
  try { st = lstatSync(p); } catch { return null; }
  if (st.isDirectory()) return { type: 'dir', entries: readdirSync(p).sort().map((n) => [n, fileSig(root, `${rel}/${n}`)]) };
  if (st.isSymbolicLink()) return { type: 'link' };
  return { type: 'file', exec: (st.mode & 0o111) !== 0, sha: sha(readFileSync(p)) };
}

function teamPolicy(root) {
  const parts = {};
  for (const f of BLOCK_FILES) {
    const p = join(root, f);
    if (!existsSync(p)) continue;
    const md = normalize(readFileSync(p, 'utf8'));
    parts[f] = { block: blockOf(md), dod: extractFencedBlocks(md, { info: 'sdlc-dod' }).map((b) => b.content) };
  }
  parts.config = fileSig(root, '.agentic-sdlc/config.json');
  return parts;
}

export function policyLayers(root, frozen) {
  return {
    defaults: sha(JSON.stringify({ DEFAULTS, BUDGET_DEFAULTS, frozen })),
    team: sha(JSON.stringify(teamPolicy(root))),
    host: sha(JSON.stringify(HOST_FILES.map((f) => fileSig(root, f)))),
    personal: sha(JSON.stringify(PERSONAL_FILES.map((f) => fileSig(root, f)))),
  };
}

function controlPlane(worktree) {
  const common = hgit(['rev-parse', '--path-format=absolute', '--git-common-dir'], worktree).trim();
  const snap = {};
  for (const f of ['config', 'hooks']) snap[`.git/${f}`] = fileSig(common, f);
  for (const f of [...BLOCK_FILES, ...METHOD_FILES, ...HOST_FILES]) snap[f] = fileSig(worktree, f);
  return Object.fromEntries(Object.entries(snap).map(([k, v]) => [k, sha(JSON.stringify(v))]));
}

const diffKeys = (a = {}, b = {}) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).sort();

// ---------------------------------------------------------------------------------------------
// Repository facts

function changedFiles(worktree, base) {
  const tracked = hgit(['diff', '--name-only', '-z', base], worktree).split('\0').filter(Boolean);
  const untracked = hgit(['ls-files', '--others', '--exclude-standard', '-z'], worktree).split('\0').filter(Boolean);
  return [...new Set([...tracked, ...untracked])].filter((f) => !RUN_PATHS.some((p) => f.startsWith(p))).sort();
}

const protectedCI = (f) => isProtected(f) || isProtected(f.toLowerCase()) || isProtected(f.replace(/codeowners$/i, 'CODEOWNERS'));

// G5: protected paths touched since `base`, minus paths an approved plan's Files list (guard.mjs rule).
function protectedTouched(worktree, base, changed, planFiles) {
  const hits = [];
  for (const f of changed) {
    if (inPlan(f, planFiles)) continue;
    if (protectedCI(f)) { hits.push(f); continue; }
    const block = BLOCK_FILES.find((b) => b.toLowerCase() === f.toLowerCase());
    if (block) {
      const before = hgit(['show', `${base}:${f}`], worktree, { allowFail: true });
      const after = existsSync(join(worktree, f)) ? readFileSync(join(worktree, f), 'utf8') : '';
      if (blockOf(normalize(before)) !== blockOf(normalize(after))) hits.push(`${f} (AGENTIC-SDLC block)`);
    }
  }
  return hits;
}

// D9: activity signature — session output tail (control sequences stripped), worktree mtimes, HEAD.
function activity(worktree, logFile) {
  const h = createHash('sha256');
  if (existsSync(logFile)) {
    const size = statSync(logFile).size;
    const buf = readFileSync(logFile);
    h.update(buf.subarray(Math.max(0, size - 4096)).toString('utf8').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/[^\n]*\r/g, ''));
  }
  let seen = 0;
  const walk = (dir) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (seen++ > 20000 || WALK_SKIP.has(e.name)) continue;
      const p = join(dir, e.name);
      if (p.endsWith(join('.agentic-sdlc', 'evidence'))) continue;
      if (e.isDirectory()) walk(p);
      else { try { const s = statSync(p); h.update(`${p}:${s.mtimeMs}:${s.size};`); } catch { /* removed meanwhile */ } }
    }
  };
  walk(worktree);
  h.update(hgit(['rev-parse', 'HEAD'], worktree, { allowFail: true }));
  return h.digest('hex');
}

// ---------------------------------------------------------------------------------------------
// Run context

function stateDir(main, id) {
  return join(main, '.agentic-sdlc', 'runs', id);
}

function openCtx(main, id, flags) {
  const dir = stateDir(main, id);
  const qp = join(dir, 'queue.json');
  if (!existsSync(qp)) throw new InputError(`run ${id} has no driver state at ${relative(main, qp)}; start it with run-driver start`);
  const state = parseJson(readFileSync(qp, 'utf8'));
  if (!state || !Array.isArray(state.queue)) throw new InputError(`unparsable ${qp}`);
  const journal = join(dir, 'journal.jsonl');
  const j = readJournal(journal);
  PASS_ENV = state.passEnv || [];
  const ctx = { main, id, dir, state, journal, records: j.records, json: !!flags.json, child: null };
  if (j.torn) {
    truncateSync(journal, j.keep);
    log(ctx, { type: 'torn-tail-dropped' });
  }
  return ctx;
}

function log(ctx, rec) {
  const r = { at: isoNow(), ...rec };
  appendSync(ctx.journal, JSON.stringify(r) + '\n');
  ctx.records.push(r);
  return r;
}

const saveState = (ctx) => atomicWrite(join(ctx.dir, 'queue.json'), JSON.stringify(ctx.state, null, 2) + '\n');

const rl = (ctx, args) => runGroup(LEDGER, [...args, '--run', ctx.id, '--json'], { cwd: ctx.state.worktree, timeoutMs: ctx.state.setupMin * 60_000 });

const attemptsOf = (ctx, task) => ctx.records.filter((r) => r.type === 'exited' && r.task === task && !r.envFault).length;

function planTasks(ctx) {
  return readPlanTasks(normalize(readFileSync(join(ctx.state.worktree, ctx.state.plan), 'utf8'))).tasks;
}

async function ledgerState(ctx) {
  const r = await rl(ctx, ['status']);
  const status = parseJson(r.out);
  if (r.code === EXIT.INPUT || !status) return { corrupt: `${(r.err || r.out).trim()}` };
  const events = loadLedger(join(ctx.state.worktree, '.agentic-sdlc', 'runs', ctx.id, 'ledger.jsonl'));
  return { status, events };
}

async function rlHalt(ctx, reason, detail) {
  const r = await rl(ctx, ['halt', '--reason', reason, '--detail', detail]);
  log(ctx, { type: 'halt', reason, detail, code: r.code });
}

// ---------------------------------------------------------------------------------------------
// Stop protocol (D12): report.md + report.json, journal record, lock released, distinct exit code.

async function stop(ctx, name, code, detail = '') {
  let st = null;
  try {
    const r = await rl(ctx, ['status']);
    if (r.code !== EXIT.INPUT) st = parseJson(r.out);
  } catch { /* corrupt or missing ledger */ }
  const halt = st?.halt || null;
  let result = 'OPEN';
  if (st?.result) result = st.result;
  else if (name === 'ledger-corrupt' || name === 'policy-changed' || name === 'env-fault') result = 'NEEDS_HUMAN';
  else if (halt) result = halt.reason === 'budget' ? 'BLOCKED' : 'NEEDS_HUMAN';
  else if (name === 'blocked') result = 'BLOCKED';
  const wt = ctx.state.worktree;
  const next = {
    done: 'review the branch, push it and open the PR (attended steps)',
    'queue-done': `the narrowed queue is done; the run stays open: run-driver resume --run ${ctx.id} --tasks <ids>, or finish with run-ledger`,
    halted: `a human reviews the halt, then: (cd "${wt}" && node ${posix(relative(wt, LEDGER))} resume --run ${ctx.id} --ack "<name>: <decision>") and run-driver resume --run ${ctx.id}`,
    'ledger-corrupt': 'repair or restore the run ledger from git history (never by hand-editing events), then run-driver resume',
    'policy-changed': `review the policy change; accept it with run-driver resume --run ${ctx.id} --accept-policy`,
    'env-fault': `fix the environment (launcher, tools, preflight), then run-driver resume --run ${ctx.id}`,
    aborted: `run-driver resume --run ${ctx.id} continues; run-ledger finish --confirm-blocked closes the run`,
    bound: `run-driver resume --run ${ctx.id} continues with a new session budget`,
  }[name] || `see the journal; run-driver resume --run ${ctx.id}`;
  const tasks = ctx.state.queue.map((id) => {
    const verdict = ctx.records.filter((r) => r.type === 'verdict' && r.task === id).at(-1) || null;
    return { id, state: st?.tasks?.find((t) => t.id === id)?.state ?? 'unknown', attempts: attemptsOf(ctx, id), verdict: verdict ? { ok: verdict.ok, rule: verdict.rule, detail: verdict.detail } : null };
  });
  const rep = {
    v: 1, run: ctx.id, stop: name, exitCode: code, result, detail, halt, next, at: isoNow(),
    plan: ctx.state.plan, worktree: wt, adapter: ctx.state.adapter, queue: ctx.state.queue, original: ctx.state.original, tasks,
    sessions: ctx.records.filter((r) => r.type === 'launched').length, policy: ctx.state.policy,
  };
  atomicWrite(join(ctx.dir, 'report.json'), JSON.stringify(rep, null, 2) + '\n');
  const md = [
    `# Run ${ctx.id} — driver report`,
    '',
    `Result: ${result} · stop: ${name} · exit ${code}`,
    `Plan: \`${ctx.state.plan}\` · worktree \`${wt}\` · adapter ${ctx.state.adapter} · sessions ${rep.sessions}`,
    detail ? `Detail: ${detail}` : null,
    halt ? `Halt: ${halt.reason} — ${halt.detail}` : null,
    '',
    '| Task | Ledger state | Attempts | Last verdict |',
    '|---|---|---|---|',
    ...tasks.map((t) => `| ${t.id} | ${t.state} | ${t.attempts} | ${t.verdict ? `${t.verdict.ok ? 'verified' : `refused: ${t.verdict.rule}`}${t.verdict.detail ? ` — ${String(t.verdict.detail).replace(/\|/g, '\\|')}` : ''}` : '—'} |`),
    '',
    `Next: ${next}`,
    '',
    'The driver never pushes and never acknowledges a halt. Journal: `journal.jsonl` next to this report.',
  ].filter((l) => l !== null).join('\n') + '\n';
  atomicWrite(join(ctx.dir, 'report.md'), md);
  log(ctx, { type: 'stop', stop: name, code, detail });
  releaseLock(ctx.main);
  const lines = [`run-driver ${ctx.id}: ${name} · result ${result}${detail ? ` · ${detail}` : ''}`, ...(halt ? [`HALTED (${halt.reason}): ${halt.detail}`] : []), `next: ${next}`, `report ${join(ctx.dir, 'report.md')}`];
  return report({ ok: code === EXIT.PASS, code, json: ctx.json, result: { ...rep, message: lines.join('\n') }, lines });
}

// ---------------------------------------------------------------------------------------------
// One session

function brief(ctx, task) {
  const s = posix(relative(ctx.state.worktree, SCRIPTS)) || '.';
  return [
    `Agentic SDLC unattended session · run ${ctx.id} · task ${task} · plan ${ctx.state.plan}`,
    'Do exactly this one task, then exit. The driver already ran run-ledger resume and preflight.',
    `1. node ${s}/run-ledger.mjs check --run ${ctx.id}`,
    `2. node ${s}/run-ledger.mjs task --run ${ctx.id} --task ${task} --state started`,
    `3. Test first: record red (run-ledger red), then rounds (run-ledger round); bounds per references/loops.md.`,
    `4. Full DoD: node ${s}/dod-gate.mjs run; commit with the trailer "Refs: ${task} AC-n".`,
    `5. node ${s}/run-ledger.mjs task --run ${ctx.id} --task ${task} --state done, then check again; exit.`,
    `Any halt condition (references/autonomous.md §3) → run-ledger halt --run ${ctx.id} --reason <reason> --detail <text>, then exit.`,
    'Never push, merge, tag, deploy, read secrets or edit protected paths. "Done" is judged from the ledger, git and the DoD gate, never from this session\'s words.',
  ].join('\n') + '\n';
}

function session(ctx, intent) {
  const n = ctx.records.filter((r) => r.type === 'launched').length + 1;
  const sdir = join(ctx.dir, 'sessions');
  mkdirSync(sdir, { recursive: true });
  const logFile = join(sdir, `${n}-${intent.task}.log`);
  const briefFile = join(sdir, `${n}-${intent.task}.brief.md`);
  const text = brief(ctx, intent.task);
  atomicWrite(briefFile, text);
  const usage = usageFiles(ctx, n, intent.task);
  const env = sessionEnv(process.env, ctx.state.passEnv, ctx.state.adapter, {
    SDLC_RUN: ctx.id, SDLC_TASK: intent.task, SDLC_BRIEF_FILE: briefFile, SDLC_SCRIPTS: SCRIPTS, SDLC_MAIN: ctx.main,
    SDLC_DRIVER: '1', AGENTIC_SDLC_HOST: ctx.state.adapter, SDLC_TRANSCRIPT_FILE: usage.transcript, SDLC_USAGE_FILE: usage.json,
  });
  const fd = openSync(logFile, 'a');
  const opts = { cwd: ctx.state.worktree, env, detached: true, stdio: ['pipe', fd, fd], windowsHide: true };
  let child;
  try {
    child = ctx.state.adapter === 'custom'
      ? spawn(ctx.state.launcher, { ...opts, shell: true })
      : spawn(CLAUDE_TEMPLATE[0], CLAUDE_TEMPLATE.slice(1), opts);
  } catch (e) {
    closeSync(fd);
    return Promise.resolve({ code: null, spawnError: e.message });
  }
  closeSync(fd);
  ctx.child = child;
  const stallMs = ctx.state.stallMin * 60_000;
  const capMs = ctx.state.sessionMin * 60_000;
  return new Promise((done) => {
    let spawnError = null;
    let stalled = false;
    let timedOut = false;
    let launchedLogged = false;
    const t0 = Date.now();
    let last = activity(ctx.state.worktree, logFile);
    let changedAt = t0;
    const finishKill = () => {
      killGroup(child.pid, 'SIGTERM');
      setTimeout(() => killGroup(child.pid, 'SIGKILL'), DEFAULTS.graceMs).unref();
    };
    const timer = setInterval(() => {
      const sig = activity(ctx.state.worktree, logFile);
      const now = Date.now();
      if (sig !== last) { last = sig; changedAt = now; }
      if (!stalled && !timedOut && now - changedAt > stallMs) { stalled = true; finishKill(); }
      if (!stalled && !timedOut && now - t0 > capMs) { timedOut = true; finishKill(); }
    }, Math.min(5000, Math.max(100, stallMs / 5)));
    child.on('spawn', () => {
      launchedLogged = true;
      log(ctx, { type: 'launched', n, task: intent.task, attempt: intent.attempt, pid: child.pid, log: posix(relative(ctx.main, logFile)) });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(text);
    child.on('error', (e) => { spawnError = e.message; });
    child.on('close', (code, signal) => {
      clearInterval(timer);
      killGroup(child.pid, 'SIGKILL'); // rule (c): nothing of the session outlives it
      ctx.child = null;
      done({ n: launchedLogged ? n : null, code, signal, stalled, timedOut, spawnError: launchedLogged ? spawnError : spawnError || 'launcher did not start' });
    });
  });
}

// Token telemetry (Task 4.6): the driver picks the paths (run dir in the main checkout, outside the worktree,
// never read from session output). The launcher copies the host transcript to SDLC_TRANSCRIPT_FILE or writes
// {input, output, cacheRead, cacheWrite} to SDLC_USAGE_FILE. Neither, or unparsable → the session is recorded
// as unavailable; telemetry never stops the run.
function usageFiles(ctx, n, task) {
  const base = join(ctx.dir, 'sessions', `${n}-${task}.usage`);
  return { transcript: `${base}.jsonl`, json: `${base}.json` };
}

async function ingestUsage(ctx, n, task) {
  if (n == null) return; // the launcher never started: no session, no usage gap
  const f = usageFiles(ctx, n, task);
  const from = existsSync(f.transcript) ? f.transcript : existsSync(f.json) ? f.json : null;
  const session = ['--task', task, '--session', `driver-${n}`];
  let r = from ? await rl(ctx, ['usage', ...session, '--from', from]) : null;
  if (!r || r.code !== EXIT.PASS) {
    const why = r ? `usage file unreadable (run-ledger usage exit ${r.code ?? 'timeout'})` : 'launcher wrote no usage file';
    r = await rl(ctx, ['usage', ...session, '--missing', why]);
  }
  const e = parseJson(r.out)?.event;
  log(ctx, { type: 'usage', n, task, code: r.code, coverage: e?.coverage ?? null });
}

// D2 ordered outcome contract for a task the ledger shows done. First failing rule decides.
async function outcome(ctx, intent, changed) {
  const r = await runGroup(DODGATE, ['run', '--json'], { cwd: ctx.state.worktree, timeoutMs: ctx.state.setupMin * 60_000 });
  if (r.code !== 0) return { ok: false, rule: 'dod', detail: `DoD gate exit ${r.code ?? 'timeout'}` };
  const dirty = hgit(['status', '--porcelain', '-z', '--untracked-files=all'], ctx.state.worktree).split('\0').filter(Boolean)
    .map((rec) => rec.slice(3)).filter((p) => p && !RUN_PATHS.some((x) => p.startsWith(x)));
  if (dirty.length) return { ok: false, rule: 'clean', detail: `uncommitted: ${dirty.slice(0, 5).join(', ')}` };
  const task = planTasks(ctx).find((t) => t.id === intent.task);
  const specDir = dirname(ctx.state.plan);
  const relevant = task?.files ? changed.filter((f) => inPlan(f, task.files)) : changed.filter((f) => !f.startsWith('.agentic-sdlc/') && !f.startsWith(`${specDir}/`));
  if (!relevant.length) return { ok: false, rule: 'diff', detail: `no change to ${task?.files ? `the task's Files (${task.files.join(', ')})` : 'project files'} since launch at ${intent.head.slice(0, 12)} (rule d)` };
  const anc = spawnSync('git', ['merge-base', '--is-ancestor', intent.head, 'HEAD'], { cwd: ctx.state.worktree, env: SETUP_ENV() });
  if (anc.status !== 0) return { ok: false, rule: 'ancestor', detail: `launch commit ${intent.head.slice(0, 12)} is not an ancestor of HEAD` };
  return { ok: true, rule: null, detail: `${relevant.length} task file(s) changed; DoD green` };
}

// After a session (or an orphaned launch found on resume): returns a stop result, or null to continue.
async function settle(ctx, intent, s) {
  if (s.spawnError || s.code === 126 || s.code === 127) {
    log(ctx, { type: 'verdict', task: intent.task, ok: false, rule: 'env_fault', detail: s.spawnError || `launcher exit ${s.code}` });
    return stop(ctx, 'env-fault', EXIT.BOUND, `D3 environment fault: ${s.spawnError || `launcher exit ${s.code}`} (no attempt used)`);
  }
  const wt = ctx.state.worktree;
  const changed = changedFiles(wt, intent.head);
  const planFiles = planTasks(ctx).flatMap((t) => t.files || []);
  const prot = protectedTouched(wt, intent.head, changed, planFiles);
  const queueNow = sha(readFileSync(join(ctx.dir, 'queue.json')));
  if (queueNow !== ctx.queueSha) prot.push(`${posix(relative(ctx.main, join(ctx.dir, 'queue.json')))} (driver state, P1)`);
  const ledger = await ledgerState(ctx);
  if (ledger.corrupt) return stop(ctx, 'ledger-corrupt', EXIT.INPUT, ledger.corrupt);
  const already = ledger.status.state === 'halted';
  if (prot.length) {
    const detail = `run-driver G5: protected path touched by ${intent.task}: ${prot.join(', ')}`;
    log(ctx, { type: 'verdict', task: intent.task, ok: false, rule: 'protected', detail });
    if (!already) await rlHalt(ctx, 'authority', detail);
    return stop(ctx, 'halted', EXIT.BOUND, detail);
  }
  const cp = diffKeys(ctx.state.snapshot, controlPlane(wt));
  if (cp.length) {
    const detail = `run-driver G4: control plane changed during ${intent.task}: ${cp.join(', ')}; a human re-baselines (resume --accept-policy)`;
    log(ctx, { type: 'verdict', task: intent.task, ok: false, rule: 'control-plane', detail });
    if (!already) await rlHalt(ctx, 'authority', detail);
    return stop(ctx, 'halted', EXIT.BOUND, detail);
  }
  if (already) {
    log(ctx, { type: 'verdict', task: intent.task, ok: false, rule: 'halted', detail: ledger.status.halt?.reason });
    return stop(ctx, 'halted', EXIT.BOUND);
  }
  const doneEvent = ledger.events.find((e) => e.type === 'task' && e.task === intent.task && e.state === 'done' && e.seq > intent.ledgerSeq);
  if (doneEvent) {
    const v = await outcome(ctx, intent, changed);
    log(ctx, { type: 'verdict', task: intent.task, ...v });
    if (!v.ok) {
      const detail = `run-driver D2: ${intent.task} done claim refused — ${v.rule}: ${v.detail}`;
      await rlHalt(ctx, 'authority', detail);
      return stop(ctx, 'halted', EXIT.BOUND, detail);
    }
    return null;
  }
  const rule = s.stalled ? 'stall' : s.timedOut ? 'timeout' : s.lost ? 'lost' : 'not-done';
  log(ctx, { type: 'verdict', task: intent.task, ok: false, rule, detail: `session exit ${s.code ?? s.signal ?? 'none'} without a done record` });
  return null;
}

// ---------------------------------------------------------------------------------------------
// The loop

async function loop(ctx, maxSessions) {
  ctx.queueSha = sha(readFileSync(join(ctx.dir, 'queue.json')));
  const onSignal = (sig) => {
    if (ctx.child) killGroup(ctx.child.pid, 'SIGKILL');
    log(ctx, { type: 'interrupted', signal: sig });
    releaseLock(ctx.main);
    process.exit(EXIT.BOUND);
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  let started = 0;
  for (;;) {
    const abortFile = join(ctx.dir, 'abort');
    if (existsSync(abortFile)) {
      rmSync(abortFile, { force: true });
      log(ctx, { type: 'abort' });
      return stop(ctx, 'aborted', EXIT.BOUND, 'abort file found between sessions');
    }
    // D5: a launch with no exit record (driver died during a session): kill its group, then judge it.
    const lastLaunch = ctx.records.filter((r) => r.type === 'launched').at(-1);
    if (lastLaunch && !ctx.records.some((r) => r.type === 'exited' && r.n === lastLaunch.n)) {
      if (alive(lastLaunch.pid)) killGroup(lastLaunch.pid, 'SIGKILL');
      const intent = ctx.records.filter((r) => r.type === 'intent' && r.task === lastLaunch.task).at(-1);
      log(ctx, { type: 'exited', n: lastLaunch.n, task: lastLaunch.task, code: null, lost: true });
      await ingestUsage(ctx, lastLaunch.n, lastLaunch.task);
      const v = await settle(ctx, intent, { code: null, lost: true });
      if (v !== null) return v;
      continue;
    }
    const ledger = await ledgerState(ctx);
    if (ledger.corrupt) return stop(ctx, 'ledger-corrupt', EXIT.INPUT, ledger.corrupt);
    const { status, events } = ledger;
    if (status.state === 'finished') return stop(ctx, status.result === 'DONE' ? 'done' : 'blocked', status.result === 'DONE' ? EXIT.PASS : EXIT.FAIL, `run finished ${status.result}`);
    if (status.state === 'halted') return stop(ctx, 'halted', EXIT.BOUND);
    if (status.budget.over.length) {
      await rlHalt(ctx, 'budget', status.budget.over.join('; '));
      return stop(ctx, 'halted', EXIT.BOUND);
    }
    const stateOf = (id) => status.tasks.find((t) => t.id === id) || { state: 'pending' };
    const blockers = new Map(events[0].tasks.map((t) => [t.id, t.blockedBy || []]));
    const next = ctx.state.queue.find((id) => !CLOSED.has(stateOf(id).state) && !stateOf(id).escalation
      && (blockers.get(id) || []).every((b) => stateOf(b).state === 'done'));
    if (!next) {
      if (ctx.state.queue.every((id) => CLOSED.has(stateOf(id).state))) {
        if (events[0].tasks.every((t) => stateOf(t.id).state === 'done')) {
          const f = await rl(ctx, ['finish']);
          log(ctx, { type: 'finish', code: f.code });
          return f.code === EXIT.PASS ? stop(ctx, 'done', EXIT.PASS) : stop(ctx, 'blocked', EXIT.FAIL, `run-ledger finish exit ${f.code}: ${(parseJson(f.out)?.reason || f.out || f.err).toString().trim().split('\n')[0]}`);
        }
        return stop(ctx, 'queue-done', EXIT.PASS, 'every queued task is closed; tasks outside the queue stay open');
      }
      return stop(ctx, 'blocked', EXIT.FAIL, `no runnable task in the queue (${ctx.state.queue.map((id) => `${id}=${stateOf(id).state}`).join(', ')})`);
    }
    const used = attemptsOf(ctx, next);
    if (used >= ctx.state.maxAttempts) {
      const last = ctx.records.filter((r) => r.type === 'verdict' && r.task === next).at(-1);
      await rlHalt(ctx, 'budget', `run-driver: ${next} used ${used} of ${ctx.state.maxAttempts} attempt(s) without a verified done (last: ${last?.rule ?? 'unknown'})`);
      return stop(ctx, 'halted', EXIT.BOUND);
    }
    if (started >= maxSessions) return stop(ctx, 'bound', EXIT.BOUND, `--max-sessions ${maxSessions} reached`);
    const cp = diffKeys(ctx.state.snapshot, controlPlane(ctx.state.worktree));
    if (cp.length) {
      const detail = `run-driver G4: control plane changed between sessions: ${cp.join(', ')}; a human re-baselines (resume --accept-policy)`;
      await rlHalt(ctx, 'authority', detail);
      return stop(ctx, 'halted', EXIT.BOUND, detail);
    }
    // Setup in its own process group (rule c): a new session = run-ledger resume, then preflight.
    const rs = await rl(ctx, ['resume']);
    if (rs.code === EXIT.INPUT) return stop(ctx, 'ledger-corrupt', EXIT.INPUT, (rs.err || rs.out).trim());
    if (rs.code !== EXIT.PASS) return stop(ctx, rs.code === EXIT.BOUND ? 'halted' : 'env-fault', EXIT.BOUND, `run-ledger resume exit ${rs.code ?? 'timeout'}`);
    const pf = await runGroup(PREFLIGHT, ['--run', ctx.id, '--mode', 'unattended', '--timeout', String(ctx.state.setupMin), '--json'], { cwd: ctx.state.worktree, timeoutMs: ctx.state.setupMin * 60_000 + 60_000 });
    if (pf.code !== EXIT.PASS) {
      const failed = (parseJson(pf.out)?.checks || []).filter((c) => c.status === 'FAIL');
      if (failed.some((c) => c.id === 'baseline-dod')) {
        await rlHalt(ctx, 'red-baseline', failed.map((c) => c.detail).join('; '));
        return stop(ctx, 'halted', EXIT.BOUND);
      }
      return stop(ctx, 'env-fault', EXIT.BOUND, `D3 preflight exit ${pf.code ?? 'timeout'}: ${failed.map((c) => `${c.id}: ${c.detail}`).join('; ') || pf.err.trim()}`);
    }
    const ledgerSeq = loadLedger(join(ctx.state.worktree, '.agentic-sdlc', 'runs', ctx.id, 'ledger.jsonl')).length;
    const head = hgit(['rev-parse', 'HEAD'], ctx.state.worktree).trim();
    const intent = log(ctx, { type: 'intent', task: next, attempt: used + 1, head, ledgerSeq });
    if (process.env.SDLC_DRIVER_CRASH_AT === 'after-intent') process.exit(CRASH_EXIT); // test seam (D5)
    const s = await session(ctx, intent);
    started++;
    log(ctx, {
      type: 'exited', n: s.n ?? null, task: next,
      code: s.code ?? null, signal: s.signal ?? null, stalled: !!s.stalled, timedOut: !!s.timedOut,
      envFault: !!(s.spawnError || s.code === 126 || s.code === 127),
    });
    // An environment fault (D3) ran no agent: no session, so no usage gap that would block max_tokens.
    if (!(s.spawnError || s.code === 126 || s.code === 127)) await ingestUsage(ctx, s.n, next);
    const v = await settle(ctx, intent, s);
    if (v !== null) return v;
  }
}

// ---------------------------------------------------------------------------------------------
// Commands

function preflightRows(root, adapter) {
  const rows = [];
  const pu = hgit(['config', '--get-regexp', '^remote\\..*\\.pushurl$'], root, { allowFail: true }).trim();
  rows.push(pu
    ? { id: 'pushurl', status: 'fail', detail: `explicit pushurl bypasses the push block (G2): ${pu.split('\n')[0]}`, fix: 'git config --unset remote.<name>.pushurl' }
    : { id: 'pushurl', status: 'ok', detail: 'no explicit pushurl' });
  let cmds = 0;
  try { cmds = gateCommands(root).commands.length; } catch { cmds = 0; }
  rows.push(cmds
    ? { id: 'verify-commands', status: 'ok', detail: `${cmds} DoD command(s)` }
    : { id: 'verify-commands', status: 'fail', detail: 'no runnable sdlc-dod command (P7: an empty gate would let the claim decide)', fix: 'add test and lint commands to the sdlc-dod block (project-context)' });
  if (adapter === 'claude-code') {
    const s = join(root, '.claude', 'settings.json');
    // Sessions run in a worktree built from HEAD: the hook counts only when it is committed there.
    const tracked = spawnSync('git', ['ls-files', '--error-unmatch', '.claude/settings.json'], { cwd: root, env: SETUP_ENV(), stdio: 'ignore' }).status === 0;
    const ok = tracked && existsSync(s) && /guard\.mjs"?\s+pre-tool/.test(readFileSync(s, 'utf8'));
    rows.push(ok
      ? { id: 'guard', status: 'ok', detail: '.claude/settings.json runs guard.mjs pre-tool' }
      : { id: 'guard', status: 'fail', detail: 'guard hook not committed in .claude/settings.json for the default launcher (release gate: no driver without the guard)', fix: 'copy templates/host-config/claude-code/settings.json to .claude/settings.json and guard.mjs to .agentic-sdlc/bin/' });
  } else {
    rows.push({ id: 'guard', status: 'warn', detail: 'custom launcher: the driver cannot verify a guard; the G1 environment and G2 push block still apply' });
  }
  return rows;
}

const rowLines = (rows) => rows.map((r) => `  ${r.status.toUpperCase().padEnd(4)} ${r.id.padEnd(15)} ${r.detail}${r.fix ? ` → fix: ${r.fix}` : ''}`);

async function cmdStart(flags, out) {
  const cwd = process.cwd();
  const main = mainRoot(cwd);
  const planArg = need(flags, 'plan');
  const planAbs = resolve(cwd, planArg);
  if (!existsSync(planAbs)) throw new InputError(`plan not found: ${planArg}`);
  const planRel = posix(relative(main, planAbs));
  const id = flags.run === undefined ? `drv-${isoNow().replace(/[^0-9]/g, '').slice(0, 14)}` : String(flags.run);
  if (!RUN_ID.test(id)) throw new InputError(`bad run id "${id}" (lowercase letters, digits, hyphens; ≤ 41 chars)`);
  const planIds = readPlanTasks(normalize(readFileSync(planAbs, 'utf8'))).tasks.map((t) => t.id);
  const wanted = list(flags.tasks);
  const unknown = wanted.filter((t) => !planIds.includes(t));
  if (unknown.length) throw new InputError(`--tasks names tasks not in the plan: ${unknown.join(', ')}`);
  const queue = wanted.length ? planIds.filter((t) => wanted.includes(t)) : planIds;
  const adapter = flags.launcher === undefined ? 'claude-code' : 'custom';
  if (adapter === 'custom' && (flags.launcher === true || !String(flags.launcher).trim())) throw new InputError('--launcher needs a command');
  const settings = {
    adapter, launcher: adapter === 'custom' ? String(flags.launcher) : null, passEnv: list(flags['pass-env']),
    maxAttempts: num(flags, 'max-attempts', DEFAULTS.maxAttempts), stallMin: num(flags, 'stall-min', DEFAULTS.stallMin),
    sessionMin: num(flags, 'session-min', DEFAULTS.sessionMin), setupMin: num(flags, 'setup-min', DEFAULTS.setupMin),
  };
  const maxSessions = num(flags, 'max-sessions', Infinity);
  PASS_ENV = settings.passEnv;
  const dir = stateDir(main, id);
  if (existsSync(join(dir, 'queue.json'))) return out({ ok: false, code: EXIT.FAIL, lines: [`REFUSED: run ${id} exists; use run-driver resume --run ${id}`] });
  const lock = acquireLock(main, id, !!flags['steal-stale']);
  if (!lock.ok) return out({ ok: false, code: EXIT.FAIL, result: { stop: 'locked' }, lines: [lock.reason] });
  let handedOver = false;
  try {
    const rows = preflightRows(main, adapter);
    if (rows.some((r) => r.status === 'fail')) {
      return out({ ok: false, code: EXIT.FAIL, result: { stop: 'preflight', checks: rows }, lines: ['REFUSED: driver preflight failed (G7); run not started', ...rowLines(rows)] });
    }
    const budget = ['max-tasks', 'max-rounds', 'max-hours', 'max-turns', 'max-tokens'].flatMap((k) => (flags[k] === undefined ? [] : [`--${k}`, String(flags[k])]));
    const s = await runGroup(LEDGER, ['start', '--run', id, '--plan', planAbs, '--mode', 'unattended', '--json', ...budget], { cwd: main, timeoutMs: settings.setupMin * 60_000 });
    const started = parseJson(s.out);
    if (s.code !== EXIT.PASS || !started?.worktree) {
      return out({ ok: false, code: s.code ?? EXIT.FAIL, result: { stop: 'refused', ledger: started }, lines: ['REFUSED: run-ledger start failed', ...String(s.out || s.err).trim().split('\n').slice(0, 8)] });
    }
    mkdirSync(dir, { recursive: true });
    const worktree = started.worktree;
    const state = {
      v: 1, run: id, plan: planRel, worktree, created: isoNow(), queue, original: queue, ...settings,
      policy: policyLayers(worktree, settings), snapshot: controlPlane(worktree), history: [],
    };
    atomicWrite(join(dir, 'queue.json'), JSON.stringify(state, null, 2) + '\n');
    const ctx = { main, id, dir, state, journal: join(dir, 'journal.jsonl'), records: [], json: !!flags.json, child: null };
    log(ctx, { type: 'start', queue, adapter, stolenLock: lock.stolen || null, checks: rows });
    handedOver = true;
    return await loop(ctx, maxSessions);
  } finally {
    if (!handedOver) releaseLock(main);
  }
}

async function cmdResume(flags, out) {
  const main = mainRoot(process.cwd());
  const id = need(flags, 'run');
  if (!RUN_ID.test(id)) throw new InputError(`bad run id "${id}"`);
  if (!existsSync(join(stateDir(main, id), 'queue.json'))) throw new InputError(`run ${id} has no driver state; start it with run-driver start`);
  const lock = acquireLock(main, id, !!flags['steal-stale']);
  if (!lock.ok) return out({ ok: false, code: EXIT.FAIL, result: { stop: 'locked' }, lines: [lock.reason] });
  try {
    const ctx = openCtx(main, id, flags);
    log(ctx, { type: 'resume', stolenLock: lock.stolen || null, tasks: list(flags.tasks) });
    const abortFile = join(ctx.dir, 'abort');
    if (existsSync(abortFile)) { rmSync(abortFile, { force: true }); log(ctx, { type: 'abort-cleared' }); }
    const wanted = list(flags.tasks);
    if (wanted.length) {
      const extra = wanted.filter((t) => !ctx.state.queue.includes(t));
      if (extra.length) {
        log(ctx, { type: 'refused', why: 'queue-grow', extra });
        releaseLock(main);
        return out({ ok: false, code: EXIT.FAIL, result: { stop: 'queue-grow', queue: ctx.state.queue, extra }, lines: [`REFUSED: the queue was frozen at start and may only narrow (rule a); not in the queue: ${extra.join(', ')} · queue: ${ctx.state.queue.join(', ')}`] });
      }
      ctx.state.queue = ctx.state.queue.filter((t) => wanted.includes(t));
      ctx.state.history.push({ at: isoNow(), narrowed: ctx.state.queue });
      saveState(ctx);
      log(ctx, { type: 'narrow', queue: ctx.state.queue });
    }
    const wt = ctx.state.worktree;
    if (!existsSync(wt)) throw new InputError(`worktree ${wt} of run ${id} is missing`);
    const settings = { adapter: ctx.state.adapter, launcher: ctx.state.launcher, passEnv: ctx.state.passEnv, maxAttempts: ctx.state.maxAttempts, stallMin: ctx.state.stallMin, sessionMin: ctx.state.sessionMin, setupMin: ctx.state.setupMin };
    const layers = policyLayers(wt, settings);
    const changed = [...diffKeys(ctx.state.policy, layers), ...diffKeys(ctx.state.snapshot, controlPlane(wt)).map((k) => `control plane ${k}`)];
    if (changed.length) {
      if (!flags['accept-policy']) {
        return await stop(ctx, 'policy-changed', EXIT.FAIL, `G8: policy layer(s) changed since run start: ${changed.join(', ')}; review them, then resume with --accept-policy`);
      }
      ctx.state.policy = layers;
      ctx.state.snapshot = controlPlane(wt);
      ctx.state.history.push({ at: isoNow(), rebaseline: changed });
      saveState(ctx);
      log(ctx, { type: 'rebaseline', changed });
    }
    const rows = preflightRows(wt, ctx.state.adapter);
    if (rows.some((r) => r.status === 'fail')) return await stop(ctx, 'env-fault', EXIT.BOUND, `G7 preflight: ${rows.filter((r) => r.status === 'fail').map((r) => `${r.id}: ${r.detail} → ${r.fix}`).join('; ')}`);
    return await loop(ctx, num(flags, 'max-sessions', Infinity));
  } finally {
    releaseLock(main);
  }
}

function cmdAbort(flags, out) {
  const main = mainRoot(process.cwd());
  const id = need(flags, 'run');
  const dir = stateDir(main, id);
  if (!existsSync(join(dir, 'queue.json'))) throw new InputError(`run ${id} has no driver state`);
  atomicWrite(join(dir, 'abort'), JSON.stringify({ at: isoNow(), pid: process.pid }) + '\n');
  const held = existsSync(lockPath(main)) ? parseJson(readFileSync(lockPath(main), 'utf8')) : null;
  const running = !!(held && held.run === id && alive(held.pid));
  return out({ ok: true, result: { run: id, running }, lines: [running ? `abort recorded; driver pid ${held.pid} stops before its next session` : `abort recorded; no driver is running run ${id} (a later resume clears it)`] });
}

async function cmdStatus(flags, out) {
  const main = mainRoot(process.cwd());
  const id = need(flags, 'run');
  const dir = stateDir(main, id);
  if (!existsSync(join(dir, 'queue.json'))) throw new InputError(`run ${id} has no driver state`);
  const state = parseJson(readFileSync(join(dir, 'queue.json'), 'utf8'));
  const { records } = readJournal(join(dir, 'journal.jsonl'));
  const held = existsSync(lockPath(main)) ? parseJson(readFileSync(lockPath(main), 'utf8')) : null;
  const tasks = state.queue.map((t) => ({ id: t, attempts: records.filter((r) => r.type === 'exited' && r.task === t && !r.envFault).length, verdict: records.filter((r) => r.type === 'verdict' && r.task === t).at(-1) || null }));
  const last = records.at(-1) || null;
  const lock = held ? { ...held, alive: alive(held.pid) } : null;
  return out({
    ok: true, result: { run: id, queue: state.queue, original: state.original, worktree: state.worktree, tasks, last, lock },
    lines: [
      `run-driver ${id} · queue ${state.queue.join(', ')}${state.queue.length !== state.original.length ? ` (narrowed from ${state.original.join(', ')})` : ''} · worktree ${state.worktree}`,
      ...tasks.map((t) => `  ${t.id.padEnd(4)} attempts ${t.attempts}${t.verdict ? ` · ${t.verdict.ok ? 'verified' : `refused: ${t.verdict.rule}`}` : ''}`),
      `last journal record: ${last ? `${last.type} ${last.task || last.stop || ''}`.trim() : 'none'} · lock: ${lock ? `${lock.run} pid ${lock.pid}${lock.alive ? '' : ' (stale)'}` : 'free'}`,
    ],
  });
}

export async function main(argv = process.argv.slice(2), stdout = process.stdout) {
  const { flags, positional } = parseArgs(argv, { booleans: ['json', 'help', 'steal-stale', 'accept-policy'] });
  const cmd = positional[0];
  if (flags.help || !cmd) {
    stdout.write(HELP + '\n');
    return flags.help ? EXIT.PASS : EXIT.INPUT;
  }
  // --json keeps the human lines as `message`, so a refusal reason is never lost.
  const out = (r) => report({ ...r, json: !!flags.json, result: { ...(r.result || {}), message: (r.lines || []).join('\n') } }, stdout);
  const commands = { start: cmdStart, resume: cmdResume, abort: cmdAbort, status: cmdStatus };
  if (!commands[cmd]) throw new InputError(`unknown command ${cmd} (start | resume | abort | status)`);
  return commands[cmd](flags, out);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) run(() => main());
