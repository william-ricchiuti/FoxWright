// Synthetic input for Foxwright.
//
// Firefox extensions cannot create trusted (isTrusted=true) mouse/keyboard events.
// This module dispatches the same event sequences a real browser would and then
// performs the browser's *default actions* itself (focus changes, text insertion,
// form submission, Tab navigation, scrolling...), because untrusted events never
// trigger those on their own. When Firefox runs with --remote-debugging-port,
// the MCP server uses WebDriver BiDi for real (trusted) input instead.

import { resolveRef, getRefPrefix } from './snapshot';
import { isFoxwrightUi } from './overlay';
import { isSecretInput, ownText } from './secrets';
import { looksLikeComposer, keyCombos } from './consequence';
import { uiBaseline, uiSettle, uiNotes, rememberBaseline, lastUiAction, waitForEditableFocus } from './wait';

declare const browser: any;

export type Mods = { ctrl: boolean; shift: boolean; alt: boolean; meta: boolean };
const NO_MODS: Mods = { ctrl: false, shift: false, alt: false, meta: false };

export function parseModifiers(s?: string): Mods {
  const m = { ...NO_MODS };
  if (!s)
    return m;
  for (const part of s.toLowerCase().split('+').map(p => p.trim())) {
    if (part === 'ctrl' || part === 'control') m.ctrl = true;
    else if (part === 'shift') m.shift = true;
    else if (part === 'alt' || part === 'option' || part === 'opt') m.alt = true;
    else if (part === 'cmd' || part === 'meta' || part === 'command' || part === 'win' || part === 'windows' || part === 'super') m.meta = true;
  }
  return m;
}

const isMac = navigator.platform.toLowerCase().includes('mac');

// ---------- helpers ----------

export type Forward = { forward: { frameId: number; x?: number; y?: number; args?: any } };

function frameIdOf(el: Element): number {
  try {
    return browser.runtime.getFrameId(el);
  } catch {
    return -1;
  }
}

/** Topmost page element at a viewport point, piercing open shadow roots and skipping Foxwright's own UI. */
export function elementAt(x: number, y: number): Element | null {
  const all = document.elementsFromPoint(x, y).filter(e => !isFoxwrightUi(e));
  let el: Element | null = all[0] || null;
  while (el && shadowOf(el)) {
    const inner = shadowOf(el)!.elementFromPoint(x, y);
    if (!inner || inner === el)
      break;
    el = inner;
  }
  return el;
}

/** If the point lands on an iframe, return a forward instruction with frame-local coordinates. */
function iframeForward(el: Element | null, x: number, y: number): Forward | null {
  if (!el || (el.tagName !== 'IFRAME' && el.tagName !== 'FRAME'))
    return null;
  const frameId = frameIdOf(el);
  if (frameId < 0)
    return null;
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  const ox = r.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft);
  const oy = r.top + parseFloat(cs.borderTopWidth) + parseFloat(cs.paddingTop);
  return { forward: { frameId, x: x - ox, y: y - oy } };
}

export function deepActiveElement(): Element | null {
  let a: Element | null = document.activeElement;
  while (a && shadowOf(a)?.activeElement)
    a = shadowOf(a)!.activeElement;
  return a;
}

/** Open or closed shadow root (Firefox exposes closed ones to content scripts). */
export function shadowOf(el: Element): ShadowRoot | null {
  return (el as any).openOrClosedShadowRoot ?? el.shadowRoot;
}

/** The background's click probe uses this too (__foxwrightDescribe): it compares where a click landed with what was aimed at. */
export function describe(el: Element | null): string {
  if (!el)
    return 'nothing';
  const tag = el.tagName.toLowerCase();
  const id = el.id ? `#${el.id}` : '';
  const role = el.getAttribute('role');
  // (Inside a rich editor that the page masks, every part is secret.)
  const isPassword = isSecretInput(el) || isSecretInput(el.closest('[contenteditable]'));
  // textContent (not innerText): innerText forces layout of the whole subtree, and the focused element is often <body>.
  const text = isPassword || tag === 'body' || tag === 'html' ? '' : ownText(el).slice(0, 200);
  const value = isPassword ? '' : (el as HTMLInputElement).value;
  const label = (el.getAttribute('aria-label') || text.trim() || value || el.getAttribute('title') || el.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  return `<${tag}${id}${role ? ` role=${role}` : ''}>${label ? ` "${label}"` : ''}`;
}

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'email', 'url', 'tel', 'password', 'number']);

function isTextField(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (!el)
    return false;
  if (el instanceof HTMLTextAreaElement)
    return true;
  return el instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(el.type); // (a type the browser doesn't know, like "phone", reads as "text")
}

function isContentEditable(el: Element | null): el is HTMLElement & { isContentEditable: true } {
  return !!el && (el as HTMLElement).isContentEditable;
}

function isEditable(el: Element | null) {
  return isTextField(el) || isContentEditable(el);
}

const FOCUSABLE = 'a[href], area[href], button, input, select, textarea, iframe, summary, [tabindex], [contenteditable]:not([contenteditable="false"]), audio[controls], video[controls]';

function focusableAncestor(el: Element | null): HTMLElement | null {
  let e: Element | null = el;
  while (e) {
    if (e.matches?.(FOCUSABLE) && !(e as any).disabled)
      return e as HTMLElement;
    e = e.parentElement || ((e.getRootNode() as ShadowRoot).host ?? null);
  }
  return null;
}

let lastHover: Element | null = null;

// Pointer-capture emulation (see page-hooks.ts): while a synthetic gesture runs, pointer
// events go to the element that "captured" the pointer, like the browser would do.
let captureTarget: Element | null = null;
document.addEventListener('foxwright:pointer-capture', (e) => {
  captureTarget = (e.composedPath()[0] as Element) || null;
  captureTarget?.dispatchEvent(new PointerEvent('gotpointercapture', { bubbles: true, composed: true, pointerId: 0, pointerType: 'mouse', isPrimary: true } as any));
}, true);
document.addEventListener('foxwright:pointer-release', () => {
  captureTarget = null;
}, true);

function gesture(on: boolean) {
  document.dispatchEvent(new CustomEvent('foxwright:synthetic-pointer', { detail: on ? 'on' : 'off' }));
  if (!on && captureTarget) {
    captureTarget.dispatchEvent(new PointerEvent('lostpointercapture', { bubbles: true, composed: true, pointerId: 0, pointerType: 'mouse', isPrimary: true } as any));
    captureTarget = null;
  }
}

/** Where a pointer event at this point goes: the capturing element if any, else `el`. */
function pointerTarget(el: Element): Element {
  return captureTarget && captureTarget.isConnected ? captureTarget : el;
}
let pointerDownAt: { x: number; y: number } | null = null;

function mouseInit(x: number, y: number, mods: Mods, button: number, buttons: number, detail: number): MouseEventInit & PointerEventInit {
  const sx = x + ((window as any).mozInnerScreenX ?? window.screenX);
  const sy = y + ((window as any).mozInnerScreenY ?? window.screenY);
  return {
    bubbles: true, cancelable: true, composed: true, view: window,
    clientX: x, clientY: y, screenX: sx, screenY: sy,
    ctrlKey: mods.ctrl, shiftKey: mods.shift, altKey: mods.alt, metaKey: mods.meta,
    button, buttons, detail,
    pointerId: 0, pointerType: 'mouse', isPrimary: true, width: 1, height: 1, pressure: buttons ? 0.5 : 0,
  };
}

function fire(target: EventTarget, ev: Event): boolean {
  return target.dispatchEvent(ev);
}

/** `el` and what it sits in, up to the document (through shadow roots). */
function chain(el: Element | null): Element[] {
  const out: Element[] = [];
  for (let e = el; e; e = e.parentElement || ((e.getRootNode() as ShadowRoot).host ?? null))
    out.push(e);
  return out;
}

function hoverTo(target: Element, x: number, y: number, mods: Mods, buttons = 0) {
  if (lastHover !== target) {
    const from = lastHover && lastHover.isConnected ? lastHover : null;
    const was = chain(from), now = chain(target);
    const init = (relatedTarget: Element | null, more = {}) => ({ ...mouseInit(x, y, mods, 0, buttons, 0), relatedTarget, ...more }) as any;
    if (from) {
      fire(from, new PointerEvent('pointerout', init(target)));
      fire(from, new MouseEvent('mouseout', init(target)));
      // Leave and enter don't bubble: every element the pointer left or entered gets its own (a
      // menu that opens on its <li>'s mouseenter), and one that holds both places gets none.
      for (const e of was.filter(e => !now.includes(e))) {
        fire(e, new PointerEvent('pointerleave', init(target, { bubbles: false, composed: false })));
        fire(e, new MouseEvent('mouseleave', init(target, { bubbles: false, composed: false })));
      }
    }
    fire(target, new PointerEvent('pointerover', init(from)));
    fire(target, new MouseEvent('mouseover', init(from)));
    for (const e of now.filter(e => !was.includes(e)).reverse()) {
      fire(e, new PointerEvent('pointerenter', init(from, { bubbles: false, composed: false })));
      fire(e, new MouseEvent('mouseenter', init(from, { bubbles: false, composed: false })));
    }
    lastHover = target;
  }
  fire(target, new PointerEvent('pointermove', mouseInit(x, y, mods, 0, buttons, 0) as any));
  fire(target, new MouseEvent('mousemove', mouseInit(x, y, mods, 0, buttons, 0)));
}

// ---------- element point resolution ----------

function isInViewport(r: DOMRect) {
  return r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
}

/** Is this point of `el` cut off by a box around it that scrolls or clips (a long menu, a table)? */
function clippedAt(el: Element, x: number, y: number) {
  return chain(el).slice(1).some((e) => {
    const cs = getComputedStyle(e), r = e.getBoundingClientRect();
    return e !== document.body && e !== document.documentElement
      && (/(auto|scroll|hidden|clip)/.test(cs.overflowX) && (x < r.left || x > r.right) || /(auto|scroll|hidden|clip)/.test(cs.overflowY) && (y < r.top || y > r.bottom));
  });
}

/** Scroll a ref'd element into view and pick a point on it that actually hits it. */
export function pointForRef(ref: string, scrolled = false): { el: Element; x: number; y: number; covered: Element | null } {
  const el = resolveRef(ref);
  let r = el.getBoundingClientRect();
  if (!isInViewport(r) || r.top < 0 || r.bottom > innerHeight)
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' as ScrollBehavior });
  const rects = Array.from(el.getClientRects()).filter(rc => rc.width > 0 && rc.height > 0);
  r = rects.find(isInViewport) || el.getBoundingClientRect();
  const candidates = [
    [r.left + r.width / 2, r.top + r.height / 2],
    [r.left + Math.min(8, r.width / 4), r.top + r.height / 2],
    [r.right - Math.min(8, r.width / 4), r.top + r.height / 2],
    [r.left + r.width / 2, r.top + Math.min(6, r.height / 4)],
    [r.left + r.width / 2, r.bottom - Math.min(6, r.height / 4)],
  ];
  let covered: Element | null = null;
  for (const [x, y] of candidates) {
    const hit = elementAt(x, y);
    if (hit && (hit === el || el.contains(hit) || (hit as any).getRootNode?.().host && el.contains((hit.getRootNode() as ShadowRoot).host)))
      return { el, x, y, covered: null };
    if (!covered)
      covered = hit;
  }
  // In the window, but out of sight in its own list: what lies at that spot is something else.
  if (!scrolled && clippedAt(el, candidates[0][0], candidates[0][1])) {
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' as ScrollBehavior });
    return pointForRef(ref, true);
  }
  return { el, x: candidates[0][0], y: candidates[0][1], covered };
}

// ---------- clicking ----------

/** Double-click selects a word, triple-click a paragraph/field: the browser does this natively, synthetic clicks don't. */
function selectAtPoint(target: Element, x: number, y: number, unit: 'word' | 'block') {
  const cp = (document as any).caretPositionFromPoint?.(x, y);
  if (isTextField(target)) {
    const v = target.value;
    if (unit === 'block') {
      target.select();
      return;
    }
    let pos = cp && cp.offsetNode === target ? cp.offset : v.length;
    const w = /[\p{L}\p{N}_]/u;
    let a = pos, b = pos;
    while (a > 0 && w.test(v[a - 1])) a--;
    while (b < v.length && w.test(v[b])) b++;
    try { target.setSelectionRange(a, b); } catch { /* ignore */ }
    return;
  }
  if (!cp || !cp.offsetNode)
    return;
  const sel = document.getSelection();
  if (!sel)
    return;
  const range = document.createRange();
  if (unit === 'block') {
    const start = cp.offsetNode.nodeType === Node.ELEMENT_NODE ? cp.offsetNode as Element : cp.offsetNode.parentElement;
    const block = start?.closest('p, li, h1, h2, h3, h4, h5, h6, td, th, blockquote, pre, div') || start;
    if (!block)
      return;
    range.selectNodeContents(block);
    sel.removeAllRanges();
    sel.addRange(range);
    return;
  }
  range.setStart(cp.offsetNode, cp.offset);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
  const s2 = sel as any;
  if (typeof s2.modify === 'function') {
    s2.modify('move', 'backward', 'word');
    s2.modify('extend', 'forward', 'word');
    // Firefox may include the following space in the word; trim it like a double-click does.
    const t = sel.toString();
    if (/\s$/.test(t) && sel.focusNode && sel.focusOffset > 0)
      sel.extend(sel.focusNode, sel.focusOffset - (t.length - t.trimEnd().length));
  }
}

/** Put the caret where a real click at (x, y) would, inside a contenteditable. */
function placeCaretAt(editable: HTMLElement, x: number, y: number) {
  const sel = document.getSelection();
  if (!sel)
    return;
  const pos = (document as any).caretPositionFromPoint?.(x, y);
  const range = document.createRange();
  if (pos && pos.offsetNode && editable.contains(pos.offsetNode)) {
    range.setStart(pos.offsetNode, pos.offset);
  } else {
    range.selectNodeContents(editable);
    range.collapse(false);
  }
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

type ClickOpts = { button?: 'left' | 'right' | 'middle'; clickCount?: number; mods?: Mods };

function openInNewTabIntent(el: Element, mods: Mods, button: number): string | null {
  const a = el.closest?.('a[href], area[href]') as HTMLAnchorElement | null;
  if (!a)
    return null;
  const href = a.href;
  if (!href || href.startsWith('javascript:'))
    return null;
  const newTab = button === 1 || (a.target && a.target !== '_self' && a.target !== '_parent' && a.target !== '_top') || (isMac ? mods.meta : mods.ctrl);
  return newTab ? href : null;
}

/** Is `el` a disabled form control, or inside one? Firefox swallows a person's click there, but lets
 *  synthetic events through to the page's handlers. */
export const isOff = (el: Element) => !!el.closest('button, input, select, textarea')?.matches(':disabled');

/** Dispatch a full click sequence on `target` at (x, y). It runs in one go, except that the page gets
 *  to react between the clicks of a double or triple click. */
export async function clickTarget(target: Element, x: number, y: number, opts: ClickOpts = {}) {
  const mods = opts.mods || NO_MODS;
  const button = opts.button === 'right' ? 2 : opts.button === 'middle' ? 1 : 0;
  const buttonsMask = button === 2 ? 2 : button === 1 ? 4 : 1;
  const count = Math.max(1, Math.min(3, opts.clickCount || 1));
  const notes: string[] = [];
  let openUrl: string | null = null;
  let prevented = false;
  let submitEvent: Event | null = null;

  hoverTo(target, x, y, mods);
  gesture(true);
  try {
  for (let i = 1; i <= count; i++) {
    if (i > 1) {
      const was = describe(target);
      await tick();
      // The page may have drawn the element anew. The next click goes to the same control or to
      // nothing: what took its place may do something else.
      if (!target.isConnected) {
        notes.push(`${was} was gone after click ${i - 1}, so it was not clicked again.`);
        break;
      }
    }
    if (isOff(target)) {
      notes.push(i > 1 ? `${describe(target)} became disabled after click ${i - 1}, so it was not clicked again.` : `${describe(target)} is disabled, so nothing was pressed.`);
      break;
    }
    const downOk = fire(target, new PointerEvent('pointerdown', mouseInit(x, y, mods, button, buttonsMask, i) as any));
    let mdOk = true;
    if (downOk)
      mdOk = fire(target, new MouseEvent('mousedown', mouseInit(x, y, mods, button, buttonsMask, i)));
    if (mdOk && i === 1) {
      // Real browsers move focus on mousedown; synthetic events don't.
      const f = focusableAncestor(target);
      const active = deepActiveElement();
      // In a frame whose document isn't focused yet (an about:blank editor whose <body> is already
      // its activeElement), focus the frame's window too, so the parent's focus moves into it.
      if (f && (f !== active || !document.hasFocus())) {
        if (window !== window.top && !document.hasFocus()) {
          try {
            window.focus();
          } catch { /* ignore */ }
        }
        f.focus();
      }
      else if (!f && active && active !== document.body)
        (active as HTMLElement).blur?.();
      if (f && isTextField(f) && i === 1) {
        // put caret at end, like clicking into a field usually does
        try {
          const len = (f as HTMLInputElement).value.length;
          (f as HTMLInputElement).setSelectionRange(len, len);
        } catch { /* some input types don't support selection */ }
      } else if (f && f.isContentEditable) {
        placeCaretAt(f, x, y);
      }
    }
    if (mdOk && button === 0 && i >= 2)
      selectAtPoint(target, x, y, i === 2 ? 'word' : 'block'); // default action of double/triple click
    if (isOff(target)) {
      notes.push(`${describe(target)} became disabled as it was pressed, so it was not clicked.`);
      break;
    }
    fire(pointerTarget(target), new PointerEvent('pointerup', mouseInit(x, y, mods, button, 0, i) as any));
    fire(pointerTarget(target), new MouseEvent('mouseup', mouseInit(x, y, mods, button, 0, i)));

    if (button === 0) {
      const intent = openInNewTabIntent(target, mods, button);
      let guard: ((e: Event) => void) | null = null;
      if (intent) {
        // Popups from untrusted clicks are blocked; open the tab ourselves instead
        // unless the page handles the click itself.
        guard = (e: Event) => {
          if (!e.defaultPrevented) {
            e.preventDefault();
            openUrl = intent;
          }
        };
        window.addEventListener('click', guard, { once: true });
      }
      // A click's default action may submit a form; watch for it to know whether a page load follows.
      const onSubmit = (e: Event) => { submitEvent = e; };
      window.addEventListener('submit', onSubmit, true);
      const clickOk = fire(target, new MouseEvent('click', mouseInit(x, y, mods, 0, 0, i)));
      window.removeEventListener('submit', onSubmit, true);
      if (guard)
        window.removeEventListener('click', guard);
      if (!clickOk && !openUrl)
        prevented = true;
      if (i === 2 && !isOff(target))
        fire(target, new MouseEvent('dblclick', mouseInit(x, y, mods, 0, 0, 2)));
    } else if (button === 1) {
      fire(target, new MouseEvent('auxclick', mouseInit(x, y, mods, 1, 0, i)));
      openUrl = openInNewTabIntent(target, mods, 1);
    } else if (button === 2) {
      fire(target, new MouseEvent('auxclick', mouseInit(x, y, mods, 2, 0, i)));
      const ok = fire(target, new MouseEvent('contextmenu', mouseInit(x, y, mods, 2, 0, i)));
      if (ok)
        notes.push('A synthetic right-click cannot open Firefox\'s native context menu; only the page\'s own custom menus respond.');
    }
  }
  } finally {
    gesture(false);
  }

  if (button === 0 && target instanceof HTMLInputElement && target.type === 'range' && !target.disabled) {
    // A real click on a slider track jumps the thumb to that position.
    const r = target.getBoundingClientRect();
    const min = parseFloat(target.min || '0'), max = parseFloat(target.max || '100');
    const step = parseFloat(target.step) || 1;
    const frac = Math.max(0, Math.min(1, (x - r.left) / Math.max(1, r.width)));
    const v = Math.round((min + frac * (max - min)) / step) * step;
    if (String(v) !== target.value)
      setValueDirect(target, String(v));
  }

  if (target instanceof HTMLSelectElement || target.closest('select')) {
    const sel = (target instanceof HTMLSelectElement ? target : target.closest('select')) as HTMLSelectElement;
    const opts = Array.from(sel.options).slice(0, 30).map(o => `"${o.text.trim()}"${o.selected ? ' (selected)' : ''}`).join(', ');
    notes.push(`This is a native <select>; its dropdown cannot be opened by synthetic clicks. Use form_input with this element's ref to choose one of: ${opts}`);
  }
  if (target instanceof HTMLInputElement && target.type === 'file')
    notes.push('This is a file input; use file_upload to attach files.');

  // Only actions on links, buttons and form controls normally start a navigation; the
  // background uses this to skip waiting for one after other clicks.
  // 'likely': this click's default action loads a page (a real link, or a form submission the page
  // didn't cancel). true: a page script might still navigate. false: nothing will.
  const link = target.closest('a[href], area[href]') as HTMLAnchorElement | null;
  const isSamePageLink = !!link && (() => {
    try {
      const u = new URL(link.href, location.href);
      return u.origin === location.origin && u.pathname === location.pathname && u.search === location.search && !!u.hash;
    } catch {
      return false;
    }
  })();
  const submitted = !!submitEvent && !(submitEvent as Event).defaultPrevented;
  const mayNavigate: boolean | 'likely' = (!prevented && link && !isSamePageLink && !openUrl) || submitted ? 'likely'
    : !!target.closest('a[href], area[href], button, input, [role="button"], [role="link"], [role="menuitem"], [role="option"], [role="tab"], form, [onclick]');
  return { target: describe(target), prevented, openUrl, notes, mayNavigate };
}

export async function click(args: { x?: number; y?: number; ref?: string; button?: 'left' | 'right' | 'middle'; clickCount?: number; modifiers?: string }): Promise<any> {
  const mods = parseModifiers(args.modifiers);
  let target: Element | null;
  let x: number, y: number;
  const notes: string[] = [];
  if (args.ref) {
    const p = pointForRef(args.ref);
    ({ x, y } = p);
    target = p.el;
    if (p.covered)
      notes.push(`Note: ${args.ref} appears covered by ${describe(p.covered)} at that spot; the click was dispatched to ${args.ref} directly.`);
  } else {
    x = args.x!;
    y = args.y!;
    target = elementAt(x, y);
    const fwd = iframeForward(target, x, y);
    if (fwd)
      return fwd;
  }
  if (!target)
    throw new Error(`There is no element at (${Math.round(x)}, ${Math.round(y)}).`);
  if (isOff(target))
    throw new Error(`${describe(target)} is disabled, so clicking it does nothing. Something else on the page may have to be filled in or finish first.`);
  const base = uiBaseline(target);
  const res = await clickTarget(target, x, y, { button: args.button, clickCount: args.clickCount, mods });
  res.notes.unshift(...notes);
  // A click that loads another page needs no report on popups; for the rest, say what opened.
  if (res.mayNavigate !== 'likely' && !res.openUrl) {
    await uiSettle(base);
    res.notes.push(...uiNotes(base));
  }
  return res;
}

export function hover(args: { x?: number; y?: number; ref?: string }): any {
  let target: Element | null;
  let x: number, y: number;
  if (args.ref) {
    const p = pointForRef(args.ref);
    ({ x, y } = p);
    target = p.el;
  } else {
    x = args.x!;
    y = args.y!;
    target = elementAt(x, y);
    const fwd = iframeForward(target, x, y);
    if (fwd)
      return fwd;
  }
  if (!target)
    throw new Error(`There is no element at (${Math.round(x)}, ${Math.round(y)}).`);
  hoverTo(target, x, y, NO_MODS);
  return { target: describe(target), notes: ['Hover events were dispatched (mouseover/mouseenter/pointermove). CSS :hover styles cannot be triggered by synthetic events.'] };
}

// ---------- text entry ----------

function nativeValueSetter(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  return Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
}

export function setValueDirect(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  nativeValueSetter(el).call(el, value);
  el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertReplacementText', data: value } as any));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Insert text at the caret of the focused editable, like typing/pasting does. */
function insertText(el: Element, text: string): boolean {
  if (isTextField(el)) {
    if (el.readOnly || el.disabled)
      return false;
    const before = el.value;
    // Judge the edit by its events, not only by .value: a number field reads "19." as "19" and "-"
    // as "", an editor may empty its hidden text area once it has taken the text, and typing the
    // selected character again changes nothing. Inserting once more would corrupt all of those.
    let edited = false;
    const onEdit = () => { edited = true; };
    const events = ['beforeinput', 'input'];
    for (const t of events)
      window.addEventListener(t, onEdit, true);
    let ok = false;
    try {
      ok = document.execCommand('insertText', false, text);
    } catch { ok = false; } finally {
      for (const t of events)
        window.removeEventListener(t, onEdit, true);
    }
    if (edited || el.value !== before)
      return true;
    // Fallback: splice value at the selection and notify frameworks.
    let start = before.length, end = before.length;
    try {
      start = el.selectionStart ?? before.length;
      end = el.selectionEnd ?? before.length;
    } catch { /* number inputs have no selection */ }
    // A full field takes no more text, as when typing by hand (setting .value would ignore maxlength).
    const room = el.maxLength >= 0 && el.getAttribute('type') !== 'number' ? Math.max(0, el.maxLength - (before.length - (end - start))) : Infinity;
    if (text.length > room)
      text = text.slice(0, room).replace(/[\uD800-\uDBFF]$/, ''); // never half an emoji
    if (!text || (ok && el instanceof HTMLInputElement && el.type === 'number'))
      return true;
    const next = before.slice(0, start) + text + before.slice(end);
    el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, composed: true, inputType: 'insertText', data: text } as any));
    nativeValueSetter(el).call(el, next);
    try {
      el.setSelectionRange(start + text.length, start + text.length);
    } catch { /* ignore */ }
    el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text } as any));
    return true;
  }
  if (isContentEditable(el)) {
    const sel = document.getSelection();
    if (sel && (sel.rangeCount === 0 || !el.contains(sel.anchorNode))) {
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    const before = el.innerText;
    // An `input` event means the edit was made, also when the text looks the same (typing "1" over a
    // selected "1"); a paste on top would double it.
    let ok = false, edited = false;
    const onInput = () => { edited = true; };
    window.addEventListener('input', onInput, true);
    try {
      ok = document.execCommand('insertText', false, text);
    } catch { ok = false; } finally {
      window.removeEventListener('input', onInput, true);
    }
    if (ok && (edited || el.innerText !== before))
      return true;
    // Fallback: a synthetic paste, which ProseMirror/Lexical/Slate/Draft all handle.
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    const pasteOk = el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, composed: true, clipboardData: dt } as any));
    if (!pasteOk || el.innerText !== before)
      return true;
    const r = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
    if (r) {
      r.deleteContents();
      r.insertNode(document.createTextNode(text));
      r.collapse(false);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text } as any));
      return true;
    }
  }
  return false;
}

// Key metadata: key -> [code, keyCode]
const KEYS: Record<string, [string, number]> = {
  Enter: ['Enter', 13], Tab: ['Tab', 9], Escape: ['Escape', 27], Backspace: ['Backspace', 8], Delete: ['Delete', 46],
  ArrowUp: ['ArrowUp', 38], ArrowDown: ['ArrowDown', 40], ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39],
  Home: ['Home', 36], End: ['End', 35], PageUp: ['PageUp', 33], PageDown: ['PageDown', 34], ' ': ['Space', 32],
  Insert: ['Insert', 45], Shift: ['ShiftLeft', 16], Control: ['ControlLeft', 17], Alt: ['AltLeft', 18], Meta: ['MetaLeft', 91],
  CapsLock: ['CapsLock', 20], ContextMenu: ['ContextMenu', 93], NumLock: ['NumLock', 144], ScrollLock: ['ScrollLock', 145],
  Pause: ['Pause', 19], PrintScreen: ['PrintScreen', 44], Clear: ['NumpadClear', 12], Help: ['Help', 6], AltGraph: ['AltRight', 225],
};
for (let i = 1; i <= 24; i++) KEYS['F' + i] = ['F' + i, 111 + i];

// Punctuation on a US keyboard, unshifted and shifted: Firefox's own key codes (dom/webidl/KeyEvent.webidl),
// where - = and ; differ from other browsers. Pages filter by them ("only digits and a dot").
const SHIFTED = new Set<string>();
for (const [chars, code, keyCode] of [
  ['.>', 'Period', 190], [',<', 'Comma', 188], ['/?', 'Slash', 191], ['-_', 'Minus', 173], ['=+', 'Equal', 61], [';:', 'Semicolon', 59], [`'"`, 'Quote', 222],
  ['[{', 'BracketLeft', 219], [']}', 'BracketRight', 221], ['\\|', 'Backslash', 220], ['`~', 'Backquote', 192],
  ...[...')!@#$%^&*('].map((c, i) => [i + c, 'Digit' + i, 48 + i]),
] as [string, string, number][]) {
  if (!/\d/.test(chars[0]))
    KEYS[chars[0]] = [code, keyCode];
  KEYS[chars[1]] = [code, keyCode];
  SHIFTED.add(chars[1]);
}

const KEY_ALIASES: Record<string, string> = {
  enter: 'Enter', return: 'Enter', tab: 'Tab', escape: 'Escape', esc: 'Escape', backspace: 'Backspace', delete: 'Delete', del: 'Delete',
  up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', arrowup: 'ArrowUp', arrowdown: 'ArrowDown', arrowleft: 'ArrowLeft', arrowright: 'ArrowRight',
  home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown', page_up: 'PageUp', page_down: 'PageDown', space: ' ', spacebar: ' ', insert: 'Insert',
  shift: 'Shift', ctrl: 'Control', control: 'Control', alt: 'Alt', option: 'Alt', cmd: 'Meta', meta: 'Meta', command: 'Meta', super: 'Meta', win: 'Meta', windows: 'Meta', opt: 'Alt',
  menu: 'ContextMenu', numpadenter: 'Enter', pgup: 'PageUp', pgdn: 'PageDown', pgdown: 'PageDown', plus: '+',
};
for (const k of Object.keys(KEYS))
  KEY_ALIASES[k.toLowerCase()] ??= k;

export function normalizeKey(k: string): string {
  if (Array.from(k).length === 1)
    return k;
  if (Object.hasOwn(KEY_ALIASES, k.toLowerCase()))
    return KEY_ALIASES[k.toLowerCase()];
  if (/^(Media|Audio|Browser|Launch)[A-Z]\w*$/.test(k)) // a page may listen for a keyboard's media keys
    return k;
  throw new Error(`Unknown key ${JSON.stringify(k.slice(0, 40))}, so nothing was pressed. Use names like Enter, Tab, Escape, PageDown, ArrowLeft or F5, or a single character, joined with "+" ("ctrl+a") and separated by spaces. To enter text, use the type action.`);
}

/** The keys of one combo: "ctrl+shift+a", or "+" and "ctrl++" for the plus key. */
function comboParts(combo: string): string[] {
  const parts = combo.split('+').filter(p => p !== '');
  return combo === '+' || combo.endsWith('++') ? [...parts, '+'] : parts;
}

/** The key presses that `text` asks for. Throws on a name that isn't a key, before anything is pressed. */
export function checkKeys(text: string): string[] {
  const combos = keyCombos(text);
  if (!combos.length)
    throw new Error('No key was given, so nothing was pressed. Example: "Enter" or "ctrl+a".');
  for (const c of combos)
    comboParts(c).forEach(normalizeKey);
  return combos;
}

function keyInfo(key: string): { code: string; keyCode: number } {
  if (KEYS[key])
    return { code: KEYS[key][0], keyCode: KEYS[key][1] };
  if (key.length === 1) {
    const up = key.toUpperCase();
    if (/[A-Z]/.test(up))
      return { code: 'Key' + up, keyCode: up.charCodeAt(0) };
    if (/[0-9]/.test(key))
      return { code: 'Digit' + key, keyCode: key.charCodeAt(0) };
    return { code: '', keyCode: 0 };
  }
  return { code: key, keyCode: 0 };
}

function keyEvent(type: string, key: string, mods: Mods, repeat = false) {
  const { code, keyCode } = keyInfo(key);
  const printable = key.length === 1;
  const charCode = type === 'keypress' && printable ? key.charCodeAt(0) : (type === 'keypress' && key === 'Enter' ? 13 : 0);
  const init: any = {
    key, code, bubbles: true, cancelable: true, composed: true, view: window, repeat,
    ctrlKey: mods.ctrl, shiftKey: mods.shift || SHIFTED.has(key), altKey: mods.alt, metaKey: mods.meta,
    keyCode: type === 'keypress' ? charCode : keyCode, charCode, which: type === 'keypress' ? charCode : keyCode,
  };
  return new KeyboardEvent(type, init);
}

/** Key event as an IME sends it while composing (Firefox: key "Process"/"Unidentified", keyCode 229). */
function imeKeyEvent(type: string) {
  return new KeyboardEvent(type, { key: 'Unidentified', code: '', keyCode: 229, which: 229, bubbles: true, cancelable: true, composed: true, view: window } as any);
}

/** Every element of the page in document order, also those inside web components. */
function allElements(root: Document | ShadowRoot = document, out: Element[] = []): Element[] {
  for (const e of Array.from(root.querySelectorAll('*'))) {
    out.push(e);
    const inner = shadowOf(e);
    if (inner)
      allElements(inner, out);
  }
  return out;
}

function tabbables(page: Element[]): HTMLElement[] {
  const all = (page.filter(e => e.matches(FOCUSABLE)) as HTMLElement[]).filter(el => {
    const ti = el.getAttribute('tabindex');
    if (ti !== null && parseInt(ti) < 0)
      return false;
    if ((el as any).disabled || el.getAttribute('aria-hidden') === 'true')
      return false;
    if (el instanceof HTMLInputElement && el.type === 'hidden')
      return false;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0)
      return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  });
  const positive = all.filter(e => (e.tabIndex || 0) > 0).sort((a, b) => a.tabIndex - b.tabIndex);
  const zero = all.filter(e => !((e.tabIndex || 0) > 0));
  return [...positive, ...zero];
}

/** What can scroll under `el` along one axis, nearest first; the page itself comes last. */
function scrollersFor(el: Element | null, vertical: boolean): Element[] {
  const page = document.scrollingElement || document.documentElement;
  const out: Element[] = [];
  for (let e = el; e && e !== page && e !== document.documentElement; e = e.assignedSlot || e.parentElement || ((e.getRootNode() as ShadowRoot).host ?? null)) {
    // <body>'s overflow belongs to the page as a whole, unless <html> has one of its own.
    if (e === document.body && getComputedStyle(document.documentElement).overflowY === 'visible')
      break;
    const cs = getComputedStyle(e);
    // One axis at a time: a wide table has overflow-y "auto" too, but nothing to scroll that way.
    if (vertical ? /(auto|scroll|overlay)/.test(cs.overflowY) && e.scrollHeight > e.clientHeight + 1 : /(auto|scroll|overlay)/.test(cs.overflowX) && e.scrollWidth > e.clientWidth + 1)
      out.push(e);
  }
  return [...out, page];
}

function implicitSubmit(field: HTMLElement): string {
  const form = (field as HTMLInputElement).form;
  if (!form)
    return 'Enter pressed (no form to submit).';
  // (form.elements also has a button outside the form that names it, but no input type=image)
  const submitter = Array.from(form.elements).find(e => (e as any).type === 'submit') as HTMLElement | undefined || form.querySelector<HTMLElement>('input[type=image]');
  if (submitter && !submitter.matches(':disabled')) {
    submitter.click(); // Firefox sends only a click: focus stays in the field, for what is typed next
    return `Enter pressed; form submitted via ${describe(submitter)}.`;
  }
  if (submitter)
    return 'Enter pressed; the form\'s submit button is disabled, so nothing was submitted.';
  // Firefox's rule (HTMLFormElement::ImplicitSubmissionIsDisabled): only with exactly one text field.
  const lines = Array.from(form.elements).filter(e => e instanceof HTMLInputElement && ['text', 'search', 'email', 'url', 'tel', 'password', 'number', 'month', 'week'].includes(e.type));
  if (lines.length !== 1)
    return 'Enter pressed. It does not submit this form, which has no submit button. If nothing happened, look for the button that saves or sends it.';
  try {
    form.requestSubmit();
    return 'Enter pressed; form submitted.';
  } catch (e: any) {
    return 'Enter pressed; form submit failed: ' + e.message;
  }
}

const isWordChar = (c: string | undefined) => !!c && /[\p{L}\p{N}_]/u.test(c);

/** Where a word move from `i` lands. Backward: start of this/previous word. Forward: end of the word
 *  (Mac, Alt+Right) or start of the next one (Windows/Linux, Ctrl+Right). */
function wordStop(v: string, i: number, back: boolean, endOfWord: boolean): number {
  if (back) {
    while (i > 0 && !isWordChar(v[i - 1])) i--;
    while (i > 0 && isWordChar(v[i - 1])) i--;
  } else if (endOfWord) {
    while (i < v.length && !isWordChar(v[i])) i++;
    while (i < v.length && isWordChar(v[i])) i++;
  } else {
    while (i < v.length && isWordChar(v[i])) i++;
    while (i < v.length && !isWordChar(v[i])) i++;
  }
  return i;
}

const lineStart = (v: string, i: number) => (i > 0 ? v.lastIndexOf('\n', i - 1) + 1 : 0);
const lineEnd = (v: string, i: number) => (v.indexOf('\n', i) < 0 ? v.length : v.indexOf('\n', i));

/** Where an arrow key, Home or End takes the caret from `i`. Lines are those with a line break (not wrapped ones). */
function caretStop(key: string, v: string, i: number): number {
  const start = lineStart(v, i), end = lineEnd(v, i);
  switch (key) {
    case 'Home':
      return start;
    case 'End':
      return end;
    // A whole emoji or accented letter at a time; at a line's edge, over the line break.
    case 'ArrowLeft':
      return Math.max(0, i - (graphemes(v.slice(Math.max(start, i - 100), i)).pop()?.length ?? 1));
    case 'ArrowRight':
      return Math.min(v.length, i + (graphemes(v.slice(i, Math.min(end, i + 100)))[0]?.length ?? 1));
    case 'ArrowUp':
      return start === 0 ? 0 : Math.min(lineStart(v, start - 1) + i - start, start - 1);
    default:
      return end === v.length ? end : Math.min(end + 1 + i - start, lineEnd(v, end + 1));
  }
}

/**
 * Cmd/Alt/Ctrl + arrow keys, Home and End in text: Cmd+Left/Right to the line's start/end, Alt or
 * Ctrl+Left/Right by a word, Cmd+Up/Down and Ctrl+Home/End to the start/end of the text. With Shift
 * the selection is extended from its anchor. Returns false for combinations it doesn't handle.
 */
function modifiedCaretKey(key: string, mods: Mods, t: HTMLElement | null): boolean {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key) || !(mods.ctrl || mods.meta || mods.alt))
    return false;
  const back = key === 'ArrowLeft' || key === 'ArrowUp' || key === 'Home';
  const unit = key === 'Home' || key === 'End' ? (mods.ctrl || mods.meta ? 'doc' : 'line')
    : key === 'ArrowLeft' || key === 'ArrowRight' ? (mods.meta ? 'line' : 'word')
      : mods.meta ? 'doc' : null; // Alt/Ctrl+Up/Down (paragraph moves) aren't emulated
  if (!unit)
    return false;
  if (isTextField(t)) {
    try {
      const v = t.value, start = t.selectionStart ?? 0, end = t.selectionEnd ?? 0;
      const backward = t.selectionDirection === 'backward';
      const anchor = backward ? end : start;
      const from = mods.shift ? (backward ? start : end) : (back ? start : end);
      let to: number;
      if (unit === 'doc')
        to = back ? 0 : v.length;
      else if (unit === 'line') {
        to = back ? lineStart(v, from) : lineEnd(v, from);
      } else
        to = wordStop(v, from, back, mods.alt && !mods.ctrl);
      if (mods.shift)
        t.setSelectionRange(Math.min(anchor, to), Math.max(anchor, to), to < anchor ? 'backward' : 'forward');
      else
        t.setSelectionRange(to, to);
    } catch { /* inputs without a text selection API */ }
    return true;
  }
  if (t && isContentEditable(t)) {
    const sel = document.getSelection() as any;
    if (!sel)
      return true;
    const alter = mods.shift ? 'extend' : 'move';
    if (unit === 'doc') {
      let host: HTMLElement = t;
      while (host.parentElement?.isContentEditable)
        host = host.parentElement;
      if (mods.shift)
        sel.extend(host, back ? 0 : host.childNodes.length);
      else {
        sel.selectAllChildren(host);
        back ? sel.collapseToStart() : sel.collapseToEnd();
      }
    } else if (sel.modify)
      sel.modify(alter, back ? 'backward' : 'forward', unit === 'line' ? 'lineboundary' : 'word');
    return true;
  }
  return false;
}

/** What Firefox itself presses or ticks for the Space key. */
const SPACE_PRESSES = 'button, summary, input[type=button], input[type=submit], input[type=reset], input[type=checkbox], input[type=radio]';

/** Emulate the browser default action for a key the page did not preventDefault. */
function defaultAction(key: string, mods: Mods, target: Element | null): string | null {
  const primary = isMac ? mods.meta : mods.ctrl;
  const t = target as HTMLElement | null;
  // Both ctrl+a and cmd+a: the agent doesn't know which computer this is.
  if ((mods.ctrl || mods.meta) && key.toLowerCase() === 'a' && !mods.alt) {
    if (isTextField(t))
      t.select();
    else
      document.execCommand('selectAll');
    return null;
  }
  if (primary && ['c', 'x', 'v', 'z', 'y'].includes(key.toLowerCase())) {
    const cmd = { c: 'copy', x: 'cut', v: 'paste', z: mods.shift ? 'redo' : 'undo', y: 'redo' }[key.toLowerCase()]!;
    let ok = false;
    try {
      ok = document.execCommand(cmd);
    } catch { ok = false; }
    return ok ? null : `${cmd} could not be performed by synthetic input (browser clipboard/undo access is restricted).`;
  }
  if (modifiedCaretKey(key, mods, t))
    return null;
  if ((key === 'Backspace' || key === 'Delete') && (mods.ctrl || mods.alt || mods.meta) && !mods.shift && t && isEditable(t)) {
    // Deletes as far as the arrow key with the same modifier would move: a word, or to the line's start.
    if (isTextField(t) ? t.selectionStart === t.selectionEnd : document.getSelection()?.isCollapsed)
      modifiedCaretKey(key === 'Backspace' ? 'ArrowLeft' : 'ArrowRight', { ...mods, shift: true }, t);
    return defaultAction(key, NO_MODS, t);
  }
  if (mods.ctrl || mods.meta || mods.alt) {
    return null;
  }
  if (key.length === 1) {
    if (t && isEditable(t))
      insertText(t, key);
    else if (key === ' ' && !t?.matches(SPACE_PRESSES)) // (those are pressed when the key is let go, see pressOne)
      window.scrollBy(0, innerHeight * 0.8 * (mods.shift ? -1 : 1));
    return null;
  }
  switch (key) {
    case 'Escape': {
      // A real Escape closes the topmost modal <dialog> (after a cancelable "cancel" event).
      const modals = Array.from(document.querySelectorAll('dialog[open]')).filter((d) => {
        try {
          return d.matches(':modal');
        } catch {
          return false;
        }
      }) as HTMLDialogElement[];
      const top = modals.find(d => t && d.contains(t)) || modals[modals.length - 1];
      if (top && top.dispatchEvent(new Event('cancel', { cancelable: true })))
        top.close();
      return null;
    }
    case 'Enter':
      if (t instanceof HTMLTextAreaElement) {
        insertText(t, '\n');
        return null;
      }
      if (t && isContentEditable(t)) {
        if (!document.execCommand(mods.shift ? 'insertLineBreak' : 'insertParagraph'))
          insertText(t, '\n');
        return null;
      }
      if (t instanceof HTMLInputElement && isTextField(t))
        return implicitSubmit(t);
      if (t instanceof HTMLInputElement && ['checkbox', 'radio', 'date', 'time', 'color', 'range'].includes(t.type))
        return (t.form ? implicitSubmit(t) : null);
      // Only what Firefox itself activates. A <div role=button> has the page's own key handler, which
      // has run by now: a click on top would press it twice.
      if (t && (t.matches('a[href], button, input[type=submit], input[type=button], input[type=reset], summary'))) {
        const r = t.getBoundingClientRect();
        clickTarget(t, r.left + r.width / 2, r.top + r.height / 2);
      } else if (t?.matches('[role=button], [role=link], [role=menuitem], [role=tab], [role=option]'))
        return `${describe(t)} is a custom control: Enter only works on it if the page handles the key. Check the page first; click it only if nothing changed.`;
      return null;
    case 'Tab': {
      const page = allElements();
      const list = tabbables(page);
      const cur = deepActiveElement();
      const idx = cur ? list.indexOf(cur as HTMLElement) : -1;
      let next: HTMLElement | undefined = list[mods.shift ? (idx <= 0 ? list.length - 1 : idx - 1) : (idx + 1) % Math.max(1, list.length)];
      if (idx < 0 && cur && cur !== document.body) {
        // Focus is on something Tab itself never reaches, such as a dialog's own box: go on from there.
        const after = new Set(page.slice(page.indexOf(cur) + 1));
        next = (mods.shift ? list.filter(e => !after.has(e)).pop() : list.find(e => after.has(e))) || next;
      }
      if (next) {
        next.focus();
        if (isTextField(next) && !(next instanceof HTMLTextAreaElement))
          try { next.select(); } catch { /* ignore */ }
        return `Focus moved to ${describe(next)}.`;
      }
      return null;
    }
    case 'Backspace':
    case 'Delete':
      if (t && isEditable(t)) {
        const ok = document.execCommand(key === 'Backspace' ? 'delete' : 'forwardDelete');
        if (!ok && isTextField(t) && !t.readOnly && !t.disabled) {
          const v = t.value;
          const s = t.selectionStart ?? v.length, e = t.selectionEnd ?? v.length;
          let next: string, caret: number;
          if (s !== e) {
            next = v.slice(0, s) + v.slice(e); caret = s;
          } else if (key === 'Backspace') {
            next = v.slice(0, Math.max(0, s - 1)) + v.slice(s); caret = Math.max(0, s - 1);
          } else {
            next = v.slice(0, s) + v.slice(s + 1); caret = s;
          }
          nativeValueSetter(t).call(t, next);
          try { t.setSelectionRange(caret, caret); } catch { /* ignore */ }
          t.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: key === 'Backspace' ? 'deleteContentBackward' : 'deleteContentForward' } as any));
        }
      }
      return null;
    case 'ArrowLeft':
    case 'ArrowRight':
    case 'ArrowUp':
    case 'ArrowDown':
    case 'Home':
    case 'End':
      if (t instanceof HTMLInputElement && t.type === 'number' && (key === 'ArrowUp' || key === 'ArrowDown')) {
        const before = t.value;
        if (t.readOnly || t.disabled)
          return null;
        try {
          key === 'ArrowUp' ? t.stepUp() : t.stepDown();
        } catch { // step="any"
          return `${key} does not change this number field; set it with form_input.`;
        }
        if (t.value !== before) {
          t.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
          t.dispatchEvent(new Event('change', { bubbles: true }));
        }
        return null;
      }
      if (isTextField(t)) {
        try {
          const start = t.selectionStart ?? 0, end = t.selectionEnd ?? 0, backward = t.selectionDirection === 'backward';
          const back = key === 'ArrowLeft' || key === 'ArrowUp' || key === 'Home';
          const from = mods.shift ? (backward ? start : end) : (back ? start : end);
          // Left or Right with something selected goes to that end of it.
          const to = !mods.shift && start !== end && (key === 'ArrowLeft' || key === 'ArrowRight') ? from : caretStop(key, t.value, from);
          const anchor = mods.shift ? (backward ? end : start) : to;
          t.setSelectionRange(Math.min(anchor, to), Math.max(anchor, to), to < anchor ? 'backward' : 'forward');
        } catch { /* ignore */ }
        return null;
      }
      if (t && isContentEditable(t)) {
        const sel = document.getSelection() as any;
        if (sel?.modify) {
          const dir = key === 'ArrowLeft' || key === 'ArrowUp' || key === 'Home' ? 'backward' : 'forward';
          const unit = key === 'ArrowUp' || key === 'ArrowDown' ? 'line' : key === 'Home' || key === 'End' ? 'lineboundary' : 'character';
          sel.modify(mods.shift ? 'extend' : 'move', dir, unit);
        }
        return null;
      }
      if (t instanceof HTMLSelectElement && (key === 'ArrowUp' || key === 'ArrowDown')) {
        const i = Math.max(0, Math.min(t.options.length - 1, t.selectedIndex + (key === 'ArrowDown' ? 1 : -1)));
        if (i !== t.selectedIndex) {
          t.selectedIndex = i;
          t.dispatchEvent(new Event('input', { bubbles: true }));
          t.dispatchEvent(new Event('change', { bubbles: true }));
        }
        return null;
      }
      if (t instanceof HTMLInputElement && t.type === 'range') {
        const step = parseFloat(t.step) || 1;
        const dir = key === 'ArrowUp' || key === 'ArrowRight' ? 1 : -1;
        setValueDirect(t, String(parseFloat(t.value) + dir * step));
        return null;
      }
      {
        const s = scrollersFor(t, key !== 'ArrowLeft' && key !== 'ArrowRight')[0];
        const dy = key === 'ArrowDown' ? 40 : key === 'ArrowUp' ? -40 : 0;
        const dx = key === 'ArrowRight' ? 40 : key === 'ArrowLeft' ? -40 : 0;
        if (key === 'Home')
          s.scrollTo({ top: 0 });
        else if (key === 'End')
          s.scrollTo({ top: s.scrollHeight });
        else
          s.scrollBy(dx, dy);
      }
      return null;
    case 'PageUp':
    case 'PageDown': {
      const s = scrollersFor(t, true)[0];
      s.scrollBy(0, (key === 'PageDown' ? 1 : -1) * Math.max(40, s.clientHeight * 0.85));
      return null;
    }
  }
  return null;
}

function pressOne(combo: string): string | null {
  // combo like "ctrl+shift+a" or "Enter"
  const parts = comboParts(combo);
  const mods = { ...NO_MODS };
  const modKeys: string[] = [];
  let key = '';
  for (const raw of parts) {
    const k = normalizeKey(raw);
    if (k === 'Control') { mods.ctrl = true; modKeys.push(k); } else if (k === 'Shift' && parts.length > 1) { mods.shift = true; modKeys.push(k); } else if (k === 'Alt') { mods.alt = true; modKeys.push(k); } else if (k === 'Meta') { mods.meta = true; modKeys.push(k); } else key = k;
  }
  if (!key && modKeys.length)
    key = modKeys.pop()!;
  if (key.length === 1 && mods.shift)
    key = key.toUpperCase();
  const target = deepActiveElement() || document.body;
  const held = { ...NO_MODS };
  for (const m of modKeys) {
    if (m === 'Control') held.ctrl = true;
    if (m === 'Shift') held.shift = true;
    if (m === 'Alt') held.alt = true;
    if (m === 'Meta') held.meta = true;
    fire(target, keyEvent('keydown', m, held));
  }
  const downOk = fire(target, keyEvent('keydown', key, mods));
  let note: string | null = null;
  let spaceHeld = false;
  if (downOk) {
    const producesChar = (key.length === 1 || key === 'Enter') && !mods.ctrl && !mods.meta;
    let pressOk = true;
    if (producesChar)
      pressOk = fire(target, keyEvent('keypress', key, mods));
    if (pressOk)
      note = defaultAction(key, mods, target);
    spaceHeld = key === ' ' && !mods.ctrl && !mods.meta && !mods.alt && target.matches(SPACE_PRESSES);
  }
  const released = deepActiveElement() || document.body;
  const upOk = fire(released, keyEvent('keyup', key, mods));
  // Firefox presses a button for Space when the key is let go, unless the page took that event or
  // moved focus away meanwhile.
  if (spaceHeld && upOk && released === target) {
    const r = target.getBoundingClientRect();
    clickTarget(target, r.left + r.width / 2, r.top + r.height / 2);
  }
  for (const m of modKeys.reverse()) {
    if (m === 'Control') held.ctrl = false;
    if (m === 'Shift') held.shift = false;
    if (m === 'Alt') held.alt = false;
    if (m === 'Meta') held.meta = false;
    fire(target, keyEvent('keyup', m, held));
  }
  return note;
}

function focusedFrameForward(): Forward | null {
  const a = deepActiveElement(); // (an iframe can sit inside a web component)
  if (a && (a.tagName === 'IFRAME' || a.tagName === 'FRAME')) {
    const frameId = frameIdOf(a);
    if (frameId >= 0)
      return { forward: { frameId } };
  }
  return null;
}

// Set by the user's Stop/Pause (via the background); checked between keystrokes and gesture steps
// so long typing or drags stop promptly instead of running to the end.
let cancelled = false;
export function setCancelled(v: boolean) {
  cancelled = v;
}
export function isCancelled() {
  return cancelled;
}
function throwIfStopped() {
  if (cancelled)
    throw new Error('Stopped: the user paused Foxwright.');
}

/** Let the page's microtasks/timers run between keystrokes. Editors like Lexical and
 * ProseMirror update their model asynchronously; typing a whole string inside one task
 * would feed them stale selections. Throws once the user has pressed Stop. */
export const tick = () => new Promise<void>((resolve, reject) => {
  const done = () => (cancelled ? reject(new Error('Stopped: the user paused Foxwright.')) : resolve());
  if (document.hidden) {
    // Timers in background tabs run at most once a second, which would make typing 300 characters
    // take five minutes. A message-channel task isn't throttled and still lets microtasks run.
    const ch = new MessageChannel();
    ch.port1.onmessage = () => {
      ch.port1.close();
      done();
    };
    ch.port2.postMessage(0);
  } else {
    setTimeout(done, 0);
  }
});

export async function pressKeys(args: { text: string; repeat?: number }, onControl?: () => boolean): Promise<any> {
  const fwd = focusedFrameForward();
  if (fwd)
    return fwd;
  const combos = checkKeys(args.text);
  const repeat = Math.max(1, Math.min(100, args.repeat || 1));
  const notes: string[] = [];
  const base = uiBaseline(deepActiveElement());
  base.trigger = null; // keys don't wait for popups; they only report them
  let sent = 0;
  for (let r = 0; r < repeat; r++) {
    for (const c of combos) {
      if (onControl?.())
        throw new Error(`Stopped after ${sent} of ${repeat * combos.length} key presses: focus moved onto a form control (${describe(deepActiveElement())}), where these keys would change its value, and this site is approved for reading only. Press the remaining keys again to ask the user to allow clicking and typing here.`);
      sent++;
      const n = pressOne(c);
      if (n && !notes.includes(n))
        notes.push(n);
      await tick();
    }
  }
  const a = deepActiveElement();
  // Only these keys load pages by default (submit, activate a link/button, history, reload).
  const mayNavigate = combos.some(c => /^(enter|return|numpadenter|space|\s|f5)$|^(alt|meta|cmd)\+(left|right|arrowleft|arrowright|\[|\])$|^(ctrl|cmd|meta)\+r$/i.test(c)) ? undefined : false;
  // Tab/arrow navigation moves focus all the time; only popups opening or closing are news here.
  notes.push(...uiNotes(base).filter(n => !n.startsWith('Focus is now')));
  return { focused: describe(a), value: valueOf(a), notes, mayNavigate };
}

function valueOf(el: Element | null): string | undefined {
  if (!el)
    return undefined;
  if (isTextField(el) || el instanceof HTMLSelectElement)
    return isSecretInput(el) ? '(password field)' : String((el as any).value).slice(0, 500);
  if (isContentEditable(el))
    return isSecretInput(el) ? '(password field)' : el.innerText.slice(0, 500);
  return undefined;
}

/** User-perceived characters: an emoji with skin tone or a ZWJ family, a flag, a letter with combining marks. */
function graphemes(text: string): string[] {
  const Seg = (Intl as any).Segmenter;
  if (Seg)
    return Array.from(new Seg(undefined, { granularity: 'grapheme' }).segment(text), (s: any) => s.segment as string);
  return Array.from(text);
}

/** How long `type` waits for focus to reach a text field after a click or key that just ran. */
const FOCUS_WAIT_MS = 1500;
const FOCUS_WAIT_RECENT_MS = 5000;

/** The text as it is typed: every kind of line break is one Enter. */
export const typedText = (text: unknown) => String(text ?? '').replace(/\r\n?/g, '\n');

/** Simulated typing puts a longer text into a field as one piece, without Enter for its line breaks.
 *  Counted as typed, so the "Ask before" check and typeText always agree on which way a text goes in:
 *  counted raw, a text with \r\n line breaks could look longer here than to typeText, which then
 *  pressed Enter for each of them without the question. */
export const typedAsOnePiece = (el: Element | null, text: string) => typedText(text).length > 300 && isEditable(el);

/** `check` looks at the element the text will go to, once focus has settled, and may stop the typing. */
export async function typeText(args: { text: string }, check?: () => any): Promise<any> {
  let fwd = focusedFrameForward();
  if (fwd)
    return fwd;
  let target = deepActiveElement();
  const text = typedText(args.text);
  const notes: string[] = [];
  if (!(target && isEditable(target)) && Date.now() - lastUiAction() < FOCUS_WAIT_RECENT_MS) {
    // Typing right after a click that opens a search dialog or similar: its field may get focus a
    // moment later (lazily loaded dialogs). Wait briefly for it rather than typing into nothing.
    const waited = await waitForEditableFocus(isEditable, FOCUS_WAIT_MS);
    if (waited >= 0) {
      fwd = focusedFrameForward();
      if (fwd)
        return fwd;
      target = deepActiveElement();
      notes.push(`Waited ${waited} ms for focus to move into ${describe(target)} before typing (the page was still opening it).`);
    }
  }
  const stop = check?.();
  if (stop)
    return stop;
  if (target && isEditable(target)) {
    if ((target as any).readOnly || (target as any).disabled)
      throw new Error(`The focused element ${describe(target)} is read-only or disabled.`);
    // Up to 300 characters go in one by one, a line break as the Enter key. Longer text goes in as
    // one piece, like a paste: no Enter, which would send half a message or indent code twice.
    const perChar = !typedAsOnePiece(target, text);
    const chunks = perChar ? graphemes(text) : [text];
    if (!perChar && text.includes('\n'))
      notes.push(target instanceof HTMLInputElement
        ? 'The text is over 300 characters, so it went in as one piece: this single-line field drops its line breaks, and Enter was not pressed.'
        : 'The text is over 300 characters, so it went in as one piece, line breaks included; Enter was not pressed.');
    for (const ch of chunks) {
      if (ch === '\n') {
        const n = pressOne('Enter');
        if (n && !notes.includes(n))
          notes.push(n);
        await tick();
        continue;
      }
      // The editor may have re-rendered; keep typing into whatever now has focus.
      const t = (deepActiveElement() && isEditable(deepActiveElement())) ? deepActiveElement()! : target!;
      // A key on a keyboard produces one code unit (BMP character). Emoji, flags and combined
      // characters come from an IME or emoji picker, which reports key "Unidentified"
      // (keyCode 229) and inserts the whole character at once.
      const single = ch.length === 1;
      const k = single ? ch : 'Unidentified';
      const down = fire(t, single ? keyEvent('keydown', k, NO_MODS) : imeKeyEvent('keydown'));
      if (down && (!single || fire(t, keyEvent('keypress', k, NO_MODS))))
        insertText(t, ch);
      fire(t, single ? keyEvent('keyup', k, NO_MODS) : imeKeyEvent('keyup'));
      if (perChar)
        await tick();
    }
  } else {
    // Nothing editable focused: send key events only (games, shortcut-driven apps).
    for (const ch of Array.from(text)) {
      const t = deepActiveElement() || document.body;
      const k = ch === '\n' ? 'Enter' : ch;
      if (fire(t, keyEvent('keydown', k, NO_MODS)))
        fire(t, keyEvent('keypress', k, NO_MODS));
      fire(t, keyEvent('keyup', k, NO_MODS));
    }
    notes.push(`No text field was focused (focus is on ${describe(target)}), so only key events were sent. Click the field first.`);
  }
  const a = deepActiveElement();
  // Typing into a field doesn't load pages unless it includes Enter.
  return { focused: describe(a), value: valueOf(a), notes, mayNavigate: target && isEditable(target) && !/[\r\n]/.test(text) ? false : undefined };
}

// ---------- scrolling & dragging ----------

export function scroll(args: { x?: number; y?: number; ref?: string; direction: 'up' | 'down' | 'left' | 'right'; amount?: number }): any {
  let x = args.x ?? innerWidth / 2, y = args.y ?? innerHeight / 2;
  let target: Element | null;
  if (args.ref) {
    const p = pointForRef(args.ref);
    ({ x, y } = p);
    target = p.el;
  } else {
    target = elementAt(x, y);
    const fwd = iframeForward(target, x, y);
    if (fwd)
      return fwd;
  }
  const ticks = Math.max(1, Math.min(30, args.amount ?? 3));
  const px = ticks * 100;
  const dx = args.direction === 'left' ? -px : args.direction === 'right' ? px : 0;
  const dy = args.direction === 'up' ? -px : args.direction === 'down' ? px : 0;
  const t = target || document.body;
  const wheelOk = t.dispatchEvent(new WheelEvent('wheel', { ...mouseInit(x, y, NO_MODS, 0, 0, 0), deltaX: dx, deltaY: dy, deltaMode: 0 }));
  // Like a browser: what is at its edge passes the wheel on to what it sits in, unless its CSS says not to.
  const scrollers = scrollersFor(t, dy !== 0);
  let s = scrollers[0], moved = false;
  for (const e of wheelOk ? scrollers : []) {
    const before = [e.scrollLeft, e.scrollTop];
    e.scrollBy({ left: dx, top: dy, behavior: 'instant' as ScrollBehavior });
    moved = e.scrollLeft !== before[0] || e.scrollTop !== before[1];
    const cs = getComputedStyle(e);
    if (moved || /contain|none/.test(dy ? cs.overscrollBehaviorY : cs.overscrollBehaviorX)) {
      s = e;
      break;
    }
  }
  const notes: string[] = [];
  if (!wheelOk)
    notes.push('The page handled the wheel event itself (it called preventDefault), so no native scroll was applied.');
  else if (!moved)
    notes.push('Nothing scrolled: already at the edge in that direction.');
  const isDoc = s === document.scrollingElement || s === document.documentElement;
  return {
    target: isDoc ? 'page' : describe(s),
    scrollX: Math.round(isDoc ? window.scrollX : s.scrollLeft),
    scrollY: Math.round(isDoc ? window.scrollY : s.scrollTop),
    scrollHeight: s.scrollHeight,
    viewportHeight: isDoc ? innerHeight : s.clientHeight,
    notes,
  };
}

export function scrollTo(args: { ref: string }): any {
  const el = resolveRef(args.ref);
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' as ScrollBehavior });
  const r = el.getBoundingClientRect();
  return { target: describe(el), x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
}

export async function drag(args: { startX: number; startY: number; x: number; y: number }): Promise<any> {
  const { startX, startY, x, y } = args;
  const src = elementAt(startX, startY);
  // A drag inside an iframe is performed by that frame's content script.
  const fwd = iframeForward(src, startX, startY);
  if (fwd) {
    const dx = startX - fwd.forward.x!, dy = startY - fwd.forward.y!;
    return { forward: { frameId: fwd.forward.frameId, args: { startX: startX - dx, startY: startY - dy, x: x - dx, y: y - dy } } };
  }
  if (!src)
    throw new Error(`There is no element at the drag start (${startX}, ${startY}).`);
  const notes: string[] = [];

  // Native range sliders: set the value from the end position.
  if (src instanceof HTMLInputElement && src.type === 'range') {
    const r = src.getBoundingClientRect();
    const min = parseFloat(src.min || '0'), max = parseFloat(src.max || '100');
    const frac = Math.max(0, Math.min(1, (x - r.left) / r.width));
    setValueDirect(src, String(min + frac * (max - min)));
    return { target: describe(src), value: src.value, notes: ['Range input set directly from the drag end position.'] };
  }

  hoverTo(src, startX, startY, NO_MODS);
  let end: Element = src;
  gesture(true);
  try {
  fire(src, new PointerEvent('pointerdown', mouseInit(startX, startY, NO_MODS, 0, 1, 1) as any));
  const mdOk = fire(src, new MouseEvent('mousedown', mouseInit(startX, startY, NO_MODS, 0, 1, 1)));
  const draggable = src.closest('[draggable="true"], a[href], img') as HTMLElement | null;
  const html5 = !!draggable && (draggable.getAttribute('draggable') === 'true' || draggable.draggable);
  let dt: DataTransfer | null = null;
  if (html5 && mdOk) {
    dt = new DataTransfer();
    const ok = fire(draggable!, new DragEvent('dragstart', { ...mouseInit(startX, startY, NO_MODS, 0, 1, 0), dataTransfer: dt }));
    if (!ok)
      dt = null;
  }
  const steps = 12;
  let over: Element | null = src;
  for (let i = 1; i <= steps; i++) {
    const cx = startX + (x - startX) * i / steps, cy = startY + (y - startY) * i / steps;
    const el = elementAt(cx, cy) || document.body;
    fire(pointerTarget(el), new PointerEvent('pointermove', mouseInit(cx, cy, NO_MODS, 0, 1, 0) as any));
    fire(pointerTarget(el), new MouseEvent('mousemove', mouseInit(cx, cy, NO_MODS, 0, 1, 0)));
    if (dt) {
      if (el !== over) {
        fire(el, new DragEvent('dragenter', { ...mouseInit(cx, cy, NO_MODS, 0, 1, 0), dataTransfer: dt }));
        if (over)
          fire(over, new DragEvent('dragleave', { ...mouseInit(cx, cy, NO_MODS, 0, 1, 0), dataTransfer: dt }));
        over = el;
      }
      fire(el, new DragEvent('dragover', { ...mouseInit(cx, cy, NO_MODS, 0, 1, 0), dataTransfer: dt }));
      fire(draggable!, new DragEvent('drag', { ...mouseInit(cx, cy, NO_MODS, 0, 1, 0), dataTransfer: dt }));
    }
    await new Promise(r => setTimeout(r, 16));
    if (cancelled) {
      // Let go without dropping: no drop event, and the button comes up where it went down.
      if (dt)
        fire(draggable!, new DragEvent('dragend', { ...mouseInit(cx, cy, NO_MODS, 0, 0, 0), dataTransfer: dt }));
      const back = pointerTarget(src.isConnected ? src : document.body);
      fire(back, new PointerEvent('pointercancel', mouseInit(startX, startY, NO_MODS, 0, 0, 0) as any));
      fire(back, new MouseEvent('mousemove', mouseInit(startX, startY, NO_MODS, 0, 1, 0)));
      fire(back, new MouseEvent('mouseup', mouseInit(startX, startY, NO_MODS, 0, 0, 1)));
      throwIfStopped();
    }
  }
  end = elementAt(x, y) || document.body;
  if (dt) {
    fire(end, new DragEvent('drop', { ...mouseInit(x, y, NO_MODS, 0, 0, 0), dataTransfer: dt }));
    fire(draggable!, new DragEvent('dragend', { ...mouseInit(x, y, NO_MODS, 0, 0, 0), dataTransfer: dt }));
    notes.push('Performed an HTML5 drag-and-drop sequence (dragstart/dragover/drop).');
  }
  fire(pointerTarget(end), new PointerEvent('pointerup', mouseInit(x, y, NO_MODS, 0, 0, 1) as any));
  fire(pointerTarget(end), new MouseEvent('mouseup', mouseInit(x, y, NO_MODS, 0, 0, 1)));
  } finally {
    gesture(false);
  }
  pointerDownAt = null;
  return { from: describe(src), to: describe(end), notes };
}

// ---------- form_input ----------

function visibleOptions(root: ParentNode = document): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('[role="option"], [role="menuitem"], [role="menuitemradio"]')).filter(o => {
    const r = o.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(o).visibility !== 'hidden' && o.getAttribute('aria-disabled') !== 'true';
  });
}

function optionText(o: HTMLElement) {
  return (o.getAttribute('aria-label') || o.innerText || o.textContent || '').replace(/\s+/g, ' ').trim();
}

const flatText = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The lists a combobox says it controls (aria-controls / aria-owns), on it or on its focused input. */
function ownLists(combo: Element | null): Element[] {
  const ids = new Set<string>();
  for (const e of [combo, deepActiveElement()])
    for (const a of ['aria-controls', 'aria-owns'])
      for (const id of (e?.getAttribute(a) || '').split(/\s+/).filter(Boolean))
        ids.add(id);
  return [...ids].map(id => document.getElementById(id)).filter((x): x is HTMLElement => !!x);
}

/**
 * The choices that `want` can mean: the one with exactly that text, else those that start with it,
 * else those with a word that starts with it. "US" doesn't mean "Australia", nor "Male" "Female".
 */
function matching<T>(items: T[], want: string, textOf: (item: T) => string): T[] {
  want = flatText(want).toLowerCase();
  const texts = items.map(i => flatText(textOf(i)).toLowerCase());
  const those = (test: (t: string) => boolean) => items.filter((_, i) => test(texts[i]) && texts.indexOf(texts[i]) === i); // (the same text twice is one choice)
  const exact = texts.indexOf(want);
  if (exact >= 0)
    return [items[exact]];
  if (!want)
    return [];
  const start = those(t => t.startsWith(want));
  const inside = new RegExp(`[^\\p{L}\\p{N}]${want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u');
  return start.length ? start : those(t => inside.test(t));
}

/** A choice other than the exact text is taken only from a list that has stood still this long: an
 *  autocomplete shows its old list until the server has answered. */
const LIST_STILL_MS = 400;

/** The option that `value` means; [] if none appeared, several if it could be any of them. */
async function pickOption(value: string, combo: Element | null = null, timeoutMs = 2500): Promise<HTMLElement[]> {
  const end = Date.now() + timeoutMs;
  let hits: HTMLElement[] = [], seen = '', since = 0;
  while (Date.now() < end) {
    // Only the combobox's own list when it names one: an unrelated menu elsewhere on the page
    // (a row's "Delete row") must not be clicked because its text happens to match.
    const lists = ownLists(combo);
    const scoped = lists.flatMap(l => visibleOptions(l));
    const opts = lists.length ? scoped : visibleOptions().sort((a, b) => Number(a.getAttribute('role') !== 'option') - Number(b.getAttribute('role') !== 'option'));
    const now = opts.map(optionText).join('\n');
    if (now !== seen || !since)
      [seen, since] = [now, Date.now()];
    hits = matching(opts, value, optionText);
    if (!lists.length && hits.some(o => o.getAttribute('role') === 'option'))
      hits = hits.filter(o => o.getAttribute('role') === 'option'); // not a menu that happens to be open too
    if (hits.length === 1 && (flatText(optionText(hits[0])).toLowerCase() === flatText(value).toLowerCase() || Date.now() - since >= LIST_STILL_MS))
      return hits;
    await new Promise(r => setTimeout(r, 100));
    throwIfStopped(); // the option may only appear after Stop: it must not be chosen then
  }
  return hits;
}

function clickCenter(el: Element) {
  el.scrollIntoView({ block: 'nearest', behavior: 'instant' as ScrollBehavior });
  const r = el.getBoundingClientRect();
  clickTarget(el, r.left + r.width / 2, r.top + r.height / 2);
}

/** Custom comboboxes (MUI, react-select, Radix, Headless UI...): open, type, and click the matching option. */
async function setCombobox(el: HTMLElement, value: string, check?: (opt: Element) => any): Promise<any> {
  const notes: string[] = [];
  const types = isTextField(el) && !el.readOnly;
  if (!value.trim() && !types)
    throw new Error(`${describe(el)} is a list to choose from, so it can't be set to an empty value. Click it with the computer tool to see whether it offers an empty choice.`);
  // An open list stays open: clicking its button again would close it.
  const lists = ownLists(el);
  if (el.getAttribute('aria-expanded') !== 'true' || !(lists.length ? lists.flatMap(l => visibleOptions(l)) : visibleOptions()).length)
    clickCenter(el);
  await tick();
  if (isTextField(el) && types) {
    el.focus();
    try { el.select(); } catch { /* ignore */ }
    document.execCommand('delete');
    if (!value.trim()) // every option starts with "": clear the box, choose nothing
      return { target: describe(el), value: el.value, notes: ['Cleared the box; nothing was chosen from the list.'] };
    await typeText({ text: value });
  }
  const found = await pickOption(value, el);
  if (found.length === 1) {
    const opt = found[0];
    // Confirm-before-sending judges the option actually found ("thread" can pick "Delete thread").
    const stop = check?.(opt);
    if (stop)
      return stop;
    const label = optionText(opt);
    clickCenter(opt);
    await tick();
    notes.push(`Chose "${label}" from the list${label.toLowerCase() === flatText(value).toLowerCase() ? '' : ` (the closest to "${value}")`}.`);
  } else if (found.length) {
    notes.push(`Nothing was chosen: "${value}" could mean ${found.slice(0, 10).map(o => JSON.stringify(optionText(o).slice(0, 80))).join(', ')}${found.length > 10 ? ` or ${found.length - 10} more` : ''}. Call form_input again with the full text of one of them${types ? ' (the box now holds what was typed)' : ''}.`);
  } else {
    notes.push(`No list option matching "${value}" appeared${types ? '; the text was typed into the box' : ''}. Take a screenshot or read_page to see what the widget offers.`);
  }
  return { target: describe(el), value: isTextField(el) ? el.value : optionText(el) || undefined, notes };
}

/**
 * Replace the content of a contenteditable editor (ProseMirror, Lexical, Slate, Quill, plain
 * contenteditable). Lines go in as separate paragraphs, the way typing Enter between them would; in
 * a message or comment box, where Enter sends, with Shift+Enter instead.
 * Falls back to a synthetic paste, which these editors all handle, and says so if the editor still
 * shows something else (some reformat what they get).
 */
async function setRichText(el: HTMLElement, text: string): Promise<any> {
  let host = el; // the ref may point inside the editor: replace the whole editing host's content
  while (host.parentElement && (host.parentElement as HTMLElement).isContentEditable)
    host = host.parentElement;
  const notes: string[] = [];
  const selectAll = () => {
    host.focus();
    const sel = document.getSelection()!;
    const range = document.createRange();
    range.selectNodeContents(host);
    sel.removeAllRanges();
    sel.addRange(range);
  };
  selectAll();
  await tick();
  const lines = text.split(/\r?\n/);
  if (text === '' || !lines[0])
    document.execCommand('delete');
  const newLine = looksLikeComposer(host) ? 'shift+Enter' : 'Enter';
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) {
      pressOne(newLine);
      await tick();
    }
    if (lines[i]) {
      insertText(host, lines[i]);
      await tick();
    }
  }
  if (flatText(host.innerText) !== flatText(text) && text) {
    selectAll();
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    host.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, composed: true, clipboardData: dt } as any));
    await tick();
    if (flatText(host.innerText) === flatText(text))
      notes.push('Set by pasting the text (the editor ignored typed input).');
  }
  const shown = flatText(host.innerText);
  if (shown !== flatText(text))
    notes.push(`The editor now shows ${JSON.stringify(shown.slice(0, 200))}, which is not exactly the requested text; it may reformat what it gets. Check with read_page or a screenshot.`);
  return { target: describe(host), value: valueOf(host), notes };
}

export async function formInput(args: { ref: string; value: string | boolean | number | string[] }, check?: (opt: Element) => any): Promise<any> {
  const el = resolveRef(args.ref) as HTMLElement;
  const v = args.value;
  el.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });

  // A person can't change these either, and the page would not expect it.
  if (el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true')
    throw new Error(`${describe(el)} is disabled, so its value can't be set. Something else on the page may have to be filled in first.`);

  const roleAttr = el.getAttribute('role');
  const isCustomCombo = roleAttr === 'combobox' && !(el instanceof HTMLSelectElement)
    || (el instanceof HTMLInputElement && (el.getAttribute('aria-autocomplete') === 'list' || el.getAttribute('aria-haspopup') === 'listbox'))
    || (el instanceof HTMLButtonElement && el.getAttribute('aria-haspopup') === 'listbox');
  if (isCustomCombo && typeof v !== 'boolean')
    return setCombobox(el, String(v), check);

  if (el instanceof HTMLSelectElement) {
    const opts = Array.from(el.options);
    const picks = (w: string) => {
      const exact = opts.find(o => flatText(o.text) === flatText(w)) || opts.find(o => o.value === w); // (the text first: it is what the agent sees)
      return exact ? [exact] : matching(opts, w, o => o.text);
    };
    let wanted: string[];
    if (Array.isArray(v)) {
      wanted = (v as unknown[]).map(String);
    } else {
      const s = String(v);
      let arr: unknown = null;
      if (/^\s*\[/.test(s)) {
        try {
          arr = JSON.parse(s);
        } catch { /* not JSON */ }
      }
      // <select multiple>: several options as an array, or as "A, B" / one per line.
      wanted = Array.isArray(arr) ? arr.map(String) : el.multiple && !picks(s).length ? s.split(/\s*[,\n;]\s*/).filter(Boolean) : [s];
    }
    if (!el.multiple && wanted.length > 1)
      throw new Error(`${describe(el)} allows only one choice; got ${wanted.length}.`);
    const found = wanted.map(picks);
    const unclear = found.findIndex(f => f.length > 1);
    if (unclear >= 0)
      throw new Error(`"${wanted[unclear]}" could mean ${found[unclear].slice(0, 10).map(o => `"${o.text.trim()}" (value=${o.value})`).join(', ')}${found[unclear].length > 10 ? ` or ${found[unclear].length - 10} more` : ''}, so nothing was chosen. Give the full text or value of one of them.`);
    const chosen = found.map(f => f[0]);
    if (chosen.some(c => !c) || !chosen.length)
      throw new Error(`No option matching "${wanted.filter((_, i) => !chosen[i]).join(', ') || wanted.join(', ')}". Options: ${opts.slice(0, 40).map(o => `"${o.text.trim()}" (value=${o.value})`).join(', ')}`);
    const off = chosen.find(o => o.disabled || (o.parentElement instanceof HTMLOptGroupElement && o.parentElement.disabled));
    if (off)
      throw new Error(`"${off.text.trim()}" is greyed out in ${describe(el)}, so it can't be chosen now. Nothing was changed.`);
    el.focus();
    if (el.multiple)
      for (const o of opts) o.selected = chosen.includes(o);
    else
      chosen[0].selected = true; // (not by value: several options can share one)
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    const selected = Array.from(el.selectedOptions).map(o => o.text.trim());
    const notes = el.multiple ? [`${selected.length} option${selected.length === 1 ? '' : 's'} selected; all others were deselected.`] : [];
    chosen.forEach((o, i) => {
      if (o.value !== wanted[i] && o.text.trim().toLowerCase() !== flatText(wanted[i]).toLowerCase())
        notes.push(`"${o.text.trim()}" is the closest to "${wanted[i]}"; no option has exactly that name.`);
    });
    return { target: describe(el), value: el.multiple ? selected : selected.join(', '), notes };
  }

  const role = el.getAttribute('role');
  const isToggle = (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) || role === 'checkbox' || role === 'switch' || role === 'radio' || role === 'menuitemcheckbox';
  if (isToggle) {
    const want = typeof v === 'boolean' ? v : !['false', '0', 'off', 'no', 'unchecked'].includes(String(v).toLowerCase());
    const current = () => el instanceof HTMLInputElement ? el.checked : el.getAttribute('aria-checked') === 'true';
    if (current() !== want) {
      const r = el.getBoundingClientRect();
      const target = (el instanceof HTMLInputElement && (r.width === 0 || getComputedStyle(el).opacity === '0') && el.labels?.[0]) || el;
      const tr = target.getBoundingClientRect();
      await clickTarget(target, tr.left + tr.width / 2, tr.top + tr.height / 2);
      await tick(); // React and the like show the new state a moment later
    }
    // Never set by hand: a page that kept its old state did so on purpose, e.g. to ask "Are you sure?" first.
    const notes = current() === want ? [] : [el instanceof HTMLInputElement && el.type === 'radio' && !want
      ? 'A radio button is switched off by choosing another one of its group.'
      : 'It was clicked, but the page has not changed it. The page may be asking something first or need a moment: check before clicking again.'];
    return { target: describe(el), checked: current(), notes };
  }

  if (el instanceof HTMLInputElement && el.type === 'file')
    throw new Error('This is a file input; use the file_upload tool instead.');

  // A date, time or number field turns a value it can't read into "": say so and leave it as it is.
  const form = el instanceof HTMLInputElement ? { date: 'YYYY-MM-DD', time: 'HH:MM (24-hour)', 'datetime-local': 'YYYY-MM-DDTHH:MM', month: 'YYYY-MM', week: 'YYYY-Www, e.g. 2026-W05', number: 'digits with a dot for decimals, e.g. 1234.5' }[el.type] : undefined;
  if (form && String(v).trim() && !Array.isArray(v)) {
    const probe = document.createElement('input');
    probe.type = (el as HTMLInputElement).type;
    probe.value = String(v).trim();
    if (!probe.value)
      throw new Error(`${describe(el)} doesn't take ${JSON.stringify(String(v))}; it was not changed. This field needs ${form}.`);
  }

  if (!isTextField(el) && el instanceof HTMLInputElement) {
    // date, time, color, range, datetime-local, month, week...
    if (form && el.readOnly) // (readonly means nothing on a range or color input)
      throw new Error(`${describe(el)} is read-only.`);
    el.focus();
    setValueDirect(el, form ? String(v).trim() : String(v));
    return { target: describe(el), value: el.value };
  }

  if (isTextField(el) || isContentEditable(el)) {
    if ((el as any).readOnly || (el as any).disabled)
      throw new Error(`${describe(el)} is read-only or disabled.`);
    el.focus();
    const text = form ? String(v).trim() : String(v);
    if (isTextField(el)) {
      try { el.select(); } catch { /* ignore */ }
      let ok = false;
      if (text === '')
        ok = document.execCommand('delete');
      else
        try { ok = document.execCommand('insertText', false, text); } catch { ok = false; }
      // Longer than the field's maxlength: it keeps what a person could type into it.
      if (ok && el.maxLength >= 0 && el.value.length < text.length && text.length > el.maxLength && el.value && text.startsWith(el.value)) {
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return { target: describe(el), value: valueOf(el), notes: [`The field takes at most ${el.maxLength} characters, so only the first ${el.value.length} of ${text.length} went in.`] };
      }
      if (!ok || el.value !== text)
        setValueDirect(el, text);
      else
        el.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      return setRichText(el, text);
    }
    return { target: describe(el), value: valueOf(el) };
  }

  throw new Error(`${describe(el)} is not a form field. For custom widgets (dropdowns, listboxes), click them with the computer tool instead.`);
}

// ---------- file upload ----------

export function uploadFiles(args: { ref?: string; x?: number; y?: number; files: { name: string; type: string; base64: string }[] }): any {
  let el: Element | null = args.ref ? resolveRef(args.ref) : elementAt(args.x!, args.y!);
  if (!el)
    throw new Error('No element found for file_upload.');
  const dt = new DataTransfer();
  for (const f of args.files) {
    const bin = atob(f.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    dt.items.add(new File([bytes], f.name, { type: f.type || 'application/octet-stream' }));
  }
  const input = (el instanceof HTMLInputElement && el.type === 'file') ? el : (el.querySelector?.('input[type=file]') as HTMLInputElement | null) || ((el as HTMLLabelElement).control as HTMLInputElement | null);
  if (input && input.type === 'file') {
    input.files = dt.files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return { target: describe(input), files: Array.from(input.files || []).map(f => `${f.name} (${f.size} bytes)`) };
  }
  // Drop zone
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  let taken = false; // a drop zone cancels these events, or the browser would open the file itself
  for (const type of ['dragenter', 'dragover', 'drop'])
    taken = !el.dispatchEvent(new DragEvent(type, { ...mouseInit(cx, cy, NO_MODS, 0, 0, 0), dataTransfer: dt })) || taken;
  if (!taken)
    throw new Error(`${describe(el)} is not a file input and did not react to files dropped on it, so most likely nothing was attached. Check the page, then look for the page's file input (find: "file") and use its ref; it may only appear after a click on the button.`);
  return { target: describe(el), files: args.files.map(f => f.name), notes: ['No <input type=file> found there, so the files were dropped onto the element as a drag-and-drop.'] };
}

function isHtml5Draggable(el: Element | null) {
  const d = el?.closest?.('[draggable="true"]') as HTMLElement | null;
  return !!d;
}

/** Viewport point of a ref, in this frame's CSS pixels (used by trusted/BiDi input). */
export function refPoint(args: { ref: string }) {
  const p = pointForRef(args.ref);
  rememberBaseline(p.el);
  return { x: p.x, y: p.y, target: describe(p.el), prefix: getRefPrefix(), draggable: isHtml5Draggable(p.el) };
}

/** Which frame currently has keyboard focus (forwards into focused iframes). */
export async function focusInfo(args: { waitEditable?: boolean } = {}): Promise<any> {
  let fwd = focusedFrameForward();
  if (fwd)
    return fwd;
  let a = deepActiveElement();
  let waited = -1;
  // Trusted typing right after a click: give a dialog's field a moment to take focus (see typeText).
  if (args.waitEditable && !isEditable(a) && Date.now() - lastUiAction() < FOCUS_WAIT_RECENT_MS) {
    waited = await waitForEditableFocus(isEditable, FOCUS_WAIT_MS);
    fwd = focusedFrameForward();
    if (fwd)
      return fwd;
    a = deepActiveElement();
  }
  if (!args.waitEditable)
    rememberBaseline(a);
  return { prefix: getRefPrefix(), target: describe(a), editable: !!isEditable(a), ...(waited >= 0 ? { waited } : {}) };
}

/** Which frame and element a viewport point lands on (forwards into iframes). */
export function locate(args: { x: number; y: number }): any {
  const el = elementAt(args.x, args.y);
  const fwd = iframeForward(el, args.x, args.y);
  if (fwd)
    return fwd;
  rememberBaseline(el);
  return { x: args.x, y: args.y, target: describe(el), prefix: getRefPrefix(), draggable: isHtml5Draggable(el) };
}

void pointerDownAt;
