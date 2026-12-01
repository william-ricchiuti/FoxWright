// Two things that must hold while Foxwright starts, checked without a browser:
//  - the extension never saves settings before it has loaded them (it would store the defaults over
//    the user's approved sites, access mode and Stop);
//  - the helper keeps running when it can't write its log.
//
//   node test/startup-guards.mjs        (needs `npm run build` for the helper part)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push(true);
    console.log(`  ✓ ${name}`);
  } catch (e) {
    results.push(false);
    console.log(`  ✗ ${name}\n      ${String(e.message).split('\n').join('\n      ')}`);
  }
}
const expect = (c, m) => { if (!c) throw new Error(m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

await test('settings saved before they are loaded do not overwrite what is stored', async () => {
  const stored = { mode: 'all', allowed: ['https://a.test'], allowedRead: ['https://b.test'], browserId: 'abcdef012345', browserName: 'Work', paused: true, timed: {}, confirmActions: true };
  const writes = [];
  let release;
  const slow = new Promise(r => { release = r; });
  globalThis.browser = {
    storage: {
      local: {
        get: async (defaults) => { await slow; return { ...defaults, ...stored }; },
        set: async (v) => { writes.push(v); Object.assign(stored, v); },
      },
      managed: { get: async () => ({}) },
      session: { get: async (d) => d, set: async () => {} },
    },
  };
  const { state, loadSettings, saveSettings } = await import(path.join(root, 'src/background/state.js'));
  const loading = loadSettings();
  // What a tab event did during startup: adopt the restored group, then save.
  state.groupId = 7;
  const saving = saveSettings();
  await sleep(50);
  expect(writes.length === 0, `saved before loading: ${JSON.stringify(writes)}`);
  release();
  await loading;
  await saving;
  expect(stored.paused === true && stored.mode === 'all' && stored.confirmActions === true, `stored after the early save: ${JSON.stringify(stored)}`);
  expect(stored.allowed.includes('https://a.test') && stored.allowedRead.includes('https://b.test'), `approved sites lost: ${JSON.stringify(stored)}`);
  expect(stored.browserName === 'Work', `browser name lost: ${stored.browserName}`);
});

await test('the helper keeps running when its log can\'t be written', async () => {
  const cli = path.join(root, 'host/dist/foxwright.mjs');
  expect(fs.existsSync(cli), 'Build first: npm run build');
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fw-log-')));
  try {
    // helper.log is a folder, so opening it for writing fails (as a full disk or a root-owned file would).
    fs.mkdirSync(path.join(home, '.foxwright', 'helper.log'), { recursive: true });
    const env = { ...process.env, HOME: home, USERPROFILE: home };
    for (const k of ['FOXWRIGHT_HOME', 'FOXWRIGHT_SOCKET'])
      delete env[k];
    const child = spawn(process.execPath, [cli, 'host'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let err = '';
    child.stderr.on('data', d => { err += d; });
    let exit = null;
    child.on('exit', (code, sig) => { exit = { code, sig }; });
    await sleep(2000);
    const alive = exit === null;
    child.kill('SIGKILL');
    expect(alive, `the helper exited: ${JSON.stringify(exit)}\n${err}`);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

const failed = results.filter(x => !x).length;
console.log(failed ? `\n${failed} failed` : `\n${results.length}/${results.length} passed`);
process.exit(failed ? 1 : 0);
