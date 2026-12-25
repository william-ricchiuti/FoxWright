// The Firefox profiles connected to Foxwright right now. Each one's helper writes
// ~/.foxwright/browsers/<pid>.json (see host.js) and listens on its own socket.
//
// The registry is only a hint: an entry is used only if its file name, pid, browser id and socket
// all agree with what a helper of that pid would have written, and a browser counts as connected
// only once the helper on that socket has answered (authenticated) with the same pid and browser id.
// Cleanup removes only the entry's own file and the socket path a helper of that pid uses, never a
// path read from the file.
import fs from 'node:fs';
import path from 'node:path';
import { browsersDir, browserSocketPath } from './paths.js';
import { HelperClient } from './client.js';

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

const BROWSER_ID = /^[a-f0-9]{12}$/;

/**
 * A registry entry as a helper of `pid` writes it, or null if the file says anything else. Until
 * the extension has said hello, a helper's entry has no browser id (allowed with anyBrowserId).
 */
export function validEntry(e, pid, { anyBrowserId = false } = {}) {
  if (!e || typeof e !== 'object' || e.pid !== pid || !Number.isInteger(pid) || pid <= 1)
    return null;
  if (e.socket !== browserSocketPath(pid) || !(BROWSER_ID.test(e.browserId || '') || (anyBrowserId && e.browserId === '')))
    return null;
  const name = typeof e.name === 'string' ? e.name.slice(0, 64) : undefined;
  const version = typeof e.version === 'string' && /^\d+\.\d+\.\d+[\w.+-]{0,40}$/.test(e.version) ? e.version : undefined;
  const started = Number.isFinite(e.started) ? e.started : 0;
  return { pid, socket: e.socket, browserId: e.browserId, name, version, started };
}

/** Registry entries whose helper process is still running (entries of dead helpers are removed). */
export function registeredBrowsers() {
  let names = [];
  try {
    names = fs.readdirSync(browsersDir());
  } catch {
    return [];
  }
  const out = [];
  for (const n of names) {
    const m = /^([1-9]\d{0,9})\.json$/.exec(n);
    if (!m)
      continue;
    const pid = Number(m[1]);
    const file = path.join(browsersDir(), n);
    let e;
    try {
      e = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    if (pid <= 1)
      continue;
    if (!alive(pid)) {
      // Only this entry's own files: the socket a helper of this pid uses, whatever the file says.
      for (const f of [file, process.platform !== 'win32' ? browserSocketPath(pid) : null].filter(Boolean)) {
        try {
          fs.unlinkSync(f);
        } catch { /* ignore */ }
      }
      continue;
    }
    const v = validEntry(e, pid);
    if (v)
      out.push(v);
  }
  return out.sort((a, b) => (a.started || 0) - (b.started || 0));
}

/**
 * The socket of the browser with this id, or null if it isn't connected. The newest entry counts: a
 * helper that was killed (a crash, a power cut) leaves its entry, which looks alive once another
 * program has its pid. The profile's helper of today started later.
 */
export function socketFor(browserId) {
  return registeredBrowsers().findLast(e => e.browserId === browserId)?.socket || null;
}

/** Registered browsers that answer, with their status: [{ ...entry, clients, version, primary }]. */
export async function connectedBrowsers() {
  const list = registeredBrowsers();
  return (await Promise.all(list.map(async (e) => {
    const c = new HelperClient({ path: e.socket });
    try {
      const st = await c.status();
      // The helper that answered (after the key handshake) must be the one the entry names.
      if (st.pid !== e.pid || (st.browser?.browserId && st.browser.browserId !== e.browserId))
        return null;
      return { ...e, name: st.browser?.name || e.name, clients: Math.max(0, (st.clients || 1) - 1), version: st.extension?.version || e.version, primary: !!st.browser?.primary };
    } catch {
      return null;
    } finally {
      c.close();
    }
  }))).filter(Boolean);
}
