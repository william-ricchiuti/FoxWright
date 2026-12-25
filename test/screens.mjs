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

finish();
