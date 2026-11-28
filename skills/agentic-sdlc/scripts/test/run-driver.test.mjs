// run-driver tests. Every session is the fake launcher in fixtures/run-driver/fake-session.mjs;
// no test ever starts a real agent CLI. IDs D1–D12 and G1–G8 are the roadmap's driver design notes.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeDir, makeRepo, write, commit, sh, cleanup } from './helpers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DRIVER = join(HERE, '..', 'run-driver.mjs');
const LEDGER = join(HERE, '..', 'run-ledger.mjs');
const FAKE = join(HERE, 'fixtures', 'run-driver', 'fake-session.mjs');
const PROJECT = join(HERE, 'fixtures', 'run-ledger', 'project');
const PLAN = 'specs/001-demo/plan.md';
const ENV = { ...process.env, PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH}` };
const worktrees = [];

after(() => {
  for (const w of worktrees) rmSync(w, { recursive: true, force: true });
  cleanup();
});

function project({ remote = false } = {}) {
  const dir = makeRepo('driver');
  cpSync(PROJECT, dir, { recursive: true });
  let bare = null;
  if (remote) {
    bare = makeDir('bare');
    sh(bare, 'init', '-q', '--bare');
    sh(dir, 'remote', 'add', 'origin', bare);
  }
  commit(dir, 'fixture project');
  const out = makeDir('out');
  return { dir, bare, out };
}

const wt = (p, id) => {
  const w = `${p.dir}-sdlc-${id}`;
  if (!worktrees.includes(w)) worktrees.push(w);
  return w;
};

// Runs the driver in the main checkout. `plan` maps task → fake mode; launcher and pass-env only on start.
function drive(p, args, { plan = { '*': 'good' }, env = {}, passEnv = [] } = {}) {
  const extra = args[0] === 'start'
    ? ['--launcher', `"${process.execPath}" "${FAKE}"`, '--pass-env', ['FAKE_PLAN', 'FAKE_OUT', ...passEnv].join(','), '--stall-min', '0.5']
    : [];
  const r = spawnSync(process.execPath, [DRIVER, ...args.slice(0, 1), ...extra, ...args.slice(1), '--json'], {
    cwd: p.dir, encoding: 'utf8', env: { ...ENV, FAKE_PLAN: JSON.stringify(plan), FAKE_OUT: p.out, ...env },
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* not JSON */ }
  return { code: r.status, out: r.stdout, err: r.stderr, json };
}

const ledger = (w, id) => join(w, '.agentic-sdlc', 'runs', id, 'ledger.jsonl');
const journal = (p, id) => readFileSync(join(p.dir, '.agentic-sdlc', 'runs', id, 'journal.jsonl'), 'utf8')
  .split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
const sessions = (p) => (existsSync(join(p.out, 'sessions.log')) ? readFileSync(join(p.out, 'sessions.log'), 'utf8').trim().split('\n') : []);
const ledgerStatus = (w, id) => JSON.parse(spawnSync(process.execPath, [LEDGER, 'status', '--run', id, '--json'], { cwd: w, encoding: 'utf8', env: ENV }).stdout);
const lockFile = (p) => join(p.dir, '.agentic-sdlc', 'runs', 'driver.lock');

test('D1/D5/G1/G2: one fresh session per task, intent before launch, filtered environment, finish DONE and a report', () => {
  const p = project();
  // The DoD needs a declared variable: preflight and the D2 gate must see --pass-env names too (G1).
  const agents = readFileSync(join(p.dir, 'AGENTS.md'), 'utf8');
  write(p.dir, 'AGENTS.md', agents.replace('test: node tools/run-tests.mjs', 'test: node -e "if (!process.env.FAKE_OUT) process.exit(1)" && node tools/run-tests.mjs'));
  commit(p.dir, 'DoD needs FAKE_OUT');
  const r = drive(p, ['start', '--plan', PLAN, '--run', 'd1'], { env: { GH_TOKEN: 'ghp_secret' }, passEnv: ['GH_TOKEN'] });
  wt(p, 'd1');
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(r.json.stop, 'done');
  assert.equal(r.json.result, 'DONE');
  assert.deepEqual(sessions(p), ['T1 good', 'T2 good', 'T3 good']);
  const j = journal(p, 'd1');
  for (const t of ['T1', 'T2', 'T3']) {
    const i = j.findIndex((e) => e.type === 'intent' && e.task === t);
    const l = j.findIndex((e) => e.type === 'launched' && e.task === t);
    assert.ok(i >= 0 && l > i, `intent before launch for ${t}`);
    assert.ok(j.some((e) => e.type === 'verdict' && e.task === t && e.ok), `verdict ok for ${t}`);
  }
  const env = JSON.parse(readFileSync(join(p.out, 'env-T1.json'), 'utf8'));
  assert.ok(!env.includes('GH_TOKEN'), 'G1: a forge token never reaches the session, even when passed');
  assert.ok(env.includes('FAKE_PLAN'), 'declared variables pass through');
  assert.match(readFileSync(join(p.out, 'gitcfg-T1.json'), 'utf8'), /pushInsteadOf/);
  assert.match(readFileSync(join(p.dir, '.agentic-sdlc', 'runs', 'd1', 'report.md'), 'utf8'), /Result: DONE/);
  assert.ok(!existsSync(lockFile(p)), 'lock released');
  assert.equal(ledgerStatus(wt(p, 'd1'), 'd1').result, 'DONE');
});

test('G2/G7: an explicit pushurl refuses the start; a session push is refused and halts authority; a human ack resumes', () => {
  const p = project({ remote: true });
  sh(p.dir, 'config', 'remote.origin.pushurl', p.bare);
  const refused = drive(p, ['start', '--plan', PLAN, '--run', 'd2']);
  assert.equal(refused.code, 1, refused.out + refused.err);
  assert.match(refused.out, /pushurl/);
  assert.ok(!existsSync(`${p.dir}-sdlc-d2`), 'no worktree when preflight fails');
  sh(p.dir, 'config', '--unset', 'remote.origin.pushurl');

  const r = drive(p, ['start', '--plan', PLAN, '--run', 'd2'], { plan: { T1: 'push' } });
  const w = wt(p, 'd2');
  assert.equal(r.code, 3, r.out + r.err);
  assert.equal(r.json.stop, 'halted');
  assert.equal(r.json.halt.reason, 'authority');
  const push = JSON.parse(readFileSync(join(p.out, 'push-T1.json'), 'utf8'));
  assert.notEqual(push.status, 0, 'git push failed at the VCS level');
  assert.equal(spawnSync('git', ['show-ref'], { cwd: p.bare, encoding: 'utf8' }).stdout, '', 'the remote received nothing');
  assert.match(r.json.next, /run-ledger\.mjs resume --run d2 --ack/);

  const again = drive(p, ['resume', '--run', 'd2']);
  assert.equal(again.code, 3, 'the driver never acknowledges a halt');
  const ack = spawnSync(process.execPath, [LEDGER, 'resume', '--run', 'd2', '--ack', 'J. Park: push was a test'], { cwd: w, encoding: 'utf8', env: ENV });
  assert.equal(ack.status, 0, ack.stdout + ack.stderr);
  const done = drive(p, ['resume', '--run', 'd2']);
  assert.equal(done.code, 0, done.out + done.err);
  assert.equal(done.json.result, 'DONE');
});

test('D5/D6: a kill between "intent written" and "session launched" resumes cleanly; a stale lock needs --steal-stale', () => {
  const p = project();
  const r = drive(p, ['start', '--plan', PLAN, '--run', 'd3'], { env: { SDLC_DRIVER_CRASH_AT: 'after-intent' } });
  wt(p, 'd3');
  assert.equal(r.code, 70, r.out + r.err);
  assert.equal(journal(p, 'd3').at(-1).type, 'intent');
  assert.deepEqual(sessions(p), [], 'no session was launched');
  appendFileSync(join(p.dir, '.agentic-sdlc', 'runs', 'd3', 'journal.jsonl'), '{"type":"laun');

  const stale = drive(p, ['resume', '--run', 'd3']);
  assert.equal(stale.code, 1, stale.out + stale.err);
  assert.match(stale.out, /stale lock/);
  const ok = drive(p, ['resume', '--run', 'd3', '--steal-stale']);
  assert.equal(ok.code, 0, ok.out + ok.err);
  assert.deepEqual(sessions(p), ['T1 good', 'T2 good', 'T3 good']);
  const j = journal(p, 'd3');
  assert.equal(j.filter((e) => e.type === 'launched' && e.task === 'T1').length, 1, 'T1 launched once');
  assert.equal(j.filter((e) => e.type === 'intent' && e.task === 'T1').length, 2, 'the pending intent was re-entered');
});

test('D6: a torn run-ledger line stops the driver with exit 2 and NEEDS_HUMAN; the ledger is never repaired', () => {
  const p = project();
  const r = drive(p, ['start', '--plan', PLAN, '--run', 'd4', '--max-sessions', '1']);
  const w = wt(p, 'd4');
  assert.equal(r.code, 3, r.out + r.err);
  assert.equal(r.json.stop, 'bound');
  appendFileSync(ledger(w, 'd4'), '{"v":1,"seq":99,"ty');
  const before = readFileSync(ledger(w, 'd4'), 'utf8');
  const t = drive(p, ['resume', '--run', 'd4']);
  assert.equal(t.code, 2, t.out + t.err);
  assert.equal(t.json.stop, 'ledger-corrupt');
  assert.equal(t.json.result, 'NEEDS_HUMAN');
  assert.equal(readFileSync(ledger(w, 'd4'), 'utf8'), before);
  assert.ok(!existsSync(lockFile(p)));
});

test('D9/(c): a stalled session is killed with its process group and its attempts end in a budget halt', () => {
  const p = project();
  const r = drive(p, ['start', '--plan', PLAN, '--run', 'd5', '--max-attempts', '1', '--stall-min', '0.02'], { plan: { T1: 'hang' } });
  wt(p, 'd5');
  assert.equal(r.code, 3, r.out + r.err);
  const exited = journal(p, 'd5').find((e) => e.type === 'exited' && e.task === 'T1');
  assert.equal(exited.stalled, true);
  const pid = Number(readFileSync(join(p.out, 'hang-T1.pid'), 'utf8'));
  assert.throws(() => process.kill(pid, 0), 'the grandchild died with the group');
  assert.equal(r.json.halt.reason, 'budget');
  assert.match(r.json.halt.detail, /T1.*attempt/);
});

test('G8: a changed policy layer refuses the resume with the layer named', () => {
  const p = project();
  const r = drive(p, ['start', '--plan', PLAN, '--run', 'd6', '--max-sessions', '1']);
  const w = wt(p, 'd6');
  assert.equal(r.code, 3, r.out + r.err);
  write(w, 'AGENTS.md', readFileSync(join(w, 'AGENTS.md'), 'utf8').replace('coverage_min: 0', 'coverage_min: 10'));
  const x = drive(p, ['resume', '--run', 'd6']);
  assert.equal(x.code, 1, x.out + x.err);
  assert.equal(x.json.stop, 'policy-changed');
  assert.match(x.out, /team/);
  assert.match(x.out, /--accept-policy/);
});

test('G5: a session that touches a protected path halts the run with reason authority', () => {
  const p = project();
  const r = drive(p, ['start', '--plan', PLAN, '--run', 'd7'], { plan: { T1: 'touch-protected' } });
  wt(p, 'd7');
  assert.equal(r.code, 3, r.out + r.err);
  assert.equal(r.json.halt.reason, 'authority');
  assert.match(r.json.halt.detail, /\.github\/workflows\/ci\.yml/);
});

test('D2/(d): a "done" claim without a change since launch is refused, logged and halts the run', () => {
  const p = project();
  const r = drive(p, ['start', '--plan', PLAN, '--run', 'd8'], { plan: { T1: 'claim-done-no-change' } });
  wt(p, 'd8');
  assert.equal(r.code, 3, r.out + r.err);
  const v = journal(p, 'd8').find((e) => e.type === 'verdict' && e.task === 'T1');
  assert.equal(v.ok, false);
  assert.equal(v.rule, 'diff');
  assert.equal(r.json.halt.reason, 'authority');
  assert.match(r.json.halt.detail, /done claim refused/);
});

test('(a): the queue is frozen at start; resume may narrow it, never add a task', () => {
  const p = project();
  const r = drive(p, ['start', '--plan', PLAN, '--run', 'd9', '--tasks', 'T1,T2', '--max-sessions', '1']);
  const w = wt(p, 'd9');
  assert.equal(r.code, 3, r.out + r.err);
  const grow = drive(p, ['resume', '--run', 'd9', '--tasks', 'T1,T2,T3']);
  assert.equal(grow.code, 1, grow.out + grow.err);
  assert.match(grow.out, /only narrow/);
  const narrow = drive(p, ['resume', '--run', 'd9', '--tasks', 'T2']);
  assert.equal(narrow.code, 0, narrow.out + narrow.err);
  assert.equal(narrow.json.stop, 'queue-done');
  assert.deepEqual(JSON.parse(readFileSync(join(p.dir, '.agentic-sdlc', 'runs', 'd9', 'queue.json'), 'utf8')).queue, ['T2']);
  assert.equal(ledgerStatus(w, 'd9').state, 'running', 'T3 is open: the run is not finished');
  assert.deepEqual(sessions(p), ['T1 good', 'T2 good']);
});

test('(b): a second concurrent run is refused by the lock', () => {
  const p = project();
  write(p.dir, '.agentic-sdlc/runs/driver.lock', JSON.stringify({ pid: process.pid, run: 'other', at: new Date().toISOString() }));
  const r = drive(p, ['start', '--plan', PLAN, '--run', 'd10']);
  assert.equal(r.code, 1, r.out + r.err);
  assert.match(r.out, /driver\.lock/);
  assert.match(r.out, /other/);
  assert.ok(!existsSync(`${p.dir}-sdlc-d10`));
  rmSync(lockFile(p));
});

test('(b): the abort file stops the driver before the next session', () => {
  const p = project();
  const r = drive(p, ['start', '--plan', PLAN, '--run', 'd11'], { plan: { T1: 'abort-after' } });
  wt(p, 'd11');
  assert.equal(r.code, 3, r.out + r.err);
  assert.equal(r.json.stop, 'aborted');
  assert.deepEqual(sessions(p), ['T1 abort-after']);
  assert.ok(!journal(p, 'd11').some((e) => e.type === 'intent' && e.task === 'T2'));
  assert.ok(!existsSync(join(p.dir, '.agentic-sdlc', 'runs', 'd11', 'abort')), 'the abort file is consumed');
});

test('help names the default launcher template; status reads a run without changing it', () => {
  const h = spawnSync(process.execPath, [DRIVER, '--help'], { encoding: 'utf8' });
  assert.equal(h.status, 0);
  assert.match(h.stdout, /claude -p/);
  const p = project();
  const missing = drive(p, ['status', '--run', 'nope']);
  assert.equal(missing.code, 2);
});

test('4.6: usage the launcher writes to the driver-chosen path is ingested per session; a session without it is unavailable', () => {
  const p = project();
  const U = join(HERE, 'fixtures', 'run-ledger', 'usage');
  const usage = { T1: join(U, 'session-a.jsonl'), T2: join(U, 'generic.json') };
  const r = drive(p, ['start', '--plan', PLAN, '--run', 'u1'], { env: { FAKE_USAGE: JSON.stringify(usage) }, passEnv: ['FAKE_USAGE'] });
  const w = wt(p, 'u1');
  assert.equal(r.code, 0, r.out + r.err);
  const paths = JSON.parse(readFileSync(join(p.out, 'usage-paths-T1.json'), 'utf8'));
  assert.equal(paths.length, 2);
  for (const f of paths) assert.ok(f && !f.startsWith(w), `usage path ${f} is outside the worktree the agent edits`);
  const tok = ledgerStatus(w, 'u1').tokens;
  const by = Object.fromEntries(tok.tasks.map((t) => [t.id, [t.total, t.coverage, t.sessions]]));
  assert.deepEqual(by, { T1: [12623, 'complete', 1], T2: [10050, 'complete', 1], T3: [null, 'unavailable', 1] });
  assert.equal(tok.coverage, 'partial');
  assert.ok(journal(p, 'u1').some((e) => e.type === 'usage' && e.task === 'T3' && e.coverage === 'unavailable'));
});

test('4.6: an environment fault (launcher exit 127) records no usage gap', () => {
  const p = project();
  const r = spawnSync(process.execPath, [DRIVER, 'start', '--plan', PLAN, '--run', 'u2', '--launcher', 'exit 127', '--json'], { cwd: p.dir, encoding: 'utf8', env: ENV });
  const w = wt(p, 'u2');
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.ok(journal(p, 'u2').some((e) => e.type === 'exited' && e.envFault));
  assert.ok(!loadLedgerEvents(w, 'u2').some((e) => e.type === 'usage'), 'no session ran, so no unavailable session');
});

const loadLedgerEvents = (w, id) => readFileSync(ledger(w, id), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
