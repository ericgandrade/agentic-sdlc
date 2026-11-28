#!/usr/bin/env node
// review-route — prints, per review lens, which host and model runs it and how. Reads the opt-in key
// "review.secondModel" in .agentic-sdlc/config.json; absent → every lens runs on the primary model.
// Only L2–L4 may move: L1 (spec compliance) gates stage 2, so one model reads the spec in every round.

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXIT, InputError, parseArgs, report, run } from './lib/cli.mjs';

export const LENSES = Object.freeze(['L1', 'L2', 'L3', 'L4']);
const MOVABLE = new Set(['L2', 'L3', 'L4']);

// How each host runs one lens on a named model. `sub`: in-session subagent with a model choice (used
// when the host is also the primary). `cli`: a separate non-interactive process, read-only.
// null: the host has no model switch the method can drive; the lens stays on the primary.
export const HOSTS = Object.freeze({
  'claude-code': {
    sub: (m) => `Agent tool with model: ${m}`,
    cli: (m) => `claude -p --model ${m} --permission-mode plan`,
  },
  opencode: {
    sub: (m) => `.opencode/agent/<lens>.md with mode: subagent, model: ${m}, edit: deny, bash: deny`,
    cli: (m) => `opencode run -m ${m} --agent <read-only lens agent>`,
  },
  codex: { cli: (m) => `codex exec -m ${m} -s read-only` },
  gemini: { cli: (m) => `gemini -m ${m} --approval-mode default -p <package>` },
  'copilot-cli': { cli: (m) => `copilot --model ${m} --deny-tool write --deny-tool shell -p <package>` },
  antigravity: null,
  cursor: null,
  adal: null,
});

const HELP = `Usage: node review-route.mjs [--host <primary-host>] [--json] [--help]

Prints, for lenses L1–L4, who runs each one: the primary model, or the second model set by the opt-in
key review.secondModel in .agentic-sdlc/config.json, for example
  {"review": {"secondModel": {"lens": "L4", "host": "codex", "model": "<id>"}}}
Opt-in: absent key → every lens on the primary. Only L2, L3 or L4 may move; L1 stays on the primary.
  --host  the primary host (default: the "Platform:" line in AGENTS.md); one of
          ${Object.keys(HOSTS).join(', ')}
Mode: subagent (same host, model override) · process (separate CLI, read-only) · primary.
A host without a model switch keeps the lens on the primary and says so.
Rules: RR01 lens not L1–L4 · RR02 L1 requested · RR03 host unknown.
Exit codes: 0 route printed · 1 a rule failed · 2 config unparsable or malformed, or --host unknown.`;

function readConfig(root) {
  const file = join(root, '.agentic-sdlc', 'config.json');
  if (!existsSync(file)) return undefined;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new InputError(`.agentic-sdlc/config.json: ${e.message}`);
  }
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.trim() !== '';

// Returns the validated secondModel object, or null when the opt-in key is absent. Shape errors → exit 2.
function secondModel(cfg) {
  if (cfg === undefined) return null;
  if (!isObj(cfg)) throw new InputError('config.json: the top level must be an object');
  if (cfg.review === undefined) return null;
  if (!isObj(cfg.review)) throw new InputError('config.json: "review" must be an object');
  const s = cfg.review.secondModel;
  if (s === undefined) return null;
  if (!isObj(s)) throw new InputError('config.json: "review.secondModel" must be an object');
  for (const k of ['lens', 'host', 'model']) {
    if (!isStr(s[k])) throw new InputError(`config.json: "review.secondModel.${k}" must be a non-empty string`);
  }
  return { lens: s.lens.trim(), host: s.host.trim(), model: s.model.trim() };
}

function platformHost(root) {
  const file = join(root, 'AGENTS.md');
  if (!existsSync(file)) return 'unknown';
  const m = readFileSync(file, 'utf8').match(/^\s*-?\s*Platform:\s*([\w-]+)/m);
  return m ? m[1] : 'unknown';
}

const primary = (lens, reason) => ({ lens, runOn: 'primary', host: null, model: null, mode: 'primary', how: null, reason });

// Returns { primaryHost, secondModel, lenses, errors }; throws InputError (exit 2).
export function route({ cwd = process.cwd(), host } = {}) {
  const root = resolve(cwd);
  if (host !== undefined && !(host in HOSTS)) throw new InputError(`--host ${host}: unknown host`);
  const primaryHost = host ?? platformHost(root);
  const s = secondModel(readConfig(root));
  const errors = [];
  if (s && !LENSES.includes(s.lens)) errors.push({ rule: 'RR01', message: `lens ${s.lens} is not one of ${LENSES.join(', ')}` });
  else if (s && !MOVABLE.has(s.lens)) {
    errors.push({ rule: 'RR02', message: 'L1 (spec compliance) stays on the primary: its confirmed Critical ends the round before L2–L4, so one model reads the spec in every round' });
  }
  if (s && !(s.host in HOSTS)) errors.push({ rule: 'RR03', message: `host ${s.host} is not one of ${Object.keys(HOSTS).join(', ')}` });

  const lenses = LENSES.map((lens) => {
    if (!s || errors.length || lens !== s.lens) return primary(lens, null);
    const caps = HOSTS[s.host];
    if (!caps) return primary(lens, `host cannot switch model: ${s.host}`);
    const sameHost = s.host === primaryHost;
    if (sameHost && caps.sub) return { lens, runOn: 'second', host: s.host, model: s.model, mode: 'subagent', how: caps.sub(s.model), reason: null };
    if (caps.cli) return { lens, runOn: 'second', host: s.host, model: s.model, mode: 'process', how: caps.cli(s.model), reason: null };
    return primary(lens, `host cannot switch model: ${s.host}`);
  });
  return { primaryHost, secondModel: s, lenses, errors };
}

export async function main(argv = process.argv.slice(2), out = process.stdout) {
  const { flags } = parseArgs(argv);
  if (flags.help) {
    out.write(HELP + '\n');
    return EXIT.PASS;
  }
  const r = route({ host: typeof flags.host === 'string' ? flags.host : undefined });
  const ok = r.errors.length === 0;
  const lines = [`review-route: primary host ${r.primaryHost} · second model: ${r.secondModel ? `${r.secondModel.lens} → ${r.secondModel.host} ${r.secondModel.model}` : 'off'}`];
  for (const l of r.lenses) {
    if (l.runOn === 'second') lines.push(`  ${l.lens} · ${l.host} · ${l.model} · ${l.mode}: ${l.how} · record model: ${l.model}`);
    else lines.push(`  ${l.lens} · primary${l.reason ? ` (${l.reason}; record it in the Lenses row)` : ''}`);
  }
  for (const e of r.errors) lines.push(`FAIL ${e.rule}: ${e.message}`);
  lines.push(ok ? 'Result: PASS' : `Result: FAIL (${r.errors.length}); fix review.secondModel before dispatching any lens`);
  return report({ ok, json: Boolean(flags.json), result: r, lines }, out);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(() => main());
}
