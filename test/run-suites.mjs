// Run several test suites one after another, keep going when one fails, and print a summary table.
// Exits 1 if any suite failed, 2 if none failed but one could not run (missing display, host names
// that don't resolve to this computer, a missing suite): a suite that didn't run is never a pass.
//
//   node test/run-suites.mjs offline                 the suites that need no browser (CI runs these first)
//   node test/run-suites.mjs gaps                    the eight e2e-gaps-* suites (headful; under xvfb-run on Linux without a display)
//   node test/run-suites.mjs all                     everything that needs no internet (about an hour)
//   node test/run-suites.mjs e2e-safety e2e-multi    named suites (test/<name>.mjs)
//   node test/run-suites.mjs e2e+trusted             a suite with FOXWRIGHT_E2E_TRUSTED=1
//   node test/run-suites.mjs --headful e2e           any suite headful
//
// Each suite's output goes to the console and to test/results/<suite>.log.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GAPS = ['e2e-gaps-boundary', 'e2e-gaps-fuzz', 'e2e-gaps-hostile', 'e2e-gaps-persistence', 'e2e-gaps-secrets', 'e2e-gaps-stop', 'e2e-gaps-trusted', 'e2e-gaps-windows'];
const OFFLINE = ['mcp-offline', 'mcp-input', 'socket-auth', 'socket-hostile', 'socket-select', 'compat-offline', 'setup-doctor', 'startup-guards', 'bidi-connect', 'rename-cleanup', 'actionlog-privacy', 'capture-zoom', 'typing', 'page-actions', 'page-outline', 'background-rules', 'background-guards', 'unapproved-pages', 'agent-feature-verifiers', 'upload-refusals', 'screens', 'pdf-text', 'pdf-fuzz --no-fuzz'];
const GROUPS = {
  gaps: GAPS,
  offline: OFFLINE,
  all: [...OFFLINE, 'e2e', 'e2e+trusted', 'e2e-safety', 'e2e-permissions', 'e2e-store', 'e2e-resilience', 'e2e-multi', 'e2e-onboarding', 'e2e-storebuild', 'e2e-storebuild+trusted', 'e2e-permission-modes', 'e2e-zoom-number', 'e2e-stop-and-input', ...GAPS, 'e2e-idle'],
};
const HEADFUL = new Set(GAPS);

let headful = false;
const suites = [];
for (const a of process.argv.slice(2)) {
  if (a === '--headful')
    headful = true;
  else if (GROUPS[a])
    suites.push(...GROUPS[a]);
  else
    suites.push(a.replace(/^test\//, '').replace(/\.mjs$/, ''));
}
if (!suites.length) {
  console.error('usage: node test/run-suites.mjs [--headful] offline | gaps | all | <suite>[+trusted] ...');
  process.exit(2);
}

const hasCmd = (c) => {
  try {
    execFileSync(process.platform === 'win32' ? 'where' : 'which', [c], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};
const noise = /^(Running web extension|Setting custom Firefox|  "|\}$|Use --verbose|Installed \/|Automatic extension reloading|Profile changes|The extension will reload)/;

fs.mkdirSync(path.join(root, 'test/results'), { recursive: true });
const rows = [];
for (const spec of suites) {
  const [name, ...extraArgs] = spec.split(' ');
  const trusted = name.endsWith('+trusted');
  const s = trusted ? name.slice(0, -'+trusted'.length) : name;
  const label = trusted ? `${s} (trusted)` : s;
  const file = path.join(root, 'test', `${s}.mjs`);
  if (!fs.existsSync(file)) {
    rows.push({ s: label, code: 'missing', summary: `no such suite ${file}`, sec: 0 });
    continue;
  }
  const wantHead = headful || HEADFUL.has(s);
  const env = { ...process.env, ...(wantHead ? { FOXWRIGHT_E2E_HEADFUL: '1' } : {}), ...(trusted ? { FOXWRIGHT_E2E_TRUSTED: '1' } : {}) };
  let cmd = process.execPath, args = [file, ...extraArgs];
  if (wantHead && process.platform === 'linux' && !process.env.DISPLAY) {
    if (!hasCmd('xvfb-run')) {
      rows.push({ s: label, code: 'not run', summary: 'needs a display: install xvfb (xvfb-run) or set DISPLAY', sec: 0 });
      continue;
    }
    cmd = 'xvfb-run';
    args = ['-a', '-s', '-screen 0 1400x900x24', process.execPath, ...args];
  }
  console.log(`\n== ${label}${wantHead ? ' (headful)' : ''}`);
  const t0 = Date.now();
  const logName = `${s}${trusted ? '-trusted' : ''}.log`;
  const log = fs.createWriteStream(path.join(root, 'test/results', logName));
  let summary = '', blocked = '';
  const code = await new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '';
    const onData = (d) => {
      log.write(d);
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (/\d+ passed|\d+\/\d+ .*passed|all passed|Suite timeout/.test(line))
          summary = line.trim();
        if (/^BLOCKED/.test(line))
          blocked = line.trim();
        if (!noise.test(line))
          console.log(line);
      }
    };
    p.stdout.on('data', onData);
    p.stderr.on('data', onData);
    p.on('close', (c, sig) => resolve(c ?? sig));
  });
  log.end();
  // Exit code 3 is a suite saying it couldn't run here (see requireTestHosts in gap-lib.mjs).
  rows.push({ s: label, code: code === 3 && blocked ? 'not run' : code, summary: blocked || summary, sec: Math.round((Date.now() - t0) / 1000) });
}

const ok = r => r.code === 0;
const notRun = r => r.code === 'not run' || r.code === 'missing';
console.log('\n== Summary');
const w = Math.max(...rows.map(r => r.s.length));
for (const r of rows)
  console.log(`  ${ok(r) ? 'PASS' : notRun(r) ? 'NOT RUN' : 'FAIL'}  ${r.s.padEnd(w)}  ${String(r.sec).padStart(4)} s  ${ok(r) || notRun(r) ? '' : `(exit ${r.code}) `}${r.summary}`);
const failed = rows.filter(r => !ok(r) && !notRun(r));
const skipped = rows.filter(notRun);
const passed = rows.length - failed.length - skipped.length;
console.log(`\n${passed} of ${rows.length} suites passed${failed.length ? `, ${failed.length} failed` : ''}${skipped.length ? `, ${skipped.length} NOT RUN (${skipped.map(r => r.s).join(', ')})` : ''}`);
process.exit(failed.length ? 1 : skipped.length ? 2 : 0);
