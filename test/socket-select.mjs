// Which Firefox a call reaches when several profiles are connected (host/src/client.js use(),
// host/src/browsers.js): after a switch every call goes to the selected one, also when the
// connection to the old one was still being made, and when a crashed helper left its entry behind.
// The helpers here are small stand-ins that do the real handshake (auth.js), so the test decides
// when each one answers. No Firefox needed.
//   node test/socket-select.mjs
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fw-select-'));
process.env.FOXWRIGHT_HOME = home;
const { HelperClient } = await import(path.join(root, 'host/src/client.js'));
const { socketPath, browserSocketPath, browsersDir } = await import(path.join(root, 'host/src/paths.js'));
const auth = await import(path.join(root, 'host/src/auth.js'));

let failed = 0, passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ✗ ${name}\n      ${String(e?.message || e).split('\n').join('\n      ')}`);
  }
}
const expect = (c, m) => { if (!c) throw new Error(m); };

/** A helper on `sock` that answers every request with its name, or as `answer` says. hold: it keeps quiet until release() is called. */
async function fakeHelper(sock, name, { hold = false, answer } = {}) {
  let release = () => {}, reached = () => {};
  const released = hold ? new Promise(r => { release = r; }) : Promise.resolve();
  const connected = new Promise(r => { reached = r; });
  const requests = [], open = new Set();
  const server = net.createServer(async (s) => {
    s.on('error', () => {});
    open.add(s);
    reached();
    await released;
    const ns = auth.nonce();
    let chan = null, buf = '';
    s.setEncoding('utf8');
    s.on('data', (d) => {
      buf += d;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (!chan) {
          const nc = auth.b64(JSON.parse(line).nc, 32), key = auth.readToken();
          s.write(JSON.stringify({ type: 'auth-ok', mac: auth.proof(key, 'helper', ns, nc).toString('base64') }) + '\n');
          chan = new auth.SecureChannel(key, ns, nc, 'helper');
          continue;
        }
        const msg = chan.open(line);
        requests.push(msg);
        if (answer)
          answer(msg, m => s.write(chan.seal({ id: msg.id, ...m }) + '\n'));
        else
          s.write(chan.seal({ type: 'response', id: msg.id, result: name }) + '\n');
      }
    });
    s.write(JSON.stringify({ type: 'auth-challenge', v: auth.AUTH_VERSION, ns: ns.toString('base64') }) + '\n');
  });
  await new Promise(r => server.listen(sock, r));
  const close = () => {
    for (const s of open)
      s.destroy();
    return new Promise(r => server.close(r));
  };
  return { release, connected, requests, close };
}
fs.mkdirSync(browsersDir(), { recursive: true });
function register(pid, browserId, name, started) {
  fs.writeFileSync(path.join(browsersDir(), `${pid}.json`), JSON.stringify({ pid, socket: browserSocketPath(pid), browserId, name, version: '0.9.1', started }));
}
const WORK = 'bbbbbbbbbbbb';

console.log('Foxwright: which Firefox a call reaches');

const work = await fakeHelper(browserSocketPath(), 'Work');
register(process.pid, WORK, 'Work', Date.now());

await test('selecting another Firefox while the first is still connecting: every later call reaches the selected one', async () => {
  const personal = await fakeHelper(socketPath(), 'Personal', { hold: true });
  const c = new HelperClient();
  try {
    // What an AI client that sends two tool calls at once does: one call starts to connect to the
    // shared Firefox, and select_browser switches before that connection is ready.
    const early = c.call('tabs_context_mcp').then(r => `answered by ${r}`, e => e.message);
    await personal.connected;
    c.use({ browserId: WORK, browserName: 'Work' });
    const later = c.call('read_page');
    personal.release(); // only now does the old connection get ready
    expect(await later === 'Work', `selected Work, answered by ${await later}`);
    expect(/switched to another Firefox/.test(await early), `the call from before the switch: ${await early}`);
    // The old connection ended after the new one was up: it must not have replaced or dropped it.
    for (let i = 0; i < 3; i++) {
      const r = await c.call('read_page');
      expect(r === 'Work', `selected Work, call ${i + 2} answered by ${r}`);
    }
    expect(!personal.requests.length, `the old Firefox was sent ${JSON.stringify(personal.requests)}`);
  } finally {
    c.close();
    await personal.close();
  }
});

await test('the old Firefox ready before the new one: still the selected one', async () => {
  const personal = await fakeHelper(socketPath(), 'Personal', { hold: true });
  const c = new HelperClient();
  try {
    const early = c.connect().then(() => 'connected', e => e.message);
    await personal.connected;
    c.use({ browserId: WORK, browserName: 'Work' });
    personal.release();
    expect(/switched to another Firefox/.test(await early), `the old connection: ${await early}`);
    expect(!c.socket, 'the old connection was kept');
    const r = await c.call('read_page');
    expect(r === 'Work', `selected Work, answered by ${r}`);
  } finally {
    c.close();
    await personal.close();
  }
});

await test('an entry left by a crashed helper, its pid now another program\'s, does not hide the running Firefox', async () => {
  const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  try {
    register(other.pid, WORK, 'Work', Date.now() - 24 * 3600 * 1000); // yesterday's
    const c = new HelperClient({ browserId: WORK, browserName: 'Work' });
    const r = await c.call('read_page').catch(e => e.message);
    c.close();
    expect(r === 'Work', r);
  } finally {
    other.kill();
  }
});

await test('the first answer from another Firefox says so, also when it comes before the helper has said which one it is', async () => {
  // As a helper answers an MCP server; its status, which names the browser, takes 200 ms.
  const firefox = (id, name) => fakeHelper(socketPath(), name, { answer: (msg, send) => {
    if (msg.type === 'status')
      setTimeout(() => send({ type: 'status', extension: { version: '0.9.1', full: false }, helper: { version: '0.9.1' }, browser: { browserId: id, name, primary: true } }), 200);
    else if (msg.type === 'request')
      send({ type: 'response', result: { content: [{ type: 'text', text: `Tabs of ${name}` }] } });
  } });
  const client = new Client({ name: 'socket-select', version: '0' });
  let ff = await firefox('aaaaaaaaaaaa', 'Personal');
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'host/dist/foxwright.mjs'), 'mcp'], env: { ...process.env, FOXWRIGHT_TRUSTED: '0' }, stderr: 'ignore' }));
    const ask = async () => (await client.callTool({ name: 'tabs_context_mcp', arguments: {} })).content.map(c => c.text).join('\n');
    const first = await ask();
    expect(/Tabs of Personal/.test(first) && !/now connected to/.test(first), first);
    await ff.close();
    expect(/not running/.test(await ask()), 'the first Firefox is still answering');
    ff = await firefox(WORK, 'Work');
    const moved = await ask();
    expect(/\("Personal"\) closed; now connected to "Work"/.test(moved) && /Tabs of Work/.test(moved), moved);
    expect(!/now connected to/.test(await ask()), 'said twice');
  } finally {
    await client.close();
    await ff.close();
  }
});

await work.close();
fs.rmSync(home, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed, ${passed} passed` : `\n${passed}/${passed} passed`);
process.exit(failed ? 1 : 0);
