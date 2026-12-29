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

await test('a page that moves on to an unapproved sign-in site after loading: navigate says where the tab is, not "failed"', async () => {
  const real = browser.scripting.executeScript;
  ff.addTab(8, 'https://a.test/');
  ff.onContent = async (id, m) => {
    if (id === 8)
      throw new Error('Could not establish connection. Receiving end does not exist.');
    return answers(id, m);
  };
  const update = browser.tabs.update;
  browser.tabs.update = async (id, o) => {
    const at = { tabId: id, frameId: 0, url: o.url, timeStamp: Date.now() };
    ff.go(id, o.url);
    for (const e of ['beforeNavigate', 'committed', 'domLoaded', 'navCompleted'])
      ff.events[e].fire(at);
    return ff.tabs.get(id);
  };
  browser.scripting.executeScript = async (o) => {
    if (o.target.tabId !== 8)
      return real(o);
    ff.go(8, 'https://login.test/start?state=SECRET');
    throw new Error('Missing host permission for the tab');
  };
  const r = await ff.call('navigate', { tabId: 8, url: 'https://a.test/app' });
  browser.scripting.executeScript = real;
  browser.tabs.update = update;
  ff.onContent = answers;
  expect(!r.error && /ended up on https:\/\/login\.test /.test(r.text) && !/SECRET/.test(r.text), r.error || r.text);
});

// ---------- sites approved for reading only ----------

const windowSays = async w => (await ff.events.message.fire({ kind: 'prompt-details', id: ff.windowText(w).get('id') }, { url: w.url, id: 'foxwright-test' })[0]);
/** Tab `id` with two pages in its history, on the second one. */
function withHistory(id, first, second) {
  ff.addTab(id, second);
  const visits = [];
  const to = async (tabId, url) => {
    visits.push(url);
    ff.events.beforeNavigate.fire({ tabId, frameId: 0, url });
    ff.go(tabId, url);
    for (const e of ['committed', 'domLoaded', 'navCompleted'])
      ff.events[e].fire({ tabId, frameId: 0, url });
  };
  browser.tabs.goBack = tabId => to(tabId, first);
  browser.tabs.goForward = tabId => to(tabId, second);
  return visits;
}
async function answering(call, answer) {
  const asked = [];
  ff.onWindow = async (w) => {
    asked.push(await windowSays(w));
    await ff.answer(w, answer);
  };
  const r = await call();
  ff.onWindow = () => {};
  return { r, asked };
}

await test('going back into another site that is approved for reading only asks; Deny leaves the tab where it was', async () => {
  const visits = withHistory(10, 'https://ro.test/logout?token=SECRET', 'https://a.test/after');
  const no = await answering(() => ff.call('navigate', { tabId: 10, url: 'back' }), 'deny');
  expect(no.asked.length === 1 && no.asked[0].origin === 'https://ro.test' && no.asked[0].element.name === '/logout (with a query)' && no.asked[0].tabTitle === undefined, JSON.stringify(no.asked));
  expect(/reading only/.test(no.r.error) && ff.tabs.get(10).url === 'https://a.test/after' && !/SECRET/.test(no.r.error), `${no.r.error || no.r.text}; tab at ${ff.tabs.get(10).url}`);
  visits.length = 0;
  const yes = await answering(() => ff.call('navigate', { tabId: 10, url: 'back' }), 'once');
  expect(yes.asked.length === 1 && !yes.r.error && ff.tabs.get(10).url.startsWith('https://ro.test/logout'), yes.r.error || JSON.stringify(yes.asked));
});

await test('going back on a read-only site asks once, and doesn\'t name the current page as the one it goes to', async () => {
  withHistory(11, 'https://ro.test/list', 'https://ro.test/item/5');
  const { r, asked } = await answering(() => ff.call('navigate', { tabId: 11, url: 'back' }), 'once');
  expect(asked.length === 1 && !r.error, `${asked.length} windows; ${r.error}`);
  expect(!/item/.test(asked[0].element.name) && /previous page/.test(asked[0].element.name), JSON.stringify(asked[0].element));
});

await test('the window for opening a page on a read-only site shows its reason whole, and says when the address has a query', async () => {
  ff.addTab(12, 'https://ro.test/');
  for (const url of [`https://ro.test/${'a'.repeat(120)}?token=1`, 'back', 'forward']) {
    const { asked } = await answering(() => ff.call('navigate', { tabId: 12, url }), 'deny');
    const { name, reason } = asked[0].element;
    expect(reason.length <= 120 && !reason.includes('…'), `the window cuts the reason at 120 characters, this has ${reason.length}: ${reason}`);
    expect(name.length <= 80 && (url.length < 10 || name.endsWith('(with a query)')), `${name.length} characters: ${name}`);
  }
});

await test('a document on a read-only site is not requested to find out what it is; get_page_text asks once, then reads it', async () => {
  const real = browser.scripting.executeScript;
  const realFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url) => {
    requests.push(url);
    return new Response('{"balance":12}', { headers: { 'content-type': 'application/json' } });
  };
  browser.scripting.executeScript = async (o) => {
    if (o.target.tabId === 13 && o.files?.[0] === 'content/content.js')
      throw new Error('Missing host permission for the tab');
    return real(o);
  };
  ff.onContent = async (id, m) => {
    if (id === 13)
      throw new Error('Could not establish connection. Receiving end does not exist.');
    return answers(id, m);
  };
  ff.addTab(13, 'https://ro.test/confirm?id=9');
  const look = await answering(() => ff.call('read_page', { tabId: 13 }), 'deny');
  expect(!requests.length && !look.asked.length && /get_page_text asks the user/.test(look.r.error), `requests: ${requests}; ${look.r.error}`);
  const no = await answering(() => ff.call('get_page_text', { tabId: 13 }), 'deny');
  expect(!requests.length && no.asked.length === 1 && /did not allow opening/.test(no.r.error), `requests: ${requests}; ${no.r.error}`);
  const yes = await answering(() => ff.call('get_page_text', { tabId: 13 }), 'once');
  expect(yes.asked.length === 1 && /"balance": 12/.test(yes.r.text), `${yes.asked.length} windows; ${yes.r.error || yes.r.text}`);
  // With full access nothing changed: it finds out by itself.
  ff.addTab(13, 'https://a.test/data');
  const full = await ff.call('read_page', { tabId: 13 });
  expect(/JSON viewer/.test(full.error), full.error);
  browser.scripting.executeScript = real;
  globalThis.fetch = realFetch;
  ff.onContent = answers;
});

// ---------- containers ----------

await test('a link that opens a new tab isn\'t opened outside the container it was clicked in', async () => {
  ff.onContent = async (id, m) => (m.cmd === 'click' ? { ok: true, result: { target: 'link "Next"', openUrl: 'https://a.test/next', mayNavigate: false } } : answers(id, m));
  const opened = () => ff.calls.filter(c => c[0] === 'tabs.create').length;
  ff.tabs.get(1).cookieStoreId = 'firefox-default';
  await ff.call('computer', { tabId: 1, action: 'left_click', ref: 'e1' });
  expect(opened() === 1, 'a normal tab should still open the link');
  ff.addTab(20, 'https://a.test/', { cookieStoreId: 'firefox-container-2' });
  const { r } = await answering(() => ff.call('computer', { tabId: 20, action: 'left_click', ref: 'e1' }), 'once');
  expect(opened() === 1 && /navigate this tab \(20\)/.test(r.text) && /https:\/\/a\.test\/next/.test(r.text), `${opened()} tabs opened; ${r.error || r.text}`);
  ff.onContent = answers;
});

finish();
