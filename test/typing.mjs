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

const sendOnEnter = (page, sent) => page.el('f').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); sent.push(e.target.value); e.target.value = ''; }
});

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

await test('a line break is the Enter key: a chat box sends each line', async () => {
  const page = await fakePage(`<textarea id=f ${BOX}></textarea>`), sent = [];
  sendOnEnter(page, sent);
  page.focus('f');
  await page.input.typeText({ text: 'one\r\ntwo\n\nend' });
  expect(sent.join('|') === 'one|two|' && page.shown('f') === 'end', JSON.stringify([sent, page.shown('f')]));
  page.close();
});

await test('over 300 characters the text goes in as one piece without Enter, and Foxwright says so', async () => {
  const text = `${'y'.repeat(200)}\n${'y'.repeat(200)}`;
  for (const [tag, shown] of [['textarea', text], ['input', text.replace('\n', '')]]) {
    const page = await fakePage(`<${tag} id=f ${BOX}></${tag}>`), sent = [];
    sendOnEnter(page, sent);
    page.focus('f');
    const { notes } = await page.input.typeText({ text });
    expect(!sent.length && page.shown('f') === shown && /Enter was not pressed/.test(notes.join()), JSON.stringify([tag, sent, notes]));
    page.close();
  }
});

await test('a text is counted as it is typed: \\r\\n line breaks cannot push it over 300 and past "Ask before"', async () => {
  // 302 characters as sent, 296 as typed: it goes in key by key, and Enter is pressed for each break.
  const text = 'y'.repeat(290) + '\r\n'.repeat(6);
  const page = await fakePage(`<textarea id=f ${BOX}></textarea>`), sent = [];
  sendOnEnter(page, sent);
  page.focus('f');
  expect(!page.input.typedAsOnePiece(page.el('f'), text), 'the check must not call this one piece: typeText presses Enter');
  let checked = 0;
  const { notes } = await page.input.typeText({ text }, () => { checked++; });
  expect(checked === 1 && sent.length === 6 && !/one piece/.test(notes.join()), JSON.stringify([checked, sent.length, notes]));
  // And the other way round: over 300 as typed is one piece for both, with no Enter.
  const long = 'y'.repeat(299) + '\r\n' + 'y';
  expect(page.input.typedAsOnePiece(page.el('f'), long), '301 characters as typed is one piece');
  sent.length = 0;
  const r = await page.input.typeText({ text: long });
  expect(!sent.length && /Enter was not pressed/.test(r.notes.join()), JSON.stringify([sent.length, r.notes]));
  page.close();
});

await test('form_input writes several lines into a chat box without sending', async () => {
  for (const [label, enters] of [['Message #general', 0], ['Document', 2]]) {
    const page = await fakePage(`<div id=f contenteditable=true tabindex=0 aria-label="${label}" ${BOX}></div>`), el = page.el('f');
    let plain = 0;
    page.d.execCommand = (c, _, a = '') => {
      el.textContent = c === 'delete' ? '' : el.textContent + (c === 'insertText' ? a : '\n');
      return true;
    };
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) plain++; });
    page.focus('f');
    await page.input.formInput({ ref: 'f', value: 'Hi team,\nthe build is red.\nThanks' });
    expect(plain === enters && el.textContent === 'Hi team,\nthe build is red.\nThanks', JSON.stringify([label, plain, el.textContent]));
    page.close();
  }
});

await test('typing the selected character again in a rich-text box does not double it', async () => {
  const page = await fakePage(`<div id=f contenteditable=true tabindex=0 ${BOX}>1</div>`), sel = page.d.getSelection();
  page.d.execCommand = (c, _, a = '') => {
    const r = sel.getRangeAt(0), n = page.d.createTextNode(a);
    r.deleteContents();
    r.insertNode(n);
    sel.collapse(n, n.length);
    page.el('f').dispatchEvent(new page.w.InputEvent('input', { bubbles: true, data: a }));
    return true;
  };
  page.focus('f');
  sel.selectAllChildren(page.el('f'));
  await page.input.typeText({ text: '10' });
  expect(page.el('f').textContent === '10', page.el('f').textContent);
  page.close();
});

await test('a field whose page cancels `beforeinput` and fills it in itself gets the text once', async () => {
  const got = await typed('', '5551234', { before: (p) => {
    p.el('f').addEventListener('beforeinput', (e) => {
      e.preventDefault();
      setTimeout(() => { e.target.value += e.data; }, 0);
    });
  } });
  expect(got === '5551234', got);
});

await test('a read-only field stays as it is', async () => {
  const page = await fakePage(`<input id=f readonly value=10 ${BOX}>`);
  page.focus('f');
  page.el('f').setSelectionRange(1, 1);
  for (const text of ['5', 'Backspace', 'Delete', 'ctrl+a Backspace']) {
    await page.input.pressKeys({ text });
    expect(page.shown('f') === '10', `after ${text}: ${page.shown('f')}`);
  }
  page.close();
});

await test('a long text with line breaks arrives whole in a plain text area', async () => {
  const page = await fakePage(`<textarea id=f ${BOX}></textarea>`);
  page.focus('f');
  const text = Array.from({ length: 60 }, (_, i) => `line ${i}: 1.5`).join('\n');
  await page.input.typeText({ text });
  expect(page.shown('f') === text, page.shown('f').slice(0, 200));
  page.close();
});

// ---------- form_input ----------

await test('form_input: a date, time or number the field cannot read is refused, and the old value stays', async () => {
  for (const [type, old, bad, good] of [['date', '2026-01-02', '3/4/2026', '2026-04-03'], ['time', '10:00', '3pm', '15:00'], ['number', '7', 'a lot', '19.99']]) {
    const page = await fakePage(`<input id=f type=${type} value="${old}" ${BOX}>`);
    const err = await page.input.formInput({ ref: 'f', value: bad }).then(() => '', e => e.message);
    expect(/doesn't take/.test(err) && page.el('f').value === old, `${type}: ${err}; value ${page.el('f').value}`);
    await page.input.formInput({ ref: 'f', value: ` ${good} ` });
    expect(page.el('f').value === good, `${type}: ${page.el('f').value}`);
    page.close();
  }
});

await test('form_input: a disabled control is refused, also in a disabled fieldset', async () => {
  const page = await fakePage(`<select id=s disabled ${BOX}><option>a<option>b</select><fieldset disabled><input id=c type=checkbox ${BOX}></fieldset>`);
  for (const [ref, value] of [['s', 'b'], ['c', true]]) {
    const err = await page.input.formInput({ ref, value }).then(() => '', e => e.message);
    expect(/is disabled/.test(err), `${ref}: ${err || 'was set'}`);
  }
  expect(page.el('s').value === 'a' && !page.el('c').checked, 'changed anyway');
  page.close();
});

await test('form_input: an empty value clears a searchable list instead of choosing its first option', async () => {
  const page = await fakePage(`<input id=f role=combobox value=Austria aria-controls=l ${BOX}><ul id=l><li id=o role=option data-box="0,20,200,20">Afghanistan</li></ul>`);
  let chosen = false;
  page.el('o').addEventListener('click', () => { chosen = true; });
  await page.input.formInput({ ref: 'f', value: '' });
  expect(!chosen && page.shown('f') === '', `chosen: ${chosen}, box: ${page.shown('f')}`);
  page.close();
});

await test('punctuation carries the key codes that "numbers only" filters look for', async () => {
  const page = await fakePage('<input id=a data-box="0,0,80,20"><textarea id=t data-box="0,20,80,20"></textarea>');
  // The widely copied jQuery filter: these control keys, "." and digits without Shift.
  page.el('a').addEventListener('keydown', (e) => {
    const k = e.keyCode;
    if (![46, 8, 9, 27, 13, 110, 190].includes(k) && ((e.shiftKey || k < 48 || k > 57) && (k < 96 || k > 105)))
      e.preventDefault();
  });
  page.focus('a');
  await page.input.typeText({ text: '$19.99!' });
  expect(page.shown('a') === '19.99', page.shown('a'));
  const seen = {};
  page.el('t').addEventListener('keydown', (e) => { seen[e.key] = `${e.code} ${e.keyCode}${e.shiftKey ? ' shift' : ''}`; });
  page.focus('t');
  await page.input.typeText({ text: `/?-=;'\\+(5` });
  expect(JSON.stringify(seen) === JSON.stringify({ 5: 'Digit5 53', '/': 'Slash 191', '?': 'Slash 191 shift', '-': 'Minus 173', '=': 'Equal 61', ';': 'Semicolon 59', "'": 'Quote 222', '\\': 'Backslash 220', '+': 'Equal 61 shift', '(': 'Digit9 57 shift' }), JSON.stringify(seen));
  expect(page.shown('t') === `/?-=;'\\+(5`, page.shown('t'));
});

await test('a field with a type that browsers do not know takes text', async () => {
  const page = await fakePage('<input id=p type=phone data-box="0,0,80,20">');
  page.focus('p');
  const { result } = await page.send('type', { text: '555' });
  expect(page.shown('p') === '555' && !result.notes.length, JSON.stringify(result));
});

await test('typing goes on in the iframe that has focus, also inside a web component', async () => {
  const page = await fakePage('<div id=host></div>');
  page.el('host').attachShadow({ mode: 'open' }).innerHTML = '<iframe tabindex=0></iframe>';
  page.w.browser.runtime.getFrameId = e => (e.tagName === 'IFRAME' ? 7 : -1);
  page.el('host').shadowRoot.querySelector('iframe').focus();
  for (const cmd of ['type', 'key'])
    expect((await page.send(cmd, { text: 'x' })).result.forward?.frameId === 7, cmd);
});

// ---------- keys ----------

/** Press `text` in a field that holds "abc def", caret at `at`; the field's text and the keydown events. */
async function press(text, at = 7) {
  const page = await fakePage('<input id=a value="abc def" data-box="0,0,80,20">'), keys = [];
  page.w.Element.prototype.scrollBy = () => {};
  page.focus('a');
  page.el('a').setSelectionRange(at, at);
  page.el('a').addEventListener('keydown', e => keys.push(e.key));
  const r = await page.send('key', { text });
  return { v: page.shown('a'), keys: keys.join(' '), error: r.error || '', el: page.el('a') };
}

await test('a key name that does not exist is refused by name, before anything is pressed', async () => {
  for (const [text, name] of [['Tab,', 'Tab,'], ['ctrl-a', 'ctrl-a'], ['x Hello', 'Hello'], ['F99', 'F99'], ['constructor', 'constructor']]) {
    const r = await press(text);
    expect(r.error.includes(`Unknown key "${name}"`) && !r.keys && r.v === 'abc def', `${text}: ${JSON.stringify(r)}`);
  }
  expect(/No key was given/.test((await press('')).error), 'no keys at all');
});

await test('usual ways to write keys all work', async () => {
  for (const [text, keys] of [['PgDn', 'PageDown'], ['pgup', 'PageUp'], ['PAGEDOWN', 'PageDown'], ['Esc', 'Escape'], ['ctrl + shift + k', 'Control Shift K'], ['cmd+ k', 'Meta k'], ['F13 f5', 'F13 F5'], ['MediaPlayPause', 'MediaPlayPause'], ['ctrl++', 'Control +'], ['NumpadEnter', 'Enter'], ['windows', 'Meta'], ['x y', 'x y']]) {
    const r = await press(text);
    expect(!r.error && r.keys === keys, `${text}: ${JSON.stringify([r.keys, r.error])}`);
  }
  expect((await press('+')).v === 'abc def+' && (await press(' ')).v === 'abc def ', 'plus or space');
});

await test('ctrl+a and cmd+a both select all, on every system', async () => {
  for (const text of ['ctrl+a Backspace', 'cmd+a Backspace', 'ctrl + a Backspace'])
    expect((await press(text)).v === '', `${text}: ${(await press(text)).v}`);
});

await test('ctrl or alt with Backspace or Delete takes a word', async () => {
  for (const [text, at, v] of [['ctrl+Backspace', 7, 'abc '], ['alt+Backspace', 7, 'abc '], ['cmd+Backspace', 6, 'f'], ['ctrl+Delete', 0, 'def'], ['alt+Delete', 0, ' def'], ['ctrl+Backspace', 0, 'abc def']]) {
    const r = await press(text, at);
    expect(r.v === v, `${text} at ${at}: ${JSON.stringify(r.v)}`);
  }
});

await test('"shift + Enter" in a chat box asks: trusted input presses a plain Enter for it', async () => {
  const page = await fakePage('<textarea id=t placeholder="Message #general" data-box="0,0,80,20"></textarea><textarea id=n data-box="0,20,80,20"></textarea>');
  const asks = async (id, text) => {
    page.focus(id);
    return !!(await page.send('focusInfo', { guard: { action: 'key', text } })).result.conseq;
  };
  expect(await asks('t', 'shift + Enter') && !await asks('t', 'shift+Enter'), 'chat box');
  expect(await asks('n', 'ctrl + Enter') && !await asks('n', 'Enter'), 'notes');
});

await test('arrow keys, Home and End move by line in a text area, and over a whole emoji', async () => {
  const page = await fakePage('<textarea id=t data-box="0,0,80,20"></textarea>'), t = page.el('t');
  page.focus('t');
  const go = async (text, at, keys, to = at) => {
    t.value = text;
    t.setSelectionRange(at, to);
    await page.send('key', { text: keys });
    return t.selectionStart === t.selectionEnd ? t.selectionStart : `${t.selectionStart}-${t.selectionEnd}`;
  };
  const three = 'one\ntwo\nthree', bad = [];
  for (const [text, at, keys, want, to] of [
    [three, 5, 'End', 7], [three, 5, 'Home', 4], [three, 5, 'Down', 9], [three, 5, 'Up', 1], [three, 13, 'Up', 7], [three, 1, 'Up', 0], [three, 9, 'Down', 13],
    [three, 3, 'Right', 4], [three, 4, 'Left', 3], ['\na', 0, 'Home', 0], ['hi\u{1F44D}', 4, 'Left', 2], ['\u{1F44D}x', 0, 'Right', 2], ['e\u0301x', 0, 'Right', 2],
    [three, 1, 'Right', 3, 3], [three, 1, 'Left', 1, 3], [three, 5, 'shift+Down', '5-9'], [three, 5, 'shift+Right shift+Right shift+Left', '5-6'], [three, 5, 'shift+Left shift+Left', '3-5'],
  ]) {
    const got = await go(text, at, keys, to);
    if (got !== want)
      bad.push(`${JSON.stringify(text)} at ${at}, ${keys}: ${got}, expected ${want}`);
  }
  expect(!bad.length, bad.join('\n'));
});

await test('Up and Down change a number field by its step', async () => {
  const page = await fakePage('<input id=n type=number value=2 data-box="0,0,80,20"><input id=r type=number value=2 readonly data-box="0,20,80,20">'), log = [];
  page.w.HTMLInputElement.prototype.stepUp = function () { this.value = String(+this.value + 1); };
  page.w.HTMLInputElement.prototype.stepDown = function () { this.value = String(+this.value - 1); };
  page.on('n', 'input change', log);
  page.focus('n');
  await page.send('key', { text: 'Up Up Down' });
  expect(page.shown('n') === '3' && log.length === 6, `${page.shown('n')}; ${log}`);
  page.focus('r');
  await page.send('key', { text: 'Up' });
  expect(page.shown('r') === '2', 'changed a read-only field');
});

finish();
