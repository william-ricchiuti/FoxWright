// Shared background state + settings persistence.
/* global browser */
import { versionNotes } from './compat.js';

export const FULL = typeof __FOXWRIGHT_FULL__ !== 'undefined' ? __FOXWRIGHT_FULL__ : false;
export const VERSION = typeof __FOXWRIGHT_VERSION__ !== 'undefined' ? __FOXWRIGHT_VERSION__ : '0.0.0';

export const PAUSED_MSG = 'Foxwright is paused: the user pressed Stop. Do not continue browser actions. Ask the user to click Resume in the Foxwright toolbar popup if they want you to carry on.';
export const CANCELLED_MSG = 'Cancelled: the AI client stopped waiting for this call, so Foxwright did not carry on with it. Check the page (read_page or a screenshot) before calling it again.';

/**
 * Throw unless the request working in `tabId` may still act: Foxwright isn't paused, Stop wasn't
 * pressed since the request started (a Resume doesn't bring back what was approved before the
 * Stop), and the AI client hasn't given up on it. Called right before anything reaches the page.
 */
export function assertLive(tabId) {
  if (state.paused)
    throw new Error(PAUSED_MSG);
  const r = state.live.get(tabId);
  if (r && r.gen !== state.pauseGen)
    throw new Error(PAUSED_MSG);
  if (r?.ctl?.cancelled)
    throw new Error(CANCELLED_MSG);
}

export const state = {
  // native connection
  connected: false,
  connecting: false,
  lastError: null,
  clients: 0,
  bidi: false,
  // user controls
  paused: false,
  // Counts Stops. Work that started (or was approved) before a Stop belongs to an older count and
  // may not act any more, even after Resume (see assertLive).
  pauseGen: 0,
  // tabId -> { gen, ctl } of the request running in that tab (see index.js inTabQueue)
  live: new Map(),
  // How long "answer the next dialog" from handle_dialog stays valid (policy dialogPolicySec).
  dialogPolicyMs: 60000,
  mode: 'ask', // 'ask' = ask per site, 'all' = allow all sites
  allowed: [], // origins allowed forever
  sessionAllowed: [], // origins allowed until Firefox restarts
  // agent tab group
  groupId: null,
  groupTabIds: new Set(),
  lastActivity: 0,
  managedMode: false,
  managedAllowed: [],
  promptTimeoutMs: 120000,
  confirmUploads: true,
  // per-site access levels, time-limited approvals and action confirmation (see tabs.js levelOf)
  readOnly: [], // origins in `allowed` approved for reading only
  sessionReadOnly: [], // origins in `sessionAllowed` approved for reading only
  timed: {}, // origin -> { until (ms since epoch), level: 'read' | 'full' }: "Allow for 1 hour"
  managedReadOnly: [], // policy "allowedReadOnly": preset read-only approvals
  confirmActions: false, // ask before the agent submits a form or presses a consequential button
  managedConfirm: false, // confirmActions is set by policy (the popup can't change it)
  // which Firefox this is, when several are connected to Foxwright (stored per profile)
  browserId: '',
  browserName: 'Firefox',
  // the browser's own product name (runtime.getBrowserInfo): "Firefox", or "Zen", "LibreWolf"…
  // for Firefox-based browsers. The default for browserName, and what the setup page calls it.
  productName: 'Firefox',
  // what the agent did lately (shown in the popup and the in-page pill); memory only
  recentActions: [], // [{ at, tabId, text, own }] newest first, at most 12
  questions: [], // [{ id, type, origin }] permission windows waiting for an answer, oldest first (prompt.js)
  labels: new Map(), // tabId -> { text, at }: the latest action summary, for the in-page pill
  // --- connection details for the popup and the welcome page (onboarding) ---
  helperVersion: null, // the connected helper's version (from hello-ack; older helpers don't say)
  errorKind: null, // why the helper isn't connected: 'not-installed' | 'exited' | 'helper-error' | null
  oldClientAt: 0, // when the helper last refused an AI client's pre-0.8 MCP server (native.js)
};

const RECENT_MAX = 12;
/** Clean up an agent-written summary: one line, no control characters, at most 120 characters. */
export function cleanSummary(s) {
  if (typeof s !== 'string')
    return '';
  const t = s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > 120 ? t.slice(0, 119) + '…' : t;
}

/** Note an agent action. `own` = the agent's own words (action_summary), else Foxwright's description. */
export function noteAction(tabId, text, own) {
  if (!text)
    return;
  state.recentActions.unshift({ at: Date.now(), tabId: typeof tabId === 'number' ? tabId : null, text, own: !!own });
  state.recentActions.length = Math.min(state.recentActions.length, RECENT_MAX);
  if (typeof tabId === 'number')
    state.labels.set(tabId, { text, at: Date.now() });
}

// saveSettings writes every setting from memory, so it must never run ahead of loadSettings:
// it would store the defaults over the user's approved sites, access mode and Stop.
let markLoaded;
const loaded = new Promise(r => { markLoaded = r; });

export async function loadSettings() {
  const local = await browser.storage.local.get({ mode: 'ask', allowed: [], allowedRead: [], browserId: '', browserName: '', paused: false, readOnly: [], timed: {}, confirmActions: false });
  state.browserId = /^[a-f0-9]{12}$/.test(local.browserId) ? local.browserId : [...crypto.getRandomValues(new Uint8Array(6))].map(b => b.toString(16).padStart(2, '0')).join('');
  // Never let the product name hold up loading the settings: fall back to "Firefox".
  state.productName = cleanName(await Promise.resolve().then(() => browser.runtime?.getBrowserInfo?.()).then(i => i?.name, () => '')) || 'Firefox';
  // Before 0.8.3 every browser stored the default name "Firefox", so a Zen or LibreWolf profile
  // showed up as "Firefox" to the agent. Treat that stored default as unset.
  const stored = cleanName(local.browserName);
  state.browserName = stored && stored !== 'Firefox' ? stored : state.productName;
  if (state.browserId !== local.browserId)
    await browser.storage.local.set({ browserId: state.browserId });
  state.mode = local.mode === 'all' ? 'all' : 'ask';
  // Stored apart (see saveSettings): `allowed` holds only full-access sites, `allowedRead` the
  // read-only ones. 0.8.0 kept read-only sites in `allowed` too, marked by `readOnly`: still read,
  // and rewritten in the new form below.
  const strings = (v) => (Array.isArray(v) ? v.filter(o => typeof o === 'string') : []);
  const storedRead = strings(local.allowedRead);
  const legacyRead = strings(local.readOnly);
  state.allowed = [...new Set([...(Array.isArray(local.allowed) ? local.allowed : []), ...storedRead])];
  state.readOnly = [...new Set([...legacyRead, ...storedRead])].filter(o => state.allowed.includes(o));
  if (legacyRead.length)
    await browser.storage.local.set(storedApprovals()).catch(() => {});
  state.timed = cleanTimed(local.timed);
  state.confirmActions = local.confirmActions === true;
  // Stop stays in force across a Firefox restart or an extension update, until the user resumes.
  state.paused = !!local.paused;
  // Administrators (and test profiles) can preset site access with an enterprise policy:
  // policies.json → "3rdparty": { "Extensions": { "<extension id>": { "mode": "all", "allowed": [...] } } }
  try {
    const managed = await browser.storage.managed.get(['mode', 'allowed', 'promptTimeoutSec', 'confirmUploads', 'allowedReadOnly', 'confirmActions', 'dialogPolicySec']);
    if (managed.mode === 'all' || managed.mode === 'ask') {
      state.mode = managed.mode;
      state.managedMode = true;
    }
    if (managed.confirmUploads === false)
      state.confirmUploads = false;
    if (typeof managed.promptTimeoutSec === 'number' && managed.promptTimeoutSec > 0)
      state.promptTimeoutMs = Math.min(150, managed.promptTimeoutSec) * 1000; // stays under the MCP call timeout
    if (typeof managed.dialogPolicySec === 'number' && managed.dialogPolicySec > 0)
      state.dialogPolicyMs = Math.min(600, managed.dialogPolicySec) * 1000;
    if (Array.isArray(managed.allowed))
      state.managedAllowed = managed.allowed.filter(o => typeof o === 'string');
    if (Array.isArray(managed.allowedReadOnly))
      state.managedReadOnly = managed.allowedReadOnly.filter(o => typeof o === 'string');
    if (typeof managed.confirmActions === 'boolean') {
      state.confirmActions = managed.confirmActions;
      state.managedConfirm = true;
    }
  } catch { /* no policy set */ }
  try {
    const sess = await browser.storage.session.get({ sessionAllowed: [], groupId: null, sessionReadOnly: [] });
    state.sessionAllowed = sess.sessionAllowed || [];
    state.sessionReadOnly = Array.isArray(sess.sessionReadOnly) ? sess.sessionReadOnly : [];
    state.groupId = sess.groupId ?? null;
  } catch { /* storage.session unavailable */ }
  markLoaded();
}

/** A browser name as the user typed it: one line, at most 40 characters. */
export function cleanName(s) {
  return typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) : '';
}

/**
 * "Always allow" approvals as stored. Read-only sites are kept out of `allowed`, in a key of their
 * own: a Foxwright from before 0.8 (someone installing an older version over this one) reads only
 * `allowed`, and would otherwise treat every read-only site as fully approved.
 */
function storedApprovals() {
  return {
    allowed: state.allowed.filter(o => !state.readOnly.includes(o)),
    allowedRead: state.allowed.filter(o => state.readOnly.includes(o)),
    readOnly: [], // the 0.8.0 form, no longer written
  };
}

export async function saveSettings() {
  await loaded;
  pruneTimed();
  await browser.storage.local.set({ mode: state.mode, ...storedApprovals(), browserName: state.browserName, paused: state.paused, timed: state.timed, confirmActions: state.confirmActions });
  try {
    await browser.storage.session.set({ sessionAllowed: state.sessionAllowed, groupId: state.groupId, sessionReadOnly: state.sessionReadOnly });
  } catch { /* ignore */ }
}

/** Time-limited approvals as stored: only well-formed entries that haven't expired. */
function cleanTimed(t) {
  const out = {};
  if (t && typeof t === 'object') {
    for (const [o, v] of Object.entries(t)) {
      // Never more than an hour from now: an approval given while the clock was wrong must not last for years.
      if (v && typeof v.until === 'number' && v.until > Date.now())
        out[o] = { until: Math.min(v.until, Date.now() + 60 * 60 * 1000), level: v.level === 'read' ? 'read' : 'full' };
    }
  }
  return out;
}

/** Drop expired "Allow for 1 hour" approvals. Returns true if any were removed. */
export function pruneTimed() {
  let changed = false;
  for (const [o, v] of Object.entries(state.timed)) {
    if (!(v.until > Date.now())) {
      delete state.timed[o];
      changed = true;
    }
  }
  return changed;
}

export function publicStatus() {
  pruneTimed();
  const notes = versionNotes({ connected: state.connected, version: VERSION, helperVersion: state.helperVersion, oldClientAt: state.oldClientAt });
  return {
    version: VERSION,
    full: FULL,
    connected: state.connected,
    lastError: state.lastError,
    clients: state.clients,
    bidi: state.bidi,
    paused: state.paused,
    mode: state.mode,
    managedMode: state.managedMode,
    managedAllowed: [...state.managedAllowed].sort(),
    allowed: [...state.allowed].sort(),
    sessionAllowed: [...state.sessionAllowed].sort(),
    readOnly: [...state.readOnly],
    sessionReadOnly: [...state.sessionReadOnly],
    managedReadOnly: [...state.managedReadOnly].sort(),
    timed: Object.entries(state.timed).map(([origin, v]) => ({ origin, until: v.until, level: v.level })).sort((a, b) => a.origin.localeCompare(b.origin)),
    confirmActions: state.confirmActions,
    managedConfirm: state.managedConfirm,
    groupTabs: state.groupTabIds.size,
    lastActivity: state.lastActivity,
    recentActions: state.recentActions.slice(0, 8),
    browserId: state.browserId,
    browserName: state.browserName,
    helperVersion: state.helperVersion,
    errorKind: state.errorKind,
    // What to say about versions, per direction, and about a refused old AI client (compat.js).
    versionNotes: notes,
    versionMismatch: notes.some(n => n.kind !== 'old-client'),
  };
}

export async function updateBadge() {
  let text = '', color = null, title;
  if (state.paused) {
    [text, color, title] = ['❚❚', '#c8321b', 'Foxwright: paused (click to resume)'];
  } else if (state.questions.length) {
    // The window may be behind others or on another screen: the toolbar says that it is there.
    [text, color, title] = ['?', '#c86a1b', 'Foxwright is waiting for your answer (click to find the window)'];
  } else if (!state.connected) {
    [text, color, title] = ['!', '#7a6b5d', 'Foxwright: helper not connected (click for setup)'];
  } else {
    title = `Foxwright: ready${state.clients ? ` (${state.clients} agent${state.clients > 1 ? 's' : ''} connected)` : ''}`;
  }
  // All sent at once: a question can come and go quickly, and a half-done older update must not
  // put its title over the newer one.
  const a = browser.action;
  await Promise.all([a.setBadgeText({ text }), color && a.setBadgeBackgroundColor({ color }), a.setTitle({ title })]);
}
