// Tabs whose page the person hasn't approved, or approved for reading only, without a browser: no
// picture, address or title of such a page reaches the agent, and none is loaded without asking.
// The real src/background/index.js runs against a stand-in for Firefox (fake-firefox.mjs).
//   node test/unapproved-pages.mjs
import { fakeFirefox, offlineRunner, expect, sleep } from './fake-firefox.mjs';

const { test, finish } = offlineRunner('Foxwright: pages the person has not approved');
const ff = fakeFirefox({ local: { allowed: ['https://a.test'], allowedRead: ['https://ro.test', 'https://ro2.test'] } });
ff.addTab(1, 'https://a.test/');
await ff.load();
const answers = async (id, m) => ({
  ok: true, result: { ping: { pong: true }, viewport: { width: 1280, height: 720, dpr: 1, scrollX: 0, scrollY: 0 }, secretRects: [], frameRects: {}, dialogs: [], waitCheck: { met: false }, snapshot: { yaml: '- text', url: 'https://a.test/', iframes: [], viewport: {} } }[m.cmd] ?? {},
});
ff.onContent = answers;
globalThis.createImageBitmap = async () => ({ width: 1280, height: 720 });
ff.capture = async () => 'data:image/jpeg;base64,' + btoa('PIXELS');
const captures = () => ff.calls.filter(c => c[0] === 'tabs.captureTab').length;

// ---------- windows without an address ----------

await test('a window a page filled itself (about:blank) is never pictured, and gets no keys', async () => {
  ff.addTab(2, 'about:blank', { title: 'Statement for Jane Doe' });
  ff.frames.get(2).push({ frameId: 5, parentFrameId: 0, url: 'https://bank.test/account' });
  const before = captures();
  for (const args of [{ action: 'screenshot' }, { action: 'zoom', region: [0, 0, 200, 200] }]) {
    const r = await ff.call('computer', { tabId: 2, ...args });
    expect(!r.error && /blank/.test(r.text) && !r.content.some(c => c.type === 'image'), `${args.action}: ${r.error || r.text}, images: ${r.content.filter(c => c.type === 'image').length}`);
  }
  expect(captures() === before, 'the tab was captured');
  const keys = await ff.call('_focus', { tabId: 2, action: 'type', text: 'hello' });
  expect(/is blank/.test(keys.error), 'real typing was let through: ' + JSON.stringify(keys));
});

await test('an approved page is still pictured', async () => {
  const r = await ff.call('computer', { tabId: 1, action: 'screenshot' });
  expect(r.content.some(c => c.type === 'image'), r.error || r.text);
});

finish();
