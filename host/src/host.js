// The Foxwright helper ("native messaging host").
//
// Firefox starts this process when the Foxwright extension calls
// runtime.connectNative('foxwright'). It relays JSON messages between:
//   - the extension, over stdin/stdout (Firefox's native-messaging framing), and
//   - MCP servers (one per AI client), over a Unix socket in ~/.foxwright (mode 0600)
//     or a per-user named pipe on Windows.
// No TCP port is opened, so other users and web pages can't reach it.
//
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { socketPath, foxwrightDir, logPath, browsersDir, browserSocketPath } from './paths.js';
import { AUTH_VERSION, OLD_CLIENT_MSG, MAX_LINE, MAX_HANDSHAKE, readToken, nonce, proof, sameMac, b64, SecureChannel } from './auth.js';

const MAX_TO_EXTENSION = 1024 * 1024; // Firefox limit for host -> extension messages
const CHUNK_BYTES = 600 * 1024;
const DOCTOR_OUTPUT_LIMIT = 1500;
const MAX_UNAUTHENTICATED = 32; // connections that haven't finished the handshake

let logStream = null;
let logBroken = false;
function log(...args) {
  if (logBroken)
    return;
  try {
    if (!logStream) {
      fs.mkdirSync(foxwrightDir(), { recursive: true, mode: 0o700 });
      const p = logPath();
      try {
        if (fs.statSync(p).size > 2 * 1024 * 1024)
          fs.renameSync(p, p + '.1');
      } catch { /* no log yet */ }
      logStream = fs.createWriteStream(p, { flags: 'a' });
      // A log that can't be opened or written (full disk, a folder owned by root) reports it as an
      // 'error' event, not a throw; with no listener that event would end the helper.
      logStream.on('error', () => { logBroken = true; });
    }
    logStream.write(`[${new Date().toISOString()}] ${args.map(a => typeof a === 'string' ? a : JSON.stringify(a)).join(' ')}\n`);
  } catch { /* logging must never crash the helper */ }
}

// ---------- extension side (stdio framing) ----------

function writeToExtension(obj) {
  const json = Buffer.from(JSON.stringify(obj), 'utf8');
  if (json.length > MAX_TO_EXTENSION - 16) {
    const b64 = json.toString('base64');
    const per = Math.floor(CHUNK_BYTES / 3) * 4;
    const n = Math.ceil(b64.length / per);
    const cid = `c${Date.now()}${Math.random().toString(36).slice(2, 8)}`;
    for (let i = 0; i < n; i++)
      writeFrame({ type: 'chunk', cid, i, n, data: b64.slice(i * per, (i + 1) * per) });
    return;
  }
  writeFrame(obj);
}

function writeFrame(obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);
  process.stdout.write(Buffer.concat([header, body]));
}

let inBuf = Buffer.alloc(0);
function readExtension() {
  process.stdin.on('data', (chunk) => {
    inBuf = Buffer.concat([inBuf, chunk]);
    while (inBuf.length >= 4) {
      const len = inBuf.readUInt32LE(0);
      if (inBuf.length < 4 + len)
        break;
      const body = inBuf.subarray(4, 4 + len);
      inBuf = inBuf.subarray(4 + len);
      let msg;
      try {
        msg = JSON.parse(body.toString('utf8'));
      } catch (e) {
        log('bad frame from extension', String(e));
        continue;
      }
      onExtensionMessage(msg);
    }
  });
  process.stdin.on('end', shutdown);
  process.stdin.on('error', shutdown);
}

// ---------- client side (MCP servers) ----------

const clients = new Map(); // clientId -> { socket, buf }
const pending = new Map(); // global request id -> { clientId, id }
let nextClient = 1;
let nextId = 1;
let extensionInfo = null;
let browserInfo = { browserId: '', name: 'Firefox' }; // from the extension's hello
let ownListening = false;
let serverError = null;
let bidiAvailable = false; // true if any connected MCP server has trusted input
const VERSION = typeof __FOXWRIGHT_VERSION__ !== 'undefined' ? __FOXWRIGHT_VERSION__ : '0.0.0';

function updateBidi() {
  const any = [...clients.values()].some(c => c.bidi);
  if (any !== bidiAvailable) {
    bidiAvailable = any;
    writeToExtension({ type: 'bidi', available: bidiAvailable });
  }
}

function sendClient(clientId, obj) {
  const c = clients.get(clientId);
  if (c?.chan && !c.socket.destroyed)
    c.socket.write(c.chan.seal(obj) + '\n');
}

/** MCP servers that completed the handshake (a connection that hasn't is not a client yet). */
function clientCount() {
  return [...clients.values()].filter(c => c.chan).length;
}

function broadcastClientCount() {
  writeToExtension({ type: 'clients', count: clientCount() });
}

// An MCP server from before 0.8 (an AI client that wasn't restarted after `setup`) talks without
// the handshake and is refused. Its agent gets OLD_CLIENT_MSG, but only the person can restart the
// AI client: tell the extension (its popup says so), the log, and `doctor` (through status).
let oldClientAt = 0;
function noteOldClient() {
  const again = Date.now() - oldClientAt < 30000; // such a server knocks again on every tool call
  oldClientAt = Date.now();
  if (again)
    return;
  log('refused an MCP server from before 0.8 (no handshake): the AI client that runs it must be restarted');
  writeToExtension({ type: 'old-client', at: oldClientAt });
}
const helloAck = () => ({ type: 'hello-ack', error: serverError, version: VERSION, doctorReport: true, oldClient: oldClientAt || undefined });

/**
 * Forget a request nobody waits for any more, and tell the extension, so it doesn't run it later
 * (it may be waiting in a tab's queue or on a permission window). An older extension
 * ignores the message and carries on as before.
 */
function cancelPending(gid) {
  if (!pending.delete(gid))
    return; // already answered or cancelled: one cancel per request
  writeToExtension({ type: 'cancel', id: gid });
}

// A backstop for requests nobody answers or cancels (an MCP server that hung, a lost cancel): the
// longest call an MCP server waits for is 3 minutes, so after 5 the extension is told to cancel
// it, the client gets an error, and the entry is dropped. A late answer then has nowhere to go.
const CALL_TTL_MS = Math.max(1000, Number(process.env.FOXWRIGHT_CALL_TTL_MS) || 5 * 60 * 1000);
setInterval(() => {
  const now = Date.now();
  for (const [gid, p] of pending) {
    if (now - p.at < CALL_TTL_MS)
      continue;
    log(`request ${gid} (${String(p.tool).slice(0, 40)}) had no answer after ${Math.round(CALL_TTL_MS / 1000)} s: cancelled`);
    cancelPending(gid);
    sendClient(p.clientId, { type: 'response', id: p.id, error: `Firefox did not answer within ${Math.round(CALL_TTL_MS / 1000)} s, so Foxwright cancelled the call. It may have partly happened already: check the page before retrying.` });
  }
}, Math.min(30000, Math.ceil(CALL_TTL_MS / 3))).unref();

function onClientMessage(clientId, msg) {
  if (msg.type === 'request') {
    const gid = nextId++;
    pending.set(gid, { clientId, id: msg.id, tool: msg.tool, at: Date.now() });
    writeToExtension({ type: 'request', id: gid, tool: msg.tool, args: msg.args || {} });
  } else if (msg.type === 'cancel') {
    // The AI client gave up on a request this connection made (msg.id is this client's own id,
    // so it can't name another client's request). Its answer has nowhere to go any more.
    for (const [gid, p] of pending)
      if (p.clientId === clientId && p.id === msg.id)
        cancelPending(gid);
  } else if (msg.type === 'status') {
    sendClient(clientId, { type: 'status', id: msg.id, extension: extensionInfo, helper: { version: VERSION }, clients: clientCount(), pid: process.pid, browser: { ...browserInfo, primary: ownsSocket }, oldClientAt: oldClientAt || undefined });
  } else if (msg.type === 'bidi') {
    // Per client: Firefox allows one BiDi session, so a second MCP server may not have one
    // while the first still does.
    const c = clients.get(clientId);
    if (c)
      c.bidi = !!msg.available;
    updateBidi();
  }
}

let doctorRunning = false;

function sendDoctorReport(id) {
  if (!Number.isSafeInteger(id))
    return;
  if (doctorRunning) {
    writeToExtension({ type: 'doctor-result', id });
    return;
  }
  doctorRunning = true;
  // Use the running helper's CLI. No arguments or shell commands come from Firefox.
  execFile(process.execPath, [process.argv[1], 'doctor', '--share'], {
    encoding: 'utf8',
    timeout: 8000,
    killSignal: 'SIGKILL',
    maxBuffer: DOCTOR_OUTPUT_LIMIT,
    windowsHide: true,
  }, (error, stdout) => {
    doctorRunning = false;
    // Doctor exits 1 for failed checks, which are useful to include.
    const output = ((!error || error.code === 1) && stdout.startsWith('Foxwright doctor (shareable)\n'))
      ? stdout.trim() : undefined;
    writeToExtension({ type: 'doctor-result', id, output });
  });
}

function onExtensionMessage(msg) {
  if (msg.type === 'doctor-report') {
    if (extensionInfo)
      sendDoctorReport(msg.id);
    return;
  }
  if (msg.type === 'name') {
    browserInfo.name = cleanName(msg.name) || browserInfo.name;
    writeRegistry();
    return;
  }
  if (msg.type === 'hello') {
    extensionInfo = { version: msg.version, full: !!msg.full };
    browserInfo = { browserId: /^[a-f0-9]{12}$/.test(msg.browserId || '') ? msg.browserId : '', name: cleanName(msg.name) || 'Firefox' };
    writeRegistry();
    log('extension connected', extensionInfo, browserInfo);
    writeToExtension(helloAck());
    broadcastClientCount();
    return;
  }
  if (msg.type === 'response') {
    const p = pending.get(msg.id);
    if (!p)
      return;
    pending.delete(msg.id);
    sendClient(p.clientId, { type: 'response', id: p.id, result: msg.result, error: msg.error });
    return;
  }
  if (msg.type === 'event') {
    for (const id of clients.keys())
      sendClient(id, { type: 'event', event: msg.event }); // only reaches clients past the handshake
  }
}

function prepareSocketDir() {
  if (process.platform === 'win32')
    return;
  const dir = path.dirname(socketPath());
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Only tighten our own folder: FOXWRIGHT_SOCKET could point into $HOME or a shared directory.
  if (path.resolve(dir) === path.resolve(foxwrightDir())) {
    try {
      fs.chmodSync(dir, 0o700);
    } catch { /* ignore */ }
  }
}

const cleanName = (s) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) : '');

/** ~/.foxwright/browsers/<pid>.json: lets MCP servers list the connected Firefox profiles. */
function registryFile() {
  return path.join(browsersDir(), `${process.pid}.json`);
}
function writeRegistry() {
  if (!ownListening)
    return;
  try {
    fs.writeFileSync(registryFile(), JSON.stringify({ pid: process.pid, socket: browserSocketPath(), browserId: browserInfo.browserId, name: browserInfo.name, version: VERSION, started: startedAt }), { mode: 0o600 });
  } catch (e) {
    log('could not write the browser registry', String(e));
  }
}
const startedAt = Date.now();

/** Every helper also listens on its own socket, so several Firefox profiles can be connected at once. */
function listenOwn() {
  fs.mkdirSync(browsersDir(), { recursive: true, mode: 0o700 }); // the registry lives here on every OS
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(browsersDir(), 0o700);
    } catch { /* ignore */ }
  }
  const own = browserSocketPath();
  try {
    fs.unlinkSync(own); // a crashed helper with the same pid left it behind
  } catch { /* none */ }
  const server = net.createServer(onClientSocket);
  server.on('error', (err) => log(`could not listen on ${own}: ${err.message}`));
  server.listen(own, () => {
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(own, 0o600);
      } catch { /* ignore */ }
    }
    ownListening = true;
    writeRegistry();
    log(`also listening on ${own}`);
  });
}

/**
 * Before anything else, a client must prove it knows the key in ~/.foxwright/auth-token, and this
 * helper proves it too (see auth.js); after that every line is encrypted. Until then the only
 * answers are the challenge and, for an MCP server from before 0.8, an error saying to update it.
 */
function onClientSocket(socket) {
  const clientId = nextClient++;
  const c = { socket, chan: null };
  clients.set(clientId, c);
  // Connections that never finish the handshake can't pile up: beyond a few, the oldest is closed.
  const waiting = [...clients.values()].filter(x => !x.chan);
  if (waiting.length > MAX_UNAUTHENTICATED)
    waiting[0].socket.destroy();
  let buf = '';
  const ns = nonce();
  socket.setEncoding('utf8');
  const authTimer = setTimeout(() => socket.destroy(), 15000);
  socket.write(JSON.stringify({ type: 'auth-challenge', v: AUTH_VERSION, ns: ns.toString('base64') }) + '\n');
  const preAuth = (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg?.type === 'auth') {
      const nc = b64(msg.nc, 32), mac = b64(msg.mac, 32);
      let key = null;
      try {
        key = readToken();
      } catch (e) {
        log('could not read the auth key', String(e));
      }
      if (msg.v !== AUTH_VERSION || !nc || !mac || !key || !sameMac(mac, proof(key, 'client', ns, nc))) {
        log(`client ${clientId} failed authentication`);
        socket.end(JSON.stringify({ type: 'auth-failed', error: msg.v !== AUTH_VERSION ? `handshake version ${Number.isInteger(msg.v) ? msg.v : 'unknown'} is not supported by this helper (${VERSION}); run \`npx foxwright-firefox@latest setup\` and restart Firefox` : 'wrong key (the MCP server and the helper read different ~/.foxwright/auth-token files?)' }) + '\n');
        return;
      }
      socket.write(JSON.stringify({ type: 'auth-ok', mac: proof(key, 'helper', ns, nc).toString('base64') }) + '\n');
      c.chan = new SecureChannel(key, ns, nc, 'helper');
      clearTimeout(authTimer);
      log(`client ${clientId} connected`);
      broadcastClientCount();
      return;
    }
    // An MCP server from before 0.8 talks without the handshake: tell it (and its agent) to update.
    if (msg?.type === 'request') {
      noteOldClient();
      socket.write(JSON.stringify({ type: 'response', id: msg.id, error: OLD_CLIENT_MSG }) + '\n');
    } else if (msg?.type === 'status') {
      noteOldClient();
      socket.write(JSON.stringify({ type: 'status', id: msg.id, error: OLD_CLIENT_MSG, helper: { version: VERSION } }) + '\n');
    }
  };
  socket.on('data', (d) => {
    buf += d;
    if (buf.length > (c.chan ? MAX_LINE : MAX_HANDSHAKE)) { // nothing legitimate is this long
      buf = '';
      socket.destroy();
      return;
    }
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (!line.trim())
        continue;
      if (!c.chan) {
        try {
          preAuth(line);
        } catch (e) { // whatever an unauthenticated peer sends must never stop the helper
          log(`client ${clientId}: bad handshake message (${String(e?.message || e)}); closing`);
          socket.destroy();
          return;
        }
        continue;
      }
      let msg;
      try {
        msg = c.chan.open(line);
      } catch (e) {
        log(`client ${clientId}: message failed to decrypt (${String(e?.message || e)}); closing`);
        socket.destroy();
        return;
      }
      try {
        onClientMessage(clientId, msg);
      } catch (e) {
        log('bad client message', String(e));
      }
    }
  });
  const bye = () => {
    clearTimeout(authTimer);
    if (!clients.has(clientId))
      return;
    clients.delete(clientId);
    for (const [gid, p] of pending)
      if (p.clientId === clientId)
        cancelPending(gid);
    if (c.chan) {
      log(`client ${clientId} disconnected`);
      broadcastClientCount();
      updateBidi();
    }
  };
  socket.on('close', bye);
  socket.on('error', bye);
}

function listen() {
  const sp = socketPath();
  prepareSocketDir();
  const server = net.createServer(onClientSocket);

  let attempts = 0;
  let staleRetries = 0;
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      // Is another helper alive on it? Usually the previous helper of a just-reloaded
      // extension that is still shutting down, so keep retrying rather than giving up.
      const probe = net.connect(sp);
      probe.on('connect', () => {
        probe.destroy();
        attempts++;
        // Usually another Firefox profile owns the shared socket. That's fine: this helper is
        // reachable on its own socket (listenOwn), and takes over the shared one when it's free.
        if (attempts === 8)
          log('another Firefox profile has the shared socket; this one is available as an additional browser');
        setTimeout(() => server.listen(sp, onListening), Math.min(5000, 250 * attempts));
      });
      probe.on('error', () => {
        // Stale socket file from a crashed helper. Back off and give up after a while: a path
        // that can never be bound (e.g. longer than the OS allows) also ends up here, and
        // retrying at once would spin the CPU forever.
        try {
          fs.unlinkSync(sp);
        } catch { /* ignore */ }
        if (++staleRetries > 20) {
          serverError = `Helper could not listen on ${sp}${Buffer.byteLength(sp) > 100 ? ' (the path is too long for a socket; use a shorter home folder or set FOXWRIGHT_HOME to a short path)' : ''}.`;
          log(serverError);
          return;
        }
        setTimeout(() => server.listen(sp, onListening), Math.min(2000, 50 * staleRetries));
      });
    } else {
      serverError = `Helper could not listen on ${sp}: ${err.message}`;
      log(serverError);
    }
  });

  function onListening() {
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(sp, 0o600);
      } catch { /* ignore */ }
    }
    log(`listening on ${sp} (pid ${process.pid})`);
    ownsSocket = true;
    if (serverError) {
      serverError = null;
      writeToExtension(helloAck());
    }
  }
  server.listen(sp, onListening);
}

let ownsSocket = false;
function shutdown() {
  log('extension disconnected; exiting');
  if (ownsSocket && process.platform !== 'win32') {
    try {
      fs.unlinkSync(socketPath());
    } catch { /* ignore */ }
  }
  for (const f of [registryFile(), process.platform !== 'win32' ? browserSocketPath() : null].filter(Boolean)) {
    try {
      fs.unlinkSync(f);
    } catch { /* ignore */ }
  }
  process.exit(0);
}
export function runHost() {
  log(`helper starting (argv: ${process.argv.slice(2).join(' ')})`);
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  readExtension();
  try {
    readToken(); // create the shared key now, so MCP servers find it (auth.js)
  } catch (e) {
    log('could not create the auth key', String(e));
  }
  listen();
  listenOwn();
  // Keep the extension's event page busy so Firefox never idles it out while we're connected.
  setInterval(() => writeToExtension({ type: 'ping' }), 20000).unref();
  // `foxwright uninstall` (or deleting ~/.foxwright) removes this helper's socket while it runs. Nothing
  // can reach it after that, and a reinstall could never connect while it lingers: exit, and
  // the extension starts a fresh helper once setup has been run again.
  if (process.platform !== 'win32') {
    let seen = false;
    setInterval(() => {
      if (fs.existsSync(browserSocketPath()))
        seen = true;
      else if (seen) {
        log('this helper\'s socket was removed (uninstall?); exiting');
        process.exit(0);
      }
    }, 3000).unref();
  }
}
