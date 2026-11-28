import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LENSES, route } from '../review-route.mjs';
import { makeDir, write, cleanup } from './helpers.mjs';

after(cleanup);

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'review-route.mjs');

function exec(cwd, ...args) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

// A project whose .agentic-sdlc/config.json holds `config` (an object, or raw text); undefined → no file.
function project(config, agents) {
  const root = makeDir('route');
  if (config !== undefined) {
    write(root, '.agentic-sdlc/config.json', typeof config === 'string' ? config : JSON.stringify(config));
  }
  if (agents) write(root, 'AGENTS.md', agents);
  return root;
}

const second = (secondModel) => ({ review: { secondModel } });
const byLens = (r) => Object.fromEntries(r.lenses.map((l) => [l.lens, l]));

test('config absent → every lens on the primary, exit 0', () => {
  const root = project();
  const r = route({ cwd: root, host: 'claude-code' });
  assert.deepEqual(r.lenses.map((l) => l.lens), LENSES);
  assert.ok(r.lenses.every((l) => l.runOn === 'primary'));
  assert.equal(r.errors.length, 0);
  const cli = exec(root, '--host', 'claude-code', '--json');
  assert.equal(cli.code, 0, cli.stderr);
  const j = JSON.parse(cli.stdout);
  assert.equal(j.ok, true);
  assert.equal(j.secondModel, null);
  assert.ok(j.lenses.every((l) => l.runOn === 'primary'));
});

test('config without a review key → every lens on the primary', () => {
  const root = project({ budgets: { max_hours: 2 } });
  const cli = exec(root, '--host', 'codex');
  assert.equal(cli.code, 0, cli.stderr);
  assert.match(cli.stdout, /L4 · primary/);
});

test('L4 on a second model, same host Claude Code → subagent with a model override', () => {
  const root = project(second({ lens: 'L4', host: 'claude-code', model: 'model-b' }));
  const r = route({ cwd: root, host: 'claude-code' });
  const l = byLens(r);
  assert.equal(l.L4.runOn, 'second');
  assert.equal(l.L4.mode, 'subagent');
  assert.equal(l.L4.model, 'model-b');
  assert.match(l.L4.how, /model/);
  for (const k of ['L1', 'L2', 'L3']) assert.equal(l[k].runOn, 'primary');
  const cli = exec(root, '--host', 'claude-code');
  assert.equal(cli.code, 0, cli.stderr);
  assert.match(cli.stdout, /L4 · claude-code · model-b · subagent/);
});

test('L4 on a second model on another CLI host → separate process with its model flag, read-only', () => {
  const root = project(second({ lens: 'L4', host: 'codex', model: 'model-c' }));
  const cli = exec(root, '--host', 'claude-code', '--json');
  assert.equal(cli.code, 0, cli.stderr);
  const l = byLens(JSON.parse(cli.stdout));
  assert.equal(l.L4.runOn, 'second');
  assert.equal(l.L4.mode, 'process');
  assert.match(l.L4.how, /codex exec -m model-c -s read-only/);
});

test('primary host read from the AGENTS.md Platform line when --host is absent', () => {
  const root = project(second({ lens: 'L2', host: 'opencode', model: 'p/m' }), '- Platform: opencode · subagents: yes\n');
  const r = route({ cwd: root });
  assert.equal(r.primaryHost, 'opencode');
  assert.equal(byLens(r).L2.mode, 'subagent');
});

test('host that cannot switch model → lens stays on the primary with the reason, exit 0', () => {
  const root = project(second({ lens: 'L3', host: 'cursor', model: 'model-d' }));
  const r = route({ cwd: root, host: 'cursor' });
  const l = byLens(r);
  assert.equal(l.L3.runOn, 'primary');
  assert.match(l.L3.reason, /host cannot switch model/);
  const cli = exec(root, '--host', 'cursor');
  assert.equal(cli.code, 0, cli.stderr);
  assert.match(cli.stdout, /L3 · primary \(host cannot switch model/);
});

test('L1 requested → exit 1 with the reason', () => {
  const root = project(second({ lens: 'L1', host: 'codex', model: 'model-c' }));
  const cli = exec(root, '--host', 'claude-code');
  assert.equal(cli.code, 1);
  assert.match(cli.stdout, /L1.*stays on the primary/);
  const j = JSON.parse(exec(root, '--host', 'claude-code', '--json').stdout);
  assert.equal(j.ok, false);
  assert.equal(j.errors[0].rule, 'RR02');
});

test('unknown lens → exit 1', () => {
  const root = project(second({ lens: 'L7', host: 'codex', model: 'model-c' }));
  const cli = exec(root, '--host', 'codex');
  assert.equal(cli.code, 1);
  assert.match(cli.stdout, /RR01/);
});

test('unknown host in the config → exit 1', () => {
  const root = project(second({ lens: 'L4', host: 'nohost', model: 'model-c' }));
  const cli = exec(root, '--host', 'codex');
  assert.equal(cli.code, 1);
  assert.match(cli.stdout, /RR03/);
});

test('malformed config → exit 2', () => {
  for (const cfg of ['{ not json', second('L4'), second({ lens: 'L4', host: 'codex' }), { review: [] }, '[]']) {
    const root = project(cfg);
    const cli = exec(root, '--host', 'codex');
    assert.equal(cli.code, 2, `config ${JSON.stringify(cfg)}`);
  }
});

test('--help exits 0 and names the config key', () => {
  const cli = exec(project(), '--help');
  assert.equal(cli.code, 0);
  assert.match(cli.stdout, /review\.secondModel/);
});
