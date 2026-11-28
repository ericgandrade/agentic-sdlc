import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FLOORS, checkEvals } from '../eval-check.mjs';
import { makeDir, write, cleanup } from './helpers.mjs';

after(cleanup);

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, '..', 'eval-check.mjs');

function exec(cwd, ...args) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

const evalItem = (i) => ({ id: i, prompt: `prompt ${i}`, expected_output: `output ${i}`, expectations: [`check ${i}`] });
const evals = (name, n = 3) => ({ skill_name: name, evals: Array.from({ length: n }, (_, i) => evalItem(i + 1)) });
const queries = (pos, neg) => [
  ...Array.from({ length: pos }, (_, i) => ({ id: `p${i}`, query: `positive ${i}`, should_trigger: true })),
  ...Array.from({ length: neg }, (_, i) => ({ id: `n${i}`, query: `negative ${i}`, should_trigger: false })),
];
const trigger = (name, pos = 8, neg = 8) => ({ skill_name: name, queries: queries(pos, neg) });

// A repo with skills/<name>/evals/*.json and a bundles.json naming `bundle` as the agentic-sdlc bundle.
function repo(skills, bundle = Object.keys(skills)) {
  const root = makeDir('evals');
  write(root, 'bundles.json', JSON.stringify({ bundles: { 'agentic-sdlc': { skills: bundle } } }));
  for (const [name, s] of Object.entries(skills)) {
    write(root, `skills/${name}/SKILL.md`, `---\nname: ${name}\n---\n`);
    if (s.evals !== null) write(root, `skills/${name}/evals/evals.json`, typeof s.evals === 'string' ? s.evals : JSON.stringify(s.evals ?? evals(name)));
    if (s.trigger !== null) write(root, `skills/${name}/evals/trigger-eval.json`, typeof s.trigger === 'string' ? s.trigger : JSON.stringify(s.trigger ?? trigger(name)));
  }
  return root;
}

const rules = (r) => r.errors.map((e) => `${e.rule} ${e.skill}`).sort();

test('floors are the documented values', () => {
  assert.deepEqual(FLOORS, { evals: 3, queries: 16, sideShare: 0.25 });
});

test('complete eval sets pass with exit 0', () => {
  const root = repo({ alpha: {}, beta: {} });
  const r = checkEvals({ cwd: root });
  assert.deepEqual(r.errors, []);
  assert.equal(r.skills.length, 2);
  assert.equal(exec(root).code, 0);
  const cli = exec(root, '--json');
  assert.equal(JSON.parse(cli.stdout).ok, true);
});

test('trigger-eval.json may be a bare list of queries', () => {
  const root = repo({ alpha: { trigger: queries(8, 8) } });
  assert.deepEqual(checkEvals({ cwd: root }).errors, []);
});

test('missing eval fields fail (EV02) even outside the bundle', () => {
  const bad = evals('alpha');
  delete bad.evals[0].expected_output;
  bad.evals[1].expectations = [];
  const root = repo({ alpha: { evals: bad } }, []);
  const r = checkEvals({ cwd: root });
  assert.deepEqual(rules(r), ['EV02 alpha', 'EV02 alpha']);
  assert.equal(exec(root).code, 1);
});

test('trigger query without a boolean should_trigger fails (EV04)', () => {
  const t = trigger('alpha');
  t.queries[0].should_trigger = 'yes';
  delete t.queries[1].query;
  const root = repo({ alpha: { trigger: t } });
  assert.deepEqual(rules(checkEvals({ cwd: root })), ['EV04 alpha', 'EV04 alpha']);
});

test('bundle skill below the floors fails; a non-bundle skill is only listed', () => {
  const root = repo({
    inside: { evals: evals('inside', 2), trigger: trigger('inside', 6, 6) },
    outside: { evals: evals('outside', 2), trigger: trigger('outside', 6, 6) },
  }, ['inside']);
  const r = checkEvals({ cwd: root });
  assert.deepEqual(rules(r), ['EV03 inside', 'EV05 inside']);
  assert.deepEqual(r.belowFloor.map((b) => b.skill).sort(), ['inside', 'outside']);
  const cli = exec(root);
  assert.equal(cli.code, 1);
  assert.match(cli.stdout, /outside/);
});

test('one-sided trigger set fails (EV05): each side needs 25% of the queries', () => {
  const root = repo({ alpha: { trigger: trigger('alpha', 14, 3) } });
  const r = checkEvals({ cwd: root });
  assert.deepEqual(rules(r), ['EV05 alpha']);
  assert.match(r.errors[0].message, /negatives/);
});

test('missing eval file fails for a bundle skill (EV01), is listed otherwise', () => {
  const root = repo({ inside: { trigger: null }, outside: { evals: null } }, ['inside']);
  const r = checkEvals({ cwd: root });
  assert.deepEqual(rules(r), ['EV01 inside']);
  assert.deepEqual(r.belowFloor.map((b) => [b.skill, b.bundle]), [['inside', true], ['outside', false]]);
});

test('bundle names a skill with no folder: EV01', () => {
  const root = repo({ alpha: {} }, ['alpha', 'ghost']);
  assert.deepEqual(rules(checkEvals({ cwd: root })), ['EV01 ghost']);
});

test('malformed JSON exits 2', () => {
  const root = repo({ alpha: { evals: '{ not json' } });
  const cli = exec(root);
  assert.equal(cli.code, 2);
  assert.match(cli.stderr, /evals\.json/);
});

test('no bundles.json: every skill is held to the floors', () => {
  const root = repo({ alpha: { evals: evals('alpha', 2) } });
  const r1 = checkEvals({ cwd: root, bundle: 'missing.json' });
  assert.deepEqual(rules(r1), ['EV03 alpha']);
  assert.equal(r1.bundle, null);
});

const result = (name, passed, total) => ({ skill_name: name, results: [], summary: { total, passed, failed: total - passed } });

test('--results: pass rate at or above the threshold passes', () => {
  const root = repo({ alpha: {}, beta: {} });
  write(root, 'out/alpha.json', JSON.stringify(result('alpha', 16, 20)));
  write(root, 'out/beta.json', JSON.stringify(result('beta', 20, 20)));
  const r = checkEvals({ cwd: root, results: 'out' });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.results.map((x) => [x.skill, x.passRate]), [['alpha', 0.8], ['beta', 1]]);
  assert.equal(exec(root, '--results', 'out').code, 0);
});

test('--results: pass rate below the threshold fails (EV06); --threshold changes the bar', () => {
  const root = repo({ alpha: {} });
  write(root, 'out/alpha.json', JSON.stringify(result('alpha', 15, 20)));
  assert.deepEqual(rules(checkEvals({ cwd: root, results: 'out' })), ['EV06 alpha']);
  assert.equal(exec(root, '--results', 'out').code, 1);
  assert.equal(exec(root, '--results', 'out', '--threshold', '0.7').code, 0);
});

test('--results: a bundle skill with no result file fails (EV07)', () => {
  const root = repo({ alpha: {}, beta: {} }, ['alpha', 'beta']);
  write(root, 'out/alpha.json', JSON.stringify(result('alpha', 20, 20)));
  assert.deepEqual(rules(checkEvals({ cwd: root, results: 'out' })), ['EV07 beta']);
});

test('--results: bad input exits 2 (threshold out of range, empty dir, zero total, bad JSON)', () => {
  const root = repo({ alpha: {} });
  write(root, 'out/alpha.json', JSON.stringify(result('alpha', 20, 20)));
  assert.equal(exec(root, '--results', 'out', '--threshold', '1.5').code, 2);
  assert.equal(exec(root, '--results', 'out', '--threshold', 'high').code, 2);
  write(root, 'empty/README.txt', 'no json');
  assert.equal(exec(root, '--results', 'empty').code, 2);
  assert.equal(exec(root, '--results', 'nowhere').code, 2);
  write(root, 'zero/alpha.json', JSON.stringify(result('alpha', 0, 0)));
  assert.equal(exec(root, '--results', 'zero').code, 2);
  write(root, 'broken/alpha.json', '{');
  assert.equal(exec(root, '--results', 'broken').code, 2);
});

test('--help prints usage and exits 0', () => {
  const cli = exec(makeDir('help'), '--help');
  assert.equal(cli.code, 0);
  assert.match(cli.stdout, /Usage: node eval-check\.mjs/);
});
