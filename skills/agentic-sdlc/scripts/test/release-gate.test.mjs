import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendDeployLog, decide, readPlan } from '../release-gate.mjs';
import { makeDir, write, cleanup } from './helpers.mjs';

after(cleanup);

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, '..', 'release-gate.mjs');
const SKILL = join(HERE, '..', '..');
const EXAMPLE = join(SKILL, 'examples', 'worked-example', 'specs', '001-csv-export');
const SPEC = join(EXAMPLE, 'spec.md');
const TEMPLATE_YML = join(SKILL, 'templates', 'ci', 'deploy-canary.yml');
const T0 = '2026-11-30T10:00:00Z';
const H24 = '2026-12-01T10:05:00Z';

function exec(args, cwd = SKILL) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

// A spec whose Release & observability table holds the given rows.
function spec(rows, { rollback = '1. Command: `deploy rollback api`\n2. Verify: `curl -f https://api.example.test/health`\n' } = {}) {
  const dir = makeDir('rg');
  const table = Object.entries(rows).map(([k, v]) => `| ${k} | ${v} |`).join('\n');
  write(dir, 'spec.md', `# Spec\n\n## Rollback\n\n${rollback}\n## Release & observability\n\n| Item | Value |\n|---|---|\n${table}\n\n## Indicator\n\nnone\n`);
  return join(dir, 'spec.md');
}
const ROWS = {
  Signal: 'metric `api_latency_ms` · AC-1',
  Alert: 'p95 latency > 800 ms over 10 min → `#api-oncall`',
  'Dashboard or query': 'Grafana › API',
  Owner: 'SRE on-call',
  Rollout: 'stages 1% → 10% → 50% → 100%',
  'Rollback command': '`deploy rollback api`',
};

test('plan from the worked example spec: metric, threshold, windows, stages, rollback and verify', () => {
  const p = readPlan(readFileSync(SPEC, 'utf8'));
  assert.equal(p.metric, 'export error rate (status 5xx / all exports)');
  assert.equal(p.comparator, '>');
  assert.equal(p.threshold, 2);
  assert.equal(p.unit, '%');
  assert.equal(p.alertWindowMinutes, 15);
  assert.equal(p.channel, '#reports-oncall');
  assert.equal(p.flag, 'reports.csvExport');
  assert.equal(p.rollbackCommand, 'flagctl set reports.csvExport off --env prod');
  assert.match(p.verifyCommand, /^curl /);
  assert.deepEqual(p.stages.map((s) => [s.stage, s.exposure, s.row, s.watchMinutes, s.final]), [
    [1, 10, 2, 1440, false],
    [2, 100, 3, 1440, true],
  ]);
  const cli = exec(['plan', SPEC, '--json']);
  assert.equal(cli.code, 0, cli.err);
  assert.equal(JSON.parse(cli.out).plan.stages.length, 2);
});

test('stages map to the first release-ops row with equal or higher exposure; watch = max(spec, row minimum)', () => {
  const p = readPlan(readFileSync(spec(ROWS), 'utf8'));
  assert.deepEqual(p.stages.map((s) => [s.exposure, s.row, s.watchMinutes]), [[1, 1, 30], [10, 2, 60], [50, 3, 1440], [100, 3, 1440]]);
  assert.equal(p.unit, 'ms');
  const flagOnly = readPlan(readFileSync(spec({ ...ROWS, Rollout: 'flag `api.v2`, default off' }), 'utf8'));
  assert.deepEqual(flagOnly.stages.map((s) => [s.exposure, s.row, s.watchMinutes, s.final]), [[100, 3, 1440, true]]);
});

test('check: below the threshold after the watch window → advance, exit 0', () => {
  const r = exec(['check', SPEC, '--stage', '1', '--value', '0.4', '--started', T0, '--now', H24, '--json']);
  assert.equal(r.code, 0, r.err);
  assert.equal(JSON.parse(r.out).decision, 'advance');
});

test('check: last stage passing → closed, exit 0', () => {
  const r = exec(['check', SPEC, '--stage', '2', '--value', '0.5', '--started', T0, '--now', H24, '--json']);
  assert.equal(r.code, 0, r.err);
  assert.equal(JSON.parse(r.out).decision, 'closed');
});

test('check: above the threshold → rollback, exit 1, with the spec rollback command', () => {
  const r = exec(['check', SPEC, '--stage', '1', '--value', '2.5', '--started', T0, '--now', H24, '--json']);
  assert.equal(r.code, 1);
  const j = JSON.parse(r.out);
  assert.equal(j.decision, 'rollback');
  assert.equal(j.rollbackCommand, 'flagctl set reports.csvExport off --env prod');
});

test('check: window not elapsed and below the threshold → hold, exit 3', () => {
  const r = exec(['check', SPEC, '--stage', '1', '--value', '0.4', '--started', T0, '--now', '2026-11-30T11:00:00Z', '--json']);
  assert.equal(r.code, 3);
  const j = JSON.parse(r.out);
  assert.equal(j.decision, 'hold');
  assert.match(j.reasons.join(' '), /60 of 1440 min/);
});

test('rollback wins over hold: a breach before the window ends is a rollback', () => {
  const r = exec(['check', SPEC, '--stage', '1', '--value', '3', '--started', T0, '--now', '2026-11-30T10:20:00Z']);
  assert.equal(r.code, 1);
});

test('baseline rule is stricter than the spec alert: 1.1% vs 0.4% + 0.5 pp → rollback', () => {
  const p = readPlan(readFileSync(SPEC, 'utf8'));
  const d = decide(p, { stage: 1, value: 1.1, baseline: 0.4, elapsedMinutes: 1440 });
  assert.equal(d.decision, 'rollback');
  assert.equal(d.limit, 0.9);
  const ok = decide(p, { stage: 1, value: 0.9, baseline: 0.4, elapsedMinutes: 1440 });
  assert.equal(ok.decision, 'advance');
  const ms = readPlan(readFileSync(spec(ROWS), 'utf8'));
  assert.equal(decide(ms, { stage: 1, value: 342, baseline: 310, elapsedMinutes: 30 }).decision, 'rollback');
  assert.equal(decide(ms, { stage: 1, value: 340, baseline: 310, elapsedMinutes: 30 }).decision, 'advance');
});

test('value equal to a ">" threshold is not a breach; "<" thresholds breach below', () => {
  const p = readPlan(readFileSync(SPEC, 'utf8'));
  assert.equal(decide(p, { stage: 1, value: 2, elapsedMinutes: 1440 }).decision, 'advance');
  const low = readPlan(readFileSync(spec({ ...ROWS, Alert: 'success rate < 99.5% over 30 min → `#api-oncall`' }), 'utf8'));
  assert.equal(low.comparator, '<');
  assert.equal(decide(low, { stage: 1, value: 99.4, elapsedMinutes: 30 }).decision, 'rollback');
  assert.equal(decide(low, { stage: 1, value: 99.5, elapsedMinutes: 30 }).decision, 'advance');
});

test('alert fired → rollback; too few events, a signal gap or no reading → hold; 2 × watch → escalate', () => {
  const p = readPlan(readFileSync(SPEC, 'utf8'));
  assert.equal(decide(p, { stage: 1, value: 0.1, alert: 'fired', elapsedMinutes: 1440 }).decision, 'rollback');
  assert.equal(decide(p, { stage: 1, value: 0.1, events: 62, elapsedMinutes: 1440 }).decision, 'hold');
  assert.equal(decide(p, { stage: 1, value: 0.1, gapMinutes: 7, elapsedMinutes: 1440 }).decision, 'hold');
  assert.equal(decide(p, { stage: 1, value: null, elapsedMinutes: 1440 }).decision, 'hold');
  assert.equal(decide(p, { stage: 1, value: 0.1, elapsedMinutes: null }).decision, 'hold');
  const late = decide(p, { stage: 1, value: 0.1, events: 10, elapsedMinutes: 2880 });
  assert.equal(late.decision, 'hold');
  assert.equal(late.escalate, true);
  assert.match(late.logDecision, /^hold — 10 < 100 events; 2 × watch reached/);
});

test('--require-baseline: no baseline in the reading → hold, exit 3 (CI never advances without a baseline)', () => {
  const r = exec(['check', SPEC, '--stage', '1', '--value', '0.4', '--elapsed', '1440', '--require-baseline', '--json']);
  assert.equal(r.code, 3);
  assert.match(JSON.parse(r.out).reasons.join(' '), /no baseline/);
  assert.equal(exec(['check', SPEC, '--stage', '1', '--value', '0.4', '--baseline', '0.4', '--elapsed', '1440', '--require-baseline']).code, 0);
});

test('a Deploy log row does not void the Release sign-off (approval-check exit unchanged)', () => {
  const dir = makeDir('rg-approval');
  cpSync(EXAMPLE, dir, { recursive: true });
  const check = () => spawnSync(process.execPath, [join(HERE, '..', 'approval-check.mjs'), dir, '--today', '2026-11-30'], { encoding: 'utf8' }).status;
  assert.equal(check(), 0);
  const r = exec(['check', join(dir, 'spec.md'), '--stage', '1', '--value', '3', '--elapsed', '20', '--log', join(dir, 'release-notes.md'), '--command', 'x', '--incident', '7']);
  assert.equal(r.code, 1);
  assert.match(readFileSync(join(dir, 'release-notes.md'), 'utf8'), /\| rolled back \+ incident #7 \|\n/);
  assert.equal(check(), 0);
});

test('missing or unparsable Release & observability → exit 2', () => {
  const dir = makeDir('rg-missing');
  write(dir, 'spec.md', '# Spec\n\n## Rollback\n\nnone\n');
  assert.equal(exec(['plan', join(dir, 'spec.md')]).code, 2);
  assert.equal(exec(['plan', spec({ ...ROWS, Alert: 'we will monitor errors' })]).code, 2);
  assert.equal(exec(['plan', spec({ ...ROWS, Alert: 'n/a — library, nothing deployed', Rollout: 'n/a — consumers pin by semver' })]).code, 2);
  assert.equal(exec(['plan', spec({ ...ROWS, 'Rollback command': 'turn it off' })]).code, 2);
  assert.equal(exec(['plan', join(dir, 'absent.md')]).code, 2);
  assert.equal(exec(['check', SPEC, '--stage', '1', '--value', 'abc', '--elapsed', '30']).code, 2);
  assert.equal(exec(['check', SPEC, '--stage', '9', '--value', '1', '--elapsed', '30']).code, 2);
  assert.equal(exec(['check', SPEC, '--stage', '1', '--elapsed', '30']).code, 2);
});

test('reading file + --log appends one Deploy log row in the release-notes format, after the table', () => {
  const dir = makeDir('rg-log');
  const notes = readFileSync(join(EXAMPLE, 'release-notes.md'), 'utf8');
  write(dir, 'release-notes.md', notes);
  write(dir, 'reading.json', JSON.stringify({ value: 0.3, p95: '318 ms', events: 4120, alert: 'silent', start: '2026-11-30T10:02:00-03:00', end: '2026-12-01T10:10:00-03:00' }));
  const r = exec(['check', SPEC, '--stage', '1', '--reading-file', join(dir, 'reading.json'), '--log', join(dir, 'release-notes.md'),
    '--command', 'flagctl set reports.csvExport on --env prod --percent 10']);
  assert.equal(r.code, 0, r.err + r.out);
  const out = readFileSync(join(dir, 'release-notes.md'), 'utf8');
  const row = '| 1 | 2026-11-30T10:02:00-03:00 | 2026-12-01T10:10:00-03:00 | `flagctl set reports.csvExport on --env prod --percent 10` | 0.3% | 318 ms | silent | advance |';
  assert.ok(out.includes(`| closed |\n${row}\n\nTag`), out.slice(out.indexOf('## Deploy log')));
  assert.equal(out.length, notes.length + row.length + 1);
});

test('appendDeployLog replaces the template placeholder row and formats hold and rollback decisions', () => {
  const tpl = '## Deploy log\n\n| Stage | Start (ISO) | End (ISO) | Command | Error rate | p95 | Alert | Decision |\n|---|---|---|---|---|---|---|---|\n| <n> | <time> | <time> | `<command>` | <value> | <value> | <silent \\| fired> | <advance> |\n';
  const md = appendDeployLog(tpl, { stage: 1, start: 'a', end: 'b', command: 'x | y', errorRate: '0.1%', p95: 'not read', alert: 'not read', decision: 'hold — 62 < 100 events' });
  assert.ok(!md.includes('<n>'));
  assert.ok(md.endsWith('| 1 | a | b | `x \\| y` | 0.1% | not read | not read | hold — 62 < 100 events |\n'), md);
  const p = readPlan(readFileSync(SPEC, 'utf8'));
  assert.equal(decide(p, { stage: 1, value: 3, elapsedMinutes: 30, incident: '42' }).logDecision, 'rolled back + incident #42');
  assert.equal(decide(p, { stage: 1, value: 3, elapsedMinutes: 30 }).logDecision, 'rolled back + incident pending');
  assert.throws(() => appendDeployLog('# Notes\n', {}), /Deploy log/);
  const dir = makeDir('rg-nolog');
  write(dir, 'notes.md', '# Notes\n');
  assert.equal(exec(['check', SPEC, '--stage', '1', '--value', '0.1', '--elapsed', '1440', '--log', join(dir, 'notes.md'), '--command', 'x']).code, 2);
  assert.equal(exec(['check', SPEC, '--stage', '1', '--value', '0.1', '--elapsed', '1440', '--log', join(dir, 'notes.md')]).code, 2);
});

test('--help documents every exit code', () => {
  const r = exec(['--help']);
  assert.equal(r.code, 0);
  for (const s of ['0 advance', '1 rollback', '2 ', '3 hold']) assert.ok(r.out.includes(s), s);
});

// Lines of every `run: |` block in a workflow (indentation-based; enough for the template's own style).
function runBlocks(yml) {
  const lines = yml.split('\n');
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)(?:- )?run:\s*(\|)?\s*(.*)$/);
    if (!m) continue;
    if (!m[2]) { blocks.push([m[3]]); continue; }
    const indent = lines[i].search(/\S/);
    const body = [];
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[j].trim() !== '' && lines[j].search(/\S/) <= indent) break;
      body.push(lines[j]);
    }
    blocks.push(body);
  }
  return blocks;
}

test('deploy-canary.yml: triggers, environment, gate calls, rollback branch, ADAPT markers, no ${{ }} inside run', () => {
  const yml = readFileSync(TEMPLATE_YML, 'utf8');
  assert.ok(!yml.includes('\t'), 'no tabs in YAML');
  for (const s of ['workflow_dispatch:', 'tags:', 'environment: production', 'release-gate.mjs" plan', 'release-gate.mjs" check',
    'permissions:', 'contents: read', 'cancel-in-progress: false', 'timeout-minutes:', 'actions/checkout@v4', 'upload-artifact',
    'approval-check.mjs', '--require-baseline', 'MAX_JOB_MINUTES']) {
    assert.ok(yml.includes(s), `missing: ${s}`);
  }
  assert.ok((yml.match(/ADAPT/g) || []).length >= 5, 'ADAPT markers');
  const blocks = runBlocks(yml);
  assert.ok(blocks.length >= 4);
  for (const b of blocks) for (const line of b) assert.ok(!line.includes('${{'), `\${{ }} inside run: ${line.trim()}`);
  const all = blocks.flat().join('\n');
  assert.match(all, /1\)[\s\S]*ROLLBACK_CMD[\s\S]*exit 1/, 'exit 1 runs the rollback command and fails');
  assert.match(all, /3\)/, 'exit 3 keeps holding');
  assert.ok(!/echo[^\n]*(TOKEN|SECRET)/.test(all), 'no secret echoed');
  // The plan job finds the release notes by their header Tag line; the worked example matches it.
  assert.ok(yml.includes('grep -lF "**Tag:** \\`$TAG\\`"'));
  assert.ok(readFileSync(join(EXAMPLE, 'release-notes.md'), 'utf8').includes('**Tag:** `v2.14.0`'));
});
