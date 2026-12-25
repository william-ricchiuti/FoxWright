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

finish();
