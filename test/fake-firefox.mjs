// A stand-in for the `browser` API, just big enough to load the real background script
// (src/background/index.js, unmodified) in Node and send it tool calls the way the helper does.
// It proves what Foxwright's own code does with what Firefox tells it. It does not prove that
// Firefox behaves like this: that is what the e2e suites are for.
//
//   const ff = fakeFirefox({ local: { allowed: ['https://a.test'] } });
//   ff.onContent = async (tabId, msg, { frameId }) => ({ ok: true, result: ... });
//   await ff.load();
//   const { text, error } = await ff.call('computer', { tabId: 1, action: 'screenshot' });
//
// One per process: the background script keeps its state in module variables.
export const sleep = ms => new Promise(r => setTimeout(r, ms));

function event() {
  const listeners = [];
  return {
    addListener: f => listeners.push(f),
    removeListener: (f) => { const i = listeners.indexOf(f); if (i >= 0) listeners.splice(i, 1); },
    fire: (...a) => listeners.map(f => f(...a)),
  };
}

export function fakeFirefox({ local = {}, managed = {} } = {}) {
  const events = {};
  const ev = name => (events[name] ||= event());
  const ff = {
    events,
    tabs: new Map(), // id -> tab
    frames: new Map(), // tab id -> [{ frameId, parentFrameId, url }]
    windows: [], // permission windows opened, newest last
    sent: [], // messages to the helper
    calls: [], // [api name, ...arguments] of the calls worth checking
    zoom: 1,
    onContent: async () => ({ ok: true, result: true }), // answers content-script messages
    onWindow: () => {}, // called with each window Foxwright opens
    capture: async () => { throw new Error('set ff.capture'); },
  };
  ff.addTab = (id, url, more = {}) => {
    ff.tabs.set(id, { id, url, title: `Tab ${id}`, status: 'complete', groupId: 7, windowId: 1, incognito: false, active: true, width: 1280, height: 720, ...more });
    ff.frames.set(id, [{ frameId: 0, parentFrameId: -1, url }]);
  };
  ff.go = (id, url) => { // the tab shows another page
    ff.tabs.get(id).url = url;
    ff.frames.set(id, [{ frameId: 0, parentFrameId: -1, url }]);
  };
  const area = (store) => ({
    get: async (d) => {
      const out = Array.isArray(d) ? {} : { ...d };
      for (const k of Array.isArray(d) ? d : Object.keys(d))
        if (k in store)
          out[k] = structuredClone(store[k]);
      return out;
    },
    set: async (o) => { Object.assign(store, structuredClone(o)); },
  });
  const waiting = new Map();
  const fromHelper = event();
  let nextId = 0;
  const tab = (id) => {
    const t = ff.tabs.get(id);
    if (!t)
      throw new Error(`Invalid tab ID: ${id}`);
    return { ...t };
  };
  globalThis.browser = {
    runtime: {
      id: 'foxwright-test', getURL: p => `moz-extension://test/${p}`, getBrowserInfo: async () => ({ name: 'Firefox', version: '160.0' }),
      connectNative: () => ({
        onMessage: fromHelper, onDisconnect: ev('disconnect'), disconnect() {},
        postMessage: (m) => { ff.sent.push(m); waiting.get(m.id)?.(m); waiting.delete(m.id); },
      }),
      onMessage: ev('message'), onStartup: ev('startup'), onInstalled: ev('installed'), onSuspend: ev('suspend'), onUpdateAvailable: ev('update'),
    },
    storage: { local: area({ ...local }), session: area({ groupId: 7 }), managed: area(managed) },
    tabs: {
      get: async id => tab(id), query: async () => [...ff.tabs.values()].map(t => ({ ...t })),
      update: async (id, o) => { ff.calls.push(['tabs.update', id, o]); return tab(id); },
      create: async (o) => { ff.calls.push(['tabs.create', o]); return { id: 900, ...o }; },
      remove: async (id) => { ff.tabs.delete(id); }, group: async () => 7,
      getZoom: async () => ff.zoom,
      captureTab: async (id, o) => { ff.calls.push(['tabs.captureTab', id, o]); return ff.capture(id, o); },
      sendMessage: async (id, m, o = {}) => ff.onContent(id, m, o),
      onUpdated: ev('tabUpdated'), onRemoved: ev('tabRemoved'), onCreated: ev('tabCreated'),
    },
    tabGroups: { get: async id => ({ id, windowId: 1 }), query: async () => [], update: async () => ({}) },
    windows: {
      get: async () => ({ incognito: false }), getAll: async () => [], getLastFocused: async () => ({ id: 1, incognito: false }), update: async () => ({}), remove: async () => {},
      create: async (o) => {
        const w = { id: 100 + ff.windows.length, ...o };
        ff.windows.push(w);
        setTimeout(() => ff.onWindow(w), 0);
        return w;
      },
      onRemoved: ev('windowRemoved'),
    },
    webNavigation: {
      getFrame: async ({ tabId, frameId }) => ff.frames.get(tabId)?.find(f => f.frameId === frameId) || null,
      getAllFrames: async ({ tabId }) => (ff.frames.get(tabId) || []).map(f => ({ ...f })),
      onBeforeNavigate: ev('beforeNavigate'), onCommitted: ev('committed'), onDOMContentLoaded: ev('domLoaded'), onCompleted: ev('navCompleted'), onErrorOccurred: ev('navError'),
    },
    webRequest: { onBeforeRequest: ev('beforeRequest'), onCompleted: ev('requestCompleted'), onHeadersReceived: ev('headers'), onErrorOccurred: ev('requestError') },
    scripting: { executeScript: async () => [{ result: 'existing' }] },
    permissions: { contains: async () => true },
    commands: { onCommand: ev('command') },
    alarms: { create() {}, clear() {}, onAlarm: ev('alarm') },
    action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, setTitle: async () => {} },
  };
  ff.load = async () => {
    await import('../src/background/index.js');
    await sleep(20);
  };
  /** Send a tool call; resolves to { text, content, error } like the helper sees it. */
  ff.call = (tool, args) => {
    const id = `t${++nextId}`;
    const p = new Promise(r => waiting.set(id, r)).then((m) => {
      const content = m.result?.content || [];
      return { text: content.filter(c => c.type === 'text').map(c => c.text).join('\n'), content, data: m.result?.data, error: m.error ? String(m.error.message || m.error) : '' };
    });
    fromHelper.fire({ type: 'request', id, tool, args });
    p.id = id;
    return p;
  };
  /** Any other message from the helper, e.g. a cancelled call. */
  ff.helperSays = m => fromHelper.fire(m);
  /** Press a button in a permission window. */
  ff.answer = (w, answer, readOnly = false) => events.message.fire({ kind: 'prompt-answer', id: new URL(w.url).searchParams.get('id'), answer, readOnly }, { url: w.url, id: 'foxwright-test' });
  ff.windowText = w => new URL(w.url).searchParams;
  ff.stop = () => events.command.fire('pause-agent');
  ff.resume = () => events.message.fire({ kind: 'resume' }, { id: 'foxwright-test', url: 'moz-extension://test/popup/popup.html' });
  return ff;
}

/** A small test runner in the style of the other offline suites. */
export function offlineRunner(title) {
  let failed = 0, passed = 0;
  console.log(title);
  return {
    async test(name, fn) {
      try {
        await fn();
        passed++;
        console.log(`  ✓ ${name}`);
      } catch (e) {
        failed++;
        console.log(`  ✗ ${name}\n      ${String(e?.message || e).split('\n').join('\n      ')}`);
      }
    },
    finish() {
      console.log(failed ? `\n${failed} failed, ${passed} passed` : `\n${passed}/${passed} passed`);
      process.exit(failed ? 1 : 0);
    },
  };
}
export const expect = (c, m) => { if (!c) throw new Error(m || 'failed'); };
