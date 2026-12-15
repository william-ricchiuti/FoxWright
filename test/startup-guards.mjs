// Things that must hold while Foxwright starts, checked without a browser:
//  - the extension never saves settings before it has loaded them (it would store the defaults over
//    the user's approved sites, access mode and Stop);
//  - the first tab made for the agent is reported, whatever startup's own group lookup does;
//  - an extension update is held back only while the agent is busy;
//  - a permission question whose call was cancelled closes without the action happening;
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

await test('a tab made for the agent is reported even when a slower group lookup from startup finishes afterwards', async () => {
  // Startup lists the group while the first tool call creates it. The startup lookup began before
  // the group existed; when it comes back empty it must not make Foxwright forget the new group.
  const noop = () => {};
  const events = new Proxy({}, { get: () => ({ addListener: noop, removeListener: noop }) });
  let releaseStale;
  const stale = new Promise(r => { releaseStale = r; });
  let queries = 0;
  const tab = { id: 11, windowId: 1, incognito: false, groupId: -1, url: 'about:blank', title: '' };
  const win = { id: 1, incognito: false, tabs: [tab] };
  Object.assign(globalThis.browser, {
    runtime: { getURL: (p) => `moz-extension://x/${p}`, onMessage: events.x },
    webRequest: events, webNavigation: events,
    windows: {
      onRemoved: events.x, onFocusChanged: events.x,
      get: async () => win, getLastFocused: async () => win, getAll: async () => [win], update: async () => win,
    },
    tabGroups: {
      // The lookups by title find nothing throughout (the first one slowly), as on a browser that is still starting.
      query: async () => { if (queries++ === 0) await stale; return []; },
      get: async (id) => { if (id !== 5) throw new Error('no such group'); return { id: 5, windowId: 1 }; },
      update: async () => { releaseStale(); await sleep(30); },
    },
    tabs: {
      onRemoved: events.x, onUpdated: events.x, onCreated: events.x,
      create: async () => tab,
      get: async () => tab,
      query: async () => [tab],
      group: async () => { tab.groupId = 5; return 5; },
    },
  });
  const { state } = await import(path.join(root, 'src/background/state.js'));
  const { groupTabs, ensureGroup } = await import(path.join(root, 'src/background/tabs.js'));
  state.groupId = null;
  const startup = groupTabs();
  const tabs = await ensureGroup(true);
  await startup;
  expect(tabs.length === 1 && tabs[0].id === 11, `tabs_context_mcp would report: ${JSON.stringify(tabs)}`);
  expect(state.groupId === 5, `the group id was forgotten: ${state.groupId}`);
  expect((await groupTabs()).length === 1, 'the next listing lost the tab');
});

await test('an extension update waits while the agent is busy, and never longer than 4 hours', async () => {
  const { shouldApplyUpdate } = await import(path.join(root, 'src/background/update.js'));
  const M = 60000, H = 60 * M, now = 10 * H;
  const cases = [
    [{ clients: 0, lastActivity: 0, since: now }, true, 'nobody connected, no tool call ever'],
    [{ clients: 0, lastActivity: now - M, since: now }, false, 'a tool call a minute ago'],
    [{ clients: 0, lastActivity: now - 2 * M, since: now - 5 * M }, true, 'two quiet minutes with nobody connected'],
    [{ clients: 1, lastActivity: now - 29 * M, since: now - H }, false, 'a connected client that called 29 minutes ago'],
    [{ clients: 1, lastActivity: now - 30 * M, since: now - H }, true, 'a connected client quiet for 30 minutes'],
    [{ clients: 2, lastActivity: now - 1000, since: now - 4 * H + 1 }, false, 'busy, just under the 4 hour limit'],
    [{ clients: 2, lastActivity: now - 1000, since: now - 4 * H }, true, 'busy, but held for 4 hours'],
  ];
  for (const [input, want, what] of cases)
    expect(shouldApplyUpdate(now, input) === want, `${what}: expected ${want}`);
});

await test('a question the AI client no longer waits for is closed unanswered; an older one stays open', async () => {
  const removed = [];
  let nextWin = 100;
  Object.assign(globalThis.browser.windows, {
    create: async () => ({ id: nextWin++ }),
    remove: async (id) => { removed.push(id); },
  });
  const { askSite, abandonPrompts } = await import(path.join(root, 'src/background/prompt.js'));
  const older = askSite({ type: 'site', origin: 'https://older.test' });
  await sleep(20);
  const since = Date.now();
  await sleep(5);
  const waiting = askSite({ type: 'site', origin: 'https://cancelled.test' });
  await sleep(20); // the windows have opened
  abandonPrompts(null, since); // a call without a tab: the questions asked since it started
  const got = await Promise.race([waiting, sleep(500).then(() => 'still open')]);
  expect(got?.answer === 'timeout', `the cancelled call's question: ${JSON.stringify(got)}`);
  expect(removed.length === 1, `windows closed: ${JSON.stringify(removed)}`);
  expect(await Promise.race([older, sleep(50).then(() => 'still open')]) === 'still open', 'a question asked before the cancelled call was closed too');
  abandonPrompts(null, 0); // tidy up: close the other one, so no timer keeps this test alive
  await older;
});

await test('a cancelled call closes only the questions its own tab waits on; one another tab also waits on stays open', async () => {
  const removed = [];
  let nextWin = 200;
  Object.assign(globalThis.browser.windows, {
    create: async () => ({ id: nextWin++ }),
    remove: async (id) => { removed.push(id); },
  });
  const { askSite, abandonPrompts } = await import(path.join(root, 'src/background/prompt.js'));
  const mine = askSite({ type: 'site', origin: 'https://mine.test', tabId: 1 });
  await sleep(10);
  const other = askSite({ type: 'site', origin: 'https://other.test', tabId: 2 }); // asked after the cancelled call started
  const sharedA = askSite({ type: 'site', origin: 'https://shared.test', tabId: 3 });
  const sharedB = askSite({ type: 'site', origin: 'https://shared.test', tabId: 4 }); // same question: one window
  await sleep(20);
  abandonPrompts(1, 0);
  abandonPrompts(3, 0);
  const still = (p) => Promise.race([p, sleep(80).then(() => 'still open')]);
  expect((await still(mine))?.answer === 'timeout', 'the cancelled call\'s own question stayed open');
  expect(await still(other) === 'still open', 'another tab\'s question was closed by this cancel');
  expect(await still(sharedB) === 'still open', 'a question another call still waits on was closed');
  abandonPrompts(4, 0);
  expect((await still(sharedA))?.answer === 'timeout', 'the shared question stayed open after both calls gave up');
  abandonPrompts(2, 0);
  await other;
});

await test('Stop: work approved before it may not act any more, also after Resume; a call the AI client gave up on neither', async () => {
  const { state, assertLive, PAUSED_MSG, CANCELLED_MSG } = await import(path.join(root, 'src/background/state.js'));
  state.paused = false;
  const ctl = { cancelled: false };
  state.live.set(9, { gen: state.pauseGen, ctl });
  assertLive(9); // running, not stopped
  state.paused = true; // Stop
  let err = null;
  try { assertLive(9); } catch (e) { err = e; }
  expect(err?.message === PAUSED_MSG, 'acting while paused: ' + err?.message);
  state.pauseGen++; // what pauseAgent() does with it
  state.paused = false; // Resume
  err = null;
  try { assertLive(9); } catch (e) { err = e; }
  expect(err?.message === PAUSED_MSG, 'a call approved before Stop acts again after Resume: ' + err?.message);
  state.live.set(9, { gen: state.pauseGen, ctl }); // a new call after Resume
  assertLive(9);
  ctl.cancelled = true;
  err = null;
  try { assertLive(9); } catch (e) { err = e; }
  expect(err?.message === CANCELLED_MSG, 'a call the AI client gave up on still acts: ' + err?.message);
  state.live.delete(9);
});

await test('containers: an approval given in a container counts only there; approvals and policy lists from before apply to normal tabs only', async () => {
  const { state } = await import(path.join(root, 'src/background/state.js'));
  const { levelOf, noteContainer } = await import(path.join(root, 'src/background/tabs.js'));
  const saved = { mode: state.mode, allowed: state.allowed, readOnly: state.readOnly, sessionAllowed: state.sessionAllowed, managedAllowed: state.managedAllowed };
  try {
    state.mode = 'ask';
    state.allowed = ['https://old.test', 'https://work.test#firefox-container-1']; // an existing approval, and one given in container 1
    state.readOnly = [];
    state.sessionAllowed = [];
    state.managedAllowed = ['https://policy.test'];
    noteContainer({ id: 501, cookieStoreId: 'firefox-default' });
    noteContainer({ id: 502, cookieStoreId: 'firefox-container-1' });
    noteContainer({ id: 503, cookieStoreId: 'firefox-container-2' });
    expect(levelOf('https://old.test', 501) === 'full', 'an existing approval in a normal tab');
    expect(levelOf('https://old.test', 502) === null, 'an existing approval leaked into a container');
    expect(levelOf('https://policy.test', 503) === null && levelOf('https://policy.test', 501) === 'full', 'a policy list applies to normal tabs only');
    expect(levelOf('https://work.test', 502) === 'full', 'the container approval in its container');
    expect(levelOf('https://work.test', 503) === null && levelOf('https://work.test', 501) === null, 'the container approval leaked into another container or normal tabs');
    // What an older Foxwright does with the stored value: compares origins, which never match it.
    expect(!state.allowed.includes('https://work.test'), 'stored so that an older version would treat it as the whole site');
  } finally {
    Object.assign(state, saved);
  }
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
