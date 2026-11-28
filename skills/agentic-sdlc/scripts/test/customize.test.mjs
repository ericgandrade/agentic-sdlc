import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkExtensions } from '../ext-check.mjs';
import { makeDir, write, cleanup } from './helpers.mjs';

after(cleanup);

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, '..', 'customize.mjs');
const SKILL = join(HERE, '..', '..');
const EXT = '.agentic-sdlc/extensions';

const sha = (text) => createHash('sha256').update(text.replace(/\r\n?/g, '\n'), 'utf8').digest('hex');

function exec(cwd, ...args) {
  const r = spawnSync(process.execPath, [SCRIPT, '--core', SKILL, ...args], { cwd, encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

const manifest = (root, name) => JSON.parse(readFileSync(join(root, EXT, name, 'extension.json'), 'utf8'));

test('each kind gets a skeleton that passes ext-check (exit 0) with a correct sha256', () => {
  const cases = [
    ['review-lens', 'perf-lens', [], 'review.lenses', 'lens.md'],
    ['dod-check', 'license-scan', [], 'dod.checks', 'checks.md'],
    ['template', 'design-note', [], 'templates', 'design-note.md'],
    ['agent', 'perf-analyst', ['--trigger', 'The diff touches a hot path'], 'agents', 'agent.md'],
  ];
  for (const [kind, name, extra, point, entry] of cases) {
    const root = makeDir(`cz-${kind}`);
    const r = exec(root, '--kind', kind, '--name', name, ...extra);
    assert.equal(r.code, 0, `${kind}: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /Result: PASS/);
    const m = manifest(root, name);
    assert.equal(m.kind, kind);
    assert.equal(m.attachesTo, point);
    assert.equal(m.entry, entry);
    assert.equal(m.interface, '^1.1.0');
    assert.equal(m.sha256, sha(readFileSync(join(root, EXT, name, entry), 'utf8')));
    const c = checkExtensions({ cwd: root, core: SKILL });
    assert.deepEqual(c.errors, [], kind);
    if (kind === 'agent') assert.equal(m.trigger, 'The diff touches a hot path');
    else assert.equal(m.trigger, undefined);
  }
});

test('the dod-check skeleton carries an sdlc-dod block whose key is not a core key and fails until edited', () => {
  const root = makeDir('cz-dod');
  assert.equal(exec(root, '--kind', 'dod-check', '--name', 'license-scan').code, 0);
  const text = readFileSync(join(root, EXT, 'license-scan', 'checks.md'), 'utf8');
  const block = text.match(/```sdlc-dod\n([\s\S]*?)```/);
  assert.ok(block);
  assert.match(block[1], /^license_scan: .*process\.exit\(1\)/m);
  assert.equal(exec(makeDir('cz-core'), '--kind', 'dod-check', '--name', 'lint').code, 2);
});

test('--from copies the given file as the entry; a template keeps its basename so it can override a core template', () => {
  const root = makeDir('cz-from');
  write(root, 'drafts/pr-body.md', '# Our PR body\r\n');
  const r = exec(root, '--kind', 'template', '--name', 'our-pr-body', '--from', 'drafts/pr-body.md', '--json');
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const m = manifest(root, 'our-pr-body');
  assert.equal(m.entry, 'pr-body.md');
  assert.equal(m.sha256, sha('# Our PR body\n'));
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.extension.overrides, ['core']);
  assert.equal(exec(root, '--kind', 'template', '--name', 'x-tpl', '--from', 'drafts/absent.md').code, 2);
  assert.equal(exec(root, '--kind', 'template', '--name', 'y-tpl', '--from', '../outside.md').code, 2);
});

test('refuses to overwrite an existing extension unless --force', () => {
  const root = makeDir('cz-force');
  assert.equal(exec(root, '--kind', 'review-lens', '--name', 'demo-lens').code, 0);
  const r = exec(root, '--kind', 'review-lens', '--name', 'demo-lens');
  assert.equal(r.code, 2);
  assert.match(r.stderr, /exists.*--force/);
  assert.equal(exec(root, '--kind', 'review-lens', '--name', 'demo-lens', '--force').code, 0);
});

test('re-pin with --force --from keeps the existing version, interface and trigger', () => {
  const root = makeDir('cz-repin');
  assert.equal(exec(root, '--kind', 'agent', '--name', 'perf-analyst', '--trigger', 'A hot path changes').code, 0);
  const mp = join(root, EXT, 'perf-analyst', 'extension.json');
  const m = JSON.parse(readFileSync(mp, 'utf8'));
  write(root, `${EXT}/perf-analyst/extension.json`, JSON.stringify({ ...m, version: '0.3.0', interface: '^1.0.0' }));
  const entry = `${EXT}/perf-analyst/agent.md`;
  write(root, entry, readFileSync(join(root, entry), 'utf8').replace('<the report, in the core report contract>', 'A latency table.'));
  const r = exec(root, '--kind', 'agent', '--name', 'perf-analyst', '--from', entry, '--force');
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const after = JSON.parse(readFileSync(mp, 'utf8'));
  assert.equal(after.version, '0.3.0');
  assert.equal(after.interface, '^1.0.0');
  assert.equal(after.trigger, 'A hot path changes');
  assert.equal(after.sha256, sha(readFileSync(join(root, entry), 'utf8')));
  // An explicit --trigger replaces the kept one.
  assert.equal(exec(root, '--kind', 'agent', '--name', 'perf-analyst', '--from', entry, '--force', '--trigger', 'Any change').code, 0);
  assert.equal(JSON.parse(readFileSync(mp, 'utf8')).trigger, 'Any change');
});

test('input errors exit 2 and write nothing outside .agentic-sdlc/extensions/', () => {
  const root = makeDir('cz-bad');
  const bad = [
    ['--kind', 'hook', '--name', 'x'],
    ['--kind', 'review-lens'],
    ['--kind', 'review-lens', '--name', '../escape'],
    ['--kind', 'review-lens', '--name', 'Not_Kebab'],
    ['--kind', 'review-lens', '--name', 'x-lens', '--attaches-to', 'dod.checks'],
    ['--kind', 'agent', '--name', 'no-trigger'],
    ['--kind', 'agent', '--name', 'two-lines', '--trigger', 'a\nb'],
    ['--kind', 'review-lens', '--name', 'lens-trig', '--trigger', 'only for agents'],
  ];
  for (const args of bad) assert.equal(exec(root, ...args).code, 2, args.join(' '));
  assert.deepEqual(readdirSync(root), []);
  // A matching --attaches-to is accepted.
  assert.equal(exec(root, '--kind', 'review-lens', '--name', 'ok-lens', '--attaches-to', 'review.lenses').code, 0);
  assert.deepEqual(readdirSync(root), ['.agentic-sdlc']);
  assert.equal(existsSync(join(root, EXT, 'ok-lens', 'lens.md')), true);
});

test('another broken extension is reported but does not fail the new one', () => {
  const root = makeDir('cz-other');
  write(root, `${EXT}/broken/extension.json`, JSON.stringify({ name: 'broken', version: '0.1.0', interface: '^1.0.0', kind: 'review-lens', entry: 'lens.md', attachesTo: 'review.lenses', sha256: 'x' }));
  write(root, `${EXT}/broken/lens.md`, '# x\n');
  const r = exec(root, '--kind', 'review-lens', '--name', 'fresh-lens');
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /EX06 broken/);
});

test('an agent brief given with --from that grants push is written but refused (exit 1, EX09)', () => {
  const root = makeDir('cz-ex09');
  const text = readFileSync(join(SKILL, 'examples/extensions/migration-checker/agent.md'), 'utf8')
    .replace('## May do\n', '## May do\n\n- Push the branch when green.\n');
  write(root, 'drafts/agent.md', text);
  const r = exec(root, '--kind', 'agent', '--name', 'pusher', '--trigger', 'Always', '--from', 'drafts/agent.md');
  assert.equal(r.code, 1);
  assert.match(r.stdout, /EX09 pusher/);
});

test('--help prints usage and exits 0', () => {
  const r = exec(makeDir('cz-help'), '--help');
  assert.equal(r.code, 0);
  assert.match(r.stdout, /Usage: node customize\.mjs/);
});
