// What simulated input does to a page (src/content/input.ts), without a browser: dragging, keys,
// hovering, form_input, and that Stop ends them. fake-page.mjs says what stands in for Firefox.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { fakePage } from './fake-page.mjs';
import { offlineRunner, expect, sleep } from './fake-firefox.mjs';

const { test, finish } = offlineRunner('simulated input: what the page sees');
const rejects = (p) => p.then(() => null, e => e.message);

/** A page whose content is the React component `App` (a function body, with h and useState at hand). */
let reactBundle;
async function reactPage(app) {
  reactBundle ||= esbuild.build({
    stdin: { contents: `import * as R from 'react'; import { createRoot } from 'react-dom/client'; Object.assign(window, { R, createRoot });`, resolveDir: path.dirname(fileURLToPath(import.meta.url)) },
    bundle: true, write: false, format: 'iife', logLevel: 'error', define: { 'process.env.NODE_ENV': '"production"' },
  }).then(r => r.outputFiles[0].text);
  const page = await fakePage('<div id=root></div>');
  page.w.eval(await reactBundle);
  page.w.eval(`(() => { const h = R.createElement, { useState } = R; function App() { ${app} } createRoot(document.getElementById('root')).render(h(App)); })()`);
  await sleep(50);
  return page;
}

// ---------- clicking ----------

await test('a disabled button is not pressed, and the agent is told', async () => {
  const page = await fakePage('<button id=b disabled data-box="0,0,80,20">Place order <b id=in data-box="0,0,40,20">now</b></button><fieldset disabled><input id=c type=checkbox data-box="0,20,20,20"></fieldset><button id=on data-box="0,40,80,20">On</button>'), log = [];
  for (const id of ['b', 'c', 'on'])
    page.on(id, 'pointerdown click', log);
  for (const at of [{ ref: 'b' }, { x: 5, y: 5 }, { ref: 'c' }, { ref: 'b', guard: true }]) {
    const r = await page.send('click', at);
    expect(!r.ok && /is disabled/.test(r.error), JSON.stringify(r));
  }
  expect((await page.send('click', { ref: 'on' })).ok && log.join() === 'on pointerdown,on click', log.join());
});

await test('a double click on a button that the first click disables orders once', async () => {
  const page = await fakePage('<button id=b data-box="0,0,80,20">Pay</button>'), log = [];
  page.on('b', 'click dblclick', log);
  page.el('b').addEventListener('click', () => { page.el('b').disabled = true; });
  const r = await page.send('click', { ref: 'b', clickCount: 2 });
  expect(log.join() === 'b click' && /became disabled after click 1/.test(r.result.notes.join()), `${log}; ${JSON.stringify(r)}`);
});

await test('a double click lets the page react between the clicks (React)', async () => {
  const pay = await reactPage(`const [busy, set] = useState(false); return h('button', { id: 'b', disabled: busy, 'data-box': '0,0,80,20', onClick: () => { window.orders = (window.orders || 0) + 1; set(true); } }, 'Pay');`);
  await pay.send('click', { ref: 'b', clickCount: 2 });
  expect(pay.w.orders === 1, `${pay.w.orders} orders`);
  const plus = await reactPage(`const [n, set] = useState(0); return h('button', { id: 'b', 'data-box': '0,0,80,20', onClick: () => set(n + 1) }, String(n));`);
  await plus.send('click', { ref: 'b', clickCount: 2 });
  await sleep(20);
  expect(plus.el('b').textContent === '2', plus.el('b').textContent);
});

await test('a double click does not press what took the place of the first button', async () => {
  const page = await fakePage('<div id=box><button id=next data-box="0,0,80,20">Next</button></div>'), log = [];
  page.el('next').addEventListener('click', () => {
    page.el('box').innerHTML = '<button id=del data-box="0,0,80,20">Delete</button>';
    page.on('del', 'click', log);
  });
  const r = await page.send('click', { ref: 'next', clickCount: 2 });
  expect(!log.length && /was gone after click 1/.test(r.result.notes.join()), `${log}; ${JSON.stringify(r)}`);
});

await test('a double click still sends two clicks and a dblclick', async () => {
  const page = await fakePage('<div id=d data-box="0,0,80,20">x</div>'), log = [];
  page.on('d', 'click dblclick', log);
  await page.send('click', { ref: 'd', clickCount: 2 });
  expect(log.join() === 'd click,d click,d dblclick', log.join());
});

// ---------- Stop ----------

const COMBO = `<input id=c role=combobox aria-controls=list data-box="0,0,200,20"><ul id=list role=listbox></ul>`;
/** An option that the page adds a little later, as a list loaded from a server does. */
const optionLater = (page, ms) => setTimeout(() => {
  page.el('list').innerHTML = '<li id=o role=option data-box="0,20,200,20">Delete all</li>';
  page.el('o').addEventListener('click', () => { page.chosen = true; });
}, ms);

await test('form_input chooses an option that appears late', async () => {
  const page = await fakePage(COMBO);
  optionLater(page, 250);
  const r = await page.input.formInput({ ref: 'c', value: 'Delete all' });
  expect(page.chosen && /Chose "Delete all"/.test(r.notes.join()), JSON.stringify(r));
});

await test('Stop while it waits for that option: the option is not chosen', async () => {
  const page = await fakePage(COMBO);
  optionLater(page, 350);
  const p = rejects(page.input.formInput({ ref: 'c', value: 'Delete all' }));
  await sleep(150);
  page.stop();
  const err = await p;
  await sleep(400);
  expect(/Stopped/.test(err) && !page.chosen, `${err}; chosen: ${!!page.chosen}`);
});

const CARDS = `<div id=card draggable=true data-box="0,0,50,50">Card</div><div id=bin data-box="200,0,50,50">Bin</div>`;
const dragCard = page => page.input.drag({ startX: 10, startY: 10, x: 210, y: 10 });

await test('a drag drops on its target', async () => {
  const page = await fakePage(CARDS), log = [];
  page.on('card', 'dragstart dragend', log);
  page.on('bin', 'drop pointerup mouseup', log);
  await dragCard(page);
  expect(log.join() === 'card dragstart,bin drop,card dragend,bin pointerup,bin mouseup', log.join());
});

await test('Stop during a drag: it is let go without a drop, and no button stays down', async () => {
  const page = await fakePage(CARDS), log = [];
  page.on('card', 'dragstart dragend pointercancel pointerup mouseup', log);
  page.on('bin', 'drop pointerup mouseup', log);
  const p = rejects(dragCard(page));
  await sleep(50);
  page.stop();
  expect(/Stopped/.test(await p), 'the drag went on');
  expect(log.join() === 'card dragstart,card dragend,card pointercancel,card mouseup', log.join());
});

await test('typing that was cancelled does not go on when the next command arrives', async () => {
  const page = await fakePage('<input id=f data-box="0,0,200,20">');
  page.focus('f');
  const typing = page.send('type', { text: 'x'.repeat(200) });
  await sleep(30);
  page.send('cancel');
  const ping = page.send('ping');
  const atOnce = page.shown('f').length;
  const r = await typing;
  await ping;
  await sleep(100);
  expect(!r.ok && /Stopped/.test(r.error) && page.shown('f').length <= atOnce + 1 && atOnce < 200, `${atOnce} characters at the cancel, ${page.shown('f').length} later; ${JSON.stringify(r)}`);
});

await test('Stop while a command waits for the cancelled one before it: that command does nothing', async () => {
  const page = await fakePage(COMBO + '<input id=f data-box="0,40,200,20">');
  const first = page.send('formInput', { ref: 'c', value: 'x' }); // looks for the option every 100 ms
  await sleep(120);
  page.send('cancel');
  const next = page.send('formInput', { ref: 'f', value: 'after Stop' });
  await sleep(10);
  page.send('cancel');
  const r = await next;
  await first;
  expect(!r.ok && /Stopped/.test(r.error) && page.shown('f') === '', JSON.stringify([r, page.shown('f')]));
  expect((await page.send('formInput', { ref: 'f', value: 'later' })).ok && page.shown('f') === 'later', 'the next command did not run');
});

await test('a click or a value that a busy page let wait: Stop right behind it comes first, and past the limit it is not done', async () => {
  const page = await fakePage('<button id=b data-box="0,0,80,20">Send</button><input id=f data-box="0,40,80,20">'), log = [];
  page.on('b', 'click', log);
  const late = (ms, limit = 30000) => ({ sentAt: Date.now() - ms, timeoutMs: limit });
  for (const [cmd, args] of [['click', { ref: 'b' }], ['formInput', { ref: 'f', value: 'x' }]]) {
    const held = page.send(cmd, args, late(600)); // the page is free again: both are handed over at once
    page.send('cancel');
    const r = await held;
    expect(!r.ok && /Stopped/.test(r.error), `${cmd}: ${JSON.stringify(r)}`);
    const tooLate = await page.send(cmd, args, late(31000));
    expect(!tooLate.ok && /too long/.test(tooLate.error), `${cmd}: ${JSON.stringify(tooLate)}`);
  }
  expect(!log.length && page.shown('f') === '', `${log}; ${page.shown('f')}`);
  expect((await page.send('click', { ref: 'b' }, late(600))).ok && log.join() === 'b click', 'a late click that nobody stopped was lost');
});

await test('a late command also waits for the cancelled one before it', async () => {
  const page = await fakePage(COMBO + '<input id=f data-box="0,40,200,20">'), order = [];
  const first = page.send('formInput', { ref: 'c', value: 'x' }).then(() => order.push('first')); // looks for the option every 100 ms
  await sleep(120);
  page.send('cancel');
  const next = page.send('formInput', { ref: 'f', value: 'next' }, { sentAt: Date.now() - 600, timeoutMs: 30000 }).then(() => order.push('next'));
  await Promise.all([first, next]);
  expect(order.join() === 'first,next' && page.shown('f') === 'next', `${order}; ${page.shown('f')}`);
});

// ---------- keys and hovering ----------

await test('Space presses a focused button and ticks a checkbox, once, and scrolls elsewhere', async () => {
  const page = await fakePage('<button id=b data-box="0,0,80,20">Go</button><input id=c type=checkbox data-box="0,20,20,20"><details><summary id=s data-box="0,40,80,20">More</summary></details><a id=a href="#x" data-box="0,60,80,20">x</a>'), log = [];
  for (const id of ['b', 'c', 's', 'a']) {
    page.on(id, 'click', log);
    page.focus(id);
    await page.input.pressKeys({ text: 'space' });
  }
  expect(log.join() === 'b click,c click,s click' && page.el('c').checked && page.scrolled.length === 1, `${log}; scrolled ${page.scrolled.length}`);
});

await test('Space presses the button when the key is let go: not if the page took that, nor what got focus', async () => {
  const page = await fakePage('<button id=own data-box="0,0,80,20">Go</button><button id=open data-box="0,20,80,20">Open</button><div id=del role=button tabindex=0 data-box="0,40,80,20">Delete</div>'), log = [];
  page.el('own').addEventListener('keyup', e => e.preventDefault());
  page.el('open').addEventListener('keypress', e => e.preventDefault()); // (Firefox doesn't look at this one)
  page.on('own', 'click', log);
  page.on('open', 'click', log);
  page.on('del', 'keyup click', log);
  page.el('open').addEventListener('click', () => page.focus('del'));
  for (const id of ['own', 'open']) {
    page.focus(id);
    await page.input.pressKeys({ text: 'space' });
  }
  expect(log.join() === 'open click', log.join());
});

await test('Enter on a custom button without a key handler says why nothing happened', async () => {
  const page = await fakePage('<div id=d role=button tabindex=0 data-box="0,0,80,20">Go</div>');
  page.focus('d');
  const { notes } = await page.input.pressKeys({ text: 'Enter' });
  expect(/custom control/.test(notes.join()), JSON.stringify(notes));
});

await test('Enter on a role=button with its own key handler presses it once', async () => {
  const page = await fakePage('<div id=d role=button tabindex=0 data-box="0,0,80,20">Go</div><button id=b data-box="0,20,80,20">Go</button>'), log = [];
  page.el('d').addEventListener('keydown', () => page.el('d').click());
  page.on('d', 'click', log);
  page.on('b', 'click', log);
  for (const id of ['d', 'b']) {
    page.focus(id);
    await page.input.pressKeys({ text: 'Enter' });
  }
  expect(log.join() === 'd click,b click', log.join());
});

await test('a web component gets one mouseenter and one mouseleave, however much is nested in it', async () => {
  const page = await fakePage('<div id=host data-box="0,0,80,20"></div><p id=out data-box="0,40,80,20">x</p>'), log = [];
  const inside = page.el('host').attachShadow({ mode: 'open' });
  inside.innerHTML = '<div><p><span>x</span></p></div>';
  inside.elementFromPoint = () => inside.querySelector('span');
  page.on('host', 'mouseenter mouseleave pointerenter', log);
  page.input.hover({ x: 5, y: 5 });
  page.input.hover({ ref: 'out' });
  expect(log.join() === 'host pointerenter,host mouseenter,host mouseleave', log.join());
});

await test('hovering tells every element the pointer enters or leaves, like a browser', async () => {
  const page = await fakePage('<ul><li id=li><a id=a data-box="0,0,80,20">Menu</a><b id=sub data-box="0,20,80,20">Item</b></li></ul><p id=out data-box="0,40,80,20">x</p>'), log = [];
  page.on('li', 'mouseenter mouseleave', log);
  for (const ref of ['a', 'sub', 'out'])
    page.input.hover({ ref }), log.push(ref);
  expect(log.join() === 'li mouseenter,a,sub,li mouseleave,out', log.join());
});

// ---------- "Ask before sending, buying or deleting" ----------

await test('the question is about the field that gets focus after a click, not about what had it before', async () => {
  const page = await fakePage('<button id=b data-box="0,0,80,20">Post a comment</button><textarea id=t data-box="0,30,80,20"></textarea><textarea id=chat placeholder="Message #general" data-box="0,60,80,20"></textarea>');
  const asks = async (field, text) => {
    await page.send('click', { ref: 'b' });
    page.focus('b');
    setTimeout(() => page.focus(field), 200);
    return !!(await page.send('type', { text, guard: true })).result.needsConfirm;
  };
  expect(!await asks('t', 'hello there') && page.shown('t') === 'hello there', `asked about the button; ${page.shown('t')}`);
  expect(await asks('chat', 'hello\n') && !page.shown('chat'), 'Enter in the chat box was not asked about');
  expect(!await asks('chat', `${'x'.repeat(300)}\nmore`), 'asked about a long text, which presses no Enter');
});

await test('simulated typing asks before a space reaches a focused "Pay now" button', async () => {
  const page = await fakePage('<button id=pay data-box="0,0,80,20">Pay now</button>'), log = [];
  page.on('pay', 'keydown', log); // (such as React Aria's buttons, which act on the key events)
  page.focus('pay');
  const r = await page.send('type', { text: 'hello there', guard: true });
  expect(r.result.needsConfirm?.name === 'Pay now' && !log.length, JSON.stringify(r));
});

await test('typing a space on a focused "Pay now" button asks first, in a text field it does not', async () => {
  const page = await fakePage('<button id=pay data-box="0,0,80,20">Pay now</button><button id=menu data-box="0,20,80,20">Menu</button><textarea id=t data-box="0,40,80,20"></textarea>');
  const asks = async (id, text) => {
    page.focus(id);
    return !!(await page.send('focusInfo', { guard: { action: 'type', text } })).result.conseq;
  };
  expect(await asks('pay', 'a b'), 'a space presses the button');
  expect(!(await asks('pay', 'ab')) && !(await asks('menu', 'a b')) && !(await asks('t', 'a b')), 'asked without need');
});

await test('a drag that starts and ends on "Pay now" asks first, one that ends elsewhere does not', async () => {
  const page = await fakePage('<button id=pay data-box="0,0,80,20">Pay now</button><div id=x data-box="0,20,80,200">x</div>');
  const asks = async drag => !!(await page.send('locate', { x: 5, y: 5, guard: true, drag })).result.conseq;
  expect(await asks({ dx: 0, dy: 0 }) && await asks({ dx: 30, dy: 5 }) && await asks(undefined), 'did not ask');
  expect(!(await asks({ dx: 0, dy: 60 })), 'asked for a drag that ends elsewhere');
});

finish();
