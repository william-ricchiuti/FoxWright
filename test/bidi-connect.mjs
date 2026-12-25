// The MCP server's WebDriver BiDi client against a fake Firefox that, like the real one, allows only
// one session at a time. Regression test for a race: the startup probe and the first tool call
// both tried to connect at once, the second got "Maximum number of active sessions", and the
// first session was stranded, so real input stayed off for the whole run (seen in CI).
//   node test/bidi-connect.mjs      (no Firefox needed)
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { WebSocketServer } = createRequire(path.join(root, 'host', 'package.json'))('ws');

const server = new WebSocketServer({ host: '127.0.0.1', port: 0, path: '/session' });
await new Promise(r => server.once('listening', r));
const port = server.address().port;

let active = null; // the socket that owns the single session
let sessionsCreated = 0;
// A tiny model of one Firefox's browsing contexts, for the context-cache and input tests.
const ff = { contexts: [], probe: new Map(), performed: [], onPerform: null, held: new Set(), at: [0, 0], downAt: null, clicks: [], failAt: null };
// Input state as in Firefox's remote/shared/webdriver/Actions.sys.mjs: what is held down stays held
// between commands (a second press of it does nothing) until it is released or releaseActions.
const button = b => `button ${b}`;
const applyInput = (x) => {
  if (ff.failAt?.(x))
    throw ['unknown error', 'AbortError: Actor destroyed'];
  if (x.type === 'pointerMove') {
    if (x.x < 0 || x.y < 0 || x.x > 1000 || x.y > 800)
      throw ['move target out of bounds', `Move target (${x.x}, ${x.y}) is out of bounds of viewport dimensions (1000, 800)`];
    ff.at = [x.x, x.y];
  } else if (x.type === 'keyDown') {
    ff.held.add(x.value);
  } else if (x.type === 'keyUp') {
    ff.held.delete(x.value);
  } else if (x.type === 'pointerDown' && !ff.held.has(button(x.button))) {
    ff.held.add(button(x.button));
    ff.downAt = ff.at;
  } else if (x.type === 'pointerUp' && ff.held.delete(button(x.button))) {
    ff.clicks.push({ down: ff.downAt, up: ff.at });
  }
};
server.on('connection', (ws) => {
  ws.on('message', (data) => {
    const msg = JSON.parse(String(data));
    const ok = (result) => ws.send(JSON.stringify({ type: 'success', id: msg.id, result }));
    if (msg.method === 'browsingContext.getTree') {
      const list = msg.params.root ? ff.contexts.filter(c => c.context === msg.params.root) : ff.contexts;
      return ok({ contexts: list.map(c => ({ context: c.context, url: c.url, children: [] })) });
    }
    if (msg.method === 'script.evaluate' && msg.params.expression.includes('innerWidth'))
      return ok({ type: 'success', result: { type: 'string', value: '1000,800' } });
    if (msg.method === 'script.evaluate')
      return ok({ type: 'success', result: { type: 'string', value: ff.probe.get(msg.params.target.context) ?? null } });
    if (msg.method === 'input.performActions') {
      ff.performed.push(msg.params);
      ff.onPerform?.(msg.params, ws);
      try {
        for (let tick = 0; msg.params.actions.some(a => a.actions[tick]); tick++)
          for (const a of msg.params.actions)
            if (a.actions[tick])
              applyInput(a.actions[tick]);
      } catch ([error, message]) {
        return ws.send(JSON.stringify({ type: 'error', id: msg.id, error, message }));
      }
      return ok({});
    }
    if (msg.method === 'input.releaseActions') {
      for (const h of [...ff.held])
        applyInput(h.startsWith('button ') ? { type: 'pointerUp', button: Number(h.slice(7)) } : { type: 'keyUp', value: h });
      return ok({});
    }
    if (msg.method === 'session.new') {
      // Answer a little later, so overlapping attempts really overlap.
      setTimeout(() => {
        if (active && active !== ws)
          return ws.send(JSON.stringify({ type: 'error', id: msg.id, error: 'session not created', message: 'Maximum number of active sessions' }));
        active = ws;
        sessionsCreated++;
        ws.send(JSON.stringify({ type: 'success', id: msg.id, result: { sessionId: 's1', capabilities: { browserName: 'firefox' } } }));
      }, 50);
    } else {
      ws.send(JSON.stringify({ type: 'success', id: msg.id, result: {} }));
    }
  });
  ws.on('close', () => {
    if (active === ws)
      active = null;
  });
});

process.env.FOXWRIGHT_BIDI_URL = `ws://127.0.0.1:${port}/session`;
const { Bidi } = await import(path.join(root, 'host', 'src', 'bidi.js'));

let failed = 0;
const check = (ok, name, detail = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : `\n      ${detail}`}`);
  if (!ok)
    failed++;
};

console.log('Foxwright BiDi connection');
const bidi = new Bidi();
// The startup probe and the first tool calls, all at the same moment.
const results = await Promise.all([bidi.available(), bidi.available(), bidi.available()]);
check(results.every(Boolean), 'concurrent connection attempts all report real input on', `results: ${JSON.stringify(results)}, last error: ${bidi.lastError}`);
check(sessionsCreated === 1, 'only one session is created', `sessions created: ${sessionsCreated}`);
check(await bidi.available(), 'still connected afterwards', `last error: ${bidi.lastError}`);

// ---------- contexts are cached per browser ----------
// Two Firefox profiles: "Work" runs with remote debugging (the BiDi session above), "Personal"
// doesn't. Tab ids restart per profile, so both have a tab 5. After the agent moves to Personal,
// tab 5 must not resolve to Work's cached context (real input would go to the wrong profile).
ff.contexts = [{ context: 'work-tab-5', url: 'http://a.test/' }];
const fakeHelper = {
  browserId: 'work0000000a',
  generation: 1,
  scopeKey() { return `${this.browserId}#${this.generation}`; },
  async call(tool, args) {
    // Only Work's tabs live in the Firefox the BiDi session talks to.
    if (tool === '_mark' && this.browserId === 'work0000000a' && args.tabId === 5)
      ff.probe.set('work-tab-5', args.token);
    if (tool === '_unmark')
      ff.probe.clear();
    return { data: true };
  },
};
check(await bidi.contextFor(5, fakeHelper) === 'work-tab-5', 'finds the context of a tab by probing it');
fakeHelper.browserId = 'personal000b'; // select_browser / switch_browser / failover...
fakeHelper.generation++; // ...always means a new helper connection
const other = await bidi.contextFor(5, fakeHelper).then(c => c, e => e);
check(other instanceof Error && /Could not match/.test(other.message), 'after a browser switch, the same tab id is probed again instead of reusing the other profile\'s context', `got ${other}`);

// ---------- typing in chunks, with a check before each and after every Enter ----------
const chunks = [];
const progress = {};
await bidi.type('work-tab-5', 'ab\ncd', async ({ afterEnter }) => { chunks.push(afterEnter); }, progress);
const typed = ff.performed.slice(-2).map(p => p.actions[0].actions.filter(x => x.type === 'keyDown').map(x => x.value === '\uE006' ? '⏎' : x.value).join(''));
check(JSON.stringify(typed) === '["ab⏎","cd"]' && JSON.stringify(chunks) === '[false,true]' && progress.sent === 5, 'a chunk ends at each Enter, and the next check knows it followed an Enter', `chunks ${JSON.stringify(typed)}, afterEnter ${JSON.stringify(chunks)}, sent ${progress.sent}`);
const stopAt = await bidi.type('work-tab-5', 'x'.repeat(30) + '\n' + 'y'.repeat(30), async ({ afterEnter }) => { if (afterEnter) throw new Error('moved'); }, progress).then(() => null, e => e);
check(stopAt?.message === 'moved' && progress.sent === 31, 'a check that throws stops typing, and progress says how much was delivered', `error ${stopAt?.message}, sent ${progress.sent}`);

// ---------- navigation events: an Enter that submits a form is noticed ----------
check(bidi.watching, 'subscribed to navigation events');
ff.onPerform = (p, ws) => {
  if (!p.actions[0].actions.some(x => x.value === '\uE006'))
    return;
  // Like a form submit: the navigation starts right after the key, the new document a bit later.
  setTimeout(() => ws.send(JSON.stringify({ type: 'event', method: 'browsingContext.navigationStarted', params: { context: p.context, url: 'http://a.test/redirect' } })), 20);
  setTimeout(() => {
    ff.contexts[0].url = 'http://b.test/';
    ws.send(JSON.stringify({ type: 'event', method: 'browsingContext.navigationCommitted', params: { context: p.context, url: 'http://b.test/' } }));
  }, 200);
};
const mark = bidi.navMark(['work-tab-5']);
await bidi.type('work-tab-5', '\n');
const started = await bidi.navigatedSince(['work-tab-5'], mark);
const t0 = Date.now();
const settled = await bidi.waitSettled(['work-tab-5']);
const url = await bidi.currentUrl('work-tab-5');
check(started && settled && url === 'http://b.test/' && Date.now() - t0 >= 100, 'after Enter: the navigation it started is seen, and waitSettled waits for the new page', `started ${started}, settled ${settled}, url ${url}, waited ${Date.now() - t0} ms`);

// ---------- drag and scroll stop part-way when the check throws ----------
let n = 0;
ff.performed.length = 0;
const dragErr = await bidi.drag('work-tab-5', 0, 0, 100, 100, async () => { if (++n === 3) throw new Error('paused'); }).then(() => null, e => e);
const ups = ff.performed.flatMap(p => p.actions[0].actions).filter(x => x.type === 'pointerUp').length;
check(dragErr && /cut short/.test(dragErr.message) && ups === 1 && ff.performed.length === 3, 'Stop mid-drag: no more moves, the button is released once, and the error says so', `error ${dragErr?.message}, performs ${ff.performed.length}, pointerUps ${ups}`);
n = 0;
ff.performed.length = 0;
await bidi.scroll('work-tab-5', 10, 10, 0, 3000, async () => { if (++n === 4) throw new Error('paused'); }).catch(() => {});
check(ff.performed.length === 3, 'Stop mid-scroll: the remaining wheel ticks are not sent', `wheel commands sent: ${ff.performed.length}`);

// ---------- nothing stays held down after input that failed or was stopped ----------
const T = 'work-tab-5';
const far = ([x0, y0], [x1, y1]) => Math.hypot(x1 - x0, y1 - y0) > 300;
const failed1 = await bidi.click(T, 1200, 5, { modifiers: 'ctrl' }).then(() => null, e => e);
check(/out of bounds/.test(failed1?.message) && ff.held.size === 0, 'a ctrl+click outside the page fails, and Ctrl is not left held down for the next text', `error ${failed1?.message}, held ${[...ff.held].map(k => escape(k))}`);
for (const [what, start, stop] of [
  ['stopped right after the button went down', [100, 100], { guardAt: 2 }],
  ['stopped after a few steps', [100, 100], { guardAt: 3 }],
  ['started in the top left corner and stopped', [3, 3], { guardAt: 2 }],
  ['that Firefox reports an error for', [100, 100], { fail: x => x.type === 'pointerMove' && x.duration === 20 && x.x > 150 }],
]) {
  Object.assign(ff, { clicks: [], failAt: stop.fail && (x => stop.fail(x)) });
  let calls = 0;
  const err = await bidi.drag(T, ...start, 400, 100, async () => { if (++calls === stop.guardAt) throw new Error('paused'); }).then(() => null, e => e);
  ff.failAt = null;
  check(err && /cut short/.test(err.message) && ff.held.size === 0 && ff.clicks.length === 1 && far(ff.clicks[0].down, ff.clicks[0].up),
    `a drag ${what}: the button is let go, far from where it went down (there it would be a click)`, `error ${err?.message}, held ${[...ff.held]}, released ${JSON.stringify(ff.clicks)}`);
}
for (const [what, to, axis] of [['sideways (a slider)', [600, 104], 0], ['down (a list)', [104, 600], 1]]) {
  let calls = 0;
  ff.clicks = [];
  await bidi.drag(T, 100, 100, ...to, async () => { if (++calls === 3) throw new Error('paused'); }).catch(() => {});
  const [down, up] = [ff.clicks[0].down, ff.clicks[0].up];
  check(up[axis] > down[axis] && up[axis] < 300 && Math.abs(up[1 - axis] - down[1 - axis]) > 300, `a stopped drag ${what} stays where it had got to along its direction`, JSON.stringify(ff.clicks));
}
ff.clicks = [];
await bidi.click(T, 50, 60);
check(ff.clicks.length === 1 && String(ff.clicks[0].down) === '50,60', 'the next click after a failed drag is a real click', JSON.stringify(ff.clicks));
ff.clicks = [];
await bidi.drag(T, 10, 20, 300, 400);
check(ff.clicks.length === 1 && String(ff.clicks[0].down) === '10,20' && String(ff.clicks[0].up) === '300,400', 'a drag that works still ends where it should', JSON.stringify(ff.clicks));

// ---------- key names ----------
const { parseCombos, parseModifiers } = await import(path.join(root, 'host/src/bidi.js'));
const thrown = (fn) => { try { return JSON.stringify(fn()); } catch (e) { return e.message; } };
for (const [text, want] of [['ctrl+a Backspace', '["ctrl+a","Backspace"]'], ['ctrl + shift + p  Tab', '["ctrl+shift+p","Tab"]'], ['+', '["+"]'], ['ctrl++', '["ctrl++"]'], ['a + b', '["a","+","b"]'], ['PgDn', '["PgDn"]'],
  ['ctrl+Retrun', 'Unknown key "Retrun".'], ['Tab,', 'Unknown key "Tab,".'], ['Tab F13', 'Unknown key "F13".']])
  check(thrown(() => parseCombos(text)) === want, `key "${text}" is ${want}`, thrown(() => parseCombos(text)));
for (const m of ['ctrl+shift', 'ctrl shift', 'ctrl, shift'])
  check(parseModifiers(m).length === 2, `modifiers "${m}" are two keys`, thrown(() => parseModifiers(m)));
check(/not a modifier/.test(thrown(() => parseModifiers('Enter'))) && parseModifiers(undefined).length === 0, 'a key that is no modifier is refused', thrown(() => parseModifiers('Enter')));
ff.performed.length = 0;
await bidi.keys(T, ['+', 'Enter']);
check(ff.performed.flatMap(p => p.actions[0].actions).map(x => x.value).join() === '+,+,\uE006,\uE006', '"+" presses the plus key, and Enter is the main Enter key (U+E006), not the numeric keypad\'s', JSON.stringify(ff.performed));

await bidi.close();
await new Promise(r => setTimeout(r, 100));
check(active === null, 'close() releases the session', 'the fake Firefox still has an active session');

// Which site real input counts for: the same rules as the extension's site approvals.
const { siteOfUrl } = await import(path.join(root, 'host/src/sites.js'));
const sites = [
  ['https://a.test/x?y#z', 'https://a.test'], ['http://a.test:8080/', 'http://a.test:8080'],
  ['file:///home/u/docs/a.html', 'file:///home/u/docs/'], ['blob:https://a.test/1234-5678', 'https://a.test'],
  ['about:blank', 'inherits:'], ['about:srcdoc', 'inherits:'],
  ['data:text/html,<input>', ''], ['javascript:alert(1)', ''], ['moz-extension://abc/p.html', ''], ['about:config', ''], ['', ''], [undefined, ''],
];
for (const [u, want] of sites)
  check(siteOfUrl(u) === want, `real input: ${u || '(no address)'} counts as ${want || 'no site (refused)'}`, `got ${JSON.stringify(siteOfUrl(u))}`);
check(siteOfUrl('file:///home/u/other/a.html') !== siteOfUrl('file:///home/u/docs/a.html'), 'real input: a sibling folder is another site', 'same site');

server.close();
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
