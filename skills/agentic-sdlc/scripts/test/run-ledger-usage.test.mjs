// Token telemetry (Task 4.6): run-ledger usage reads a host usage file per task; absence is not zero.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, readFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLedger, parseUsage, renderUsage } from '../run-ledger.mjs';
import { makeRepo, commit, sh, cleanup } from './helpers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const LEDGER = join(HERE, '..', 'run-ledger.mjs');
const PREFLIGHT = join(HERE, '..', 'preflight.mjs');
const FIX = join(HERE, 'fixtures', 'run-ledger');
const U = join(FIX, 'usage');
const PLAN = 'specs/001-demo/plan.md';
const ENV = { ...process.env, PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH}` };

after(() => cleanup());

function exec(script, cwd, args) {
  const r = spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8', env: ENV });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

function runFixture(startArgs = []) {
  const dir = makeRepo('usage');
  cpSync(join(FIX, 'project'), dir, { recursive: true });
  commit(dir, 'fixture project');
  sh(dir, 'checkout', '-q', '-b', 'feat/001-demo');
  const rl = (...args) => exec(LEDGER, dir, args);
  assert.equal(rl('start', '--run', 'r1', '--plan', PLAN, ...startArgs).code, 0);
  assert.equal(exec(PREFLIGHT, dir, ['--run', 'r1']).code, 0);
  const events = () => loadLedger(join(dir, '.agentic-sdlc/runs/r1/ledger.jsonl'));
  const status = () => JSON.parse(rl('status', '--run', 'r1', '--json').out);
  return { dir, rl, events, status };
}

const usage = (rl, task, file, ...extra) => rl('usage', '--run', 'r1', '--task', task, '--from', join(U, file), ...extra);

test('a Claude Code transcript is summed once per message id, from the documented usage fields', () => {
  const u = parseUsage(readFileSync(join(U, 'session-a.jsonl'), 'utf8'), 'claude-code-jsonl');
  assert.deepEqual(
    { input: u.input, output: u.output, cacheRead: u.cacheRead, cacheWrite: u.cacheWrite, sessions: u.sessions, coverage: u.coverage },
    { input: 103, output: 320, cacheRead: 11000, cacheWrite: 1200, sessions: ['s-a'], coverage: 'complete' },
  );
  assert.deepEqual(u.messages, { total: 2, withUsage: 2 }, 'the duplicated msg_1 line is not counted twice');
  const g = parseUsage(readFileSync(join(U, 'generic.json'), 'utf8'), 'json');
  assert.deepEqual([g.input, g.output, g.cacheRead, g.cacheWrite, g.coverage, g.sessions], [400, 50, 9000, 600, 'complete', ['host-7']]);
});

test('coverage: complete, partial and unavailable per task; a task with no usage is never 0', () => {
  const { rl, events, status } = runFixture();
  assert.equal(rl('task', '--run', 'r1', '--task', 'T1', '--state', 'started').code, 0);
  let s = status();
  const t1Before = s.tokens.tasks.find((t) => t.id === 'T1');
  assert.equal(t1Before.coverage, 'unavailable');
  assert.equal(t1Before.total, null, 'absence is not zero');
  assert.equal(s.tokens.coverage, 'unavailable');
  assert.equal(s.tokens.total, null);

  const r = usage(rl, 'T1', 'session-a.jsonl');
  assert.equal(r.code, 0, r.out + r.err);
  const e = events().at(-1);
  assert.equal(e.type, 'usage');
  assert.deepEqual(
    { task: e.task, input: e.input, output: e.output, cacheRead: e.cacheRead, cacheWrite: e.cacheWrite, sessions: e.sessions, coverage: e.coverage },
    { task: 'T1', input: 103, output: 320, cacheRead: 11000, cacheWrite: 1200, sessions: ['s-a'], coverage: 'complete' },
  );
  assert.match(e.source, /^claude-code-jsonl:session-a\.jsonl$/, 'source names the file, never its directory');
  s = status();
  assert.equal(s.tokens.tasks.find((t) => t.id === 'T1').coverage, 'complete');
  assert.equal(s.tokens.tasks.find((t) => t.id === 'T1').total, 12623);
  assert.equal(s.tokens.coverage, 'complete');

  // A second session of T1 without usage (the driver records it with --missing) → partial.
  assert.equal(rl('usage', '--run', 'r1', '--task', 'T1', '--session', 'n2', '--missing', 'launcher wrote no usage file').code, 0);
  s = status();
  assert.equal(s.tokens.tasks.find((t) => t.id === 'T1').coverage, 'partial');
  assert.equal(s.tokens.tasks.find((t) => t.id === 'T1').total, 12623, 'known sessions still sum; the label carries the gap');
  assert.equal(s.tokens.coverage, 'partial');

  // A transcript where one message lacks usage is partial on its own.
  const b = usage(rl, 'T2', 'session-b.jsonl');
  assert.equal(b.code, 0, b.out + b.err);
  assert.equal(events().at(-1).coverage, 'partial');
  // T3 never had a usage event: unavailable, total null — not 0.
  const t3 = status().tokens.tasks.find((t) => t.id === 'T3');
  assert.deepEqual([t3.coverage, t3.total], ['unavailable', null]);
});

test('re-ingesting the same session replaces its event instead of double counting', () => {
  const { rl, status } = runFixture();
  assert.equal(usage(rl, 'T1', 'session-a.jsonl').code, 0);
  assert.equal(usage(rl, 'T1', 'session-a.jsonl').code, 0);
  const t1 = status().tokens.tasks.find((t) => t.id === 'T1');
  assert.deepEqual([t1.total, t1.sessions], [12623, 1]);
});

test('a malformed or unknown usage file exits 2 and records nothing', () => {
  const { rl, events } = runFixture();
  const n = events().length;
  for (const f of ['torn.jsonl', 'negative.jsonl', 'no-assistant.jsonl']) {
    const r = usage(rl, 'T1', f);
    assert.equal(r.code, 2, `${f}: ${r.out}${r.err}`);
  }
  assert.equal(usage(rl, 'T1', 'generic-missing.json').code, 2, 'a missing field is not read as 0');
  assert.equal(usage(rl, 'T1', 'session-a.jsonl', '--format', 'csv').code, 2);
  assert.equal(usage(rl, 'T1', 'does-not-exist.jsonl').code, 2);
  assert.equal(usage(rl, 'T9', 'session-a.jsonl').code, 1, 'not a task of the approved plan');
  assert.equal(events().length, n);
});

test('max_tokens is enforced only at complete coverage; otherwise reported as not enforceable', () => {
  const { rl, status } = runFixture(['--max-tokens', '1000']);
  assert.equal(rl('task', '--run', 'r1', '--task', 'T1', '--state', 'started', '--tokens', '999999').code, 0, 'a self-reported counter never trips the budget');
  let s = status();
  assert.deepEqual(s.budget.over, []);
  assert.match(s.budget.notes.join(' '), /max_tokens not enforceable \(coverage unavailable\)/);
  assert.match(rl('status', '--run', 'r1').out, /not enforceable \(coverage unavailable\)/);

  // Partial coverage: known tokens already exceed the budget, still not enforced and said so.
  assert.equal(usage(rl, 'T1', 'session-a.jsonl').code, 0);
  assert.equal(rl('usage', '--run', 'r1', '--task', 'T1', '--session', 'n2', '--missing', 'no usage file').code, 0);
  s = status();
  assert.deepEqual(s.budget.over, []);
  assert.match(s.budget.notes.join(' '), /not enforceable \(coverage partial\)/);

  // Complete coverage over the budget → budget halt at the next check.
  assert.equal(usage(rl, 'T1', 'generic.json', '--session', 'n2').code, 0);
  s = status();
  assert.equal(s.tokens.coverage, 'complete');
  assert.match(s.budget.over.join(' '), /tokens 22673 > 1000/);
  const c = rl('check', '--run', 'r1');
  assert.equal(c.code, 3, c.out + c.err);
  assert.match(c.out, /HALT budget/);
});

test('usage is recorded on a halted run', () => {
  const { rl } = runFixture();
  assert.equal(rl('halt', '--run', 'r1', '--reason', 'authority', '--detail', 'x').code, 3);
  assert.equal(usage(rl, 'T1', 'session-a.jsonl').code, 0, 'telemetry is not a state change');
});

test('render and result.json show tokens per task and the run total with the coverage label', () => {
  const { dir, rl } = runFixture();
  assert.equal(usage(rl, 'T1', 'session-a.jsonl').code, 0);
  const out = rl('render', '--run', 'r1').out;
  assert.match(out, /^\| Date \| Task \| Loop \| Round \| Failure signature \| Cause \| Tried \| Result \|$/m, 'loop table unchanged');
  assert.match(out, /^\| Task \| Input \| Output \| Cache read \| Cache write \| Total \| Sessions \| Coverage \|$/m);
  assert.match(out, /^\| T1 \| 103 \| 320 \| 11000 \| 1200 \| 12623 \| 1 \| complete \|$/m);
  assert.match(out, /^\| T2 \| — \| — \| — \| — \| — \| 0 \| unavailable \|$/m, 'no usage → dash and unavailable, never 0');
  assert.match(out, /^\| Run \| 103 \| 320 \| 11000 \| 1200 \| 12623 \| 1 \| complete \|$/m);
  const md = renderUsage(loadLedger(join(dir, '.agentic-sdlc/runs/r1/ledger.jsonl')));
  assert.ok(md.includes('| T3 | — | — | — | — | — | 0 | unavailable |'), 'renderUsage is the exported table');

  // result.json at finish carries the same summary; usage after finish is refused.
  for (const id of ['T1', 'T2', 'T3']) {
    rl('task', '--run', 'r1', '--task', id, '--state', 'started');
    rl('red', '--run', 'r1', '--task', id, '--test', `AC-${id.slice(1)} test`, '--signature', 'expected');
    rl('round', '--run', 'r1', '--task', id, '--loop', 'red-green', '--result', 'pass');
    assert.equal(rl('task', '--run', 'r1', '--task', id, '--state', 'done').code, 0);
  }
  assert.equal(rl('finish', '--run', 'r1').code, 0);
  const result = JSON.parse(readFileSync(join(dir, '.agentic-sdlc/runs/r1/result.json'), 'utf8'));
  assert.equal(result.tokens.coverage, 'partial', 'T2 and T3 ran without usage');
  assert.equal(result.tokens.total, 12623);
  assert.deepEqual(result.tokens.tasks.map((t) => [t.id, t.coverage]), [['T1', 'complete'], ['T2', 'unavailable'], ['T3', 'unavailable']]);
  assert.equal(usage(rl, 'T2', 'generic.json').code, 1, 'ingest usage before finish');
});
