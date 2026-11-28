import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readdirSync, readFileSync } from 'node:fs';
import { CORE_AGENTS, INTERFACE_VERSION, POINTS, checkExtensions, satisfies } from '../ext-check.mjs';
import { makeDir, write, cleanup } from './helpers.mjs';

after(cleanup);

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, '..', 'ext-check.mjs');
const SKILL = join(HERE, '..', '..');

const sha = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const LENS = '# Lens\n\nCheck one thing.\n';

function exec(cwd, ...args) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

// A core skill directory carrying every extension-point marker unless `skip` names one.
function core(skip = []) {
  const dir = makeDir('core');
  write(dir, 'SKILL.md', '# core\n');
  if (!skip.includes('review.lenses')) write(dir, 'references/review.md', '# Review\n<!-- ext:review.lenses -->\n');
  if (!skip.includes('dod.checks')) write(dir, 'references/verification.md', '# Verification\n<!-- ext:dod.checks -->\n');
  if (!skip.includes('templates')) write(dir, 'templates/README.md', '# Templates\n<!-- ext:templates -->\n');
  if (!skip.includes('agents')) write(dir, 'references/agents.md', '# Agents\n<!-- ext:agents -->\n');
  write(dir, 'templates/pr-body.md', '# PR\n');
  write(dir, 'agents/reviewer.md', CORE_REVIEWER);
  return dir;
}

// A project with one extension under .agentic-sdlc/extensions/<name>/; `manifest` overrides fields (null drops one).
function project(manifest = {}, { entry = 'lens.md', content = LENS, raw } = {}) {
  const root = makeDir('proj');
  const name = manifest.name ?? 'demo-lens';
  const base = {
    name, version: '0.1.0', interface: '^1.0.0', kind: 'review-lens',
    entry, attachesTo: 'review.lenses', sha256: sha(content ?? LENS),
  };
  const m = { ...base, ...manifest };
  for (const k of Object.keys(m)) if (m[k] === null) delete m[k];
  const dir = `.agentic-sdlc/extensions/${name}`;
  write(root, `${dir}/extension.json`, raw ?? JSON.stringify(m));
  if (content !== null) write(root, `${dir}/${entry}`, content);
  return root;
}

const rules = (r) => r.errors.map((e) => e.rule);

// A core agent brief in the shape of agents/*.md (H1 role, Reads, Never, Tools).
const CORE_REVIEWER = `# Agent — Reviewer

**Kind:** core, read-only · **Stage:** Test

Decides GO or NO-GO.

## Reads

- The diff.

## Never sees

The Developer's chat.

## May do

- Run the DoD commands.

## Never

- Edits code, tests, specs or plans; commits.
- Approves the PR: the human reviewer (engineer) approves.

## Tools

Read and search · run test scripts · git \`diff\` · no edit, no commit, no push.
`;

// An extension agent brief in the same shape; `drop` omits sections by title.
function brief({ title = 'Agent — Perf Analyst', mayDo = '- Run the benchmark script.', tools = 'Read and search · run `npm run bench` · no edit, no commit, no push.', never = '- Pushes, merges or deploys; gives a sign-off.', drop = [] } = {}) {
  const parts = [`# ${title}`, '', '**Kind:** extension specialist', '', 'Measures latency regressions.', ''];
  const sec = { Reads: '- The diff and the bench results.', 'May do': mayDo, Never: never, Tools: tools, Returns: 'A latency table.' };
  for (const [k, v] of Object.entries(sec)) if (!drop.includes(k)) parts.push(`## ${k}`, '', v, '');
  return parts.join('\n');
}

function agentProject(text, manifest = {}) {
  return project({ name: 'perf-analyst', kind: 'agent', attachesTo: 'agents', entry: 'agent.md', trigger: 'The diff touches a hot path listed in perf.md', sha256: sha(text), ...manifest },
    { entry: 'agent.md', content: text });
}

test('valid manifest, entry present and hash matching passes with exit 0', () => {
  const root = project();
  const r = checkExtensions({ cwd: root, core: core() });
  assert.deepEqual(r.errors, []);
  assert.equal(r.count, 1);
  assert.equal(r.extensions[0].entry, '.agentic-sdlc/extensions/demo-lens/lens.md');
  assert.equal(r.extensions[0].layer, 'project');
  const cli = exec(root, '--core', core(), '--json');
  assert.equal(cli.code, 0, cli.stdout + cli.stderr);
  assert.equal(JSON.parse(cli.stdout).interface, INTERFACE_VERSION);
});

test('EX01: interface missing or not a caret range', () => {
  assert.deepEqual(rules(checkExtensions({ cwd: project({ interface: null }), core: core() })), ['EX01']);
  assert.deepEqual(rules(checkExtensions({ cwd: project({ interface: '1.0.0' }), core: core() })), ['EX01']);
  assert.equal(exec(project({ interface: null }), '--core', core()).code, 1);
});

test('EX02: ^2.0.0 against core 1.0.0 is incompatible; caret keeps the major and needs minor.patch at least', () => {
  assert.deepEqual(rules(checkExtensions({ cwd: project({ interface: '^2.0.0' }), core: core() })), ['EX02']);
  assert.equal(satisfies('1.0.0', '^1.0.0'), true);
  assert.equal(satisfies('1.2.0', '^1.1.5'), true);
  assert.equal(satisfies('1.1.4', '^1.1.5'), false);
  assert.equal(satisfies('1.0.0', '^1.1.0'), false);
  assert.equal(satisfies('2.0.0', '^1.0.0'), false);
});

test('EX03: kind outside {review-lens, dod-check, template, agent}', () => {
  const r = checkExtensions({ cwd: project({ kind: 'hook' }), core: core() });
  assert.deepEqual(rules(r), ['EX03']);
});

test('EX04: entry file missing, or escaping the extension folder', () => {
  assert.deepEqual(rules(checkExtensions({ cwd: project({}, { content: null }), core: core() })), ['EX04']);
  assert.deepEqual(rules(checkExtensions({ cwd: project({ entry: '../../../x.md' }, { content: null }), core: core() })), ['EX04']);
});

test('EX05: attachesTo marker absent from core files, or not matching the kind', () => {
  assert.deepEqual(rules(checkExtensions({ cwd: project(), core: core(['review.lenses']) })), ['EX05']);
  assert.deepEqual(rules(checkExtensions({ cwd: project({ attachesTo: 'dod.checks' }), core: core() })), ['EX05']);
});

test('EX06: sha256 mismatch or missing', () => {
  assert.deepEqual(rules(checkExtensions({ cwd: project({ sha256: sha('other') }), core: core() })), ['EX06']);
  assert.deepEqual(rules(checkExtensions({ cwd: project({ sha256: null }), core: core() })), ['EX06']);
  // Line endings do not change the pin: CRLF checkouts hash like LF.
  const crlf = '# Lens\r\n\r\nCheck one thing.\r\n';
  assert.deepEqual(rules(checkExtensions({ cwd: project({ sha256: sha(LENS) }, { content: crlf }), core: core() })), []);
});

test('EX07: name or version missing', () => {
  assert.deepEqual(rules(checkExtensions({ cwd: project({ version: null }), core: core() })), ['EX07']);
});

test('no .agentic-sdlc/extensions/ directory passes with extensions: 0', () => {
  const root = makeDir('empty');
  const r = exec(root, '--core', core());
  assert.equal(r.code, 0);
  assert.match(r.stdout, /extensions: 0/);
});

test('malformed JSON exits 2', () => {
  const r = exec(project({}, { raw: '{"name": ' }), '--core', core());
  assert.equal(r.code, 2);
  assert.match(r.stderr, /extension\.json/);
});

test('precedence: a project extension overrides a team extension of the same name', () => {
  const root = project();
  const teamLens = '# Team lens\n';
  write(root, 'team-ext/demo-lens/extension.json', JSON.stringify({
    name: 'demo-lens', version: '0.0.9', interface: '^1.0.0', kind: 'review-lens',
    entry: 'lens.md', attachesTo: 'review.lenses', sha256: sha(teamLens),
  }));
  write(root, 'team-ext/demo-lens/lens.md', teamLens);
  write(root, '.agentic-sdlc/config.json', JSON.stringify({ extensions: { team: 'team-ext' } }));
  const r = checkExtensions({ cwd: root, core: core() });
  assert.deepEqual(r.errors, []);
  assert.equal(r.count, 1);
  assert.equal(r.extensions[0].layer, 'project');
  assert.equal(r.extensions[0].version, '0.1.0');
  assert.deepEqual(r.extensions[0].overrides, ['team']);
});

test('precedence: a template extension named like a core template overrides the core one', () => {
  const body = '# Our PR body\n';
  const root = project({ name: 'pr-body', kind: 'template', attachesTo: 'templates', entry: 'pr-body.md', sha256: sha(body) },
    { entry: 'pr-body.md', content: body });
  const r = checkExtensions({ cwd: root, core: core() });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.extensions[0].overrides, ['core']);
});

test('a team directory outside the repository is refused with exit 2', () => {
  const root = project();
  write(root, '.agentic-sdlc/config.json', JSON.stringify({ extensions: { team: '../elsewhere' } }));
  assert.equal(exec(root, '--core', core()).code, 2);
});

test('--point lists only the extensions attached to that point', () => {
  const root = project();
  const r = exec(root, '--core', core(), '--point', 'dod.checks', '--json');
  assert.equal(r.code, 0);
  assert.equal(JSON.parse(r.stdout).count, 0);
  assert.equal(JSON.parse(exec(root, '--core', core(), '--point', 'review.lenses', '--json').stdout).count, 1);
});

test('without a core skill directory the built-in point list is used', () => {
  const noCore = makeDir('vendored');
  const r = checkExtensions({ cwd: project(), core: noCore });
  assert.equal(r.core, 'builtin');
  assert.deepEqual(r.errors, []);
  assert.deepEqual(Object.values(POINTS).sort(), ['agents', 'dod.checks', 'review.lenses', 'templates']);
});

test('the shipped core carries every marker and the shipped example extension passes', () => {
  const r = exec(SKILL, '--dir', 'examples/extensions', '--json');
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.core, 'skill');
  assert.ok(out.count >= 1);
  assert.deepEqual(out.missingMarkers, []);
});

test('interface 1.1.0: a ^1.0.0 extension still passes, a ^1.1.0 one passes, ^1.2.0 is refused', () => {
  assert.equal(INTERFACE_VERSION, '1.1.0');
  assert.deepEqual(rules(checkExtensions({ cwd: project({ interface: '^1.0.0' }), core: core() })), []);
  assert.deepEqual(rules(checkExtensions({ cwd: project({ interface: '^1.1.0' }), core: core() })), []);
  assert.deepEqual(rules(checkExtensions({ cwd: project({ interface: '^1.2.0' }), core: core() })), ['EX02']);
});

test('agents point: a valid agent brief with a trigger passes and lists the trigger', () => {
  const text = brief();
  const r = checkExtensions({ cwd: agentProject(text), core: core() });
  assert.deepEqual(r.errors, []);
  assert.equal(r.extensions[0].attachesTo, 'agents');
  assert.equal(r.extensions[0].trigger, 'The diff touches a hot path listed in perf.md');
  assert.equal(r.extensions[0].valid, true);
  const cli = exec(agentProject(text), '--core', core(), '--point', 'agents');
  assert.equal(cli.code, 0, cli.stdout);
  assert.match(cli.stdout, /agents · perf-analyst@0\.1\.0 .*trigger: The diff touches/);
});

test('agents point: EX05 when references/agents.md lacks the marker; the core reports it missing', () => {
  const r = checkExtensions({ cwd: agentProject(brief()), core: core(['agents']) });
  assert.deepEqual(rules(r), ['EX05']);
  assert.deepEqual(r.missingMarkers, ['agents']);
});

test('EX08: an agent brief needs the H1 role, ## Reads, ## Tools, ## Never and a one-line trigger', () => {
  for (const drop of ['Reads', 'Tools', 'Never']) {
    assert.deepEqual(rules(checkExtensions({ cwd: agentProject(brief({ drop: [drop] })), core: core() })), ['EX08'], drop);
  }
  assert.deepEqual(rules(checkExtensions({ cwd: agentProject(brief({ title: 'Perf Analyst' })), core: core() })), ['EX08']);
  assert.deepEqual(rules(checkExtensions({ cwd: agentProject(brief(), { trigger: null }), core: core() })), ['EX08']);
  assert.deepEqual(rules(checkExtensions({ cwd: agentProject(brief(), { trigger: 'a\nb' }), core: core() })), ['EX08']);
  // "## Never sees" is not "## Never".
  const onlySees = brief({ drop: ['Never'] }).replace('## Reads', '## Never sees\n\nThe chat.\n\n## Reads');
  assert.deepEqual(rules(checkExtensions({ cwd: agentProject(onlySees), core: core() })), ['EX08']);
});

test('EX09: an agent brief that grants push, merge, deploy or sign-off authority is refused', () => {
  const grants = [
    { mayDo: '- Push the feature branch.' },
    { mayDo: '- Merge the PR when the checks are green.' },
    { mayDo: '- Deploy to staging.' },
    { mayDo: '- Give the Test sign-off.' },
    { mayDo: '- Approve the pull request.' },
    { tools: 'Read and search · git push · no edit' },
  ];
  for (const g of grants) assert.deepEqual(rules(checkExtensions({ cwd: agentProject(brief(g)), core: core() })), ['EX09'], JSON.stringify(g));
  // Negated or requested authority in the core style is not a grant.
  const ok = brief({ mayDo: '- Request a sign-off from the Tech Lead.\n- Never pushes.', tools: 'Read · run checks · no edit, no commit, no push' });
  assert.deepEqual(rules(checkExtensions({ cwd: agentProject(ok), core: core() })), []);
});

test('EX09: a new agent keeps the authority Never (push, merge, deploy); an override keeps every core Never item', () => {
  assert.deepEqual(rules(checkExtensions({ cwd: agentProject(brief({ never: '- Edits production data.' })), core: core() })), ['EX09']);
  // Override of the core Reviewer: every core Never bullet must stay.
  const core1 = CORE_REVIEWER;
  const kept = core1.replace('## Never\n', '## Never\n\n- Runs a benchmark on shared hardware.\n');
  const r1 = checkExtensions({ cwd: agentProject(kept, { name: 'reviewer' }), core: core() });
  assert.deepEqual(rules(r1), []);
  assert.deepEqual(r1.extensions[0].overrides, ['core']);
  const removed = core1.replace('- Approves the PR: the human reviewer (engineer) approves.\n', '');
  assert.deepEqual(rules(checkExtensions({ cwd: agentProject(removed, { name: 'reviewer' }), core: core() })), ['EX09']);
  // Without a core skill directory a core agent's Never cannot be compared; a new agent still keeps the authority rule.
  const vendored = makeDir('vendored');
  const r2 = checkExtensions({ cwd: agentProject(removed, { name: 'reviewer' }), core: vendored });
  assert.deepEqual(rules(r2), []);
  assert.deepEqual(r2.extensions[0].overrides, ['core']);
  assert.deepEqual(rules(checkExtensions({ cwd: agentProject(brief({ never: '- Edits production data.' })), core: vendored })), ['EX09']);
  assert.deepEqual(rules(checkExtensions({ cwd: agentProject(brief({ mayDo: '- Deploy to staging.' })), core: vendored })), ['EX09']);
});

test('EX09 on the shipped core briefs as overrides: only the real push and deploy grants are refused', () => {
  const refused = [];
  for (const f of readdirSync(join(SKILL, 'agents')).filter((x) => x.endsWith('.md'))) {
    const text = readFileSync(join(SKILL, 'agents', f), 'utf8');
    const r = checkExtensions({ cwd: agentProject(text, { name: f.slice(0, -3) }), core: SKILL });
    assert.ok(r.errors.every((e) => e.rule === 'EX09'), `${f}: ${JSON.stringify(r.errors)}`);
    if (r.errors.length) refused.push(f.slice(0, -3));
  }
  // Developer may push in attended mode and the Release Engineer deploys: an extension never holds that authority.
  assert.deepEqual(refused.sort(), ['developer', 'release-engineer']);
  // "merge and dedup findings" and "present the plan for the Design sign-off" are not grants.
  assert.deepEqual(rules(checkExtensions({ cwd: agentProject(brief({ mayDo: '- Merge and dedup findings.\n- Present the plan for the Design sign-off.' })), core: core() })), []);
});

test('CORE_AGENTS lists exactly the shipped agents/*.md briefs', () => {
  const shipped = readdirSync(join(SKILL, 'agents')).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort();
  assert.deepEqual([...CORE_AGENTS].sort(), shipped);
});

test('each extension carries valid: false when a rule refuses it, true otherwise', () => {
  const r = checkExtensions({ cwd: project({ sha256: sha('other') }), core: core() });
  assert.equal(r.extensions[0].valid, false);
});

test('the shipped core carries the agents marker and ships an agent example', () => {
  const r = checkExtensions({ cwd: SKILL, dir: 'examples/extensions' });
  assert.deepEqual(r.missingMarkers, []);
  assert.ok(r.extensions.some((e) => e.kind === 'agent'), 'shipped agent example missing');
});

test('--help prints usage and exits 0', () => {
  const r = exec(makeDir('help'), '--help');
  assert.equal(r.code, 0);
  assert.match(r.stdout, /Usage: node ext-check\.mjs/);
});
