// Rules the background script keeps between a tool call and the page, without a browser: what the
// network list shows, what Stop and a cancelled call end, what a call that takes too long says. The
// real src/background/index.js runs against a stand-in for Firefox (fake-firefox.mjs).
//   node test/background-rules.mjs
import { fakeFirefox, offlineRunner, expect, sleep } from './fake-firefox.mjs';
import { fakePage } from './fake-page.mjs';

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

// ---------- Stop, cancelled calls, calls that take too long ----------

const page = { log: [], typing: null };
const pageAnswers = async (id, m) => {
  page.log.push(m.cmd);
  const r = { ping: { pong: true }, viewport: { width: 1280, height: 720, dpr: 1, scrollX: 0, scrollY: 0 }, snapshot: { yaml: '- text', url: 'https://a.test/', iframes: [], viewport: {} } }[m.cmd];
  if (m.cmd === 'waitCheck') {
    await sleep(Math.min(100, m.args.sliceMs));
    return { ok: true, result: { met: false } };
  }
  if (m.cmd === 'type')
    await page.typing;
  return { ok: true, result: r ?? { focused: 'x', notes: [] } };
};
ff.onContent = pageAnswers;

await test('a wait the AI client gave up on ends at once, and the tab is free again', async () => {
  const wait = ff.call('computer', { tabId: 1, action: 'wait', text: 'never', timeout: 20 });
  await sleep(150);
  ff.helperSays({ type: 'cancel', id: wait.id });
  const t0 = Date.now();
  await ff.call('read_page', { tabId: 1 });
  expect(Date.now() - t0 < 2000, `the next call waited ${Date.now() - t0} ms`);
});

for (const beside of [null, 'read_console_messages', 'read_network_requests']) {
  await test(`Stop voids a click under way, also after Resume${beside ? ` and with ${beside} beside it` : ''}`, async () => {
    let release;
    const held = new Promise((r) => { release = r; });
    ff.onContent = async (id, m) => { // the click hangs on its first look at the page
      if (m.cmd === 'viewport')
        await held;
      return pageAnswers(id, m);
    };
    page.log = [];
    const click = ff.call('computer', { tabId: 1, action: 'left_click', coordinate: [10, 10] });
    await sleep(50);
    if (beside)
      await ff.call(beside, { tabId: 1 });
    await Promise.all(ff.stop());
    await Promise.all(ff.resume());
    release();
    const r = await click;
    ff.onContent = pageAnswers;
    expect(!page.log.includes('click') && /paused|Stop/.test(r.error), `page got ${page.log}; ${r.error || r.text}`);
  });
}

await test('the MCP server hears of Stop at once, also when the settings cannot be saved', async () => {
  const { set } = browser.storage.local;
  let fail;
  browser.storage.local.set = () => new Promise((_, rej) => { fail = () => rej(new Error('disk full')); });
  ff.sent.length = 0;
  const stop = Promise.allSettled(ff.stop());
  await sleep(20);
  const told = ff.sent.some(m => m.event === 'paused'); // while the disk is still busy
  fail();
  await stop;
  browser.storage.local.set = set;
  await Promise.all(ff.resume());
  expect(told, `sent: ${JSON.stringify(ff.sent)}`);
});

await test('Stop reaches a tab that was dragged out of the group while a command ran in it', async () => {
  let release;
  page.typing = new Promise((r) => { release = r; });
  page.log = [];
  ff.addTab(3, 'https://a.test/');
  const typing = ff.call('computer', { tabId: 3, action: 'type', text: 'hello' });
  for (let i = 0; i < 200 && !page.log.includes('type'); i++)
    await sleep(5);
  ff.tabs.get(3).groupId = -1;
  await Promise.all(ff.events.message.fire({ kind: 'status' }, { id: 'foxwright-test', url: 'moz-extension://test/popup/popup.html' })); // looks at the group again
  const told = [];
  ff.onContent = async (id, m) => { told.push(`${id} ${m.cmd}`); return pageAnswers(id, m); };
  await Promise.all(ff.stop());
  await Promise.all(ff.resume());
  release();
  await typing;
  ff.onContent = pageAnswers;
  ff.tabs.delete(3);
  expect(told.includes('3 cancel'), `told: ${told}`);
});

await test('Stop while a command is sent again to a page that is still loading: it is not sent', async () => {
  let gone = false;
  ff.onContent = async (id, m) => {
    if (m.cmd === 'type' && !page.log.includes('type'))
      gone = true; // the page reloaded just before the command
    const r = await pageAnswers(id, m);
    if (gone)
      throw new Error('Could not establish connection. Receiving end does not exist.');
    return r;
  };
  const inject = browser.scripting.executeScript;
  let loading = false, loaded;
  browser.scripting.executeScript = async (o) => {
    if (gone && o.files?.includes('content/content.js')) {
      loading = true;
      await new Promise((r) => { loaded = r; });
      gone = false;
    }
    return inject(o);
  };
  page.typing = null;
  page.log = [];
  const typing = ff.call('computer', { tabId: 1, action: 'type', text: 'hello' });
  for (let i = 0; i < 200 && !loading; i++)
    await sleep(5);
  expect(loading, 'the page script was not put back, so this proves nothing');
  await Promise.all(ff.stop());
  await Promise.all(ff.resume());
  loaded();
  const r = await typing;
  ff.onContent = pageAnswers;
  browser.scripting.executeScript = inject;
  expect(/paused/.test(r.error) && page.log.filter(c => c === 'type').length === 1, `page got ${page.log}; ${r.error || r.text}`);
});

await test('typing that takes too long is stopped in the page, and the error says part of it may be done', async () => {
  const real = globalThis.setTimeout;
  globalThis.setTimeout = (f, ms, ...a) => real(f, ms === 30000 ? 200 : ms, ...a); // 30 s limit, sooner
  page.log = [];
  let done;
  page.typing = new Promise((r) => { done = r; });
  const r = await ff.call('computer', { tabId: 1, action: 'type', text: 'hello' });
  globalThis.setTimeout = real;
  done();
  expect(page.log.at(-1) === 'cancel' && /Part of it may have been done/.test(r.error), `page got ${page.log}; ${r.error || r.text}`);
});

// ---------- reading: diffs, frames, page text ----------

const outline = { yaml: '', docId: 'd1', iframes: [], asked: [] };
const readTab = () => {
  ff.addTab(5, 'https://a.test/list');
  ff.onContent = async (id, m) => {
    if (m.cmd === 'snapshot') {
      outline.asked.push(m.args);
      return { ok: true, result: outline.redirect !== undefined && m.args.ref_id ? { frameRedirect: outline.redirect } : { yaml: outline.yaml, iframes: [], title: 'T', url: 'https://a.test/list', readyState: 'complete', docId: outline.docId, viewport: { width: 800, height: 600, scrollX: 0, scrollY: 0, scrollHeight: 900 } } };
    }
    if (m.cmd === 'pageText') {
      outline.words = m.args.words;
      return { ok: true, result: { title: 'T', url: 'https://a.test/list', ...outline.text } };
    }
    return { ok: true, result: true };
  };
};
const rows = (n, text) => Array.from({ length: n }, (_, i) => `- listitem [ref=e${i + 1}]: Row ${i} ${text(i)}`).join('\n');
const readDiff = async (more = {}) => (await ff.call('read_page', { tabId: 5, diff: true, ...more })).text;

await test('a diff after a read that was cut off says that the rest was never shown', async () => {
  readTab();
  outline.yaml = rows(2000, () => 'text');
  const first = (await ff.call('read_page', { tabId: 5 })).text;
  const last = Number(/Row (\d+) text\n… \[truncated/.exec(first)?.[1]);
  expect(last > 100 && last < 1900, first.slice(-300));
  const same = await readDiff();
  expect(/No changes since the previous read_page/.test(same) && same.includes(`cut off after line ${last + 1} of 2000; what came after it was never shown to you`), same.slice(-400));
  outline.yaml = rows(2000, i => (i === 3 ? 'changed' : 'text'));
  const d = await readDiff();
  expect(/~ - listitem \[ref=e4\]: Row 3 changed/.test(d) && /never shown to you/.test(d), d.slice(-400));
  expect(/never shown to you/.test(await readDiff()), 'forgotten after one diff');
  await ff.call('read_page', { tabId: 5, max_chars: 1000000 });
  const whole = await readDiff();
  expect(/No changes/.test(whole) && !/never shown/.test(whole), whole.slice(-300));
});

await test('changes a diff had no room for come back in the next diff', async () => {
  readTab();
  outline.docId = 'd2';
  outline.yaml = rows(1200, () => 'old '.repeat(16));
  await ff.call('read_page', { tabId: 5, max_chars: 1000000 });
  outline.yaml = rows(1200, i => (i < 400 || i === 900 ? 'new' : 'old '.repeat(16)));
  const cut = await readDiff();
  expect(/truncated/.test(cut) && !/Row 900 new/.test(cut) && /The next read_page with diff: true lists them again/.test(cut), cut.slice(-400));
  const again = await readDiff({ max_chars: 1000000 });
  expect(/Row 900 new/.test(again), again.slice(-300));
  expect(/No changes/.test(await readDiff()), 'the changes are listed for ever');
});

await test('visible_only also counts when ref_id is an iframe', async () => {
  readTab();
  ff.frames.get(5).push({ frameId: 3, parentFrameId: 0, url: 'https://a.test/inner' });
  outline.redirect = 3;
  outline.asked = [];
  const r = await ff.call('read_page', { tabId: 5, ref_id: 'e9', visible_only: true });
  outline.redirect = undefined;
  expect(!r.error && outline.asked.length === 2 && outline.asked[1].visible_only === true, r.error || JSON.stringify(outline.asked));
});

await test('get_page_text says what it left out', async () => {
  readTab();
  outline.text = { source: 'main', text: 'Long article', totalChars: 12, leftOut: 340, shadowText: true };
  const all = (await ff.call('get_page_text', { tabId: 5 })).text;
  expect(/About 340 more characters outside it/.test(all) && /inside web components/.test(all) && /Long article/.test(all), all);
  outline.text = { source: 'body', text: '退款 30 天', totalChars: 7, leftOut: 0, shadowText: false };
  const q = (await ff.call('get_page_text', { tabId: 5, query: 'the 退款 policy' })).text;
  expect(outline.words.includes('退款') && /1 matching/.test(q) && !/characters outside|web components/.test(q), q);
});

// ---------- where a real click landed ----------

await test('a click that lands on a one-time code or card number does not report its value', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<input id=otp value=987654><textarea id=key>hunter2</textarea><input id=nick value=Ada>', { runScripts: 'outside-only' });
  const w = dom.window;
  let probe;
  const own = browser.scripting.executeScript;
  browser.scripting.executeScript = async (o) => {
    if (/__foxwrightClickProbe/.test(String(o.func)))
      probe ||= String(o.func);
    return own(o);
  };
  readTab();
  await ff.call('_click_arm', { tabId: 5, action: 'left_click', x: 1, y: 1 });
  browser.scripting.executeScript = own;
  expect(probe, 'the click probe was not injected');
  // The page script sets this in the same world; which fields it means is page-outline.mjs's subject.
  w.__foxwrightSecret = e => e.id === 'otp' || e.id === 'key';
  const landed = (id) => {
    const added = [];
    w.addEventListener = (t, f) => added.push(f);
    w.eval(`(${probe})()`);
    const el = w.document.getElementById(id);
    added[0]({ isTrusted: true, composedPath: () => [el], clientX: 1, clientY: 1 });
    return w.__foxwrightClickProbe.hit[0];
  };
  expect(landed('otp') === '<input#otp>' && landed('key') === '<textarea#key>' && landed('nick') === '<input#nick> "Ada"', [landed('otp'), landed('key'), landed('nick')].join(' '));
});

await test('a click that gets no answer within the limit: the error says that it may have been done', async () => {
  const real = globalThis.setTimeout;
  globalThis.setTimeout = (f, ms, ...a) => real(f, ms === 30000 ? 200 : ms, ...a);
  let click;
  ff.onContent = (id, m) => {
    if (m.cmd !== 'click')
      return pageAnswers(id, m);
    click = m;
    return new Promise(() => {}); // the page is busy
  };
  const r = await ff.call('computer', { tabId: 1, action: 'left_click', coordinate: [10, 10] });
  globalThis.setTimeout = real;
  ff.onContent = pageAnswers;
  expect(/may have been done/.test(r.error) && /don't simply repeat/.test(r.error), r.error || r.text);
  expect(click.timeoutMs === 30000 && Math.abs(Date.now() - click.sentAt) < 5000, 'the page script cannot tell that the click is late');
});

// ---------- "Ask before sending, buying or deleting": the answer is about one button ----------

const { state } = await import('../src/background/state.js');
const row = (id, y) => `<button type=button id=${id} data-box="0,${y},80,20">Delete</button>`;
/** Click at (10, 110) in a page, let `meanwhile` change it while the window is open, then Allow once. */
async function clickAllowed(html, meanwhile, trusted, args = { coordinate: [10, 110] }) {
  const p = await fakePage(`<div id=list>${html}</div>`), pressed = [];
  p.d.addEventListener('click', e => pressed.push(e.target.id));
  ff.onContent = async (id, m) => (m.cmd === 'viewport' ? { ok: true, result: { width: 1280, height: 720, dpr: 1, scrollX: 0, scrollY: 0 } } : p.send(m.cmd, m.args));
  ff.onWindow = async (w) => {
    meanwhile(p);
    await ff.answer(w, 'once');
  };
  state.confirmActions = true;
  const n = ff.windows.length;
  const r = await ff.call(trusted ? '_point' : 'computer', { tabId: 1, action: 'left_click', ...args });
  state.confirmActions = false;
  ff.onContent = pageAnswers;
  ff.onWindow = () => {};
  expect(ff.windows.length === n + 1, `${ff.windows.length - n} windows; ${r.error || r.text}`);
  const refused = /^The page changed (after|while) the user/.test(r.error);
  expect(refused || !r.error, r.error);
  return trusted ? (refused ? 'refused' : 'clicked') : refused && !pressed.length ? 'refused' : pressed.join();
}
const list = p => p.el('list');

for (const trusted of [false, true]) {
  const how = trusted ? 'trusted input' : 'simulated input';
  const ok = id => (trusted ? 'clicked' : id);
  await test(`${how}: Allow once presses the button that was asked about`, async () => {
    const got = await clickAllowed(row('draft', 100), () => {}, trusted);
    expect(got === ok('draft'), got);
    const byRef = await clickAllowed(row('draft', 100) + row('other', 130), () => {}, trusted, { ref: 'draft' });
    expect(byRef === ok('draft'), byRef);
  });
  await test(`${how}: another row's "Delete" that moved to that spot meanwhile is not pressed`, async () => {
    const pushed = await clickAllowed(row('draft', 100), (p) => {
      p.el('draft').setAttribute('data-box', '0,120,80,20');
      list(p).insertAdjacentHTML('afterbegin', row('invoice', 100));
    }, trusted);
    expect(pushed === 'refused', pushed);
    const moved = await clickAllowed(row('draft', 100) + row('invoice', 120), (p) => {
      p.el('draft').remove();
      p.el('invoice').setAttribute('data-box', '0,100,80,20');
    }, trusted);
    expect(moved === 'refused', moved);
  });
  await test(`${how}: a button that the page drew anew is pressed if it is the only one of its name`, async () => {
    const one = await clickAllowed(row('draft', 100), (p) => { list(p).innerHTML = row('again', 100); }, trusted);
    expect(one === ok('again'), one);
    const two = await clickAllowed(row('a', 100) + row('b', 120), (p) => { list(p).innerHTML = row('new', 100) + row('a2', 120); }, trusted);
    expect(two === 'refused', two);
  });
}

finish();
