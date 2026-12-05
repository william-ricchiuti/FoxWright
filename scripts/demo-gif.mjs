// Records docs/demo.gif from the real UI: Foxwright's permission window, then the agent filling in
// and submitting a three-step signup form (test/fixtures/wizard.html) with the orange glow and the
// Stop pill on its tab. Everything is local: no AI app, no internet.
//
//   FIREFOX=/path/to/copy/of/firefox HOME=/private/tmp/fwd node scripts/demo-gif.mjs
//
// Point FIREFOX at a copy of Firefox (scripts/mac-test.sh shows how; the harness writes a
// policies.json into the install). On macOS a short temporary HOME keeps the run's helper socket
// apart from your own Foxwright (test/README.md, "Testing on your own Mac"). Needs ffmpeg and
// ImageMagick (`convert`).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { start } from '../test/harness.mjs';
import { connectDriver } from '../test/bidi-driver.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outFile = path.join(root, 'docs', 'demo.gif');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'foxwright-demo-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const W = 900, H = 600;

// Light mode whatever the computer uses, so the permission window matches the page and the store screenshots.
process.env.FOXWRIGHT_E2E_PREFS = JSON.stringify({ ...JSON.parse(process.env.FOXWRIGHT_E2E_PREFS || '{}'), 'layout.css.prefers-color-scheme.content-override': 1, 'ui.systemUsesDarkTheme': 0 });
const h = await start({ build: 'store', testDriver: true, policy: { mode: 'ask', promptTimeoutSec: 120 } });
const d = await connectDriver(h.bidiUrl);
const frames = []; // { file, at }
let n = 0;
const shot = async (context, file = path.join(tmp, `f${String(n++).padStart(4, '0')}.png`)) => {
  const r = await d.bidi('browsingContext.captureScreenshot', { context });
  fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
  return file;
};

// The permission window, rendered from its real HTML/CSS/JS with a stubbed `browser` API (extension
// pages can't be captured over WebDriver BiDi), as scripts/amo-screenshots.mjs does.
const stubDir = path.join(tmp, 'ui');
for (const dir of ['prompt', 'popup', 'icons'])
  fs.cpSync(path.join(root, 'extension', dir), path.join(stubDir, dir), { recursive: true });
const PROMPT = { type: 'site', origin: `http://127.0.0.1:${process.env.FOXWRIGHT_P1}`, tabTitle: 'Join the Fox Club' };
fs.writeFileSync(path.join(stubDir, 'prompt', 'stub.js'), `window.close = () => {};
window.browser = { runtime: { sendMessage: async (m) => (m.kind === 'prompt-details' ? ${JSON.stringify(PROMPT)} : new Promise(() => {})),
  getPlatformInfo: async () => ({ os: 'mac' }) }, tabs: { create: async () => {} } };`);
const promptHtml = path.join(stubDir, 'prompt', 'prompt.html');
fs.writeFileSync(promptHtml, fs.readFileSync(promptHtml, 'utf8').replace('<script src="prompt.js">', '<script src="stub.js"></script><script src="prompt.js">'));
const types = { html: 'text/html', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const p = path.join(stubDir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!p.startsWith(stubDir) || !fs.existsSync(p))
    return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': types[path.extname(p).slice(1)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const { context: promptCtx } = await d.bidi('browsingContext.create', { type: 'window' });
await d.bidi('browsingContext.setViewport', { context: promptCtx, viewport: { width: 520, height: 374 } });
await d.bidi('browsingContext.navigate', { context: promptCtx, url: `http://127.0.0.1:${server.address().port}/prompt/prompt.html`, wait: 'complete' });
await sleep(1300); // the buttons arm after a moment
const promptPng = await shot(promptCtx, path.join(tmp, 'prompt.png'));
await d.bidi('browsingContext.close', { context: promptCtx });
server.close();

// The agent's tab: approve the fixture site in the real permission window.
const ctx = await h.call('tabs_context_mcp', { createIfEmpty: true });
const tabId = parseInt(/tabId (\d+)/.exec(ctx.text)[1], 10);
const url = `http://127.0.0.1:${process.env.FOXWRIGHT_P1}/wizard.html`;
const nav = h.call('navigate', { tabId, url });
await d.answer('once');
await nav;
const agentCtx = (await d.contexts()).find(c => c.url.startsWith(url)).context;
await d.bidi('browsingContext.setViewport', { context: agentCtx, viewport: { width: W, height: H } });
await sleep(9000); // let the "working" glow fade for the opening shot
const plainPage = await shot(agentCtx, path.join(tmp, 'page.png'));

// Opening frames: the page, then the permission window over it (what the user sees first).
const t0 = Date.now();
frames.push({ file: plainPage, at: t0 });
const asking = path.join(tmp, 'asking.png');
execFileSync('magick', [
  plainPage, '-fill', 'rgba(20,12,8,0.45)', '-draw', `rectangle 0,0 ${W},${H}`,
  '(', promptPng, '(', '+clone', '-background', 'black', '-shadow', '60x12+0+8', ')', '+swap', '-background', 'none', '-layers', 'merge', '+repage', ')',
  '-gravity', 'center', '-composite', asking,
]);
frames.push({ file: asking, at: t0 + 1200 });
frames.push({ file: plainPage, at: t0 + 4200 }); // "Allow this session": the window closes

// The agent at work, captured continuously while the tool calls run.
let recording = true;
const offset = t0 + 4800 - Date.now();
const recorder = (async () => {
  while (recording) {
    const at = Date.now() + offset;
    frames.push({ file: await shot(agentCtx), at });
    await sleep(80);
  }
})();
const find = async (q) => {
  const r = await h.call('find', { tabId, query: q });
  const m = /\[ref=([^\]]+)\]/.exec(r.text);
  if (!m)
    throw new Error(`find "${q}" found nothing: ${r.text}`);
  return m[1];
};
const click = async (q, summary) => h.call('computer', { tabId, action: 'left_click', ref: await find(q), action_summary: summary });
const pause = () => sleep(700);

await h.call('form_input', { tabId, ref: await find('Username'), value: 'ada_l', action_summary: 'Fills in the username' });
await pause();
await h.call('form_input', { tabId, ref: await find('Email'), value: 'ada@example.com', action_summary: 'Fills in the email' });
await pause();
await click('Password', 'Focuses the password field');
await h.call('computer', { tabId, action: 'type', text: 'foxwright2026!', action_summary: 'Types the password' });
await pause();
await click('Next button', 'Goes to step 2');
await pause();
await click('Red fox', 'Picks Red fox');
await pause();
await h.call('form_input', { tabId, ref: await find('Membership'), value: 'den', action_summary: 'Chooses the Den membership' });
await pause();
await click('accept the club rules', 'Accepts the club rules');
await pause();
await click('Next button', 'Goes to the review step');
await pause();
await click('Create membership', 'Submits the signup');
await sleep(2500);
recording = false;
await recorder;
const last = frames.at(-1);
frames.push({ file: last.file, at: last.at + 3000 }); // hold the result

// GIF: each frame lasts until the next one starts.
const list = frames.map((f, i) => `file '${f.file}'\nduration ${(((frames[i + 1]?.at ?? f.at + 100) - f.at) / 1000).toFixed(3)}`).join('\n');
fs.writeFileSync(path.join(tmp, 'frames.txt'), `${list}\nfile '${last.file}'\n`);
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', path.join(tmp, 'frames.txt'),
  '-vf', `fps=12,scale=${W}:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`,
  outFile]);

d.close();
await h.stop();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`wrote ${path.relative(root, outFile)} (${(fs.statSync(outFile).size / 1024).toFixed(0)} KB, ${frames.length} frames)`);
process.exit(0);
