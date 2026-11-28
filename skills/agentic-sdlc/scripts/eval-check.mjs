#!/usr/bin/env node
// eval-check — deterministic check of every skill's eval sets (no model needed), plus an optional
// pass-rate gate over result files written by the skill-creator trigger-eval runner (scripts/run_eval.py).

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXIT, InputError, parseArgs, report, run } from './lib/cli.mjs';

// Floors. evals: the skill-creator workflow starts a skill with 2–3 test prompts; 3 is the top of that range.
// queries: the skill-creator workflow asks for about 20 trigger queries and every bundle skill has at least 16.
// sideShare: each of positives and negatives must be at least 25% of the queries, so a description that
// always or never triggers scores at most 0.75 and cannot reach the default 0.8 threshold.
export const FLOORS = Object.freeze({ evals: 3, queries: 16, sideShare: 0.25 });
export const DEFAULT_THRESHOLD = 0.8;
const BUNDLE_KEY = 'agentic-sdlc';

const HELP = `Usage: node eval-check.mjs [--skills <dir>] [--bundle <file>] [--results <dir> [--threshold <0..1>]] [--json] [--help]

Validates skills/*/evals/evals.json and skills/*/evals/trigger-eval.json without running a model.
  --skills     skills directory (default skills)
  --bundle     bundles file whose "${BUNDLE_KEY}" bundle lists the skills held to the floors (default bundles.json;
               when the file is absent every skill is held to them)
  --results    directory of run_eval.py result files (*.json: skill_name, summary.passed, summary.total);
               fails when a skill's pass rate is below --threshold (default ${DEFAULT_THRESHOLD})
Rules: EV01 eval file missing · EV02 eval without prompt, expected_output or non-empty expectations ·
EV03 fewer than ${FLOORS.evals} evals · EV04 trigger query without query text or boolean should_trigger ·
EV05 fewer than ${FLOORS.queries} trigger queries, or positives or negatives under ${FLOORS.sideShare * 100}% ·
EV06 pass rate below threshold · EV07 bundle skill without a result file.
EV02 and EV04 fail for every skill; EV01, EV03, EV05 and EV07 fail only for bundle skills (others are listed).
Exit codes: 0 pass · 1 a rule failed · 2 malformed JSON, missing directory, bad threshold or empty results.`;

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new InputError(`${path}: ${e.message}`);
  }
}

function bundleSkills(path) {
  if (!existsSync(path)) return null;
  const skills = readJson(path)?.bundles?.[BUNDLE_KEY]?.skills;
  if (!Array.isArray(skills)) throw new InputError(`${path}: bundles.${BUNDLE_KEY}.skills is not a list`);
  return skills;
}

const text = (v) => typeof v === 'string' && v.trim() !== '';

// Checks one skill folder; returns { info, errors, floor } where floor lists unmet floors (EV01/03/05).
function checkSkill(name, dir) {
  const errors = [];
  const floor = [];
  const info = { skill: name, evals: 0, queries: 0, positives: 0, negatives: 0 };
  const evalsPath = join(dir, 'evals', 'evals.json');
  const triggerPath = join(dir, 'evals', 'trigger-eval.json');

  if (!existsSync(evalsPath)) floor.push({ rule: 'EV01', message: 'evals/evals.json missing' });
  else {
    const doc = readJson(evalsPath);
    const list = Array.isArray(doc) ? doc : doc?.evals;
    if (!Array.isArray(list)) throw new InputError(`${evalsPath}: no "evals" list`);
    info.evals = list.length;
    list.forEach((e, i) => {
      const missing = ['prompt', 'expected_output'].filter((k) => !text(e?.[k]));
      if (!Array.isArray(e?.expectations) || e.expectations.length === 0) missing.push('expectations');
      if (missing.length) errors.push({ rule: 'EV02', message: `eval ${e?.id ?? i + 1}: missing ${missing.join(', ')}` });
    });
    if (list.length < FLOORS.evals) floor.push({ rule: 'EV03', message: `${list.length} evals, floor ${FLOORS.evals}` });
  }

  if (!existsSync(triggerPath)) floor.push({ rule: 'EV01', message: 'evals/trigger-eval.json missing' });
  else {
    const doc = readJson(triggerPath);
    const list = Array.isArray(doc) ? doc : doc?.queries;
    if (!Array.isArray(list)) throw new InputError(`${triggerPath}: no "queries" list`);
    info.queries = list.length;
    list.forEach((q, i) => {
      if (!text(q?.query) || typeof q?.should_trigger !== 'boolean') {
        errors.push({ rule: 'EV04', message: `query ${q?.id ?? i + 1}: needs query text and a boolean should_trigger` });
      }
    });
    info.positives = list.filter((q) => q?.should_trigger === true).length;
    info.negatives = list.filter((q) => q?.should_trigger === false).length;
    const short = [];
    if (list.length < FLOORS.queries) short.push(`${list.length} queries, floor ${FLOORS.queries}`);
    const side = FLOORS.sideShare * list.length;
    if (info.positives < side || info.positives === 0) short.push(`${info.positives} positives, need ${Math.ceil(side) || 1}`);
    if (info.negatives < side || info.negatives === 0) short.push(`${info.negatives} negatives, need ${Math.ceil(side) || 1}`);
    if (short.length) floor.push({ rule: 'EV05', message: short.join('; ') });
  }
  return { info, errors, floor };
}

// Reads run_eval.py result files; returns [{ skill, passed, total, passRate, file }] (one per skill).
function readResults(dir) {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new InputError(`results directory not found: ${dir}`);
  const files = readdirSync(dir).filter((n) => n.endsWith('.json')).sort();
  if (files.length === 0) throw new InputError(`no result files (*.json) in ${dir}`);
  const bySkill = new Map();
  for (const f of files) {
    const path = join(dir, f);
    const doc = readJson(path);
    const total = doc?.summary?.total;
    const passed = doc?.summary?.passed;
    if (!Number.isInteger(total) || !Number.isInteger(passed) || total <= 0 || passed < 0 || passed > total) {
      throw new InputError(`${path}: summary.passed and summary.total (> 0) are required`);
    }
    const skill = text(doc.skill_name) ? doc.skill_name : basename(f, '.json');
    const prev = bySkill.get(skill) ?? { skill, passed: 0, total: 0, files: [] };
    prev.passed += passed;
    prev.total += total;
    prev.files.push(f);
    bySkill.set(skill, prev);
  }
  return [...bySkill.values()].map((r) => ({ ...r, passRate: Math.round((r.passed / r.total) * 1000) / 1000 }));
}

function parseThreshold(value) {
  if (value === undefined) return DEFAULT_THRESHOLD;
  const n = Number(value);
  if (typeof value !== 'string' || value.trim() === '' || !Number.isFinite(n) || n < 0 || n > 1) {
    throw new InputError(`--threshold must be a number between 0 and 1, got ${value}`);
  }
  return n;
}

// Returns { bundle, skills, belowFloor, results, threshold, errors }; throws InputError (exit 2).
export function checkEvals({ cwd = process.cwd(), skills = 'skills', bundle = 'bundles.json', results, threshold } = {}) {
  const root = resolve(cwd);
  const skillsDir = resolve(root, skills);
  if (!existsSync(skillsDir) || !statSync(skillsDir).isDirectory()) throw new InputError(`skills directory not found: ${skills}`);
  const members = bundleSkills(resolve(root, bundle));
  const inBundle = (name) => members === null || members.includes(name);
  const bar = parseThreshold(threshold);

  const names = readdirSync(skillsDir).filter((n) => statSync(join(skillsDir, n)).isDirectory()).sort();
  const errors = [];
  const belowFloor = [];
  const infos = [];
  for (const name of names) {
    const { info, errors: errs, floor } = checkSkill(name, join(skillsDir, name));
    infos.push(info);
    errors.push(...errs.map((e) => ({ ...e, skill: name })));
    if (floor.length) {
      belowFloor.push({ skill: name, bundle: inBundle(name), reasons: floor.map((f) => `${f.rule} ${f.message}`) });
      if (inBundle(name)) errors.push(...floor.map((f) => ({ ...f, skill: name })));
    }
  }
  for (const name of members ?? []) {
    if (!names.includes(name)) errors.push({ rule: 'EV01', skill: name, message: `bundle skill has no folder in ${skills}` });
  }

  let res = null;
  if (results !== undefined) {
    res = readResults(resolve(root, results));
    for (const r of res) {
      if (r.passRate < bar) errors.push({ rule: 'EV06', skill: r.skill, message: `pass rate ${r.passRate} (${r.passed}/${r.total}) below ${bar}` });
    }
    const seen = new Set(res.map((r) => r.skill));
    for (const name of members ?? names) {
      if (!seen.has(name)) errors.push({ rule: 'EV07', skill: name, message: `no result file in ${results}` });
    }
  }
  return { bundle: members, skills: infos, belowFloor, results: res, threshold: res ? bar : null, errors };
}

export async function main(argv = process.argv.slice(2), out = process.stdout) {
  const { flags } = parseArgs(argv);
  if (flags.help) {
    out.write(HELP + '\n');
    return EXIT.PASS;
  }
  const str = (k) => (typeof flags[k] === 'string' ? flags[k] : undefined);
  if (flags.results === true) throw new InputError('--results needs a directory');
  if (flags.threshold === true) throw new InputError('--threshold needs a value');
  const r = checkEvals({ skills: str('skills'), bundle: str('bundle'), results: str('results'), threshold: str('threshold') });
  const ok = r.errors.length === 0;
  const scope = r.bundle ? `${r.bundle.length} in bundle ${BUNDLE_KEY}` : 'all held to floors (no bundle file)';
  const lines = [`eval-check: ${r.skills.length} skills · ${scope} · floors ${FLOORS.evals} evals, ${FLOORS.queries} queries, ${FLOORS.sideShare * 100}% per side`];
  for (const b of r.belowFloor.filter((x) => !x.bundle)) lines.push(`  below floor, not in bundle (listed only) ${b.skill}: ${b.reasons.join(' · ')}`);
  if (r.results) {
    for (const x of r.results) lines.push(`  result ${x.skill}: ${x.passed}/${x.total} = ${x.passRate} (threshold ${r.threshold})`);
  }
  for (const e of r.errors) lines.push(`FAIL ${e.rule} ${e.skill}: ${e.message}`);
  lines.push(ok ? 'Result: PASS' : `Result: FAIL (${r.errors.length})`);
  return report({ ok, json: Boolean(flags.json), result: r, lines }, out);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(() => main());
}
