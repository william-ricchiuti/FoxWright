// Typing with simulated input (src/content/input.ts), without a browser: what ends up in a field
// must be what was typed. fake-page.mjs says what stands in for Firefox here.
import { fakePage } from './fake-page.mjs';
import { offlineRunner, expect } from './fake-firefox.mjs';

const { test, finish } = offlineRunner('typing: what is typed is what the field gets');
const BOX = 'data-box="0,0,200,20"';
/** Type into a fresh field, optionally with its old text selected (as after a triple click). */
async function typed(attrs, text, { selected = false, before } = {}) {
  const page = await fakePage(`<input id=f ${BOX} ${attrs}>`);
  before?.(page);
  page.focus('f');
  if (selected)
    page.el('f').select();
  await page.input.typeText({ text });
  const shown = page.shown('f');
  page.close();
  return shown;
}

await test('number fields keep decimals, minus signs and leading points', async () => {
  for (const t of ['5', '19.99', '1.5', '-5', '-3.25', '.5', '1e-5', '1000.10']) {
    const got = await typed('type=number', t);
    expect(got === t, `typed ${t}, the field shows ${JSON.stringify(got)}`);
  }
});

await test('typing over a selected number replaces it, also when the first digit is the same', async () => {
  for (const [old, t] of [['1', '10'], ['10', '-5'], ['10', '1.5'], ['2026', '2027']]) {
    const got = await typed(`type=number value=${old}`, t, { selected: true });
    expect(got === t, `${t} over ${old} gave ${JSON.stringify(got)}`);
  }
  const text = await typed('type=text value=2026', '2027', { selected: true });
  expect(text === '2027', `text field: ${text}`);
});

await test('a field with maxlength takes no more than that, as when a person types', async () => {
  const got = await typed('maxlength=5', 'abcdefgh');
  expect(got === 'abcde', `Firefox edits the field: ${got}`);
  const spliced = await typed('maxlength=5', 'abcdefgh', { before: (p) => { p.execReturns = false; } });
  expect(spliced === 'abcde', `Foxwright sets the value itself: ${spliced}`);
  const emoji = await typed('maxlength=5', 'abcd😀', { before: (p) => { p.execReturns = false; } });
  expect(emoji === 'abcd', `half an emoji: ${JSON.stringify(emoji)}`);
});

await test('text still goes in where Firefox does not edit the field itself', async () => {
  const got = await typed('type=text value=2026', 'hello 1.5', { selected: true, before: (p) => { p.execReturns = false; } });
  expect(got === 'hello 1.5', got);
});

await test('an editor that empties its hidden text area after each input gets the text once', async () => {
  const page = await fakePage(`<textarea id=f ${BOX}></textarea>`);
  let doc = '';
  page.el('f').addEventListener('input', (e) => { doc += e.target.value; e.target.value = ''; });
  page.focus('f');
  await page.input.typeText({ text: 'let x = 1.5;' });
  expect(doc === 'let x = 1.5;', JSON.stringify(doc));
  page.close();
});

await test('form_input says so when the text is longer than the field takes', async () => {
  const page = await fakePage(`<input id=f maxlength=5 ${BOX}>`);
  const r = await page.input.formInput({ ref: 'f', value: 'abcdefgh' });
  expect(page.shown('f') === 'abcde' && /at most 5 characters/.test(r.notes?.join()), JSON.stringify([page.shown('f'), r]));
  page.close();
});

finish();
