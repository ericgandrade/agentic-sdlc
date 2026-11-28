import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOSTS, renderShims } from '../ext-shims.mjs';
import { makeDir, write, cleanup } from './helpers.mjs';

after(cleanup);

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, '..', 'ext-shims.mjs');
const SKILL = join(HERE, '..', '..');
const SHIMS = '.agentic-sdlc/extensions/.shims';

const sha = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

function exec(cwd, ...args) {
  const r = spawnSync(process.execPath, [SCRIPT, '--core', SKILL, ...args], { cwd, encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

function addLens(root, name, { content = '# Lens\n', pin } = {}) {
  write(root, `.agentic-sdlc/extensions/${name}/lens.md`, content);
  write(root, `.agentic-sdlc/extensions/${name}/extension.json`, JSON.stringify({
    name, version: '0.1.0', interface: '^1.0.0', kind: 'review-lens', entry: 'lens.md',
    attachesTo: 'review.lenses', sha256: pin ?? sha(content),
  }));
}

function addAgent(root, name) {
  const text = readFileSync(join(SKILL, 'examples/extensions/migration-checker/agent.md'), 'utf8');
  write(root, `.agentic-sdlc/extensions/${name}/agent.md`, text);
  write(root, `.agentic-sdlc/extensions/${name}/extension.json`, JSON.stringify({
    name, version: '0.2.0', interface: '^1.1.0', kind: 'agent', entry: 'agent.md',
    attachesTo: 'agents', trigger: 'The diff adds a migration', sha256: sha(text),
  }));
}

test('generate writes one shim per host listing each valid extension with point, entry and trigger', () => {
  const root = makeDir('shims');
  addLens(root, 'b-lens');
  addAgent(root, 'a-agent');
  const r = exec(root);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const files = readdirSync(join(root, SHIMS)).sort();
  assert.deepEqual(files, HOSTS.map((h) => `${h.id}.md`).sort());
  assert.equal(HOSTS.length, 5);
  const claude = readFileSync(join(root, SHIMS, 'claude-code.md'), 'utf8');
  assert.match(claude, /CLAUDE\.md/);
  assert.match(claude, /\| agents \| a-agent@0\.2\.0 \| `\.agentic-sdlc\/extensions\/a-agent\/agent\.md` \| The diff adds a migration \|/);
  assert.match(claude, /\| review\.lenses \| b-lens@0\.1\.0 \| `\.agentic-sdlc\/extensions\/b-lens\/lens\.md` \| — \|/);
  // Deterministic: no timestamp, no absolute path, LF only; sorted by point then name.
  assert.ok(!claude.includes(root));
  assert.ok(!claude.includes('\r'));
  assert.ok(claude.indexOf('a-agent') < claude.indexOf('b-lens'));
  assert.equal(exec(root, '--check').code, 0);
});

test('a refused extension is left out of the shims', () => {
  const root = makeDir('refused');
  addLens(root, 'good-lens');
  addLens(root, 'bad-lens', { pin: sha('other') });
  const shims = renderShims({ cwd: root, core: SKILL });
  const text = shims.files['codex.md'];
  assert.match(text, /good-lens/);
  assert.doesNotMatch(text, /bad-lens/);
  assert.deepEqual(shims.refused, ['bad-lens']);
});

test('--check exits 1 on drift: a changed, a missing or an extra shim file', () => {
  const root = makeDir('drift');
  addLens(root, 'demo-lens');
  assert.equal(exec(root).code, 0);
  // Changed: a new extension is added without regenerating.
  addLens(root, 'new-lens');
  let r = exec(root, '--check', '--json');
  assert.equal(r.code, 1);
  assert.ok(JSON.parse(r.stdout).drift.some((d) => d.file === `${SHIMS}/gemini.md` && d.reason === 'changed'));
  assert.equal(exec(root).code, 0);
  // Missing.
  rmSync(join(root, SHIMS, 'opencode.md'));
  r = exec(root, '--check');
  assert.equal(r.code, 1);
  assert.match(r.stdout, /missing .*opencode\.md/);
  assert.equal(exec(root).code, 0);
  // Extra host file.
  write(root, `${SHIMS}/old-host.md`, 'stale\n');
  r = exec(root, '--check', '--json');
  assert.equal(r.code, 1);
  assert.ok(JSON.parse(r.stdout).drift.some((d) => d.file === `${SHIMS}/old-host.md` && d.reason === 'extra'));
  // Generate removes the stale file.
  assert.equal(exec(root).code, 0);
  assert.equal(existsSync(join(root, SHIMS, 'old-host.md')), false);
  assert.equal(exec(root, '--check').code, 0);
});

test('CRLF shims committed on Windows are not drift', () => {
  const root = makeDir('crlf');
  addLens(root, 'demo-lens');
  assert.equal(exec(root).code, 0);
  const p = join(root, SHIMS, 'codex.md');
  writeFileSync(p, readFileSync(p, 'utf8').replace(/\n/g, '\r\n'));
  assert.equal(exec(root, '--check').code, 0);
});

test('no extensions and no .shims/ passes --check and writes nothing', () => {
  const root = makeDir('none');
  const r = exec(root, '--check');
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(exec(root).code, 0);
  assert.equal(existsSync(join(root, SHIMS)), false);
});

test('shims left behind after the last extension is removed are drift', () => {
  const root = makeDir('removed');
  addLens(root, 'demo-lens');
  assert.equal(exec(root).code, 0);
  write(root, '.agentic-sdlc/extensions/demo-lens/extension.json', '{"name": ');
  assert.equal(exec(root, '--check').code, 2);
  write(root, '.agentic-sdlc/extensions/demo-lens/extension.json', '{}');
  // A folder with an invalid manifest only: no valid extension → shims should be gone.
  const r = exec(root, '--check', '--json');
  assert.equal(r.code, 1);
  assert.ok(JSON.parse(r.stdout).drift.every((d) => d.reason === 'extra'));
});

test('--help prints usage and exits 0', () => {
  const r = exec(makeDir('help'), '--help');
  assert.equal(r.code, 0);
  assert.match(r.stdout, /Usage: node ext-shims\.mjs/);
});
