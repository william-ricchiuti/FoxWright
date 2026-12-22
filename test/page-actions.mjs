// What simulated input does to a page (src/content/input.ts), without a browser: dragging, keys,
// hovering, form_input, and that Stop ends them. fake-page.mjs says what stands in for Firefox.
import { fakePage } from './fake-page.mjs';
import { offlineRunner, expect, sleep } from './fake-firefox.mjs';

const { test, finish } = offlineRunner('simulated input: what the page sees');
const rejects = (p) => p.then(() => null, e => e.message);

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

finish();
