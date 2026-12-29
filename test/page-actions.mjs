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

await test('a double click on a row\'s Delete does not delete the next row too', async () => {
  const rows = names => names.map((n, i) => `<li id=r${i}>${n} <button id=d${i} data-box="0,${i * 20},80,20">Delete</button></li>`).join('');
  const page = await fakePage(`<ul id=list>${rows(['a', 'b', 'c'])}</ul>`);
  let left = ['a', 'b', 'c'];
  const draw = () => {
    page.el('list').innerHTML = rows(left);
    left.forEach((n, i) => page.el('d' + i).addEventListener('click', () => { left = left.filter(x => x !== n); draw(); }));
  };
  draw();
  const r = await page.send('click', { x: 5, y: 5, clickCount: 3 });
  expect(left.join() === 'b,c' && /was gone after click 1/.test(r.result.notes.join()), `${left}; ${JSON.stringify(r)}`);
});

await test('a double click still sends two clicks and a dblclick', async () => {
  const page = await fakePage('<div id=d data-box="0,0,80,20">x</div>'), log = [];
  page.on('d', 'click dblclick', log);
  await page.send('click', { ref: 'd', clickCount: 2 });
  expect(log.join() === 'd click,d click,d dblclick', log.join());
});

// ---------- scrolling ----------

/** Give an element content larger than its box, and make scrollBy move it as far as that goes. */
function scrolls(e, { w = 100, h = 100, contentW = w, contentH = h }) {
  Object.defineProperties(e, Object.fromEntries(Object.entries({ clientWidth: w, clientHeight: h, scrollWidth: contentW, scrollHeight: contentH }).map(([k, value]) => [k, { value }])));
  e.scrollBy = (a, b) => {
    const [dx, dy] = typeof a === 'object' ? [a.left, a.top] : [a, b];
    e.scrollLeft = Math.max(0, Math.min(contentW - w, e.scrollLeft + dx));
    e.scrollTop = Math.max(0, Math.min(contentH - h, e.scrollTop + dy));
  };
}
const TABLE = '<div id=t tabindex=0 style="overflow-x:auto;overflow-y:auto" data-box="0,0,900,400">wide</div>';
async function scrollPage(html) {
  const page = await fakePage(html);
  page.root = page.d.documentElement;
  Object.defineProperty(page.d, 'scrollingElement', { value: page.root });
  scrolls(page.root, { h: 700, contentH: 5000 });
  return page;
}

await test('scrolling down over a wide table scrolls the page, sideways the table', async () => {
  const page = await scrollPage(TABLE);
  scrolls(page.el('t'), { w: 900, h: 400, contentW: 3000 });
  const down = (await page.send('scroll', { x: 50, y: 50, direction: 'down' })).result;
  expect(page.root.scrollTop === 300 && down.target === 'page' && !down.notes.length, JSON.stringify(down));
  await page.send('scroll', { x: 50, y: 50, direction: 'right' });
  expect(page.el('t').scrollLeft === 300, `${page.el('t').scrollLeft}`);
  page.focus('t');
  await page.send('key', { text: 'PageDown' });
  expect(page.root.scrollTop > 800, `PageDown: ${page.root.scrollTop}`);
});

await test('a list at its end passes the scrolling on to the page, unless its CSS keeps it', async () => {
  const page = await scrollPage(TABLE);
  scrolls(page.el('t'), { h: 400, contentH: 500 });
  const down = async () => (await page.send('scroll', { x: 50, y: 50, direction: 'down', amount: 1 })).result;
  await down();
  expect(page.el('t').scrollTop === 100 && page.root.scrollTop === 0, 'the list did not scroll first');
  expect((await down()).target === 'page' && page.root.scrollTop === 100, `page at ${page.root.scrollTop}`);
  const own = page.w.getComputedStyle;
  page.w.getComputedStyle = e => (e.id === 't' ? { overflowX: 'auto', overflowY: 'auto', overscrollBehaviorY: 'contain' } : own.call(page.w, e));
  const r = await down();
  expect(page.root.scrollTop === 100 && /already at the edge/.test(r.notes.join()), JSON.stringify(r));
});

await test('a page whose <body> is what scrolls', async () => {
  const page = await scrollPage('<p id=p data-box="0,0,80,20">x</p>');
  page.d.body.style.overflowY = 'auto';
  page.root.style.overflowY = 'visible'; // <body>'s overflow then goes to the page
  scrolls(page.d.body, { h: 700, contentH: 3000 });
  await page.send('scroll', { x: 5, y: 5, direction: 'down' });
  expect(page.d.body.scrollTop === 0 && page.root.scrollTop === 300, `${page.d.body.scrollTop}, ${page.root.scrollTop}`);
  page.root.style.overflowY = 'hidden';
  await page.send('scroll', { x: 5, y: 5, direction: 'down' });
  expect(page.d.body.scrollTop === 300 && page.root.scrollTop === 300, `${page.d.body.scrollTop}, ${page.root.scrollTop}`);
});

await test('an option scrolled out of sight in its own list is scrolled to before a real click is aimed at it', async () => {
  const page = await fakePage('<div id=list style="overflow-y:auto" data-box="0,0,200,100"><div id=o data-box="0,300,200,20">Option 40</div></div><button id=del data-box="0,290,300,60">Delete</button><button id=low data-box="0,400,80,20">Low</button><div id=over data-box="0,400,300,60">Banner</div>');
  let scrolls = 0;
  page.w.Element.prototype.scrollIntoView = function () {
    scrolls++;
    this.setAttribute('data-box', '0,40,200,20');
  };
  const { result } = await page.send('refPoint', { ref: 'o' });
  expect(scrolls === 1 && result.y === 50, JSON.stringify(result));
  await page.send('refPoint', { ref: 'low' }); // covered, not cut off: scrolling would not help
  expect(scrolls === 1, `${scrolls} scrolls`);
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

// ---------- form_input ----------

await test('form_input on a React switch reports the state it has after the click', async () => {
  const page = await reactPage(`const [on, set] = useState(false); return h('button', { id: 's', role: 'switch', 'aria-checked': on, 'data-box': '0,0,40,20', onClick: () => set(!on) }, 'Wi-Fi');`);
  const { result } = await page.send('formInput', { ref: 's', value: true });
  expect(result.checked === true && !result.notes.length && page.el('s').getAttribute('aria-checked') === 'true', JSON.stringify(result));
});

await test('form_input leaves a checkbox alone when the page asks "Are you sure?" first', async () => {
  const page = await fakePage('<input type=checkbox id=c data-box="0,0,20,20"><input type=checkbox id=ok data-box="0,20,20,20">'), log = [];
  page.el('c').addEventListener('click', e => e.preventDefault());
  page.on('c', 'click change', log);
  const { result } = await page.send('formInput', { ref: 'c', value: true });
  expect(!page.el('c').checked && result.checked === false && log.join() === 'c click' && /has not changed it/.test(result.notes.join()), `${log}; ${JSON.stringify(result)}`);
  expect((await page.send('formInput', { ref: 'ok', value: true })).result.checked && page.el('ok').checked, 'an ordinary checkbox');
});

const options = (...names) => names.map((n, i) => `<div role=option id=o${i} data-box="0,${20 + 20 * i},200,20">${n}</div>`).join('');

await test('a dropdown value picks what it names, not any option with those letters in it', async () => {
  const page = await fakePage(`<select id=s data-box="0,0,80,20"><option value="">Choose…</option><option value=f>Female</option><option value=m>Male (M)</option><option value=au>Australia</option><option value=0>United States</option><option value=0>United Kingdom</option><option value=d>Den (family)</option></select>`);
  const set = async value => (await page.send('formInput', { ref: 's', value }));
  for (const [value, got, close] of [['Male', 'Male (M)', true], ['f', 'Female'], ['female', 'Female'], ['United Kingdom', 'United Kingdom'], ['family', 'Den (family)', true], ['', 'Choose…']]) {
    const { result, error } = await set(value);
    expect(result?.value === got && /closest/.test(result.notes.join()) === !!close, `${value}: ${JSON.stringify(result || error)}`);
  }
  expect(/No option matching "US"/.test((await set('US')).error), 'US');
  const unclear = (await set('United')).error;
  expect(/could mean "United States".*"United Kingdom"/.test(unclear) && page.el('s').selectedIndex === 0, unclear);
});

await test('a dropdown goes by the text the agent sees before the hidden value, and refuses a greyed-out choice', async () => {
  const page = await fakePage('<select id=s data-box="0,0,80,20"><option value=0>Choose…</option><option value=1>2</option><option value=2>1</option><option value=x disabled>Sold out</option><optgroup label=Old disabled><option value=y>Last year</option></optgroup></select>');
  const set = async value => (await page.send('formInput', { ref: 's', value }));
  expect((await set('1')).result?.value === '1' && page.el('s').value === '2', page.el('s').value);
  for (const v of ['Sold out', 'x', 'Last year'])
    expect(/greyed out/.test((await set(v)).error) && page.el('s').value === '2', `${v}: ${page.el('s').value}`);
});

await test('a custom list picks what the value names, and asks when it could be several', async () => {
  const pick = async (value, ...names) => {
    const page = await fakePage(`<button id=c role=combobox aria-controls=l data-box="0,0,200,20">Pick</button><div id=l role=listbox>${options(...names)}</div>`), log = [];
    names.forEach((n, i) => page.el(`o${i}`).addEventListener('click', () => log.push(n)));
    const { result } = await page.send('formInput', { ref: 'c', value });
    return { chosen: log.join(), notes: result.notes.join() };
  };
  const male = await pick('Male', 'Female', 'Male (M)');
  expect(male.chosen === 'Male (M)' && /closest to "Male"/.test(male.notes), JSON.stringify(male));
  expect((await pick('large', 'Extra Large', 'Large')).chosen === 'Large', 'exact');
  const two = await pick('New York', 'New York, NY', 'New York Mills, MN');
  expect(!two.chosen && /could mean "New York, NY", "New York Mills, MN"/.test(two.notes), JSON.stringify(two));
});

await test('an autocomplete that still shows its old list is given time to replace it', async () => {
  const page = await fakePage(`<input id=c role=combobox aria-controls=l data-box="0,0,200,20"><div id=l role=listbox>${options('Parisot, France')}</div>`), log = [];
  page.on('o0', 'click', log);
  setTimeout(() => {
    page.el('l').innerHTML = options('Paris, France');
    page.el('o0').addEventListener('click', () => log.push('new'));
  }, 200);
  await page.send('formInput', { ref: 'c', value: 'Paris' });
  expect(log.join() === 'new', log.join());
});

await test('a dropdown that is already open is not closed', async () => {
  const page = await fakePage(`<button id=c role=combobox aria-expanded=false aria-controls=l data-box="0,0,200,20">Size</button><div id=box></div>`), log = [];
  page.el('c').addEventListener('click', () => {
    const open = page.el('c').getAttribute('aria-expanded') !== 'true';
    page.el('c').setAttribute('aria-expanded', open);
    page.el('box').innerHTML = open ? `<div id=l role=listbox>${options('Large')}</div>` : '';
    if (open)
      page.on('o0', 'click', log);
  });
  await page.send('click', { ref: 'c' });
  const { result } = await page.send('formInput', { ref: 'c', value: 'Large' });
  expect(log.join() === 'o0 click', JSON.stringify(result));
});

await test('files for a button that takes none: an error, not "attached"', async () => {
  const page = await fakePage('<button id=b data-box="0,0,80,20">Attach files</button><div id=zone data-box="0,20,80,20">Drop here</div>');
  page.w.File = class { constructor(_, name) { this.name = name; } };
  page.w.DataTransfer = class { constructor() { this.files = []; this.items = { add: f => this.files.push(f) }; } };
  page.el('zone').addEventListener('drop', e => e.preventDefault());
  const files = [{ name: 'a.pdf', type: '', base64: 'YQ==' }];
  const no = await page.send('upload', { ref: 'b', files }), yes = await page.send('upload', { ref: 'zone', files });
  expect(!no.ok && /most likely nothing was attached/.test(no.error), JSON.stringify(no));
  expect(yes.ok && /dropped onto/.test(yes.result.notes.join()), JSON.stringify(yes));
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

/** A form that logs its submits, with focus in field `a`. */
async function formPage(html) {
  const page = await fakePage(`<form id=f>${html}</form><button id=far form=g>Send</button><form id=g><input id=ga data-box="0,90,80,20"><input id=gb></form>`), log = [];
  for (const f of ['f', 'g'])
    page.el(f).addEventListener('submit', (e) => { e.preventDefault(); log.push(`${f} submit`); });
  page.focus('a');
  return { page, log, enter: async () => (await page.send('key', { text: 'Enter' })).result.notes.join() };
}

await test('Enter submits a form without a submit button only if it has one text field, like Firefox', async () => {
  const two = await formPage('<input id=a><input id=b type=email><button type=button>Save</button>');
  const note = await two.enter();
  expect(!two.log.length && /does not submit this form/.test(note), `${two.log}; ${note}`);
  const one = await formPage('<input id=a><input type=checkbox><select></select>');
  await one.enter();
  expect(one.log.join() === 'f submit', one.log.join());
  one.page.focus('ga'); // its button is elsewhere on the page
  await one.enter();
  expect(one.log.join() === 'f submit,g submit', one.log.join());
});

await test('Enter in a form leaves focus in the field, so the next text goes there too', async () => {
  const { page, log, enter } = await formPage('<input id=a><button id=b>Add</button>');
  page.on('b', 'pointerdown mousedown click', log);
  page.on('a', 'blur', log);
  await page.send('type', { text: 'milk' });
  await enter();
  await page.send('type', { text: ', eggs' });
  expect(log.join() === 'b click,f submit' && page.shown('a') === 'milk, eggs', `${log}; ${page.shown('a')}`);
});

await test('Tab from a dialog\'s own box goes to the first control in it', async () => {
  const page = await fakePage('<a href="#" id=skip data-box="0,0,80,20">Skip</a><div id=d role=dialog tabindex=-1 data-box="0,0,80,20"><input id=n data-box="0,20,80,20"><button data-box="0,40,80,20">OK</button></div>');
  const from = async (id, text) => {
    page.focus(id);
    await page.send('key', { text });
    return page.d.activeElement.id;
  };
  expect(await from('d', 'Tab') === 'n' && await from('d', 'shift+Tab') === 'skip' && await from('skip', 'Tab') === 'n', page.d.activeElement.id);
});

await test('Tab moves through the fields inside a web component', async () => {
  const page = await fakePage('<a href="#" id=top data-box="0,0,80,20">Top</a><div id=host></div><button id=end data-box="0,60,80,20">End</button>');
  const inside = page.el('host').attachShadow({ mode: 'open' });
  inside.innerHTML = '<input id=a data-box="0,20,80,20"><input id=b data-box="0,40,80,20">';
  page.focus('top');
  const seen = [];
  for (const text of ['Tab', 'Tab', 'Tab', 'shift+Tab']) {
    await page.send('key', { text });
    seen.push(page.input.deepActiveElement().id);
  }
  expect(seen.join() === 'a,b,end,b', seen.join());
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

await test('after "Allow once", form_input chooses the option and Enter submits the form', async () => {
  for (const value of ['Delete thread', 'Del']) {
    const page = await fakePage('<input id=c role=combobox aria-controls=l data-box="0,0,200,20"><div id=l role=listbox><div id=a role=option data-box="0,20,200,20">Archive thread</div><div id=d role=option data-box="0,40,200,20">Delete thread</div></div>'), log = [];
    page.on('d', 'click', log);
    const args = { ref: 'c', value, guard: true };
    const asked = (await page.send('formInput', args)).result.needsConfirm;
    expect(asked?.name === 'Delete thread' && !log.length, JSON.stringify(asked));
    const r = await page.send('formInput', { ...args, approved: asked });
    expect(log.join() === 'd click', `${value}: ${JSON.stringify(r)}`);
  }
  const page = await fakePage('<form id=f><input id=q data-box="0,0,80,20"><input id=q2 data-box="0,20,80,20"><button data-box="0,40,80,20">Go</button></form>'), log = [];
  page.el('f').addEventListener('submit', (e) => { e.preventDefault(); log.push('submit'); });
  page.focus('q');
  const approved = (await page.send('key', { text: 'Enter', guard: true })).result.needsConfirm;
  page.focus('q2');
  expect((await page.send('key', { text: 'Enter', guard: true, approved })).result.needsConfirm && !log.length, 'submitted from another field');
  page.focus('q');
  const again = (await page.send('key', { text: 'Enter', guard: true })).result.needsConfirm;
  await page.send('key', { text: 'Enter', guard: true, approved: again });
  expect(log.join() === 'submit', log.join());
});

await test('buttons that spend, commit or cannot be undone are asked about, harmless ones are not', async () => {
  const page = await fakePage('<button type=button id=b data-box="0,0,80,20"></button>');
  const asks = (label) => {
    page.el('b').textContent = label;
    return !!page.consequence.clickConsequence(page.el('b'), 'https://shop.test');
  };
  const yes = ['Send', 'Pay now', 'Sending…', 'Deleting…', 'Submitting', 'Orders', 'Publish', 'Transfer funds',
    'Subscribe', '🔔 Subscribe now', 'Book now', 'Book a table', 'Book your stay', 'Reserve', 'Reserve now', 'Donate', 'Donate $5', 'Withdraw', 'Approve', 'Yes, approve', 'Accept offer', 'Accept the terms',
    'Accept all terms', 'Agree to terms', 'Place bid', 'Place a bid', 'Bid $20', 'Refund', 'Refund $12.00', 'Issue refund', 'Cancel subscription', 'Yes, cancel my subscription', 'Cancel order', 'Close account',
    'Deactivate your account', 'Empty Trash', 'Empty the recycle bin', 'Discard draft', 'Renew', 'Start free trial', 'Complete booking', 'Merge pull request', 'Add funds', 'Make payment', 'Make a payment'];
  const no = ['Reply', 'Comment', 'Share', 'Share menu', 'Cancel', 'Cancel editing', 'Close', 'Close menu', 'Book', 'Books', 'Book details', 'Book club', 'Bookmark', 'Booking details', 'Reserved', 'Reserved seats', 'Reservations',
    'Approved', 'Status: Approved', 'Approvals', 'Pending approval', 'Subscriptions', 'Subscribers', 'Manage subscription', 'Refund policy', 'Refunds', 'Withdrawals', 'Donations', 'Bids', 'Current bid', 'Accept all cookies', 'Accept',
    'Empty', 'Trash', 'Empty state', 'Filter', 'Filter by approved', 'Apply filters', 'Renewal date', 'Plan', 'Plans', 'Merge cells', 'Terms', 'Next', 'Search', 'Sort by price', 'Show details', 'Archive thread'];
  const wrong = [...yes.filter(l => !asks(l)).map(l => `not asked: ${l}`), ...no.filter(asks).map(l => `asked: ${l}`)];
  expect(!wrong.length, wrong.join('; '));
});

finish();
