// The whole path of real (trusted) input without a browser: the built MCP server, the real helper, a
// fake extension and a fake Firefox WebDriver BiDi endpoint. What must not go on after Stop, after
// the extension is gone or after a bad key name, and what one tab gets when calls come in parallel.
//   node test/mcp-input.mjs      (needs npm run build)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(root, 'host', 'package.json'));
const { WebSocketServer } = req('ws');
const { Client } = await import(req.resolve('@modelcontextprotocol/sdk/client/index.js'));
const { StdioClientTransport } = await import(req.resolve('@modelcontextprotocol/sdk/client/stdio.js'));
const CLI = path.join(root, 'host/dist/foxwright.mjs');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fw-input-'));
const sock = path.join(home, 'foxwright.sock');
const sleep = ms => new Promise(r => setTimeout(r, ms));

let failed = 0, passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ✗ ${name}\n      ${String(e?.message || e)}`);
  }
}
const expect = (c, m) => { if (!c) throw new Error(m); };

// ---------- the fake Firefox: takes 30 ms per input command, and keeps what was typed ----------
let typed = '', commands = 0, probe = null;
const ff = new WebSocketServer({ host: '127.0.0.1', port: 0, path: '/session' });
await new Promise(r => ff.once('listening', r));
ff.on('connection', ws => ws.on('message', async (data) => {
  const m = JSON.parse(String(data));
  const ok = result => ws.send(JSON.stringify({ type: 'success', id: m.id, result }));
  if (m.method === 'session.new')
    return ok({ sessionId: 's', capabilities: { browserName: 'firefox' } });
  if (m.method === 'browsingContext.getTree')
    return ok({ contexts: [{ context: 'c1', url: 'http://a.test/', children: [] }] });
  if (m.method === 'script.evaluate')
    return ok({ type: 'success', result: { type: 'string', value: probe } });
  if (m.method === 'input.performActions') {
    commands++;
    await sleep(30);
    for (const x of m.params.actions.flatMap(a => a.actions))
      if (x.type === 'keyDown')
        typed += x.value;
  }
  ok({});
}));

// ---------- the real helper with a fake extension ----------
const seen = [];
let slow = null; // a promise that holds up form_input
let failStatus = false;
const text = t => ({ content: [{ type: 'text', text: t }] });
async function answer(tool, a) {
  if (tool === '_status') {
    if (failStatus)
      throw new Error('Foxwright is paused: test');
    return { data: { groupTabIds: [1], clients: 1 } };
  }
  if (tool === 'tabs_context_mcp' && failStatus)
    throw new Error('Foxwright is paused: test');
  if (tool === '_mark') {
    probe = a.token;
    return { data: true };
  }
  if (tool === '_focus')
    return { data: { frameId: 0, target: '<input>', editable: true, origin: 'http://a.test' } };
  if (tool === '_point')
    return { data: { x: 5, y: 5, target: '<b>', frameId: 0, origin: 'http://a.test' } };
  if (tool === '_click_check' || tool === '_after')
    return { data: tool === '_after' ? [] : null };
  seen.push({ tool, args: a });
  if (tool === 'form_input' && slow)
    await slow;
  return text(`ok ${tool}`);
}
let helper;
async function startHelper() {
  const p = spawn(process.execPath, [CLI, 'host'], { env: { ...process.env, FOXWRIGHT_HOME: home }, stdio: ['pipe', 'pipe', 'inherit'] });
  const write = (o) => {
    const b = Buffer.from(JSON.stringify(o)), h = Buffer.alloc(4);
    h.writeUInt32LE(b.length);
    p.stdin.write(Buffer.concat([h, b]));
  };
  let buf = Buffer.alloc(0);
  p.stdout.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
      const m = JSON.parse(buf.subarray(4, 4 + buf.readUInt32LE(0)));
      buf = buf.subarray(4 + buf.readUInt32LE(0));
      if (m.type === 'request')
        answer(m.tool, m.args).then(result => write({ type: 'response', id: m.id, result }), e => write({ type: 'response', id: m.id, error: e.message }));
    }
  });
  write({ type: 'hello', version: JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version, full: false, browserId: 'abcdefabcdef', name: 'Test' });
  for (let i = 0; i < 100 && !fs.existsSync(sock); i++)
    await sleep(50);
  // Stop, then (as if the user pressed Resume) the extension answers calls normally again.
  helper = { stop: () => write({ type: 'event', event: 'paused' }), extensionGone: () => new Promise((r) => { p.once('exit', r); p.stdin.end(); }), kill: () => p.kill() };
}
await startHelper();
const client = new Client({ name: 'input-test', version: '0' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, 'mcp'], env: { ...process.env, FOXWRIGHT_HOME: home, FOXWRIGHT_TRUSTED: '1', FOXWRIGHT_BIDI_URL: `ws://127.0.0.1:${ff.address().port}/session` }, stderr: 'inherit' }));
const call = async (name, args) => {
  const r = await client.callTool({ name, arguments: args });
  return { isError: !!r.isError, text: r.content.map(c => c.text).join('\n'), blocks: r.content.map(c => c.text) };
};
const computer = args => call('computer', { tabId: 1, ...args });
const until = async (cond) => {
  for (let i = 0; i < 200 && !cond(); i++)
    await sleep(10);
  expect(cond(), 'timed out waiting');
};

console.log('Foxwright real input, offline (fake extension and fake Firefox)');

await test('tabs_context_mcp says the input is real and which key this computer uses for shortcuts', async () => {
  const r = await call('tabs_context_mcp', {});
  expect(/Input mode: trusted/.test(r.text), r.text);
  expect(process.platform === 'darwin' ? /this is a Mac, use cmd/.test(r.text) : /use ctrl/.test(r.text), r.text);
  const c = (await client.listTools()).tools.find(t => t.name === 'computer');
  expect(c.description.includes(process.platform === 'darwin' ? '"cmd+a Backspace"' : '"ctrl+a Backspace"'), c.description);
});

await test('a mistyped key: nothing is pressed, and the agent is told so instead of "was sent"', async () => {
  for (const args of [{ action: 'key', text: 'Tab ctrl+Retrun' }, { action: 'key', text: ' ' }, { action: 'left_click', coordinate: [5, 5], modifiers: 'ctrl+foo' }]) {
    const before = commands;
    const r = await computer(args);
    expect(r.isError && /Nothing was pressed/.test(r.text) && !/was sent/.test(r.text) && commands === before, `${JSON.stringify(args)}: ${r.text} (${commands - before} commands)`);
  }
});

await test('two parallel texts for one tab, one of them without tabId, do not mix', async () => {
  typed = '';
  await Promise.all([computer({ action: 'type', text: 'a'.repeat(60) }), call('computer', { action: 'type', text: 'b'.repeat(60) })]);
  expect(/^(a{60}b{60}|b{60}a{60})$/.test(typed), typed);
});

await test('Stop, then Resume, while a call waits its turn: that call is not carried out', async () => {
  let go;
  slow = new Promise((r) => { go = r; });
  seen.length = 0;
  const before = commands;
  const first = call('form_input', { tabId: 1, ref: 'e1', value: 'x' });
  await until(() => seen.length === 1);
  const click = computer({ action: 'left_click', coordinate: [5, 5] });
  await sleep(100);
  helper.stop();
  await sleep(100);
  go();
  slow = null;
  await first;
  const r = await click;
  expect(r.isError && /pressed Stop/.test(r.text) && commands === before, `${r.text} (${commands - before} input commands)`);
  expect(!(await computer({ action: 'left_click', coordinate: [5, 5] })).isError, 'a new call after Resume should work');
});

await test('Stop, then Resume, during a step of browser_batch: the later steps are not carried out, and the finished one is reported', async () => {
  let go;
  slow = new Promise((r) => { go = r; });
  seen.length = 0;
  const batch = call('browser_batch', { tabId: 1, actions: [{ tool: 'form_input', args: { ref: 'e1', value: 'x' } }, { tool: 'find', args: { query: 'y' } }, { tool: 'find', args: { query: 'z' } }] });
  await until(() => seen.length === 1);
  helper.stop();
  await sleep(100);
  go();
  slow = null;
  const r = await batch;
  expect(r.isError && /^1\. form_input: ok/.test(r.blocks[0]) && /^2\. find: ERROR .*pressed Stop/.test(r.blocks[1]) && /Stopped after step 2 of 3/.test(r.text), r.text);
  expect(seen.length === 1, 'sent to Firefox: ' + seen.map(s => s.tool).join());
});

await test('a browser_batch step that fails before it starts: the finished steps are still reported', async () => {
  const p = call('browser_batch', { actions: [{ tool: 'form_input', args: { tabId: 1, ref: 'e1', value: 'x' } }, { tool: 'computer', args: { action: 'wait', duration: 0 } }] });
  slow = sleep(200);
  seen.length = 0;
  await until(() => seen.length === 1);
  failStatus = true;
  const r = await p;
  failStatus = false;
  slow = null;
  expect(r.isError && /^1\. form_input: ok/.test(r.blocks[0]) && /^2\. computer wait: ERROR/.test(r.blocks[1]) && /Stopped after step 2 of 2/.test(r.text), r.text);
});

await test('the extension is turned off while text is being typed: the typing ends, and the agent hears how far it got', async () => {
  typed = '';
  const r = computer({ action: 'type', text: 'x'.repeat(1000) });
  await until(() => typed.length >= 100);
  const at = typed.length;
  await helper.extensionGone();
  const res = await r;
  expect(res.isError && /the connection to the Foxwright extension ended/.test(res.text) && /of 1000 characters were already sent/.test(res.text), res.text);
  expect(typed.length < at + 200, `${typed.length} characters were typed; the extension was gone at ${at}`);
  fs.rmSync(sock, { force: true });
  await startHelper();
  expect(!(await computer({ action: 'type', text: 'again' })).isError && typed.endsWith('again'), 'typing should work again after a reconnect');
});

await client.close();
helper.kill();
ff.close();
fs.rmSync(home, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed, ${passed} passed` : `\n${passed}/${passed} passed`);
process.exit(failed ? 1 : 0);
