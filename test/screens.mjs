// What a person sees and presses in Firefox: the toolbar popup, the permission window, the setup
// page and the Stop pill on the page, checked without a browser. The real HTML, CSS and scripts run
// in jsdom with a fake `browser` API; where it matters, the real background script answers them
// (fake-firefox.mjs). jsdom does no layout and moves no focus for real keys: how the pages look,
// and what Firefox does with Tab, Enter and arrow keys, still needs a browser.
//
//   node test/screens.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { JSDOM } from 'jsdom';
import { fakeFirefox, offlineRunner, expect, sleep } from './fake-firefox.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { test, finish } = offlineRunner('Foxwright screens (no browser)');
const read = f => fs.readFileSync(path.join(root, 'extension', f), 'utf8');

/** Open one of the extension's pages. `send` answers its messages; `api` adds to its `browser`. */
async function openPage(name, send, { search = '', api = {}, os = 'linux', before } = {}) {
  let html = read(`${name}/${name}.html`).replace(/<script[^>]*><\/script>/, '');
  html = html.replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, f) => `<style>${read(path.posix.join(name, f))}</style>`);
  const w = new JSDOM(html, { url: `https://ext.test/${name}/${name}.html${search}`, runScripts: 'outside-only', pretendToBeVisual: true }).window;
  w.wasClosed = false;
  w.close = () => { w.wasClosed = true; };
  w.browser = { runtime: { sendMessage: send, getPlatformInfo: async () => ({ os }) }, tabs: { create: async () => {} }, ...api };
  before?.(w);
  w.eval(read(`${name}/${name}.js`));
  await sleep(40);
  w.$ = id => w.document.getElementById(id);
  return w;
}
const shown = (w, el) => { for (let e = el; e; e = e.parentElement) if (e.hidden || w.getComputedStyle(e).display === 'none') return false; return true; };

// ---- the Stop pill on the page (src/content/overlay.ts) ----
const overlayJs = (await esbuild.build({ entryPoints: [path.join(root, 'src/content/overlay.ts')], bundle: true, write: false, format: 'iife', globalName: 'Overlay' })).outputFiles[0].text;
function overlay() {
  const w = new JSDOM('<body><input id="last"></body>', { runScripts: 'outside-only', pretendToBeVisual: true }).window;
  let shadow = null;
  const attach = w.Element.prototype.attachShadow;
  w.Element.prototype.attachShadow = function (o) { return (shadow = attach.call(this, o)); };
  w.browser = { runtime: { sendMessage: () => {} } };
  w.eval(overlayJs + ';window.Overlay = Overlay;');
  // jsdom doesn't apply styles inside a shadow root: copy the pill and its style sheet to a plain page.
  const visibility = (s) => {
    const copy = new JSDOM(`<style>${shadow.querySelector('style').textContent}</style>${shadow.querySelector('.pill').outerHTML}`).window;
    return copy.getComputedStyle(copy.document.querySelector(s)).visibility;
  };
  return { ui: w.Overlay, q: s => shadow.querySelector(s), visibility };
}

await test('the Stop pill is never a Tab stop, so real key presses (Tab, Enter) can\'t press it', async () => {
  const { ui, q, visibility } = overlay();
  ui.showActivity(5000, 'Fills in the form');
  await sleep(50);
  expect(q('.pill').classList.contains('on') && visibility('.pill button') === 'visible', 'the pill should be showing');
  expect(q('.pill button').tabIndex === -1, `while shown, Stop has tabIndex ${q('.pill button').tabIndex}`);
  expect(/^Stop Foxwright/.test(q('.pill button').getAttribute('aria-label') || ''), 'a screen reader hears only "Stop"');
  expect(!q('.pill').hasAttribute('aria-hidden'), 'while shown, a screen reader should find the pill');
  ui.hideActivity();
});

await test('a faded Stop pill is gone for the keyboard and for screen readers, not only transparent', async () => {
  const { ui, visibility } = overlay();
  ui.showActivity(5000);
  await sleep(50);
  ui.hideActivity();
  for (const s of ['.pill', '.pill button', '.pill .what'])
    expect(visibility(s) === 'hidden', `${s} is still there after the fade (visibility ${visibility(s)})`);
  ui.showActivity(5000);
  await sleep(50);
  expect(visibility('.pill button') === 'visible', 'the pill did not come back');
  ui.hideActivity();
});

// ---- the toolbar popup, answered by the real background script ----
const BANK = 'https://bank.test', SHOP = 'https://shop.test', ZOO = 'https://zoo.test';
const ff = fakeFirefox({ local: { allowedRead: [BANK, SHOP, ZOO] } });
ff.addTab(1, `${BANK}/account`);
ff.addTab(2, `${SHOP}/cart`);
await ff.load();
const fromPopup = async (m) => {
  const all = await Promise.all(ff.events.message.fire(m, { id: 'foxwright-test', url: 'moz-extension://test/popup/popup.html' }));
  return structuredClone(all.find(x => x !== undefined));
};
const rows = w => [...w.document.querySelectorAll('#sites li')].map((li) => {
  const [span, em] = [li.querySelector('span'), li.querySelector('em')];
  return span ? `${span.firstChild.textContent}: ${em.textContent}` : li.textContent;
});
const revoke = (w, site) => [...w.document.querySelectorAll('#sites button.x')].find(b => b.title.includes(site));
/** Answer the next permission window like a person who presses `button`. */
const nextAnswer = (button) => { ff.onWindow = (x) => { ff.onWindow = () => {}; ff.answer(x, button); }; };
const click = tabId => ff.call('computer', { tabId, action: 'left_click', coordinate: [5, 5] });

await test('popup: a read-only site shows that clicking is allowed for this session or for an hour', async () => {
  ff.onContent = async () => ({ ok: true, result: { target: 'x' } });
  let w = await openPage('popup', fromPopup);
  expect(rows(w).join() === ['bank.test: always · read only', 'shop.test: always · read only', 'zoo.test: always · read only'].join(), 'at first: ' + rows(w).join(' | '));
  w.window.close();
  nextAnswer('once');
  let r = await click(1);
  expect(!r.error, r.error);
  nextAnswer('hour');
  r = await click(2);
  expect(!r.error, r.error);
  w = await openPage('popup', fromPopup);
  const list = rows(w);
  expect(list.includes('bank.test: this session'), 'the agent may click on bank.test, the popup says: ' + list.join(' | '));
  expect(list.some(t => /^shop\.test: until \d/.test(t) && !/read only/.test(t)), 'the agent may click on shop.test for an hour, the popup says: ' + list.join(' | '));
  expect(list.filter(t => t.startsWith('zoo.test')).join() === 'zoo.test: always · read only', 'zoo.test: ' + list.join(' | '));
});

await test('popup: shorter approvals that add nothing to "always" get no row of their own', async () => {
  const s = { ...await fromPopup({ kind: 'status' }), allowed: ['https://a.test', 'https://b.test'], readOnly: ['https://b.test'], sessionAllowed: ['https://a.test', 'https://b.test'], sessionReadOnly: ['https://b.test'], timed: [{ origin: 'https://b.test', until: Date.now() + 1000, level: 'read' }] };
  const w = await openPage('popup', async () => s);
  expect(rows(w).join() === 'a.test: always,b.test: always · read only', rows(w).join(' | '));
});

await test('popup: with "Allow all sites" on, it says that the listed approvals don\'t count now', async () => {
  let w = await openPage('popup', fromPopup);
  expect(!shown(w, w.$('all-note')), 'the note shows while Foxwright asks for each site');
  await fromPopup({ kind: 'setMode', mode: 'all' });
  w = await openPage('popup', fromPopup);
  expect(shown(w, w.$('all-note')) && /All sites are allowed now/.test(w.$('all-note').textContent), 'no note above the list');
  await fromPopup({ kind: 'setMode', mode: 'ask' });
});

await test('popup: after revoking a site by keyboard, focus goes to the next site, never to the access mode', async () => {
  const w = await openPage('popup', fromPopup);
  const at = () => w.document.activeElement;
  const press = async (b) => { b.focus(); b.click(); await sleep(30); };
  await press(revoke(w, SHOP));
  expect(!rows(w).some(t => t.includes('shop.test')), 'shop.test is still listed: ' + rows(w).join(' | '));
  expect(at().name !== 'mode', 'focus is on the access mode: the next arrow key turns on "Allow all sites"');
  expect(at().title === `Revoke ${ZOO}`, 'focus is on ' + at().outerHTML);
  await press(at());
  expect(at().title === `Revoke ${BANK}`, 'after the last row: ' + at().outerHTML);
  await press(at());
  expect(rows(w).join() === 'No sites approved yet.' && at().id === 'sites-title', `with no site left (${rows(w)}): ` + at().outerHTML);
});

await test('popup: an approval that appears while a ✕ has focus leaves focus on that site', async () => {
  const s = { ...await fromPopup({ kind: 'status' }), allowed: ['https://m.test', 'https://n.test'], readOnly: [], sessionAllowed: [], timed: [] };
  const w = await openPage('popup', async () => s);
  revoke(w, 'https://n.test').focus();
  s.allowed = ['https://a.test', 'https://m.test', 'https://n.test'];
  await sleep(1600);
  expect(rows(w).length === 3 && w.document.activeElement.title === 'Revoke https://n.test', w.document.activeElement.outerHTML);
});

await test('a refused click on a read-only site: what the agent tells the person to do really works', async () => {
  const C = 'https://club.test';
  ff.addTab(3, `${C}/`);
  ff.onWindow = (x) => { ff.onWindow = () => {}; ff.answer(x, 'always', true); };
  await click(3); // approved for reading only
  nextAnswer('deny');
  await click(3); // asked once to allow clicking: no
  const windows = ff.windows.length;
  const { error } = await click(3);
  expect(ff.windows.length === windows && /reading only/.test(error), 'it should not ask again by itself: ' + error);
  expect(/remove the site with ✕ in the Foxwright toolbar popup; Foxwright then asks again/.test(error), 'the advice: ' + error);
  const w = await openPage('popup', fromPopup);
  revoke(w, C).click();
  await sleep(30);
  nextAnswer('once');
  const r = await click(3);
  expect(ff.windows.length === windows + 1 && !r.error, `after removing the site: ${ff.windows.length - windows} windows, ${r.error}`);
});

await test('a permission window that waits shows in the badge, the toolbar title and the popup, which can bring it up', async () => {
  const icon = {};
  Object.assign(browser.action, { // each answers a little later, as Firefox does
    setBadgeText: async ({ text }) => { icon.text = text; await sleep(5); },
    setBadgeBackgroundColor: async () => { await sleep(5); },
    setTitle: async ({ title }) => { icon.title = title; await sleep(5); },
  });
  const updates = [];
  browser.windows.get = async () => ({ state: 'minimized' });
  browser.windows.update = async (id, o) => { updates.push([id, o]); };
  let win = null;
  ff.onWindow = (x) => { win = x; };
  ff.addTab(4, 'https://news.test/');
  const call = click(4);
  await sleep(50);
  expect(win && icon.text === '?' && /waiting for your answer/.test(icon.title), 'while it waits: ' + JSON.stringify(icon));
  const w = await openPage('popup', fromPopup);
  expect(shown(w, w.$('waiting')) && w.$('waiting-for').textContent === 'news.test', 'the popup says nothing about it: ' + w.$('waiting').textContent);
  w.$('show-question').click();
  await sleep(30);
  expect(JSON.stringify(updates) === JSON.stringify([[win.id, { focused: true, state: 'normal' }]]), 'Show did: ' + JSON.stringify(updates));
  ff.onWindow = () => {};
  ff.answer(win, 'deny');
  await call;
  await sleep(1700);
  expect(!shown(w, w.$('waiting')), 'the popup still says it waits');
  expect(icon.text !== '?' && !/waiting/.test(icon.title), 'after the answer: ' + JSON.stringify(icon));
  // Answered at once: the older update must not finish after the newer one.
  nextAnswer('deny');
  await click(4);
  await sleep(60);
  expect(icon.text !== '?' && !/waiting/.test(icon.title), 'after a quick answer: ' + JSON.stringify(icon));
  // Web pages and the agent's tabs can't use the popup's button.
  const other = await Promise.all(ff.events.message.fire({ kind: 'show-question', id: 'x' }, { id: 'foxwright-test', url: 'https://news.test/', tab: { id: 4 } }));
  expect(other.every(x => x === undefined), 'a web page got an answer');
});

await test('popup: the shortcut next to Pause is the one that is set now', async () => {
  const status = await fromPopup({ kind: 'status' });
  const with_ = async (shortcut, os) => {
    const w = await openPage('popup', async () => status, { os, api: { commands: { getAll: async () => [{ name: 'pause-agent', shortcut }] } } });
    return `${w.$('pause-key').textContent} ${w.$('pause').getAttribute('aria-keyshortcuts')}`;
  };
  for (const [shortcut, os, want] of [['Alt+Shift+K', 'linux', '(Alt+Shift+K) Alt+Shift+K'], ['Ctrl+Shift+Y', 'win', '(Ctrl+Shift+Y) Control+Shift+Y'], ['Alt+Shift+K', 'mac', '(Option+Shift+K) Alt+Shift+K'], ['MacCtrl+Shift+U', 'mac', '(Control+Shift+U) Control+Shift+U'], ['', 'linux', ' null']]) {
    const got = await with_(shortcut, os);
    expect(got === want, `${shortcut || 'removed'} on ${os}: "${got}"`);
  }
});

await test('popup: says so when website access is turned off in Firefox\'s add-on settings', async () => {
  const status = await fromPopup({ kind: 'status' });
  const with_ = on => openPage('popup', async () => status, { api: { permissions: { contains: async ({ origins }) => { expect(origins[0] === '<all_urls>'); return on; } } } });
  let w = await with_(true);
  expect(!shown(w, w.$('no-access')), 'a warning although access is on');
  w = await with_(false);
  expect(shown(w, w.$('no-access')) && /about:addons/.test(w.$('no-access').textContent), 'no warning');
});

await test('popup: with two update notes, the command stands right under the note it belongs to', async () => {
  const { versionNotes } = await import('../src/background/compat.js');
  const notes = versionNotes({ connected: true, version: '0.9.1', helperVersion: '0.8.0', oldClientAt: Date.now() });
  const w = await openPage('popup', async () => ({ ...await fromPopup({ kind: 'status' }), connected: true, versionNotes: notes }));
  const text = [...w.$('version-warn').children].map(e => e.textContent);
  expect(shown(w, w.$('version-warn')) && text.length === 3, JSON.stringify(text));
  expect(/from a terminal, .*:$/.test(text[0]) && text[1] === 'npx foxwright-firefox@latest setup' && /^An AI client is still running an older/.test(text[2]), JSON.stringify(text));
});

// ---- the setup page ----
await test('setup page: "Connected" is about the helper; it also says whether an AI app is connected and when Foxwright is paused', async () => {
  const base = { ...await fromPopup({ kind: 'status' }), connected: true, helperVersion: '0.9.1', errorKind: null, versionNotes: [], paused: false };
  const say = async (more) => {
    const w = await openPage('welcome', async () => ({ ...base, ...more }));
    return `${w.$('live').textContent} | ${shown(w, w.$('app-state')) ? w.$('app-state').textContent : ''}`;
  };
  expect(/^Connected \| No AI app is connected yet/.test(await say({ clients: 0 })), await say({ clients: 0 }));
  expect(/^Connected \| Your AI app is connected/.test(await say({ clients: 1 })), await say({ clients: 1 }));
  expect(/^Connected \| Foxwright is paused/.test(await say({ clients: 1, paused: true })), await say({ clients: 1, paused: true }));
  expect(await say({ connected: false, errorKind: 'not-installed' }) === 'Helper not found | ', await say({ connected: false, errorKind: 'not-installed' }));
});

await test('setup page: names the shortcut that is set now, or says that there is none', async () => {
  const status = await fromPopup({ kind: 'status' });
  const with_ = async (shortcut, os) => {
    const w = await openPage('welcome', async () => status, { os, api: { commands: { getAll: async () => [{ name: 'pause-agent', shortcut }] } } });
    return [w.$('stop-key'), w.$('stop-key-none')].filter(e => shown(w, e)).map(e => e.textContent).join();
  };
  expect(await with_('Alt+Shift+K', 'mac') === 'Option+Shift+K', await with_('Alt+Shift+K', 'mac'));
  expect(await with_('Ctrl+Shift+Y', 'win') === 'Ctrl+Shift+Y', await with_('Ctrl+Shift+Y', 'win'));
  expect(/^a keyboard shortcut \(none is set/.test(await with_('', 'linux')), await with_('', 'linux'));
});

// ---- the permission window ----
const QUESTION = {
  site: { type: 'site', origin: BANK, tabTitle: 'Bank' },
  upgrade: { type: 'upgrade', origin: BANK },
  upload: { type: 'upload', origin: BANK, files: ['a.pdf'] },
  pair: { type: 'pair', origin: 'Firefox' },
  action: { type: 'action', origin: BANK, element: { role: 'button', name: 'Send', reason: 'is named Send' }, summary: 'Sends it' },
};
async function ask(req, opts = {}) {
  const sent = [];
  const w = await openPage('prompt', async (m) => (m.kind === 'prompt-details' ? req : (sent.push(m), true)), { search: '?id=q1', ...opts });
  const key = k => w.document.activeElement.dispatchEvent(new w.KeyboardEvent('keydown', { key: k, bubbles: true }));
  return { w, sent, key, off: () => w.$('once').disabled && w.$('deny').disabled };
}

await test('permission window: typing when it appears answers nothing; the buttons work after a pause', async () => {
  const { w, sent, key, off } = await ask(QUESTION.upgrade);
  for (const k of 'dear sir ') { // about a second, as when the window appears in mid-sentence
    key(k);
    await sleep(110);
  }
  expect(off() && w.document.activeElement.id !== 'deny', 'Deny has focus while the person is still typing: the next Space or Enter presses it');
  const tab = new w.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  w.document.body.dispatchEvent(tab);
  expect(tab.defaultPrevented, 'Tab moves focus out of the window\'s page before the buttons work');
  key('Escape');
  await sleep(20);
  expect(!sent.length && !w.wasClosed, 'Escape in mid-typing answered: ' + JSON.stringify(sent));
  await sleep(900);
  expect(!off() && w.document.activeElement.id === 'deny', 'the buttons did not start to work after the pause');
  key('Escape');
  await sleep(20);
  expect(sent.length === 1 && sent[0].answer === 'deny' && w.wasClosed, 'Escape after the pause should deny: ' + JSON.stringify(sent));
});

await test('permission window: every answer is outside the part that scrolls, so none leaves the window or covers the question', async () => {
  const { w } = await ask(QUESTION.site);
  const css = id => w.getComputedStyle(w.$(id));
  expect(/auto|scroll/.test(css('ask').overflowY), 'the question does not scroll by itself');
  for (const id of ['title', 'origin', 'tabline', 'files', 'elname', 'summary'])
    expect(w.$('ask').contains(w.$(id)), `#${id} is not in the part that scrolls`);
  for (const id of ['readonly', 'deny', 'once', 'hour', 'always'])
    expect(!w.$('ask').contains(w.$(id)), `#${id} scrolls away with the question`);
  expect(!/auto|scroll/.test(css('files').overflowY) && css('files').maxHeight !== '120px', 'the file list scrolls by itself, so the window doesn\'t grow for it');
  const body = w.getComputedStyle(w.document.body);
  expect(body.display === 'flex' && body.height === '100vh', `the page is not held to the window's height (${body.display}, ${body.height})`);
});

await test('permission window: grows when the question doesn\'t fit, never past the screen, and waits again before the buttons work', async () => {
  const grow = async (missing, availHeight) => {
    const asked = [];
    const { w, off } = await ask(QUESTION.action, {
      api: { windows: { getCurrent: async () => ({ id: 9, height: 440, top: 200 }), update: async (id, o) => { asked.push([id, o.height]); } } },
      before: (win) => {
        Object.defineProperty(win.document.getElementById('ask'), 'scrollHeight', { value: missing });
        Object.defineProperty(win.screen, 'availHeight', { value: availHeight });
        Object.defineProperty(win.screen, 'availTop', { value: 0 });
      },
    });
    return { w, off, asked: JSON.stringify(asked) };
  };
  expect((await grow(0, 1000)).asked === '[]', 'a question that fits resized the window');
  expect((await grow(300, 700)).asked === '[[9,500]]', 'off the screen: ' + (await grow(300, 700)).asked);
  const { w, off, asked } = await grow(60, 1000);
  expect(asked === '[[9,500]]', 'asked for ' + asked);
  await sleep(850);
  expect(!off(), 'the buttons never started to work');
  w.dispatchEvent(new w.Event('resize'));
  expect(off(), 'the buttons moved and still work at once');
  await sleep(850);
  expect(!off(), 'the buttons stayed off after the resize');
});

await test('permission window: "Revoke sites" is said only where an answer lasts', async () => {
  for (const [type, lasts] of [['site', true], ['upgrade', true], ['upload', false], ['pair', false], ['action', false]]) {
    const { w } = await ask(QUESTION[type]);
    expect(shown(w, w.$('revoke-help')) === lasts, `${type}: ${lasts ? 'missing' : 'shown'}`);
    if (type === 'pair')
      expect(/Several Firefox profiles or browsers are connected/.test(w.$('body').textContent), w.$('body').textContent);
  }
});

finish();
