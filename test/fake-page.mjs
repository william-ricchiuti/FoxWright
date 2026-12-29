// A page in jsdom with the real page script (src/content/index.ts and what it uses, bundled unmodified,
// except for the outline and the overlay), for suites that need no browser. jsdom gives real events, forms and
// selectors. What it lacks is added here, small and explicit:
//
//   - layout: an element's box is its data-box="x,y,width,height" attribute;
//   - document.execCommand('insertText' | 'delete') on text fields, with the rules of Firefox's own
//     text control: `beforeinput` comes first and the page may cancel it, maxlength cuts the text
//     short, a read-only field takes nothing, and a number field keeps what was typed
//     ("19.") while its .value shows only what parses ("19", or "" for "-" and ".").
//
// So it proves what Foxwright's code does with a page like that. Whether Firefox is like that is
// what the e2e suites are for (e2e-zoom-number.mjs for the number fields).
//
//   const page = await fakePage('<input id=n type=number data-box="0,0,100,20">');
//   page.focus('n');
//   await page.input.typeText({ text: '19.99' });
//   page.shown('n');                        // the text in the field, as a person sees it
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { JSDOM, VirtualConsole } from 'jsdom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const content = path.join(root, 'src/content');
let bundle;

async function bundled() {
  bundle ||= esbuild.build({
    stdin: {
      contents: `import './index'; export * as input from './input'; export * as consequence from './consequence';`,
      resolveDir: content, loader: 'ts',
    },
    bundle: true, write: false, format: 'iife', globalName: '__foxwrightTest', logLevel: 'error',
    alias: { '@isomorphic': path.join(root, 'vendor/playwright/isomorphic') },
    plugins: [{
      // Refs are element ids here, and there is no Foxwright overlay.
      name: 'stubs',
      setup(b) {
        b.onResolve({ filter: /^\.\/(snapshot|overlay)$/ }, a => ({ path: a.path, namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
          contents: `export const resolveRef = (ref) => { const e = document.getElementById(ref); if (!e) throw new Error('no ' + ref); return e; };
            export const lookupRef = (ref) => document.getElementById(ref), refFor = (e) => e.id, getRefPrefix = () => '', setRefPrefix = () => {}, outlineJson = () => [], takeSnapshot = () => ({}), findElements = () => ({});
            export const isFoxwrightUi = () => false, showActivity = () => {}, hideActivity = () => {}, dodgePill = () => {};`,
        }));
      },
    }],
  }).then(r => r.outputFiles[0].text);
  return bundle;
}

export async function fakePage(html, { url = 'https://shop.test/page' } = {}) {
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`, { url, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
  const w = dom.window;
  const d = w.document;

  // ----- layout -----
  const boxOf = (e) => (e.getAttribute('data-box') || '0,0,0,0').split(',').map(Number);
  w.Element.prototype.getBoundingClientRect = function () {
    const [x, y, width, height] = boxOf(this);
    return { x, y, left: x, top: y, width, height, right: x + width, bottom: y + height };
  };
  w.Element.prototype.getClientRects = function () { return [this.getBoundingClientRect()]; };
  w.Element.prototype.scrollIntoView = () => {};
  d.elementsFromPoint = (x, y) => [...d.querySelectorAll('[data-box]')].filter((e) => {
    const [l, t, width, height] = boxOf(e);
    return x >= l && y >= t && x < l + width && y < t + height;
  }).reverse(); // later in the document lies on top
  const scrolled = [];
  w.scrollBy = (...a) => { scrolled.push(a); };
  Object.defineProperty(w.HTMLElement.prototype, 'isContentEditable', { get() { return !!this.closest('[contenteditable=""], [contenteditable="true"]'); } });
  Object.defineProperty(w.HTMLElement.prototype, 'innerText', { get() { return this.textContent; }, set(v) { this.textContent = v; } });
  w.PointerEvent ||= class PointerEvent extends w.MouseEvent {};
  w.ClipboardEvent ||= class extends w.Event { constructor(t, o) { super(t, o); this.clipboardData = o.clipboardData; } };
  w.DragEvent = class extends w.MouseEvent { constructor(t, o) { super(t, o); this.dataTransfer = o.dataTransfer; } };
  w.DataTransfer = class { constructor() { this.data = {}; } setData(k, v) { this.data[k] = v; } getData(k) { return this.data[k] || ''; } };
  let onMessage;
  w.browser = { runtime: { getFrameId: () => -1, onMessage: { addListener: (f) => { onMessage = f; } } } };

  // ----- Firefox's number field: .value is not the text in it -----
  const typed = new w.WeakMap(); // number input -> { text, sel: [start, end] }
  const parses = s => /^-?(\d+(\.\d+)?|\.\d+)([eE][+-]?\d+)?$/.test(s);
  const proto = w.HTMLInputElement.prototype;
  const own = Object.getOwnPropertyDescriptor(proto, 'value');
  const number = (e) => {
    if (!typed.has(e)) {
      const v = own.get.call(e);
      typed.set(e, { text: v, sel: [v.length, v.length] });
    }
    return typed.get(e);
  };
  Object.defineProperty(proto, 'value', {
    ...own,
    get() {
      if (this.type !== 'number')
        return own.get.call(this);
      const { text } = number(this);
      return parses(text) ? text : /^-?\d+\.$/.test(text) ? text.slice(0, -1) : '';
    },
    set(v) {
      if (this.type !== 'number')
        return own.set.call(this, v);
      const text = parses(String(v)) ? String(v) : '';
      typed.set(this, { text, sel: [text.length, text.length] });
    },
  });
  const select = proto.select;
  proto.select = function () {
    if (this.type !== 'number')
      return select.call(this);
    number(this).sel = [0, number(this).text.length];
  };
  const page = { w, d, scrolled, execReturns: undefined, inputEvents: true };
  d.execCommand = (cmd, _ui, arg = '') => {
    if (page.execReturns === false)
      return false;
    const e = page.input.deepActiveElement();
    if (!e || !/^(INPUT|TEXTAREA)$/.test(e.tagName) || !['insertText', 'delete'].includes(cmd) || e.readOnly)
      return false;
    if (!e.dispatchEvent(new w.InputEvent('beforeinput', { bubbles: true, composed: true, cancelable: true, inputType: cmd, data: arg })))
      return true; // the page took over (TextEditor.cpp dispatches it before it edits)
    const num = e.type === 'number' ? number(e) : null;
    const text = num ? num.text : e.value;
    let [s, end] = num ? num.sel : [e.selectionStart, e.selectionEnd];
    if (cmd === 'delete') {
      if (s === end)
        s = Math.max(0, s - 1);
      if (s === end)
        return true;
      arg = '';
    } else if (!num && e.maxLength >= 0) {
      const room = Math.max(0, e.maxLength - (text.length - (end - s)));
      if (!room && arg)
        return true; // the control is full: nothing changes and no `input` fires
      arg = arg.slice(0, room);
    }
    const next = text.slice(0, s) + arg + text.slice(end), at = s + arg.length;
    if (num) {
      num.text = next;
      num.sel = [at, at];
    } else {
      e.value = next;
      e.setSelectionRange(at, at);
    }
    e.dispatchEvent(new w.InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: arg }));
    return true;
  };

  w.eval(`${await bundled()};window.__t = __foxwrightTest`);
  page.input = w.__t.input;
  page.consequence = w.__t.consequence;
  page.el = id => d.getElementById(id);
  page.focus = (id) => { page.el(id).focus(); };
  page.shown = id => (page.el(id).type === 'number' ? number(page.el(id)).text : page.el(id).value);
  page.on = (id, types, log) => {
    for (const t of types.split(' '))
      page.el(id).addEventListener(t, e => log.push(`${id} ${e.type}`));
  };
  page.stop = () => page.input.setCancelled(true);
  /** Send the page script a command, as the background does. */
  page.send = (cmd, args = {}, more = {}) => onMessage({ foxwright: true, cmd, args, ...more });
  page.close = () => w.close();
  return page;
}
