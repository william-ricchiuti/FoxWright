// Foxwright content script: injected on demand into tabs the agent controls.
import { takeSnapshot, findElements, setRefPrefix, getRefPrefix, resolveRef } from './snapshot';
import { clickConsequence, keysConsequence, typeConsequence, optionConsequence, sameConsequence, pressedBy, pressedByKey, isOnlyOne, type Consequence } from './consequence';
import * as input from './input';
import { pageText } from './text';
import { waitCheck, uiAfter } from './wait';
import { showActivity, hideActivity, dodgePill } from './overlay';
import { watchSecrets, isSecretInput, heldLength } from './secrets';

watchSecrets();
(globalThis as any).__foxwrightDescribe = input.describe; // see armClickProbe in tools.js
import { AGENT_WINDOW_MS, type Hooks } from './hooks';

declare const browser: any;

const g = globalThis as any;

function originOf(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol === 'http:' || u.protocol === 'https:')
      return u.origin;
    if (u.protocol === 'file:')
      return 'file://' + u.pathname.replace(/[^/]*$/, '');
    if (u.protocol === 'blob:')
      return originOf(u.pathname);
    return null;
  } catch {
    return null;
  }
}

/**
 * Origin of this document for the "same site as approved" check. about:blank and srcdoc frames
 * (rich editors like TinyMCE and CKEditor 4, webmail composers) have no origin in their URL:
 * they inherit their creator's, which is what the background computes too.
 */
function currentOrigin(): string | null {
  if (location.protocol !== 'about:')
    return originOf(location.href);
  if (self.origin && self.origin !== 'null')
    return self.origin;
  try {
    return originOf(window.parent.location.href); // file: parents give "null" above
  } catch {
    return null; // sandboxed: an opaque origin; its content came from the (approved) parent
  }
}

function hooks(): Hooks {
  return g.__foxwrightHooks;
}

function consoleDump(clear: boolean) {
  const h = hooks();
  const out = h.console.slice(-1000);
  if (clear)
    h.console.length = 0;
  return out;
}

function dialogsDump() {
  return hooks().dialogs.splice(0).slice(-20).map(d => ({ type: d.type, message: d.message.slice(0, 500), answer: d.answer }));
}

function frameOffset(args: { frameId: number }) {
  for (const f of Array.from(document.querySelectorAll('iframe, frame'))) {
    let id = -1;
    try {
      id = browser.runtime.getFrameId(f);
    } catch { /* ignore */ }
    if (id === args.frameId) {
      const r = f.getBoundingClientRect();
      const cs = getComputedStyle(f);
      return { x: r.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft), y: r.top + parseFloat(cs.borderTopWidth) + parseFloat(cs.paddingTop) };
    }
  }
  return null;
}

/** Border boxes (this frame's viewport, CSS px) of the given child frames, also inside shadow roots. */
function frameRects(args: { frameIds: number[] }) {
  const want = new Set(args.frameIds);
  const out: Record<number, { x: number, y: number, w: number, h: number }> = {};
  const walk = (root: Document | ShadowRoot) => {
    for (const el of Array.from(root.querySelectorAll('*'))) {
      if (/^(iframe|frame|object|embed)$/i.test(el.localName)) {
        let id = -1;
        try {
          id = browser.runtime.getFrameId(el as any);
        } catch { /* ignore */ }
        if (want.has(id)) {
          const r = el.getBoundingClientRect();
          out[id] = { x: r.left, y: r.top, w: r.width, h: r.height };
        }
      }
      const sr = (el as any).openOrClosedShadowRoot ?? el.shadowRoot;
      if (sr)
        walk(sr);
    }
  };
  walk(document);
  return out;
}

/**
 * Password and other secret fields that hold a value, as rectangles in this frame's viewport (CSS
 * px), including fields in open and closed shadow roots. Screenshots grey these out, so a password
 * the page (or the person) switched to plain text never shows in an image.
 */
function secretRects() {
  const out: { x: number, y: number, w: number, h: number }[] = [];
  const walk = (root: Document | ShadowRoot) => {
    for (const el of Array.from(root.querySelectorAll('*'))) {
      if (isSecretInput(el) && heldLength(el)) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0)
          out.push({ x: r.left, y: r.top, w: r.width, h: r.height });
      }
      const sr = (el as any).openOrClosedShadowRoot ?? el.shadowRoot;
      if (sr)
        walk(sr);
    }
  };
  walk(document);
  return out;
}

// ---------- permission checks reported to the background (it decides; see tabs.js/tools.js) ----------

const isFrameEl = (el: Element | null) => !!el && (el.tagName === 'IFRAME' || el.tagName === 'FRAME');
const hereOrigin = () => currentOrigin() || location.href;

/** Focus on a form control: there, reading keys (arrows, Home/End, PageUp/Down) change a value. */
function isControl(el: Element | null): boolean {
  if (!el)
    return false;
  if ((el as HTMLElement).isContentEditable)
    return true;
  return !!el.matches?.('input, select, textarea, [role=slider], [role=spinbutton], [role=radio], [role=radiogroup], [role=listbox], [role=combobox], [role=textbox], [role=option], [role=menuitemradio]');
}

// The element the person was last asked about, and whether it was the only one of its name then.
let asked: { id: number; target: Element | null; alone: boolean } | null = null;

/**
 * A consequence with an id for its element. It keeps the id of `approved` only if the person's answer
 * was about this very element: another row's "Delete" may have moved under the same point meanwhile.
 * A button the page drew anew counts as the same one if there was and is only one of that name.
 */
function judged(c: Consequence | null, target: Element | null, approved: any): Consequence | null {
  if (!c)
    return null;
  if (asked && approved?.id === asked.id && sameConsequence(c, approved) && (asked.target === target || asked.alone && isOnlyOne(target, c)))
    return { ...c, id: asked.id };
  asked = { id: Math.random(), target, alone: isOnlyOne(target, c) };
  return { ...c, id: asked.id };
}

/** Stop and ask about `c`, unless the person has allowed it. */
function askAbout(c: Consequence | null, target: Element | null, approved: any): any {
  const j = judged(c, target, approved);
  return j && j.id !== approved?.id ? { needsConfirm: j } : null;
}

/** With args.guard set: a consequential target that the person hasn't approved stops the command. */
function guardClick(a: any): any {
  if (!a.guard)
    return null;
  let el: Element | null;
  if (a.ref)
    el = resolveRef(a.ref);
  else {
    el = input.elementAt(a.x, a.y);
    if (isFrameEl(el))
      return null; // forwarded into the frame, which checks its own element
  }
  if (el && input.isOff(el))
    return null; // nothing to ask about: the click itself says that it's disabled
  return askAbout(clickConsequence(el, hereOrigin()), pressedBy(el), a.approved);
}

function guardFocused(a: any, kind: 'key' | 'type'): any {
  if (!a.guard)
    return null;
  const el = input.deepActiveElement();
  if (isFrameEl(el))
    return null;
  const text = kind === 'type' && input.typedAsOnePiece(el, String(a.text ?? '')) ? '' : a.text; // presses no Enter
  const c = kind === 'key' ? keysConsequence(a.text, a.repeat, el, hereOrigin()) : typeConsequence(text, el, hereOrigin());
  return askAbout(c, pressedByKey(el, hereOrigin()), a.approved);
}

/** form_input on a toggle that isn't a native checkbox (a switch, a menu item) presses it like a click does. */
function guardForm(a: any): any {
  if (!a.guard)
    return null;
  const el = resolveRef(a.ref);
  if (!el || el instanceof HTMLSelectElement)
    return null;
  const value = Array.isArray(a.value) ? a.value.join(', ') : String(a.value ?? '');
  // A custom combobox: form_input opens it and clicks the option matching the value.
  const combo = (el.getAttribute('role') === 'combobox')
    || (el instanceof HTMLInputElement && (el.getAttribute('aria-autocomplete') === 'list' || el.getAttribute('aria-haspopup') === 'listbox'))
    || (el instanceof HTMLButtonElement && el.getAttribute('aria-haspopup') === 'listbox');
  let c = null;
  if (combo && typeof a.value !== 'boolean')
    c = optionConsequence(value, hereOrigin()) || typeConsequence(value, el, hereOrigin());
  // A rich-text editor gets Enter between lines (Shift+Enter where it looks like a chat or comment
  // box; some send on that too, so this asks either way).
  else if ((el as HTMLElement).isContentEditable)
    c = typeConsequence(value, el, hereOrigin());
  else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)
    return null;
  else if (['checkbox', 'switch', 'radio', 'menuitemcheckbox'].includes(el.getAttribute('role') || ''))
    c = clickConsequence(el, hereOrigin());
  return askAbout(c, el, a.approved);
}

const handlers: Record<string, (args: any) => any> = {
  ping: () => ({ pong: true, url: location.href, prefix: getRefPrefix() }),
  viewport: () => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio, scrollX: scrollX, scrollY: scrollY }),
  snapshot: (a) => takeSnapshot(a),
  // The viewport comes along so the background doesn't need a second round trip to scale coordinates.
  find: (a) => ({ ...findElements(a.query), viewport: { width: innerWidth, height: innerHeight } }),
  click: (a) => guardClick(a) || input.click(a),
  hover: (a) => input.hover(a),
  type: (a) => input.typeText(a, () => guardFocused(a, 'type')),
  // On a read-only site, reading keys may not reach a form control that focus moves to part-way.
  key: (a) => input.checkKeys(a.text) && guardFocused(a, 'key') || input.pressKeys(a, a.readOnlyKeys ? () => isControl(input.deepActiveElement()) : undefined),
  scroll: (a) => input.scroll(a),
  scrollTo: (a) => input.scrollTo(a),
  drag: (a) => input.drag(a),
  formInput: (a) => guardForm(a) || input.formInput(a, a.guard ? (opt: Element) => {
    const c = clickConsequence(opt, hereOrigin());
    // Asked by the value alone, before the list was open: the option of that name is what was meant.
    if (asked?.target === resolveRef(a.ref) && a.approved?.id === asked.id && sameConsequence(c, a.approved))
      return null;
    return askAbout(c, opt, a.approved);
  } : undefined),
  upload: (a) => input.uploadFiles(a),
  refPoint: (a) => {
    const r: any = input.refPoint(a);
    // Some controls stack a sibling over the part the outline names (a select's placeholder under
    // its input box): a click there goes to the sibling, as it would for a person. Say so, so the
    // click check doesn't call that a miss. An unrelated overlay shares no small parent with it.
    try {
      const el = resolveRef(a.ref);
      const hit = r && !r.forward ? input.elementAt(r.x, r.y) : null;
      if (el && hit && hit !== el && !el.contains(hit) && !hit.contains(el)) {
        let lca: Element | null = hit.parentElement;
        while (lca && !lca.contains(el))
          lca = lca.parentElement;
        const area = (e: Element) => {
          const b = e.getBoundingClientRect();
          return b.width * b.height;
        };
        if (lca && lca !== document.body && lca !== document.documentElement && area(lca) <= 8 * Math.max(area(el), 400))
          r.partOf = input.describe(hit);
      }
    } catch { /* only a hint */ }
    if (a.guard)
      r.conseq = judged(clickConsequence(resolveRef(a.ref), hereOrigin()), pressedBy(resolveRef(a.ref)), a.approved);
    return r;
  },
  locate: (a) => {
    const r = input.locate(a);
    if (a.guard && !r.forward) {
      const el = input.elementAt(a.x, a.y), c = clickConsequence(el, hereOrigin());
      // A drag that ends on the same button is a click to Firefox; one that ends elsewhere isn't.
      const elsewhere = a.drag && !sameConsequence(c, clickConsequence(input.elementAt(a.x + a.drag.dx, a.y + a.drag.dy), hereOrigin()));
      r.conseq = elsewhere ? null : judged(c, pressedBy(el), a.approved);
    }
    return r;
  },
  focusInfo: async (a) => {
    const r = await input.focusInfo(a);
    if (r.forward)
      return r;
    const el = input.deepActiveElement();
    r.control = isControl(el);
    if (a.guard)
      r.conseq = judged(a.guard.action === 'type' ? typeConsequence(a.guard.text, el, hereOrigin()) : keysConsequence(a.guard.text, a.guard.repeat, el, hereOrigin()), pressedByKey(el, hereOrigin()), a.approved);
    return r;
  },
  waitCheck: (a) => waitCheck(a),
  uiAfter: () => uiAfter(),
  frameOffset: (a) => frameOffset(a),
  frameRects: (a) => frameRects(a),
  secretRects: () => secretRects(),
  dodgePill: (a) => dodgePill(a.x, a.y),
  pageText: (a) => pageText(a),
  console: (a) => consoleDump(!!a.clear),
  dialogs: () => dialogsDump(),
  dialogPolicy: (a) => {
    const ms = typeof a.ms === 'number' && a.ms > 0 ? Math.min(a.ms, 600000) : 60000;
    hooks().next = { accept: !!a.accept, text: typeof a.text === 'string' ? a.text : undefined, until: Date.now() + ms, prompt: typeof a.text === 'string' };
    return true;
  },
  activity: (a) => {
    if (a.on === false)
      hideActivity();
    else
      showActivity(a.ms, typeof a.label === 'string' ? a.label : undefined);
    return true;
  },
};

// Settles when every command under way has ended (null: none is).
let running: Promise<unknown> | null = null;
let stops = 0; // how many times Stop (or a call's cancellation) has arrived

if (!g.__foxwrightContent) {
  g.__foxwrightContent = true;
  browser.runtime.onMessage.addListener((msg: any) => {
    if (!msg || msg.foxwright !== true)
      return undefined;
    if (typeof msg.prefix === 'string')
      setRefPrefix(msg.prefix);
    const here = currentOrigin();
    const opaqueChild = here === null && location.protocol === 'about:' && window !== window.top;
    if (msg.expectOrigin && here !== msg.expectOrigin && !opaqueChild)
      return Promise.resolve({ ok: false, error: `This frame is now showing ${here || location.href}, not ${msg.expectOrigin} (it navigated). Call the tool again.` });
    if (msg.cmd === 'cancel') {
      stops++;
      input.setCancelled(true);
      // Stop (or a call the AI client gave up on): an answer prepared for the next dialog is void too.
      try {
        hooks().next = null;
      } catch { /* hooks not installed in this frame */ }
      return Promise.resolve({ ok: true, result: true });
    }
    const h = handlers[msg.cmd];
    if (!h)
      return Promise.resolve({ ok: false, error: `Unknown content command ${msg.cmd}` });
    // The agent is working in this tab: answer dialogs automatically until shortly after.
    const agentWork = msg.cmd !== 'ping' && msg.cmd !== 'activity';
    if (agentWork)
      hooks().agentUntil = Date.now() + AGENT_WINDOW_MS;
    const seen = stops;
    const waited = () => (typeof msg.sentAt === 'number' ? Date.now() - msg.sentAt : 0);
    const run = async () => {
      if (stops !== seen) // Stop came while this command waited for the one before it
        return { ok: false, error: 'Stopped: the user paused Foxwright.' };
      if (waited() > msg.timeoutMs) // the background has said that this command didn't get an answer
        return { ok: false, error: 'The page was busy for too long, so Foxwright did not do this any more.' };
      input.setCancelled(false);
      try {
        return { ok: true, result: await h(msg.args || {}) };
      } catch (e: any) {
        return { ok: false, error: e?.message || String(e) };
      } finally {
        if (agentWork)
          hooks().agentUntil = Date.now() + AGENT_WINDOW_MS;
      }
    };
    // A cancelled command that is still winding down ends first: clearing its mark now would let it
    // carry on typing beside this one.
    const before: Promise<unknown>[] = [];
    if (running && input.isCancelled())
      before.push(Promise.race([running, new Promise(r => setTimeout(r, 3000))]));
    // The page's own script held this command up: a Stop may be next in line behind it, so let that in first.
    if (waited() > 100)
      before.push(input.tick().catch(() => {}));
    const p = before.length ? Promise.all(before).then(run) : run();
    const mine: Promise<unknown> = Promise.all([running, p]).then(() => {
      if (running === mine)
        running = null;
    });
    running = mine;
    return p;
  });
}
