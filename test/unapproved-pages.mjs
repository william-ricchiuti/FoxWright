// Tabs whose page the person hasn't approved, or approved for reading only, without a browser: no
// picture, address or title of such a page reaches the agent, and none is loaded without asking.
// The real src/background/index.js runs against a stand-in for Firefox (fake-firefox.mjs).
//   node test/unapproved-pages.mjs
import { fakeFirefox, offlineRunner, expect } from './fake-firefox.mjs';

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

// ---------- addresses and titles ----------

await test('the tab list hides titles and addresses of pages in Reader view, view-source and blank windows', async () => {
  ff.addTab(3, 'about:reader?url=https%3A%2F%2Fbank.test%2Fmsg%3Ftoken%3DSECRET', { title: 'Your loan was refused' });
  ff.addTab(4, 'view-source:https://bank.test/msg?token=SECRET', { title: 'https://bank.test/msg?token=SECRET' });
  const { text } = await ff.call('tabs_context_mcp', {});
  expect(!/Jane|SECRET|bank\.test|loan/.test(text), text);
  expect(/tabId 1: "Tab 1" https:\/\/a\.test\//.test(text) && /tabId 2: "" about:blank/.test(text) && /tabId 3: .*about:reader/.test(text) && /tabId 4: .*view-source:/.test(text), text);
  for (const tabId of [3, 4]) {
    const { error } = await ff.call('read_page', { tabId });
    expect(/does not let extensions read/.test(error) && !/SECRET|bank\.test/.test(error), error);
  }
});

await test('a wait that ends on an unapproved page that failed to load names only the site, and sends nothing into it', async () => {
  const real = browser.scripting.executeScript;
  const sent = [];
  let moved = false;
  ff.addTab(6, 'https://a.test/login');
  ff.onContent = async (id, m) => {
    if (id === 6 && moved)
      throw new Error('Could not establish connection. Receiving end does not exist.');
    if (id === 6 && m.cmd === 'waitCheck') {
      moved = true;
      ff.go(6, 'http://localhost:1455/auth/callback?code=SECRET');
      ff.tabs.get(6).title = 'Problem loading page';
    }
    return answers(id, m);
  };
  browser.scripting.executeScript = async (o) => {
    if (o.target.tabId === 6 && moved) {
      sent.push(o.files?.[0] || 'a function');
      if (o.files?.[0] === 'content/content.js')
        throw new Error('Missing host permission for the tab');
    }
    return real(o);
  };
  const r = await ff.call('computer', { tabId: 6, action: 'wait', text: 'Welcome', timeout: 1 });
  browser.scripting.executeScript = real;
  ff.onContent = answers;
  expect(!/SECRET|auth\/callback|Problem loading/.test(r.error) && /http:\/\/localhost:1455/.test(r.error), r.error || r.text);
  expect(!sent.length, 'sent into the page: ' + sent);
});

await test('leaving an unapproved page that asks "Leave page?" names only its site', async () => {
  ff.addTab(7, 'https://bank.test/transfer?session=SECRET');
  const { error } = await ff.call('navigate', { tabId: 7, url: 'https://a.test/x' });
  expect(/did not leave https:\/\/bank\.test\. /.test(error) && !/SECRET|transfer/.test(error), error);
});

finish();
