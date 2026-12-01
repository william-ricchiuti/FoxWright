// Extension updates wait for a quiet moment. Without an onUpdateAvailable listener Firefox
// applies an update at once: the running tool call dies, open permission windows close and
// "allow this session" approvals are lost, in the middle of the agent's task.
/* global browser */
import { state } from './state.js';

const ALARM = 'foxwright-update';
const IDLE_MS = 2 * 60 * 1000; // no AI client connected: this long without a tool call
const CONNECTED_IDLE_MS = 30 * 60 * 1000; // a client is connected (it may be thinking between calls)
const MAX_HOLD_MS = 4 * 60 * 60 * 1000; // never hold an update back longer than this

/** `since`: when the update became available; `lastActivity`: the last tool call (0 = none). */
export function shouldApplyUpdate(now, { clients, lastActivity, since }) {
  if (now - since >= MAX_HOLD_MS)
    return true;
  return now - lastActivity >= (clients > 0 ? CONNECTED_IDLE_MS : IDLE_MS);
}

// Memory only: if the event page is unloaded while an update waits, this is forgotten and
// Firefox applies the update itself the next time the extension or the browser starts.
let since = 0;

function check() {
  if (!since)
    browser.alarms.clear(ALARM);
  else if (shouldApplyUpdate(Date.now(), { clients: state.clients, lastActivity: state.lastActivity, since }))
    browser.runtime.reload();
}

export function startUpdateGuard() {
  browser.runtime.onUpdateAvailable.addListener(() => {
    since = since || Date.now();
    // An alarm, not a long timer: timers don't keep an event page alive.
    browser.alarms.create(ALARM, { periodInMinutes: 1 });
    check();
  });
  browser.alarms.onAlarm.addListener((a) => {
    if (a.name === ALARM)
      check();
  });
}
