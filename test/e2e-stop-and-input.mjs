// What only a real Firefox can settle about Stop, cancelled calls, form_input, moving frames, the
// network list and "Ask before sending, buying or deleting". page-actions.mjs, background-rules.mjs
// and capture-zoom.mjs check the same logic against stand-ins.
//
// Two phases, each with its own Firefox: simulated input, where the test presses the buttons of
// Foxwright's windows through its own WebDriver BiDi session; then real input, where the MCP server
// holds Firefox's only session, nobody answers the windows, and they time out.
//
//   FIREFOX=... node test/e2e-stop-and-input.mjs
import { start, P1, P2 } from './harness.mjs';
import { connectDriver } from './bidi-driver.mjs';
import { runner, extBaseOf, sleep, expect, refOf, tabIdOf } from './gap-lib.mjs';

const { test, finish } = runner('e2e-stop-and-input');
console.log('Foxwright: Stop, cancelled calls and input rules');
const SITE = `http://127.0.0.1:${P1}`; // approved by policy
const PAGE = `${SITE}/stop-and-input.html`;
const NEW = `http://localhost:${P1}`; // the person is asked about this one
const ELSEWHERE = `http://127.0.0.1:${P2}`; // never approved
const AD = `http://localhost:${P2}`; // the embedded frame's site, never approved

/** Poll until ok(value) or the time is up; returns the last value. */
async function until(read, ok, ms = 5000) {
  const t0 = Date.now();
  for (;;) {
    const v = await read();
    if (ok(v) || Date.now() - t0 > ms)
      return v;
    await sleep(30);
  }
}

// ---------- simulated input ----------

const h = await start({ testDriver: true, policy: { mode: 'ask', promptTimeoutSec: 30, allowed: [SITE] } });
const d = await connectDriver(h.bidiUrl);
const first = await h.call('tabs_context_mcp', { createIfEmpty: true });
const tabId = tabIdOf(first.text);
const { context: popup } = await d.bidi('browsingContext.create', { type: 'window' });
await d.bidi('browsingContext.navigate', { context: popup, url: `${await extBaseOf(d)}popup/popup.html`, wait: 'complete' });
const status = async () => JSON.parse(await d.evalIn(popup, `browser.runtime.sendMessage({ kind: 'status' }).then(s => JSON.stringify(s))`));
const tell = kind => d.evalIn(popup, `browser.runtime.sendMessage({ kind: ${JSON.stringify(kind)} }).then(() => true)`);

/** Open the fixture; returns what the test needs of that page. A distinct query per test, so its context is found. */
async function open(query) {
  await tell('resume');
  const nav = await h.call('navigate', { tabId, url: `${PAGE}?${query}` });
  expect(!nav.isError, nav.text);
  const ctx = (await d.contexts()).find(c => c.url === `${PAGE}?${query}`)?.context;
  expect(ctx, `no browsing context shows ${PAGE}?${query}`);
  const get = async expr => JSON.parse(await d.evalIn(ctx, `JSON.stringify(${expr})`));
  return { ctx, get, log: () => get('window.log'), value: id => get(`document.getElementById('${id}').value`) };
}
async function refFor(query, on = h, tab = tabId) {
  const r = await on.call('find', { tabId: tab, query });
  const ref = refOf(r.text);
  expect(ref, `no ref for "${query}": ${r.text.slice(0, 300)}`);
  return ref;
}
/** A tool call that the AI client can give up on, as it does when its own time limit runs out. */
function cancellable(name, args) {
  const ac = new AbortController();
  const done = h.client.callTool({ name, arguments: args }, undefined, { signal: ac.signal }).then(() => 'answered', () => 'gave up');
  return { done, giveUp: () => ac.abort() };
}
/** Start a wait, and resolve once the extension has it (its summary shows in the popup's list). */
async function started(summary, wait) {
  const ran = s => s.recentActions.some(a => a.text === summary);
  expect(ran(await until(status, ran)), `the wait never reached the extension: ${summary}`);
  return wait;
}
/** Screenshot pixels for the middle of an element (the image may be smaller than the viewport). */
async function pointOf(on, tab, box) {
  const [, w] = /\((\d+)x\d+\)/.exec((await on.call('computer', { tabId: tab, action: 'screenshot' })).text) || [];
  expect(w, 'no screenshot size');
  return [Math.round(box.x * w / box.vw), Math.round(box.y * w / box.vw)];
}
const boxOf = id => `(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, vw: innerWidth }; })()`;

await test('this phase uses simulated input', async () => {
  expect(/Input mode: synthetic/.test(first.text), first.text);
});

await test('form_input chooses an option that appears late', async () => {
  const p = await open('c1&late=600');
  const r = await h.call('form_input', { tabId, ref: await refFor('Fruit'), value: 'Banana' });
  expect(!r.isError && (await p.log()).includes('chosen'), `${r.text}; the page saw ${await p.log()}`);
});

await test('Stop while form_input waits for an option: it is not chosen when it appears', async () => {
  const p = await open('c2&late=never');
  const call = h.call('form_input', { tabId, ref: await refFor('Fruit'), value: 'Banana' });
  const typed = await until(() => p.value('combo'), v => v === 'Banana'); // from here it looks for the option, for 2.5 s
  await tell('pause');
  await p.get('showOption()');
  const r = await call;
  expect(typed === 'Banana', `the field holds ${JSON.stringify(typed)}, so this proves nothing`);
  expect(r.isError && /paused/i.test(r.text), r.text);
  await sleep(500);
  expect(!(await p.log()).includes('chosen'), 'the option was chosen after Stop');
});

await test('a drag drops on its target', async () => {
  const p = await open('d1');
  const from = await pointOf(h, tabId, await p.get(boxOf('card'))), to = await pointOf(h, tabId, await p.get(boxOf('bin')));
  const r = await h.call('computer', { tabId, action: 'left_click_drag', start_coordinate: from, coordinate: to });
  expect(!r.isError && (await p.log()).includes('bin drop'), `${r.text}; the page saw ${await p.log()}`);
});

await test('Stop during a drag: it is let go where it started, without a drop, and nothing moves afterwards', async () => {
  const p = await open('d2&slowdrag'); // each of the 12 steps takes 250 ms
  const from = await pointOf(h, tabId, await p.get(boxOf('card'))), to = await pointOf(h, tabId, await p.get(boxOf('bin')));
  const call = h.call('computer', { tabId, action: 'left_click_drag', start_coordinate: from, coordinate: to });
  await until(p.log, l => l.includes('move'));
  await tell('pause');
  const r = await call;
  const log = await until(p.log, l => l.includes('card mouseup'), 3000);
  expect(log.includes('move'), 'the drag never started, so this proves nothing');
  expect(r.isError && /paused/i.test(r.text), r.text);
  expect(!log.some(x => x.startsWith('bin')), `the card was dropped after Stop: ${log}`);
  expect(log.includes('card dragstart') && log.includes('card dragend') && log.includes('card mouseup'), `the drag was not let go: ${log}`);
  await sleep(500);
  expect((await p.log()).length === log.length, `the drag went on: ${await p.log()}`);
});

await test('a call the AI client gave up on ends, and the next one on the tab runs', async () => {
  const p = await open('q1');
  const [slow, other] = [await refFor('Slow field'), await refFor('Other field')];
  await h.call('computer', { tabId, action: 'left_click', ref: slow });
  const typing = cancellable('computer', { tabId, action: 'type', text: 'x'.repeat(30) }); // 12 s of typing
  await until(p.log, l => l.includes('key'));
  typing.giveUp();
  const r = await h.call('form_input', { tabId, ref: other, value: 'next' });
  expect(await typing.done === 'gave up', 'the typing was answered');
  expect(!r.isError && await p.value('other') === 'next', r.text);
  const n = (await p.value('slow')).length;
  expect(n < 10, `${n} characters were typed`);
  await sleep(1000);
  expect((await p.value('slow')).length === n, 'the typing went on beside the next command');
});

await test('Stop while a command waits behind a cancelled one: neither goes on', async () => {
  const p = await open('q2');
  const [slow, other] = [await refFor('Slow field'), await refFor('Other field')];
  await h.call('computer', { tabId, action: 'left_click', ref: slow });
  const typing = cancellable('computer', { tabId, action: 'type', text: 'x'.repeat(30) });
  await until(p.log, l => l.includes('key'));
  typing.giveUp(); // the page is busy with a key for up to 400 ms more, so the next call has to wait
  const next = h.call('form_input', { tabId, ref: other, value: 'AFTER STOP' });
  await tell('pause');
  const r = await next;
  await typing.done;
  await sleep(1000);
  const [n, value] = [(await p.value('slow')).length, await p.value('other')];
  expect(r.isError && /paused/i.test(r.text), r.text);
  expect(value === '', `the waiting command ran after Stop: ${JSON.stringify(value)}`);
  expect(n < 10, `${n} characters were typed`);
});

for (const [what, args] of [['for a text', { text: 'never on this page', timeout: 25 }], ['of a fixed time', { duration: 10 }]]) {
  await test(`a wait ${what} that the AI client gave up on does not hold the tab`, async () => {
    await open(`w-${Object.keys(args)[0]}`);
    const wait = await started(`Wait ${what}`, cancellable('computer', { tabId, action: 'wait', action_summary: `Wait ${what}`, ...args }));
    wait.giveUp();
    const t0 = Date.now();
    const r = await h.call('find', { tabId, query: 'Other field' });
    const ms = Date.now() - t0;
    expect(await wait.done === 'gave up', 'the wait was answered');
    expect(!r.isError && ms < 7000, `the next call took ${ms} ms: ${r.text.slice(0, 200)}`);
  });
}

await test('Stop, then Resume, during a wait of a fixed time: it ends, and the agent is told', async () => {
  await open('w-stop');
  const t0 = Date.now();
  const wait = h.call('computer', { tabId, action: 'wait', duration: 10, action_summary: 'Wait for Stop' });
  await started('Wait for Stop');
  await tell('pause');
  await tell('resume');
  const r = await wait;
  expect(r.isError && /paused/i.test(r.text) && Date.now() - t0 < 9000, `after ${Date.now() - t0} ms: ${r.text}`);
});

await test('form_input refuses a date the field cannot read and keeps the old one; a good one goes in', async () => {
  const p = await open('f1');
  const ref = await refFor('Start day');
  for (const bad of ['31/12/2026', '2026-02-30', 'tomorrow']) {
    const r = await h.call('form_input', { tabId, ref, value: bad });
    expect(r.isError && /was not changed/.test(r.text) && /YYYY-MM-DD/.test(r.text), `${bad}: ${r.text}`);
    expect(await p.value('day') === '2026-01-31', `after ${bad} the field holds ${JSON.stringify(await p.value('day'))}`);
  }
  const ok = await h.call('form_input', { tabId, ref, value: '2026-12-31' });
  expect(!ok.isError && await p.value('day') === '2026-12-31', ok.text);
});

await test('form_input refuses a disabled field', async () => {
  const p = await open('f2');
  const r = await h.call('form_input', { tabId, ref: await refFor('Locked field'), value: 'new' });
  expect(r.isError && /is disabled/.test(r.text), r.text);
  expect(await p.value('locked') === 'old', `the field holds ${JSON.stringify(await p.value('locked'))}`);
});

/** How many magenta pixels an image has (the unapproved frame is nothing else). */
async function magenta(ctx, image) {
  return Number(await d.evalIn(ctx, `(async () => {
    const img = new Image();
    img.src = 'data:${image.mimeType};base64,${image.data}';
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < px.length; i += 4)
      if (px[i] > 195 && px[i + 1] < 60 && px[i + 2] > 195) n++;
    return n;
  })()`));
}

for (const how of ['still', 'sliding']) {
  await test(`screenshot: an unapproved frame that is ${how} ${how === 'still' ? 'is greyed out' : 'never shows; if it keeps moving there is no image'}`, async () => {
    const p = await open(`ad=${how}`);
    await until(async () => (await d.bidi('browsingContext.getTree', { root: p.ctx })).contexts[0].children.map(c => c.url), l => l.some(u => u.startsWith(AD)));
    // What a person sees, taken by the test itself: the frame has to be on screen for this to prove anything.
    const n = await until(async () => magenta(p.ctx, { mimeType: 'image/png', data: (await d.bidi('browsingContext.captureScreenshot', { context: p.ctx })).data }), v => v > 5000);
    expect(n > 5000, `the frame isn't on screen (${n} magenta pixels)`);
    let images = 0, refused = 0;
    for (let i = 0; i < 5; i++) {
      const shot = await h.call('computer', { tabId, action: 'screenshot' });
      if (shot.isError) {
        expect(/embedded frames .* kept moving/.test(shot.text), `unexpected error: ${shot.text}`);
        refused++;
        continue;
      }
      images++;
      const seen = await magenta(p.ctx, shot.images[0]);
      expect(seen <= 40, `${seen} pixels of the unapproved frame are in screenshot ${i + 1}`);
      expect(/hasn't approved/.test(shot.text) && shot.text.includes(AD), shot.text);
    }
    console.log(`      (${images} masked images, ${refused} refused)`);
    expect(how === 'sliding' || images === 5, `${refused} screenshots of a frame that stands still were refused`);
  });
}

/** Send the tab's page to `url`, as a followed link does; returns its context once it has loaded there. */
async function follow(ctx, url) {
  // (An evaluation while the tab changes pages can fail; what counts is where the tab ends up.)
  await d.evalIn(ctx, `void (location.href = ${JSON.stringify(url)})`).catch(() => {});
  const at = await until(async () => {
    const c = (await d.contexts()).find(x => x.url === url)?.context;
    return c && await d.evalIn(c, 'document.readyState').catch(() => '') === 'complete' ? c : null;
  }, Boolean, 15000);
  expect(at, `the tab never showed ${url}`);
  const seen = await until(() => d.evalIn(popup, `browser.tabs.get(${tabId}).then(t => t.url)`), u => u === url);
  expect(seen === url, `Firefox tells extensions that the tab shows ${seen}, not ${url}`);
  return at;
}

await test('network list: the tab leaves for a third site while the person is asked about the second: nothing is listed', async () => {
  const p = await open('n1');
  // The page goes to a site the person hasn't approved, as a followed link or a sign-in does.
  const there = await follow(p.ctx, `${NEW}/page2.html?start=1`);
  const call = h.call('read_network_requests', { tabId });
  const w = await d.promptWindow();
  expect((await d.readWindow(w)).origin.includes(NEW), 'the window is about another site');
  await follow(there, `${ELSEWHERE}/page2.html?token=NET-SECRET`);
  await d.answer('once', w);
  const r = await call;
  expect(!/NET-SECRET/.test(r.text), `the address of an unapproved page was listed: ${r.text.slice(0, 300)}`);
  expect(r.isError && r.text.includes(`moved from ${NEW} to ${ELSEWHERE}`), r.text.slice(0, 300));
});

await test('network list: back on the approved site, the unapproved page in between is not listed', async () => {
  await follow((await open('n2')).ctx, `${ELSEWHERE}/page2.html?token=NET-SECRET`);
  await d.evalIn((await open('n3')).ctx, `fetch('/data.json?mine').then(r => r.text()).then(() => true)`);
  const r = await until(() => h.call('read_network_requests', { tabId }), x => /data\.json\?mine/.test(x.text));
  expect(!r.isError && /data\.json\?mine/.test(r.text), r.text.slice(0, 300));
  expect(!/NET-SECRET/.test(r.text), `the address of an unapproved page was listed: ${r.text.slice(0, 300)}`);
});

d.close();
await h.stop();

// ---------- real input, "Ask before sending, buying or deleting" on ----------

const T = await start({ trusted: true, pageEval: true, policy: { mode: 'ask', promptTimeoutSec: 3, allowed: [SITE], confirmActions: true } });
const ttab = tabIdOf((await T.call('tabs_context_mcp', { createIfEmpty: true })).text); // (fails unless input is real)
async function topen(query) {
  const nav = await T.call('navigate', { tabId: ttab, url: `${PAGE}?${query}` });
  expect(!nav.isError, nav.text);
}
const tlog = () => T.pageEval(ttab, 'window.log');
const tact = (action, args) => T.call('computer', { tabId: ttab, action, ...args });
/** Focus a button without pressing it: click the field above it, then Tab. */
async function focus(id, tabs) {
  await tact('left_click', { ref: await refFor('Anchor box', T, ttab) });
  await tact('key', { text: 'Tab', repeat: tabs });
  const on = await until(() => T.pageEval(ttab, 'document.activeElement.id'), v => v === id);
  expect(on === id, `focus is on ${on}, not on ${id}`);
}
const asked = r => r.isError && /timed out/.test(r.text) && /Pay now/.test(r.text);

await test('real input: a space typed on a focused button presses it (so it has to be asked about)', async () => {
  await topen('t1');
  await focus('menu', 2);
  const r = await tact('type', { text: 'a b' });
  expect(!r.isError && /trusted input/.test(r.text), r.text);
  expect((await until(tlog, l => l.includes('menu'))).includes('menu'), `the page saw ${await tlog()}`);
});

await test('real input: typing text with a space while "Pay now" has focus asks first; without a space it does not', async () => {
  await topen('t2');
  await focus('pay', 1);
  const plain = await tact('type', { text: 'hello' });
  expect(!plain.isError, `asked without need: ${plain.text}`);
  const r = await tact('type', { text: 'hello there' });
  expect(asked(r), r.text);
  expect(!(await tlog()).includes('PAID'), 'the button was pressed without the question');
});

await test('real input: a drag that starts and ends on a button presses it; on "Pay now" it asks first', async () => {
  await topen('t3');
  const at = async (id, dx = 0) => { const [x, y] = await pointOf(T, ttab, await T.pageEval(ttab, boxOf(id))); return [x + dx, y]; };
  const menu = await tact('left_click_drag', { start_coordinate: await at('menu', -40), coordinate: await at('menu', 40) });
  expect(!menu.isError && (await until(tlog, l => l.includes('menu'))).includes('menu'), `Firefox makes no click of such a drag, so this proves nothing: ${menu.text}; ${await tlog()}`);
  const pay = await tact('left_click_drag', { start_coordinate: await at('pay', -40), coordinate: await at('pay', 40) });
  expect(asked(pay), pay.text);
  expect(!(await tlog()).includes('PAID'), 'the button was pressed without the question');
  const away = await tact('left_click_drag', { start_coordinate: await at('pay'), coordinate: await at('bin') });
  expect(!away.isError, `asked about a drag that ends elsewhere: ${away.text}`);
  await sleep(300);
  expect(!(await tlog()).includes('PAID'), 'a drag that ends elsewhere pressed the button');
});

await test('real input: text with characters that WebDriver reads as keys (U+E007 is Enter) is refused', async () => {
  await topen('t4');
  await tact('left_click', { ref: await refFor('Form field', T, ttab) });
  const r = await tact('type', { text: 'x\uE007' });
  expect(r.isError && /private-use characters/.test(r.text), r.text);
  expect(!(await tlog()).includes('SUBMITTED') && await T.pageEval(ttab, `document.getElementById('q').value`) === '', `the page saw ${await tlog()}`);
});

await T.stop();
process.exit(finish());
