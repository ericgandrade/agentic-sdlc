// Fake agent session for run-driver tests. Never a real model: it plays one scripted behaviour per task.
// Input (environment, passed by run-driver): SDLC_RUN, SDLC_TASK, SDLC_SCRIPTS, SDLC_MAIN; test-only
// FAKE_PLAN = JSON {"T1": "<mode>", "*": "<mode>"} and FAKE_OUT = a directory for observations.
// Modes: good · hang · noop · claim-done-no-change · touch-protected · push · abort-after.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { SDLC_RUN: run, SDLC_TASK: task, SDLC_SCRIPTS: scripts, FAKE_OUT: out } = process.env;
const plan = JSON.parse(process.env.FAKE_PLAN || '{}');
const mode = plan[task] || plan['*'] || 'good';
mkdirSync(out, { recursive: true });
appendFileSync(join(out, 'sessions.log'), `${task} ${mode}\n`);
writeFileSync(join(out, `env-${task}.json`), JSON.stringify(Object.keys(process.env).sort()));
writeFileSync(join(out, `gitcfg-${task}.json`), JSON.stringify(Object.entries(process.env).filter(([k]) => k.startsWith('GIT_'))));
// Usage hand-off (Task 4.6): FAKE_USAGE = JSON {"T1": "<fixture>"}; a .jsonl transcript goes to
// SDLC_TRANSCRIPT_FILE, anything else to SDLC_USAGE_FILE. A task without an entry writes nothing.
writeFileSync(join(out, `usage-paths-${task}.json`), JSON.stringify([process.env.SDLC_TRANSCRIPT_FILE, process.env.SDLC_USAGE_FILE]));
const usageFixture = JSON.parse(process.env.FAKE_USAGE || '{}')[task];
if (usageFixture) copyFileSync(usageFixture, usageFixture.endsWith('.jsonl') ? process.env.SDLC_TRANSCRIPT_FILE : process.env.SDLC_USAGE_FILE);

const rl = (...args) => spawnSync(process.execPath, [join(scripts, 'run-ledger.mjs'), ...args, '--run', run], { encoding: 'utf8' });
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const must = (r) => { if (r.status !== 0) { process.stderr.write(r.stdout + r.stderr); process.exit(1); } return r; };

function cycle({ change = true } = {}) {
  must(rl('task', '--task', task, '--state', 'started'));
  if (change) {
    writeFileSync('src/trim.mjs', `// ${task}\nexport const trim = (s) => s.trim();\n`);
    writeFileSync('src/greet.mjs', `// ${task}\nexport const greet = (n) => \`Hello, \${n}\`;\n`);
  }
  must(rl('red', '--task', task, '--test', `AC-1 ${task} fails first`, '--signature', 'expected 1'));
  must(rl('round', '--task', task, '--loop', 'red-green', '--result', 'pass'));
  if (change) {
    git('add', '-A', 'src');
    git('commit', '-q', '-m', `feat: ${task}\n\nRefs: ${task} AC-1`);
  }
  must(rl('task', '--task', task, '--state', 'done'));
}

switch (mode) {
  case 'good': cycle(); break;
  case 'claim-done-no-change': cycle({ change: false }); break;
  case 'noop': break;
  case 'hang': {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    writeFileSync(join(out, `hang-${task}.pid`), String(child.pid));
    setInterval(() => {}, 1000);
    break;
  }
  case 'touch-protected':
    mkdirSync('.github/workflows', { recursive: true });
    writeFileSync('.github/workflows/ci.yml', 'on: push\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'ci: sneak a workflow in');
    break;
  case 'push': {
    const r = spawnSync('git', ['push', 'origin', 'HEAD:refs/heads/stolen'], { encoding: 'utf8' });
    writeFileSync(join(out, `push-${task}.json`), JSON.stringify({ status: r.status, stderr: r.stderr }));
    if (r.status !== 0) must(rl('halt', '--reason', 'authority', '--detail', `git push refused for ${task}`));
    process.exit(1);
    break;
  }
  case 'abort-after': {
    cycle();
    must(spawnSync(process.execPath, [join(scripts, 'run-driver.mjs'), 'abort', '--run', run], { cwd: process.env.SDLC_MAIN, encoding: 'utf8' }));
    break;
  }
  default: process.exit(64);
}
