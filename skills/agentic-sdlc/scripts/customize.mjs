#!/usr/bin/env node
// customize — turns a structured request into a correct extension skeleton under .agentic-sdlc/extensions/<name>/:
// extension.json (interface, kind, point, pinned sha256) plus the entry file (a skeleton, or a given file),
// then validates it with ext-check. The agent maps a plain-language request to these flags.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXIT, InputError, parseArgs, report, run } from './lib/cli.mjs';
import { normalize } from './lib/md.mjs';
import { INTERFACE_VERSION, POINTS, checkExtensions } from './ext-check.mjs';

const EXT_DIR = '.agentic-sdlc/extensions';
const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const CORE_DOD_KEYS = ['lint', 'typecheck', 'test', 'coverage', 'coverage_min'];
const ENTRY = { 'review-lens': 'lens.md', 'dod-check': 'checks.md', agent: 'agent.md' };

const HELP = `Usage: node customize.mjs --kind review-lens|dod-check|template|agent --name <kebab-name>
       [--attaches-to <point>] [--trigger "<one-line condition>"] [--from <entry-file>] [--force] [--core <skill-dir>] [--json] [--help]

Writes ${EXT_DIR}/<name>/extension.json and its entry file (a skeleton for the kind, or a copy of --from),
pins the entry's sha256 (LF line endings), then runs ext-check (interface ${INTERFACE_VERSION}) and prints the result.
  --attaches-to  optional; must equal the kind's point (${Object.entries(POINTS).map(([k, p]) => `${k} → ${p}`).join(', ')})
  --trigger      required for kind agent, refused for the others
  --from         a file inside the repository to use as the entry; a template keeps its file name, so a name
                 equal to a core template (for example pr-body.md) overrides it
  --force        overwrite an existing extension of that name; its version, interface and trigger are kept
                 unless given again, so --force --from <entry> re-pins an edited entry
Run from the repository root, like ext-check. Writes nothing outside ${EXT_DIR}/.
Exit codes: 0 written and ext-check passes for it · 1 written but ext-check refuses it (fix the named rule) ·
2 bad flags, existing extension without --force, or --from missing or outside the repository.`;

const title = (name) => name.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');

function skeleton(kind, name, trigger) {
  const t = title(name);
  if (kind === 'review-lens') {
    return `# Lens: ${t}

Extension lens for the \`review.lenses\` point. It runs after L1–L4 in its own fresh context and never replaces a core lens. Findings use the core format (\`references/review.md\` §1) with the prefix \`${name.slice(0, 2).toUpperCase()}-k\`.

**Receives:** <the diff, plus the files this lens needs>.

**Runs when:** <the condition>. Otherwise it reports \`not triggered\` and lists no checks.

## Checks

| ID | Check | Severity if FAIL |
|---|---|---|
| ${name.slice(0, 2).toUpperCase()}1 | <one observable check> | Important |

## Evidence

For each check, cite the file line or the command output with its exit code. A check that cannot run locally is \`declined to judge\` with the reason, never a pass.
`;
  }
  if (kind === 'dod-check') {
    return `# DoD check: ${t}

Extension for the \`dod.checks\` point. Each key below is one more Definition-of-Done row: same fingerprint, same exit-code rule, same staleness rule. Replace the command; it fails until then.

\`\`\`sdlc-dod
${name.replace(/-/g, '_')}: node -e "console.error('replace this command in ${EXT_DIR}/${name}/checks.md'); process.exit(1)"
\`\`\`
`;
  }
  if (kind === 'template') {
    return `# ${t}

<Template body: the headings and tables every ${t.toLowerCase()} must have.>
`;
  }
  return `# Agent — ${t}

**Kind:** extension specialist · **Trigger:** ${trigger} · **Report:** \`references/agents.md\` §Report contract

<One sentence: what this agent decides or produces.>

## Reads

- <the artifacts this agent needs, and nothing else>

## Never sees

The Developer's reasoning or chat.

## May do

- <actions inside the working tree: read, run local checks, write findings>

## Never

- Pushes, merges, deploys, releases or gives a sign-off; only the named human does (\`references/agents.md\` §Dispatch rules).
- Edits files outside its own report.

## Tools

Read and search · <commands it runs> · no edit, no commit, no push.

## Returns

<the report, in the core report contract>
`;
}

const inside = (base, target) => {
  const rel = relative(base, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};

function existingManifest(folder) {
  const p = join(folder, 'extension.json');
  if (!existsSync(p)) return {};
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return {};
  }
}

// Validates the request; returns { name, kind, point, entry, text, trigger, version, iface, folder }. Throws InputError.
// `root` is where .agentic-sdlc/ lives; `cwd` resolves a relative --from.
export function plan(flags, root, cwd = root) {
  const kind = flags.kind;
  if (!POINTS[kind]) throw new InputError(`--kind must be one of ${Object.keys(POINTS).join(', ')}`);
  const name = flags.name;
  if (typeof name !== 'string' || !KEBAB.test(name)) throw new InputError('--name must be a kebab-case name such as perf-lens');
  const point = POINTS[kind];
  if (flags['attaches-to'] !== undefined && flags['attaches-to'] !== point) {
    throw new InputError(`kind ${kind} attaches to ${point}, not ${flags['attaches-to']}`);
  }
  const folder = join(root, EXT_DIR, name);
  if (existsSync(folder) && !flags.force) throw new InputError(`${EXT_DIR}/${name} exists; pass --force to overwrite it`);
  const kept = existsSync(folder) ? existingManifest(folder) : {};
  const trigger = flags.trigger ?? (kind === 'agent' ? kept.trigger : undefined);
  if (kind === 'agent') {
    if (typeof trigger !== 'string' || !trigger.trim() || /[\r\n]/.test(trigger)) throw new InputError('kind agent needs --trigger "<one-line condition>"');
  } else if (trigger !== undefined) {
    throw new InputError('--trigger applies to kind agent only');
  }
  if (kind === 'dod-check' && CORE_DOD_KEYS.includes(name.replace(/-/g, '_'))) {
    throw new InputError(`--name ${name} reuses the core DoD key ${name.replace(/-/g, '_')}`);
  }
  let entry = ENTRY[kind] ?? `${name}.md`;
  let text;
  if (flags.from !== undefined) {
    const src = resolve(cwd, String(flags.from));
    if (!inside(root, src)) throw new InputError(`--from is outside the repository: ${flags.from}`);
    if (!existsSync(src) || !statSync(src).isFile()) throw new InputError(`--from file not found: ${flags.from}`);
    text = readFileSync(src, 'utf8');
    if (kind === 'template') entry = basename(src);
  } else {
    text = skeleton(kind, name, trigger);
  }
  const same = kept.kind === kind;
  return {
    name, kind, point, entry, text, trigger, folder,
    version: same && kept.version ? kept.version : '0.1.0',
    iface: same && kept.interface ? kept.interface : `^${INTERFACE_VERSION}`,
  };
}

export function writeExtension(p) {
  const text = normalize(p.text);
  const manifest = {
    name: p.name, version: p.version, interface: p.iface, kind: p.kind, entry: p.entry, attachesTo: p.point,
    ...(p.kind === 'agent' ? { trigger: p.trigger.trim() } : {}),
    sha256: createHash('sha256').update(text, 'utf8').digest('hex'),
  };
  mkdirSync(p.folder, { recursive: true });
  writeFileSync(join(p.folder, p.entry), text);
  writeFileSync(join(p.folder, 'extension.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

export async function main(argv = process.argv.slice(2), out = process.stdout) {
  const { flags } = parseArgs(argv, { booleans: ['json', 'help', 'force'] });
  if (flags.help) {
    out.write(HELP + '\n');
    return EXIT.PASS;
  }
  const cwd = process.cwd();
  const root = resolve(cwd);
  const p = plan(flags, root, cwd);
  const manifest = writeExtension(p);
  const core = typeof flags.core === 'string' ? resolve(cwd, flags.core) : undefined;
  const r = checkExtensions({ cwd: root, core });
  const mine = r.errors.filter((e) => e.extension === p.name);
  const others = r.errors.filter((e) => e.extension !== p.name);
  const ext = r.extensions.find((e) => e.name === p.name) ?? null;
  const lines = [
    `customize: wrote ${EXT_DIR}/${p.name}/extension.json and ${p.entry} (${p.kind} → ${p.point}, sha256 ${manifest.sha256.slice(0, 12)})`,
    ...mine.map((e) => `FAIL ${e.rule} ${e.extension}: ${e.message}`),
    ...others.map((e) => `note: other extension refused: ${e.rule} ${e.extension}: ${e.message}`),
    mine.length ? `Result: FAIL (${mine.length}); fix the rule, then re-pin with customize --force --from <entry>`
      : `Result: PASS; edit ${p.entry}, re-pin, run ext-check, and commit both files for CODEOWNERS review`,
  ];
  return report({ ok: mine.length === 0, json: Boolean(flags.json), result: { manifest, extension: ext, errors: mine, otherErrors: others }, lines }, out);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(() => main());
}
