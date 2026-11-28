#!/usr/bin/env node
// release-gate — canary plan and per-stage decision from spec.md ## Release & observability (mechanisms 12.1, 12.3).
// `plan` turns the spec's Alert, Rollout and Rollback command rows into stages; `check` judges one metric
// reading against the spec threshold, the release-ops stage table and the hold rule. Dependency-free, Node >= 18.

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXIT, InputError, parseArgs, report, run } from './lib/cli.mjs';
import { findSection, normalize, parseSections, parseTables, readMarkdownFile } from './lib/md.mjs';

const HELP = `Usage: node release-gate.mjs plan <spec.md> [--json]
       node release-gate.mjs check <spec.md> --stage <n> (--value <n> | --reading-file <json>) [options]

plan   reads ## Release & observability (Alert, Rollout, Rollback command) and ## Rollback (Verify) and prints
       the canary plan: metric, comparator, threshold, unit, alert window, flag, stages, rollback and verify
       commands. Each stage maps to the first release-ops stage row with equal or higher exposure
       (≤ 1% row 1 · 30 min, ≤ 10% row 2 · 60 min, else row 3 · 24 h); watch = max(spec window, row minimum).
       A flag-only rollout is one stage at 100%.
check  decides one stage from a reading, in this order (references/deployment-strategies.md §4):
       rollback  alert fired, or the value breaches the spec threshold, or (with a baseline) a % value
                 > baseline + 0.5 pp or a ms/s value > baseline × 1.10
       hold      watch window not elapsed or start unknown, events < 100, signal gap > 5 min, no value;
                 at 2 × watch the result says escalate (Release Owner chooses; roll back is the default)
       advance   otherwise; "closed" on the last stage
Options:
  --reading-file <json>  {value, baseline, events, gapMinutes, alert: fired|silent, p95, errorRate,
                         start, end} written by the pipeline's monitoring query; flags override fields.
                         value null or absent = the signal could not be read (hold).
  --value <n> --baseline <n> --events <n> --gap <min> --alert fired|silent
  --started <ISO> --now <ISO> | --elapsed <min>   watch elapsed time (default end/now − start)
  --require-baseline     no baseline in the reading → hold (CI uses it: no baseline, no advance)
  --log <release-notes.md> --command <deploy command> [--incident <n>]
                         append the decision row to ## Deploy log (rows: advance, closed,
                         hold — <reason>, rolled back + incident #n)
  --json, --help
Exit codes: 0 advance or closed (plan printed) · 1 rollback: run the rollback command now
            2 input missing or unparsable (no ## Release & observability, alert without a number and window,
              Alert or Rollout n/a, rollback not in backticks, bad flag) · 3 hold: keep watching`;

export const STAGE_ROWS = [
  { row: 1, maxExposure: 1, minWatch: 30 },
  { row: 2, maxExposure: 10, minWatch: 60 },
  { row: 3, maxExposure: 100, minWatch: 1440 },
];
export const MIN_EVENTS = 100;
export const MAX_GAP_MIN = 5;

const CMP_WORDS = [
  [/^(?:above|over|exceeds?|more than)$/i, '>'], [/^(?:below|under|less than|fewer than)$/i, '<'],
  [/^at least$/i, '>='], [/^at most$/i, '<='],
];
const CMP_SYM = { '≥': '>=', '≤': '<=' };
const UNIT_MIN = { s: 1 / 60, sec: 1 / 60, secs: 1 / 60, second: 1 / 60, seconds: 1 / 60, min: 1, mins: 1, minute: 1, minutes: 1, h: 60, hr: 60, hrs: 60, hour: 60, hours: 60, d: 1440, day: 1440, days: 1440 };
const TIME_UNIT = 's|secs?|seconds?|min|mins|minutes?|h|hrs?|hours?|d|days?';
const ALERT = new RegExp(String.raw`(>=|<=|[<>≥≤]|\b(?:above|over|exceeds?|more than|below|under|less than|fewer than|at least|at most)\b)\s*(\d+(?:\.\d+)?)\s*(%|[a-zA-Z/]+)?\s+(?:over|in|within|per|for)\s+(\d+(?:\.\d+)?)\s*(${TIME_UNIT})\b`, 'i');
const NA = /^\s*n\/a\b/i;
const SPAN = /`([^`]+)`/;

const minutes = (n, unit) => n * UNIT_MIN[unit.toLowerCase()];
const round = (n) => Math.round(n * 1e6) / 1e6;

function releaseRows(md) {
  const sec = findSection(md, /^release (&|and) observability\b/i);
  if (!sec) throw new InputError('spec has no ## Release & observability section');
  const t = parseTables(sec.body)[0];
  if (!t) throw new InputError('## Release & observability has no Item | Value table');
  const rows = Object.fromEntries(t.rows.map((r) => [String(r[0] || '').toLowerCase(), r[1] || '']));
  return (k) => { const key = Object.keys(rows).find((x) => x.startsWith(k)); return key ? rows[key].trim() : ''; };
}

function parseAlert(alert) {
  if (!alert) throw new InputError('Release & observability row "Alert" missing');
  if (NA.test(alert)) throw new InputError('Alert is n/a (nothing deployed): no canary to run; use the package profile in references/release-ops.md');
  const m = alert.match(ALERT);
  if (!m) throw new InputError(`Alert needs comparator + number + unit + window (e.g. "> 2% over 15 min"): "${alert}"`);
  let comparator = CMP_SYM[m[1]] || m[1];
  for (const [re, c] of CMP_WORDS) if (re.test(m[1])) comparator = c;
  const metric = alert.slice(0, m.index).replace(/[\s:·—-]+$/, '').trim();
  const channel = (alert.slice(m.index + m[0].length).match(/(?:→|->)\s*(.+)$/) || [])[1];
  return {
    metric: metric || null, comparator, threshold: Number(m[2]), unit: m[3] || '',
    alertWindowMinutes: round(minutes(Number(m[4]), m[5])), channel: channel ? channel.replace(/`/g, '').trim() : null,
  };
}

function parseRollout(rollout) {
  if (!rollout) throw new InputError('Release & observability row "Rollout" missing');
  if (NA.test(rollout)) throw new InputError('Rollout is n/a (nothing deployed): no canary to run');
  const flag = (rollout.match(/\bflag\s+`([^`]+)`/i) || [])[1] || null;
  const exposures = [...rollout.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map((m) => Number(m[1]));
  if (!exposures.length && !flag) throw new InputError(`Rollout names neither a flag nor percentage stages: "${rollout}"`);
  if (!exposures.length) exposures.push(100);
  if (exposures[exposures.length - 1] !== 100) throw new InputError(`Rollout stages must end at 100%: "${rollout}"`);
  for (let i = 1; i < exposures.length; i++) {
    if (exposures[i] <= exposures[i - 1]) throw new InputError(`Rollout stages must increase: "${rollout}"`);
  }
  const w = rollout.match(new RegExp(String.raw`(\d+(?:\.\d+)?)\s*(${TIME_UNIT})\s+watch|watch(?:\s+window)?\s+(?:of\s+)?(\d+(?:\.\d+)?)\s*(${TIME_UNIT})\b`, 'i'));
  const specWatch = w ? round(minutes(Number(w[1] || w[3]), w[2] || w[4])) : null;
  const stages = exposures.map((exposure, i) => {
    const row = STAGE_ROWS.find((r) => exposure <= r.maxExposure);
    return { stage: i + 1, exposure, row: row.row, watchMinutes: Math.max(specWatch || 0, row.minWatch), final: i === exposures.length - 1 };
  });
  return { flag, specWatchMinutes: specWatch, stages };
}

// The canary plan from spec text; throws InputError (exit 2) on anything missing or unparsable.
export function readPlan(specMd) {
  const md = normalize(specMd);
  const get = releaseRows(md);
  const rb = get('rollback command');
  const rbm = rb.match(SPAN);
  if (!rbm) throw new InputError(`Rollback command must be one command in backticks: "${rb}"`);
  const rollbackSec = parseSections(md).find((s) => /^rollback\b/i.test(s.title));
  const verifyLine = rollbackSec ? rollbackSec.body.split('\n').find((l) => /verif/i.test(l) && SPAN.test(l)) : null;
  return {
    ...parseAlert(get('alert')),
    signal: get('signal') || null,
    query: get('dashboard') || null,
    owner: get('owner') || null,
    ...parseRollout(get('rollout')),
    rollbackCommand: rbm[1].trim(),
    verifyCommand: verifyLine ? verifyLine.match(SPAN)[1].trim() : null,
  };
}

function breaches(cmp, value, limit) {
  switch (cmp) {
    case '>': return value > limit;
    case '>=': return value >= limit;
    case '<': return value < limit;
    default: return value <= limit; // '<='
  }
}

const fmt = (n, unit) => (unit === '%' || unit === '' ? `${n}${unit}` : `${n} ${unit}`);

// Decides one stage. reading: {stage, value, baseline, events, gapMinutes, alert, elapsedMinutes, incident}.
export function decide(plan, reading) {
  const st = plan.stages.find((s) => s.stage === Number(reading.stage));
  if (!st) throw new InputError(`--stage must be 1..${plan.stages.length}`);
  const { value, baseline, events, gapMinutes, alert, elapsedMinutes } = reading;
  const higherIsBad = plan.comparator.startsWith('>');
  let limit = plan.threshold;
  let baselineLimit = null;
  if (higherIsBad && Number.isFinite(baseline)) {
    if (plan.unit === '%') baselineLimit = round(baseline + 0.5);
    else if (/^(ms|s)$/i.test(plan.unit)) baselineLimit = round(baseline * 1.1);
    if (baselineLimit != null) limit = Math.min(limit, baselineLimit);
  }
  const rollback = [];
  const hold = [];
  if (String(alert || '').toLowerCase() === 'fired') rollback.push(`spec alert fired (${plan.channel || 'alert channel'})`);
  if (Number.isFinite(value)) {
    if (breaches(plan.comparator, value, plan.threshold)) rollback.push(`${fmt(value, plan.unit)} ${plan.comparator} spec threshold ${fmt(plan.threshold, plan.unit)}`);
    else if (baselineLimit != null && value > baselineLimit) rollback.push(`${fmt(value, plan.unit)} > baseline limit ${fmt(baselineLimit, plan.unit)} (${fmt(baseline, plan.unit)} ${plan.unit === '%' ? '+ 0.5 pp' : '× 1.10'})`);
  } else hold.push('no metric value (signal or query unreadable)');
  if (!Number.isFinite(elapsedMinutes)) hold.push('watch start unknown');
  else if (elapsedMinutes < st.watchMinutes) hold.push(`watch ${round(elapsedMinutes)} of ${st.watchMinutes} min elapsed`);
  if (reading.requireBaseline && !Number.isFinite(baseline)) hold.push('no baseline (release notes §Rollout baseline is required before stage 1)');
  if (Number.isFinite(events) && events < MIN_EVENTS) hold.push(`${events} < ${MIN_EVENTS} events`);
  if (Number.isFinite(gapMinutes) && gapMinutes > MAX_GAP_MIN) hold.push(`signal gap ${gapMinutes} > ${MAX_GAP_MIN} min`);

  let decision; let exitCode; let reasons; let logDecision;
  if (rollback.length) {
    decision = 'rollback'; exitCode = EXIT.FAIL; reasons = rollback;
    logDecision = `rolled back + incident ${reading.incident ? `#${String(reading.incident).replace(/^#/, '')}` : 'pending'}`;
  } else if (hold.length) {
    decision = 'hold'; exitCode = EXIT.BOUND; reasons = hold;
    logDecision = `hold — ${hold.join('; ')}`;
  } else {
    decision = st.final ? 'closed' : 'advance'; exitCode = EXIT.PASS;
    reasons = [`${Number.isFinite(value) ? fmt(value, plan.unit) : ''} within limit ${fmt(limit, plan.unit)} over ${st.watchMinutes} min`.trim()];
    logDecision = decision;
  }
  const escalate = decision === 'hold' && Number.isFinite(elapsedMinutes) && elapsedMinutes >= 2 * st.watchMinutes;
  if (escalate) {
    reasons.push(`still undecided at 2 × watch (${2 * st.watchMinutes} min): Release Owner chooses — roll back (default) or stay with a recorded reason`);
    logDecision += '; 2 × watch reached, Release Owner decides';
  }
  return { stage: st.stage, exposure: st.exposure, final: st.final, watchMinutes: st.watchMinutes, decision, exitCode, reasons, limit, escalate, logDecision };
}

const cell = (v) => String(v ?? 'not recorded').replace(/\|/g, '\\|');

// Inserts one row after the last row of the ## Deploy log table (replacing template placeholder rows).
export function appendDeployLog(md, row) {
  const text = normalize(md);
  const sec = findSection(text, /^deploy log$/i);
  if (!sec) throw new InputError('release notes have no ## Deploy log section');
  const t = parseTables(sec.body)[0];
  if (!t) throw new InputError('## Deploy log has no table');
  const lines = text.split('\n');
  const headerAt = sec.start + t.line;
  const first = headerAt + 2;
  const keep = [];
  for (let i = first; i < first + t.rows.length; i++) if (!/^\s*\|\s*</.test(lines[i])) keep.push(lines[i]);
  const line = `| ${[row.stage, row.start, row.end, `\`${String(row.command ?? '').replace(/\|/g, '\\|')}\``, row.errorRate, row.p95, row.alert, row.decision].map((v, k) => (k === 3 ? v : cell(v))).join(' | ')} |`;
  lines.splice(first, t.rows.length, ...keep, line);
  return lines.join('\n');
}

function num(v, name) {
  if (v === undefined || v === null || v === '') return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new InputError(`${name} must be a number: "${v}"`);
  return n;
}

function time(v, name) {
  if (!v) return undefined;
  const t = Date.parse(v);
  if (Number.isNaN(t)) throw new InputError(`${name} must be an ISO-8601 time: "${v}"`);
  return t;
}

function readReading(flags) {
  let r = {};
  if (typeof flags['reading-file'] === 'string') {
    try { r = JSON.parse(readFileSync(flags['reading-file'], 'utf8')); } catch (e) {
      throw new InputError(`cannot read --reading-file ${flags['reading-file']}: ${e.code || e.message}`);
    }
    if (!r || typeof r !== 'object' || Array.isArray(r)) throw new InputError('--reading-file must hold a JSON object');
  } else if (flags.value === undefined) {
    throw new InputError('check needs --value <n> or --reading-file <json>');
  }
  const pick = (flag, field) => (flags[flag] !== undefined && flags[flag] !== true ? flags[flag] : r[field]);
  const start = time(pick('started', 'start'), 'start');
  const end = time(pick('now', 'end'), 'end');
  let elapsed = num(flags.elapsed, '--elapsed');
  if (elapsed === undefined && start !== undefined) elapsed = ((end ?? Date.now()) - start) / 60000;
  const alert = pick('alert', 'alert');
  if (alert !== undefined && !/^(fired|silent)$/i.test(String(alert))) throw new InputError(`alert must be fired or silent: "${alert}"`);
  return {
    value: r.value === null && flags.value === undefined ? null : num(pick('value', 'value'), 'value') ?? null,
    baseline: num(pick('baseline', 'baseline'), 'baseline'),
    events: num(pick('events', 'events'), 'events'),
    gapMinutes: num(pick('gap', 'gapMinutes'), 'gap'),
    alert, elapsedMinutes: elapsed ?? null,
    start: pick('started', 'start'), end: pick('now', 'end'),
    p95: r.p95, errorRate: r.errorRate,
  };
}

export async function main(argv = process.argv.slice(2), out = process.stdout) {
  const { flags, positional } = parseArgs(argv, { booleans: ['json', 'help', 'require-baseline'] });
  if (flags.help) { out.write(HELP + '\n'); return EXIT.PASS; }
  const [mode, specPath] = positional;
  if (!['plan', 'check'].includes(mode) || !specPath) throw new InputError('usage: release-gate.mjs plan|check <spec.md> (see --help)');
  const plan = readPlan(readMarkdownFile(specPath));
  const json = Boolean(flags.json);
  if (mode === 'plan') {
    const lines = [
      `release-gate plan: ${plan.metric || 'metric'} ${plan.comparator} ${fmt(plan.threshold, plan.unit)} over ${plan.alertWindowMinutes} min → ${plan.channel || 'n/a'}`,
      ...plan.stages.map((s) => `  stage ${s.stage}: ${s.exposure}% · release-ops row ${s.row} · watch ${s.watchMinutes} min${s.final ? ' · final' : ''}`),
      `  rollback: ${plan.rollbackCommand}`, `  verify: ${plan.verifyCommand || 'not in ## Rollback'}`,
    ];
    return report({ ok: true, json, result: { spec: specPath, plan }, lines }, out);
  }
  if (flags.stage === undefined) throw new InputError('check needs --stage <n>');
  const logPath = typeof flags.log === 'string' ? flags.log : null;
  if (logPath && typeof flags.command !== 'string') throw new InputError('--log needs --command <the deploy command this stage ran>');
  const reading = readReading(flags);
  const d = decide(plan, {
    ...reading, stage: Number(flags.stage), requireBaseline: Boolean(flags['require-baseline']),
    incident: typeof flags.incident === 'string' ? flags.incident : undefined,
  });
  if (logPath) {
    const valueCell = Number.isFinite(reading.value) ? fmt(reading.value, plan.unit) : 'not read';
    const latency = /^(ms|s)$/i.test(plan.unit);
    const row = {
      stage: d.stage, start: reading.start, end: reading.end, command: flags.command,
      errorRate: latency ? reading.errorRate ?? 'not read' : valueCell, p95: latency ? valueCell : reading.p95 ?? 'not read',
      alert: reading.alert ? String(reading.alert).toLowerCase() : 'not read', decision: d.logDecision,
    };
    writeFileSync(logPath, appendDeployLog(readMarkdownFile(logPath), row));
  }
  const lines = [
    `release-gate check: stage ${d.stage} (${d.exposure}%) → ${d.decision.toUpperCase()}`,
    ...d.reasons.map((r) => `  ${r}`),
    ...(d.decision === 'rollback' ? [`  run now: ${plan.rollbackCommand}`, `  then verify: ${plan.verifyCommand || 'verify command from ## Rollback'}`] : []),
  ];
  return report({ ok: d.exitCode === EXIT.PASS, code: d.exitCode, json, result: { spec: specPath, ...d, rollbackCommand: plan.rollbackCommand, verifyCommand: plan.verifyCommand }, lines }, out);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(() => main());
}
