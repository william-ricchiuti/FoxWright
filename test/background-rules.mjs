// Rules the background script keeps between a tool call and the page, without a browser: what the
// network list shows, what Stop and a cancelled call end, what a call that takes too long says. The
// real src/background/index.js runs against a stand-in for Firefox (fake-firefox.mjs).
//   node test/background-rules.mjs
import { fakeFirefox, offlineRunner, expect, sleep } from './fake-firefox.mjs';

const { test, finish } = offlineRunner('Foxwright background: what reaches the agent and the page');
const ff = fakeFirefox({ local: { allowed: ['https://a.test', 'https://b.test'] } });
ff.addTab(1, 'https://a.test/');
await ff.load();
const { netLog } = await import('../src/background/netlog.js');
const request = (url, more = {}) => ({ url, method: 'GET', status: 200, type: 'xmlhttprequest', frameId: 0, doc: 'https://a.test/', ...more });

// ---------- the network list ----------

await test('the network list stops when the tab left the site while the person was answering', async () => {
  ff.addTab(2, 'https://new.test/start');
  ff.onWindow = async (w) => {
    ff.go(2, 'https://bank.test/login?state=SECRET');
    netLog.set(2, [request('https://bank.test/login?state=SECRET', { type: 'main_frame', doc: undefined })]);
    await ff.answer(w, 'once');
  };
  const r = await ff.call('read_network_requests', { tabId: 2 });
  ff.onWindow = () => {};
  expect(!/SECRET/.test(r.text + r.error) && /moved from https:\/\/new\.test to https:\/\/bank\.test/.test(r.error), r.error || r.text);
});

await test('pages from sites that are not approved are left out of the network list', async () => {
  netLog.set(1, [request('https://sso.test/?token=SECRET', { type: 'main_frame', doc: undefined }), request('https://sso.test/x?SECRET', { doc: 'https://sso.test/' }), request('https://a.test/api')]);
  const { text } = await ff.call('read_network_requests', { tabId: 1 });
  expect(!/SECRET/.test(text) && /a\.test\/api/.test(text) && /2 requests from pages or embedded frames/.test(text), text);
});

await test('the network list says when it is cut short, and when nothing matches the filter', async () => {
  netLog.set(1, Array.from({ length: 180 }, (_, i) => request(`https://a.test/api/${i}`)));
  const all = await ff.call('read_network_requests', { tabId: 1 });
  expect(/The last 100 of 180 requests/.test(all.text) && !/api\/79\b/.test(all.text) && /api\/179\b/.test(all.text), all.text.slice(0, 200));
  const none = await ff.call('read_network_requests', { tabId: 1, urlPattern: 'checkout' });
  expect(/None of the 180 recorded requests has "checkout"/.test(none.text), none.text);
  const few = await ff.call('read_network_requests', { tabId: 1, urlPattern: 'api/17' });
  expect(!/The last/.test(few.text) && few.text.split('\n').length === 11, few.text);
});

finish();
