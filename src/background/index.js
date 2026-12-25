// Foxwright background (event page).
/* global browser */
import { VERSION, FULL, PAUSED_MSG, state, loadSettings, saveSettings, publicStatus, updateBadge, cleanSummary, noteAction, cleanName } from './state.js';
import { connect, reconnectNow, onRequest, send, getDoctorReport } from './native.js';
import { tools, adoptOpenedTab, clearApprovals } from './tools.js';
import { groupTabs, isAllowed, originOf, injectPageHooks, noteAgentActivity, forgetSite, noteGroupChange } from './tabs.js';
import { handlePromptMessage, denyAllPrompts, abandonPrompts, showQuestion } from './prompt.js';
import { startNetLog } from './netlog.js';
import { startUpdateGuard } from './update.js';
import { loadLog, flushLog, logEvent, describeForLog, resultOfError, logOrigin, readLog, clearLog, setLogEnabled, logEnabled } from './actionlog.js';

const NOT_RUN_MSG = 'Cancelled: the AI client stopped waiting for this call before Foxwright ran it. Nothing was done.';
const PUBLIC_TOOLS = new Set(['tabs_context_mcp', 'tabs_create_mcp', 'tabs_close_mcp', 'navigate', 'read_page', 'find', 'form_input', 'get_page_text', 'computer', 'javascript_tool', 'read_console_messages', 'read_network_requests', 'handle_dialog', 'resize_window', 'file_upload']);

// Everything waits for settings to load, so an early message can't act on (or save) defaults.
let markReady;
const ready = new Promise(r => { markReady = r; });

// ctl: { cancelled, onCancel } from native.js. The AI client may stop waiting for a call (it
// cancelled it, or disconnected) before the call has run.
onRequest(async (tool, args, ctl) => {
  await ready;
  // Stop ends what was sent before it, also what still waits its turn: a Resume doesn't bring it back.
  const gen = state.pauseGen;
  const stopped = () => state.paused || state.pauseGen !== gen;
  const fn = tools[tool];
  if (!fn || (!PUBLIC_TOOLS.has(tool) && !tool.startsWith('_')))
    throw new Error(`Unknown tool ${tool}`);
  // The second step of an upload (after the user approved it) is what the user knows as file_upload.
  const logTool = tool === '_upload_send' ? 'file_upload' : tool;
  const logged = !logTool.startsWith('_');
  // Where the action happens, for the activity log (origin only), read before the action runs.
  const where = logged && logEnabled() ? siteForLog(logTool, args) : null;
  if (state.paused && tool !== '_status' && tool !== '_pair_cancel') {
    if (logged)
      logAction(logTool, args, where, 'paused');
    throw new Error(PAUSED_MSG);
  }
  if (logged) {
    noteAgentActivity(args?.tabId);
    const own = cleanSummary(args?.action_summary);
    noteAction(args?.tabId, own || describeAction(logTool, args), !!own);
  }
  let result;
  try {
    // One command at a time per tab: two agents (or parallel tool calls) acting on the same tab
    // would otherwise interleave focus, typing and refs.
    result = await inTabQueue(tool, args?.tabId, () => {
      // Stop may have been pressed while this command waited behind another one.
      if (stopped() && tool !== '_status' && tool !== '_pair_cancel')
        throw new Error(PAUSED_MSG);
      // Nobody waits for this call any more: don't run it. (Once it runs it is left to finish,
      // except that a permission or confirmation window it waits on is closed as not answered.)
      if (ctl?.cancelled)
        throw new Error(NOT_RUN_MSG);
      const tabId = typeof args?.tabId === 'number' ? args.tabId : null;
      if (ctl) {
        const since = Date.now();
        // Close the windows this call waits on (not other calls'), and stop the page's input loop.
        ctl.onCancel = () => {
          // An unqueued read runs beside another call's action: that one's windows and input aren't its to end.
          if (!UNQUEUED.has(tool) || !state.live.has(tabId))
            abandonPrompts(tabId, since);
          if (tabId !== null && !UNQUEUED.has(tool))
            browser.tabs.sendMessage(tabId, { foxwright: true, cmd: 'cancel' }).catch(() => {});
        };
      }
      // What this request may still do is checked against the Stop count it was sent under.
      // (One request per tab: the unqueued read-only tools run beside an action and must not take its
      // place here, or a Stop or cancel meant for the action would no longer reach it.)
      const mine = { gen, ctl };
      if (tabId !== null && !UNQUEUED.has(tool))
        state.live.set(tabId, mine);
      return Promise.resolve().then(() => fn(args)).finally(() => {
        if (tabId !== null && state.live.get(tabId) === mine)
          state.live.delete(tabId);
      });
    });
  } catch (e) {
    if (logged)
      logAction(logTool, args, where, stopped() ? 'paused' : resultOfError(e));
    // Stopped part-way (wait, typing, a permission window closed by Stop): one message, which
    // tells the agent not to carry on.
    if (stopped() && !tool.startsWith('_'))
      throw new Error(PAUSED_MSG);
    throw friendlyTabError(e, args?.tabId);
  } finally {
    if (!tool.startsWith('_'))
      noteAgentActivity(args?.tabId);
  }
  // Stop pressed while this command ran: don't report success for an interrupted action.
  if (stopped() && !tool.startsWith('_')) {
    logAction(logTool, args, where, 'paused');
    throw new Error(PAUSED_MSG);
  }
  if (logged)
    logAction(logTool, args, where, 'allowed');
  return result;
});

/** The site an agent action is about (a promise of an origin or null), for the activity log. */
function siteForLog(tool, args = {}) {
  if (tool === 'navigate' && typeof args.url === 'string' && !/^(back|forward)$/.test(args.url))
    return Promise.resolve(logOrigin(args.url) || logOrigin('https://' + args.url));
  if (typeof args.tabId !== 'number')
    return Promise.resolve(null);
  // Only for tabs the agent may use: a call that names one of the person's own or private tabs is
  // refused, and must not leave that tab's site in the log. (The tab's own group number counts: the
  // list of tabs is empty right after the event page restarts. No number: Firefox without tab groups.)
  const ours = t => !t.incognito && (state.groupId !== null ? t.groupId === state.groupId : state.groupTabIds.has(t.id));
  return browser.tabs.get(args.tabId).then(t => (ours(t) ? logOrigin(t.url || '') : null), () => null);
}

function logAction(tool, args = {}, where, result) {
  const text = describeForLog(tool, args); // never the agent's own words: see actionlog.js
  if (!text)
    return;
  Promise.resolve(where).then((origin) => {
    logEvent({ kind: 'action', origin: origin || undefined, tabId: args.tabId, text, result });
  }, () => {});
}

/** Status for our own pages: the shared public status plus the activity-log setting and the open questions. */
function pageStatus() {
  return { ...publicStatus(), logEnabled: logEnabled(), questions: state.questions };
}

/** Foxwright's own one-line description of an agent action, for the popup when the agent gave none. */
function describeAction(tool, a = {}) {
  const at = Array.isArray(a.coordinate) ? ` at ${a.coordinate.map(Math.round).join(', ')}` : a.ref ? ` on ${a.ref}` : '';
  if (tool === 'computer') {
    if (a.action === 'type')
      return `Typed ${String(a.text ?? '').length} characters`;
    if (a.action === 'key')
      return `Pressed ${String(a.text ?? '').slice(0, 40)}`;
    if (['screenshot', 'zoom', 'wait', 'scroll_to'].includes(a.action))
      return '';
    return `${String(a.action || '').replace(/_/g, ' ')}${at}`;
  }
  if (tool === 'navigate')
    return /^(back|forward)$/.test(a.url || '') ? `Went ${a.url}` : `Opened ${String(a.url || '').replace(/^https?:\/\//, '').slice(0, 80)}`;
  if (tool === 'form_input')
    return `Filled ${a.ref || 'a field'}`;
  if (tool === 'file_upload')
    return `Uploaded ${Array.isArray(a.files) ? a.files.length : ''} file(s)`;
  if (tool === 'javascript_tool')
    return 'Ran JavaScript in the page';
  return '';
}



const tabQueues = new Map(); // tabId -> promise of the last queued command
// Read-only status probes don't need to wait behind a long action.
const UNQUEUED = new Set(['_status', 'tabs_context_mcp', 'tabs_create_mcp', 'read_console_messages', 'read_network_requests']);

function inTabQueue(tool, tabId, run) {
  if (typeof tabId !== 'number' || UNQUEUED.has(tool))
    return run();
  const prev = tabQueues.get(tabId) || Promise.resolve();
  const next = prev.catch(() => {}).then(run);
  const tail = next.catch(() => {});
  tabQueues.set(tabId, tail);
  tail.then(() => {
    if (tabQueues.get(tabId) === tail)
      tabQueues.delete(tabId);
  });
  return next;
}

function friendlyTabError(e, tabId) {
  const m = String(e?.message || e);
  if (/Invalid tab ID|No tab with id|tab.*(closed|removed)/i.test(m) && !/^Tab \d+ /.test(m))
    return new Error(`Tab ${tabId ?? ''} was closed (by the user or the page) while Foxwright was using it. Call tabs_context_mcp to see the open tabs.`.replace('Tab  ', 'The tab '));
  return e;
}


// ---------- messages from the popup and in-page UI ----------
const OWN_PAGES = ['popup/', 'welcome/', 'log/'];
function isOwnPage(sender) {
  return sender?.id === browser.runtime.id && typeof sender.url === 'string' && OWN_PAGES.some(p => sender.url.startsWith(browser.runtime.getURL(p)));
}

async function openProblemReport() {
  const [doctor, info] = await Promise.all([
    getDoctorReport(),
    browser.runtime.getBrowserInfo(),
  ]);
  const extension = `Foxwright ${VERSION}${FULL ? ' (Full build)' : ''}`;
  const inputMode = state.bidi ? 'Trusted (WebDriver BiDi)' : 'Synthetic events';
  const firefox = `${info.name || 'Firefox'} ${info.version}`;
  const fallback = state.connected
    ? 'The connected helper could not provide a shareable doctor report.'
    : 'The Foxwright helper was not connected when this report was opened.';
  const report = doctor || `${fallback}\nRun npx foxwright-firefox@latest doctor --share in a terminal and paste the output here.`;
  const url = new URL('https://github.com/william-ricchiuti/FoxWright/issues/new');
  url.search = new URLSearchParams({
    template: 'bug.yml',
    versions: extension,
    firefox,
    doctor: `${extension}\n${firefox}\nInput mode: ${inputMode}\n\n${report}`,
  }).toString();
  await browser.tabs.create({ url: url.href });
  return true;
}

async function pauseAgent() {
  state.paused = true;
  state.pauseGen++; // what was approved before this Stop stays stopped, even after Resume
  // First, before anything that can wait or fail: real input ends only when the MCP server hears this.
  try {
    send({ type: 'event', event: 'paused' });
  } catch { /* the helper has just gone; the rest of Stop still has to happen */ }
  clearApprovals();
  // Stop work already in progress, not just new commands: open permission windows are denied
  // and content scripts abandon typing/drag loops at their next step.
  denyAllPrompts();
  for (const id of new Set([...state.groupTabIds, ...state.live.keys()])) // also a tab dragged out of the group mid-action
    browser.tabs.sendMessage(id, { foxwright: true, cmd: 'cancel' }).catch(() => {});
  try {
    await saveSettings();
  } finally {
    await updateBadge();
  }
}

browser.runtime.onMessage.addListener(async (msg, sender) => {
  if (!msg || typeof msg.kind !== 'string')
    return undefined;
  await ready;
  if (msg.kind === 'prompt-details' || msg.kind === 'prompt-answer')
    return handlePromptMessage(msg, sender);
  // In-page Stop button (only its trusted clicks send this).
  if (msg.kind === 'user-stop' && sender.tab) {
    await pauseAgent();
    return true;
  }
  // Everything else must come from one of our own pages (the toolbar popup, also when opened in
  // a tab), never from a content script: those report the web page's URL as sender.url.
  if (!isOwnPage(sender))
    return undefined;
  switch (msg.kind) {
    case 'report-problem':
      if (sender.url === browser.runtime.getURL('popup/popup.html'))
        return openProblemReport();
      return undefined;
    case 'status':
      if (!state.connected && msg.initial)
        reconnectNow(); // only when the popup opens: its 1.5 s refresh must not reset the reconnect backoff
      await groupTabs();
      return pageStatus();
    case 'pause':
      await pauseAgent();
      return pageStatus();
    case 'resume':
      state.paused = false;
      break;
    case 'setMode':
      if (!state.managedMode)
        state.mode = msg.mode === 'all' ? 'all' : 'ask';
      break;
    case 'removeSite':
      forgetSite(msg.origin); // every approval of the site: always, session, 1 hour, read-only
      break;
    case 'setConfirmActions':
      if (!state.managedConfirm)
        state.confirmActions = msg.on === true;
      break;
    case 'show-question':
      await showQuestion(msg.id).catch(() => {}); // answered or closed in the meantime
      return pageStatus();
    case 'reconnect':
      reconnectNow();
      return pageStatus();
    case 'log-read':
      await flushLog();
      return readLog();
    case 'log-clear':
      await clearLog();
      return readLog();
    case 'log-enable':
      await setLogEnabled(!!msg.enabled);
      return readLog();
    case 'open-page':
      if (msg.page === 'welcome' || msg.page === 'log')
        await openOwnPage(msg.page);
      return true;
    case 'setName':
      state.browserName = cleanName(msg.name) || state.productName;
      send({ type: 'name', name: state.browserName });
      break;
    default:
      return undefined;
  }
  await saveSettings();
  await updateBadge();
  return pageStatus();
});

// ---------- keep group bookkeeping fresh ----------
let refreshTimer = null;
function refreshSoon() {
  clearTimeout(refreshTimer);
  // After settings have loaded: before that, the group id isn't known yet, and re-adopting the group saves settings.
  refreshTimer = setTimeout(() => ready.then(() => groupTabs()).catch(() => {}), 200);
}
browser.tabs.onUpdated.addListener((tabId, info) => {
  if ('groupId' in info)
    noteGroupChange(tabId, info.groupId);
  if ('groupId' in info || 'status' in info)
    refreshSoon();
});
browser.tabs.onRemoved.addListener(refreshSoon);
browser.tabs.onCreated.addListener(async (tab) => {
  // Pages opened from an agent tab (popups, target=_blank) join the agent's group.
  if (tab.openerTabId != null && state.groupTabIds.has(tab.openerTabId) && tab.groupId !== state.groupId) {
    try {
      await adoptOpenedTab(tab.id);
    } catch { /* ignore */ }
  }
  refreshSoon();
});

// Capture console output from the very start of page loads in agent tabs, on approved sites only.
browser.webNavigation.onCommitted.addListener((d) => {
  const o = originOf(d.url);
  if (state.groupTabIds.has(d.tabId) && o && isAllowed(o, d.tabId))
    injectPageHooks(d.tabId, d.frameId);
});

// Keyboard shortcut (Alt+Shift+K by default): pause the agent. Extension-owned, so pages can't block it.
browser.commands.onCommand.addListener(async (command) => {
  await ready;
  if (command === 'pause-agent')
    await pauseAgent();
});

startNetLog();
startUpdateGuard();

// Wake up periodically so a missing/crashed helper is retried even after idle unload.
browser.alarms.create('foxwright-reconnect', { periodInMinutes: 1 });
browser.alarms.onAlarm.addListener((a) => {
  if (a.name === 'foxwright-reconnect' && !state.connected)
    reconnectNow();
});

/** Open (or focus) one of our pages in a tab: 'welcome' (setup help) or 'log' (activity). */
export async function openOwnPage(page) {
  const url = browser.runtime.getURL(`${page}/${page}.html`);
  const open = (await browser.tabs.query({}).catch(() => [])).find(t => t.url === url || t.url?.startsWith(url + '#'));
  if (open) {
    await browser.tabs.update(open.id, { active: true });
    await browser.windows.update(open.windowId, { focused: true }).catch(() => {});
    return;
  }
  await browser.tabs.create({ url });
}

browser.runtime.onStartup.addListener(() => {});
// First install only (not updates): show the setup page, once per profile.
browser.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason !== 'install')
    return;
  const { welcomeShown } = await browser.storage.local.get({ welcomeShown: false });
  if (welcomeShown)
    return;
  await browser.storage.local.set({ welcomeShown: true });
  await openOwnPage('welcome').catch(() => {});
});
// Write any batched log entries before the event page unloads.
browser.runtime.onSuspend?.addListener(() => {
  flushLog();
});

(async () => {
  await loadSettings();
  await loadLog();
  markReady();
  await groupTabs().catch(() => {});
  await updateBadge();
  connect();
})();
