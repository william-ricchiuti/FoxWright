// Safety rules of the background script, without a browser: Stop and a cancelled call reach the page
// and the windows, real input asks before it presses, read-only, timed, container and private rules,
// uploads. Same stand-in as background-rules.mjs.
//   node test/background-guards.mjs
import { createHash } from 'node:crypto';
import { fakeFirefox, offlineRunner, expect, sleep } from './fake-firefox.mjs';

const { test, finish } = offlineRunner('Foxwright background: guards');
const HOUR = 3600000;
const ff = fakeFirefox({ local: { allowed: ['https://a.test'], allowedRead: ['https://read.test'], confirmActions: true, timed: { 'https://hour.test': { until: Date.now() + HOUR, level: 'full' } } } });
ff.addTab(1, 'https://a.test/');
ff.addTab(2, 'https://read.test/');
ff.addTab(3, 'https://hour.test/');
ff.addTab(4, 'https://a.test/', { incognito: true });
ff.addTab(5, 'https://a.test/', { groupId: 99 });
ff.addTab(6, 'https://a.test/', { cookieStoreId: 'firefox-container-2' });
// tabs.query({ groupId }) in Firefox gives the group's tabs only.
browser.tabs.query = async (q = {}) => [...ff.tabs.values()].filter(t => q.groupId === undefined || t.groupId === q.groupId).map(t => ({ ...t }));
await ff.load();

const PAY = { role: 'button', name: 'Pay now', reason: 'x', origin: 'https://a.test' };
const page = { log: [], hold: {}, conseq: null };
ff.onContent = async (id, m) => {
  page.log.push(m.cmd);
  await page.hold[m.cmd];
  const r = {
    ping: { pong: true }, viewport: { width: 1280, height: 720, dpr: 1, scrollX: 0, scrollY: 0 },
    locate: { x: 5, y: 5, prefix: '', target: 'x', conseq: m.args?.guard ? page.conseq : undefined },
    focusInfo: { prefix: '', target: 'x', editable: false, conseq: m.args?.guard ? page.conseq : undefined },
    click: m.args?.guard && page.conseq && !m.args.approved ? { needsConfirm: page.conseq } : undefined,
    upload: { files: ['a.txt'], target: 'x' },
  }[m.cmd];
  return { ok: true, result: r ?? { target: 'x', notes: [] } };
};
/** Answer every window with `a` (a string, or a function called instead); returns the windows opened. */
function windows(a) {
  const seen = [];
  ff.onWindow = (w) => { seen.push(w); return typeof a === 'function' ? a(w) : a && ff.answer(w, a); };
  return seen;
}
/** Wait for something the code under test should do soon; fails instead of hanging when it doesn't. */
async function soon(ok, what) {
  for (let i = 0; i < 200 && !ok(); i++)
    await sleep(5);
  expect(ok(), what);
}
const fresh = () => { page.log = []; page.hold = {}; page.conseq = null; };
const acted = () => page.log.filter(c => ['click', 'type', 'formInput', 'drag', 'upload'].includes(c));

await test('Stop tells the page, and closes an open window as denied', async () => {
  fresh();
  page.conseq = PAY;
  const seen = windows(null);
  const click = ff.call('computer', { tabId: 1, action: 'left_click', ref: 'e1' });
  await soon(() => seen.length, 'no window opened');
  page.log = [];
  await Promise.all(ff.stop());
  const r = await Promise.race([click, sleep(5000).then(() => ({ error: 'still waiting for the window' }))]);
  await Promise.all(ff.resume());
  expect(page.log.includes('cancel') && /paused/.test(r.error) && !acted().length, `page got ${page.log}; ${r.error}`);
});

await test('a call the AI client gives up on: the page is told, and its window is closed as not answered', async () => {
  fresh();
  let done;
  page.hold.type = new Promise((r) => { done = r; });
  const typing = ff.call('computer', { tabId: 1, action: 'type', text: 'x' });
  await soon(() => page.log.includes('type'), 'nothing was typed');
  ff.helperSays({ type: 'cancel', id: typing.id });
  await sleep(20);
  done();
  await typing;
  expect(page.log.at(-1) !== 'type' && page.log.includes('cancel'), `page got ${page.log}`);
  fresh();
  page.conseq = PAY;
  const seen = windows(null);
  const click = ff.call('computer', { tabId: 1, action: 'left_click', ref: 'e1' });
  await soon(() => seen.length, 'no window opened');
  ff.helperSays({ type: 'cancel', id: click.id });
  const r = await Promise.race([click, sleep(5000).then(() => null)]);
  expect(r?.error && acted().length === 1, `the click still waits on its window, or went on: ${page.log}`);
});

await test('giving up on a read closes its own question, not the one of a click beside it', async () => {
  fresh();
  ff.addTab(7, 'https://new.test/');
  let seen = windows(null);
  const alone = ff.call('read_network_requests', { tabId: 7 });
  await soon(() => seen.length, 'no window opened');
  ff.helperSays({ type: 'cancel', id: alone.id });
  expect((await Promise.race([alone, sleep(5000).then(() => null)]))?.error, 'the read still waits on its window');
  page.conseq = PAY;
  seen = windows(null);
  const click = ff.call('computer', { tabId: 1, action: 'left_click', ref: 'e1' });
  await soon(() => seen.length, 'no window opened');
  page.hold.console = new Promise(() => {});
  const read = ff.call('read_console_messages', { tabId: 1 });
  await soon(() => page.log.includes('console'), 'the read never started');
  ff.helperSays({ type: 'cancel', id: read.id });
  await sleep(20);
  await ff.answer(seen[0], 'once');
  const r = await click;
  expect(!r.error && acted().length === 2, `the click's question was closed: ${r.error}`);
});

await test('Stop at the same moment as Allow: nothing is pressed', async () => {
  fresh();
  page.conseq = PAY;
  windows((w) => { ff.answer(w, 'once'); ff.stop(); return Promise.all(ff.resume()); });
  const r = await ff.call('computer', { tabId: 1, action: 'left_click', ref: 'e1' });
  expect(r.error && acted().length === 1, `page got ${page.log}; ${r.error || r.text}`);
});

for (const [what, tool, args] of [
  ['a click', '_point', { action: 'left_click', coordinate: [5, 5] }],
  ['a drag', '_point', { action: 'left_click_drag', coordinate: [5, 5], drag_to: [9, 9] }],
  ['typing', '_focus', { action: 'type', text: 'a b' }],
  ['a key', '_focus', { action: 'key', text: 'Enter' }],
]) {
  await test(`real input: ${what} on "Pay now" is only cleared once the person allows it`, async () => {
    fresh();
    page.conseq = PAY;
    let seen = windows('deny');
    const no = await ff.call(tool, { tabId: 1, ...args });
    expect(seen.length === 1 && /did not allow/.test(no.error), `${seen.length} windows; ${no.error || JSON.stringify(no.data)}`);
    seen = windows('once');
    const yes = await ff.call(tool, { tabId: 1, ...args });
    expect(seen.length === 1 && yes.data, yes.error);
  });
}

await test('simulated input: a click on "Pay now" waits for the person; Deny means no click', async () => {
  fresh();
  page.conseq = PAY;
  const seen = windows('deny');
  const r = await ff.call('computer', { tabId: 1, action: 'left_click', ref: 'e1' });
  expect(seen.length === 1 && /did not allow/.test(r.error) && acted().length === 1, `${page.log}; ${r.error}`);
});

await test('a read-only site: every acting tool asks first, and Deny means nothing reaches the page', async () => {
  for (const [tool, args] of [['computer', { action: 'left_click', ref: 'e1' }], ['computer', { action: 'type', text: 'x' }], ['computer', { action: 'left_click_drag', start_coordinate: [1, 1], coordinate: [9, 9] }], ['form_input', { ref: 'e1', value: 'x' }], ['_point', { action: 'left_click', coordinate: [1, 1] }]]) {
    fresh();
    windows('deny');
    const r = await ff.call(tool, { tabId: 2, ...args });
    expect(/reading only/.test(r.error) && !acted().length, `${tool} ${args.action || ''}: ${page.log}; ${r.error || 'done'}`);
  }
});

await test('"Allow for 1 hour" ends', async () => {
  fresh();
  const seen = windows('deny');
  expect(!(await ff.call('_point', { tabId: 3, action: 'hover', coordinate: [1, 1] })).error && !seen.length, 'not approved to begin with');
  const { now } = Date;
  Date.now = () => now() + HOUR;
  const r = await ff.call('_point', { tabId: 3, action: 'hover', coordinate: [1, 1] });
  Date.now = now;
  expect(seen.length === 1 && /did not allow/.test(r.error), r.error || 'still approved');
});

await test('private tabs, tabs outside the group and approvals of another container are refused', async () => {
  fresh();
  const seen = windows('deny');
  const call = tabId => ff.call('computer', { tabId, action: 'left_click', ref: 'e1' });
  expect(/private window/.test((await call(4)).error), 'a private tab was used');
  expect(/not in the Foxwright tab group/.test((await call(5)).error), 'a tab outside the group was used');
  expect(!seen.length, 'asked about a tab that is never allowed');
  expect(/did not allow/.test((await call(6)).error) && seen.length === 1, 'the normal tabs\' approval counted in a container');
  expect(!acted().length, `page got ${page.log}`);
});

await test('an upload: other contents than approved, or an approval from before Stop, are refused', async () => {
  const hash = b => createHash('sha256').update(b).digest('hex');
  const manifest = hash(JSON.stringify([['a.txt', 3, hash('abc')]]));
  const file = s => [{ name: 'a.txt', type: 'text/plain', base64: Buffer.from(s).toString('base64') }];
  const ask = async () => (await ff.call('_upload_ask', { tabId: 1, ref: 'e1', paths: ['/tmp/a.txt'], manifest })).data?.token;
  fresh();
  windows('once');
  const other = await ff.call('_upload_send', { tabId: 1, token: await ask(), files: file('xyz') });
  expect(/don't match/.test(other.error) && !acted().length, other.error || 'uploaded');
  const token = await ask();
  await Promise.all(ff.stop());
  await Promise.all(ff.resume());
  const late = await ff.call('_upload_send', { tabId: 1, token, files: file('abc') });
  expect(late.error && !acted().length, 'uploaded with an approval from before Stop');
  const good = await ff.call('_upload_send', { tabId: 1, token: await ask(), files: file('abc') });
  expect(!good.error && acted().length === 1, good.error);
});

await test('only Foxwright\'s own pages can resume, and only its window can answer', async () => {
  fresh();
  await Promise.all(ff.stop());
  await Promise.all(ff.events.message.fire({ kind: 'resume' }, { id: 'foxwright-test', url: 'https://a.test/', tab: { id: 1 } }));
  expect(/paused/.test((await ff.call('read_page', { tabId: 1 })).error), 'a web page resumed the agent');
  await Promise.all(ff.resume());
  page.conseq = PAY;
  let answered = false;
  windows((w) => {
    ff.events.message.fire({ kind: 'prompt-answer', id: new URL(w.url).searchParams.get('id'), answer: 'once' }, { id: 'foxwright-test', url: 'https://a.test/', tab: { id: 1 } });
    setTimeout(() => { answered = true; ff.answer(w, 'deny'); }, 50);
  });
  const r = await ff.call('computer', { tabId: 1, action: 'left_click', ref: 'e1' });
  expect(answered && /did not allow/.test(r.error), `a web page answered the window: ${r.error || r.text}`);
});

await test('a plain wait ends with Stop and with a cancelled call', async () => {
  fresh();
  let t0 = Date.now();
  const stopped = ff.call('computer', { tabId: 1, action: 'wait', duration: 10 });
  await sleep(20);
  await Promise.all(ff.stop());
  await Promise.all(ff.resume());
  expect(/paused/.test((await stopped).error) && Date.now() - t0 < 5000, `answered after ${Date.now() - t0} ms`);
  t0 = Date.now();
  const wait = ff.call('computer', { tabId: 1, action: 'wait', duration: 10 });
  await sleep(20);
  ff.helperSays({ type: 'cancel', id: wait.id });
  await ff.call('read_page', { tabId: 1 });
  expect(Date.now() - t0 < 5000, `the next call waited ${Date.now() - t0} ms`);
});

await test('Stop, then Resume, while a command runs and a click waits behind it: neither carries on as if nothing happened', async () => {
  fresh();
  let done;
  page.hold.snapshot = new Promise((r) => { done = r; });
  const read = ff.call('read_page', { tabId: 1 });
  const click = ff.call('computer', { tabId: 1, action: 'left_click', ref: 'e1' });
  await soon(() => page.log.includes('snapshot'), 'read_page never started');
  await Promise.all(ff.stop());
  await Promise.all(ff.resume());
  done();
  expect(/paused/.test((await read).error), 'the agent was not told that read_page was stopped');
  expect(/paused/.test((await click).error) && !acted().length, `page got ${page.log}`);
});

finish();
