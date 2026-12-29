// `foxwright setup`, `doctor` and `uninstall` against throwaway home folders.
//
//   node test/setup-doctor.mjs                                 no browser: safe anywhere (needs `npm run build`)
//   FIREFOX=/path/to/firefox node test/setup-doctor.mjs        also the live cases with a real Firefox
//                                                              (Linux/Docker only: they need the isolated HOME
//                                                              the harness sets up there)
//
// Every run gets its own HOME, a PATH without your real `claude`, a canned process list
// (FOXWRIGHT_TEST_PS) and a BiDi port nobody listens on, so your own install and browser are never touched.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(root, 'host/dist/foxwright.mjs');
if (!fs.existsSync(cli)) {
  console.error('Build first: npm run build');
  process.exit(2);
}
const S = await import(path.join(root, 'host/src/setup.js'));
const isMac = process.platform === 'darwin';
const isLinux = process.platform === 'linux';
const isWin = process.platform === 'win32';
const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');

const results = [];
async function test(name, fn, { skip } = {}) {
  if (skip) {
    console.log(`  - ${name} (skipped: ${skip})`);
    return;
  }
  try {
    await fn();
    results.push(true);
    console.log(`  ✓ ${name}`);
  } catch (e) {
    results.push(false);
    console.log(`  ✗ ${name}\n      ${String(e.message).split('\n').join('\n      ')}`);
  }
}
const expect = (c, m) => { if (!c) throw new Error(m); };

const homes = [];
/** A fresh fake home: { home, bin, env, run(args, extraEnv) }. */
function sandbox() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fw-setup-')));
  homes.push(home);
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  const env = { ...process.env, HOME: home, USERPROFILE: home, PATH: `${bin}${path.delimiter}/usr/bin${path.delimiter}/bin`, FOXWRIGHT_TEST_PS: '', FOXWRIGHT_BIDI_PORT: '1' };
  for (const k of ['FOXWRIGHT_HOME', 'FOXWRIGHT_SOCKET', 'FOXWRIGHT_NATIVE_MANIFEST_DIR', 'FOXWRIGHT_BIDI_URL', 'XDG_CONFIG_HOME', 'FNM_DIR', 'VOLTA_HOME', 'MISE_DATA_DIR', 'ASDF_DATA_DIR', 'CLAUDE_CONFIG_DIR', 'WSL_DISTRO_NAME'])
    delete env[k];
  const run = (args, extra = {}, { file = cli, uid } = {}) => {
    const r = spawnSync(process.execPath, [file, ...args], { uid, gid: uid, env: { ...env, ...extra }, encoding: 'utf8', timeout: 60000 });
    return { code: r.status, out: strip(r.stdout + r.stderr) };
  };
  const nmDir = isMac ? path.join(home, 'Library/Application Support/Mozilla/NativeMessagingHosts') : path.join(home, '.mozilla/native-messaging-hosts');
  const launcher = path.join(home, '.foxwright', 'foxwright-host');
  return { home, bin, env, run, nmDir, launcher };
}
/**
 * Run the launcher like Firefox does, with a stdin that closes after half a second: the helper then
 * exits. (Closed from the start, it can exit before its first log line has reached the file.)
 */
function runLauncher(sb, extra = {}) {
  const r = spawnSync('/bin/sh', ['-c', 'sleep 0.5 | "$0" "$@"', sb.launcher, '/x/foxwright.json', 'kitsune@william-ricchiuti.com'], { env: { ...sb.env, ...extra }, encoding: 'utf8', timeout: 30000 });
  return { code: r.status, err: r.stderr || '', log: fs.existsSync(path.join(sb.home, '.foxwright/helper.log')) ? fs.readFileSync(path.join(sb.home, '.foxwright/helper.log'), 'utf8') : '' };
}
function writeProfile(home, { ext, rootDir = isMac ? path.join(home, 'Library/Application Support/Firefox') : path.join(home, '.mozilla/firefox') }) {
  fs.mkdirSync(path.join(rootDir, 'abc.default-release'), { recursive: true });
  fs.writeFileSync(path.join(rootDir, 'profiles.ini'), '[General]\nStartWithLastProfile=1\n\n[Profile0]\nName=default-release\nIsRelative=1\nPath=abc.default-release\nDefault=1\n');
  const addons = [{ id: 'uBlock0@raymondhill.net', active: true }];
  if (ext)
    addons.push({ id: 'kitsune@william-ricchiuti.com', version: '0.7.1', active: ext === 'enabled', userDisabled: ext === 'disabled' });
  fs.writeFileSync(path.join(rootDir, 'abc.default-release', 'extensions.json'), JSON.stringify({ schemaVersion: 36, addons }));
}
const firefoxPs = (exe = '/usr/lib/firefox/firefox') => `  4242 ${process.getuid?.() ?? 0} ${exe}\n  77 ${(process.getuid?.() ?? 0) + 1} /usr/lib/firefox/firefox`;

console.log('Foxwright: setup, doctor and uninstall');

// ---------- pure functions ----------
await test('launcherNodes reads the new launcher layout and the single path of 0.7.1', () => {
  const text = S.launcherScript(['/opt/homebrew/bin/node', '/opt/homebrew/Cellar/node/22.3.0/bin/node'], '/h/.foxwright/app/foxwright.mjs', '/h/.foxwright/helper.log');
  expect(JSON.stringify(S.launcherNodes(text)) === JSON.stringify(['/opt/homebrew/bin/node', '/opt/homebrew/Cellar/node/22.3.0/bin/node']), text);
  expect(S.launcherNodes('#!/bin/sh\nexec /usr/local/bin/node /h/app/foxwright.mjs host "$@"\n')[0] === '/usr/local/bin/node', 'old unquoted');
  expect(S.launcherNodes('#!/bin/sh\nexec \'/Users/a b/node\' \'/h/app/foxwright.mjs\' host "$@"\n')[0] === '/Users/a b/node', 'old quoted with a space');
  expect(S.launcherNodes('@echo off\r\n"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\a\\.foxwright\\app\\foxwright.mjs" host %*\r\n')[0] === 'C:\\Program Files\\nodejs\\node.exe', 'old .bat');
});

await test('Claude Code on Windows: arguments cmd.exe can\'t carry are found before anything is removed', () => {
  const add = (dir) => ['mcp', 'add', '--scope', 'user', 'foxwright', '-e', `FOXWRIGHT_GIF_DIR=${dir}`, '--', 'node', 'C:\\fw\\foxwright.mjs'];
  const cmd = 'C:\\npm\\claude.cmd', win = { win: true };
  expect(S.unsafeForCmd(cmd, add('C:\\Users\\x\\gifs\\'), win) === 'FOXWRIGHT_GIF_DIR=C:\\Users\\x\\gifs\\', 'a value ending in a backslash');
  expect(S.unsafeForCmd(cmd, add('C:\\100%\\gifs'), win) === 'FOXWRIGHT_GIF_DIR=C:\\100%\\gifs', 'a percent sign');
  expect(S.unsafeForCmd(cmd, add('C:\\Users\\x\\gifs'), win) === undefined, 'an ordinary folder');
  expect(S.unsafeForCmd('C:\\bin\\claude.exe', add('C:\\100%\\'), win) === undefined, 'claude.exe does not go through cmd.exe');
  expect(S.unsafeForCmd('/usr/local/bin/claude.cmd', add('/tmp/100%'), { win: false }) === undefined, 'not on Windows');
});

await test('Windows launcher: the helper and the log are named relative to the launcher (%~dp0), so a non-ASCII profile path is never written', () => {
  const dir = 'C:\\Users\\José\\.foxwright';
  const node = 'C:\\Program Files\\nodejs\\node.exe';
  const text = S.launcherScript([node], `${dir}\\app\\foxwright.mjs`, `${dir}\\helper.log`, { win: true, dir });
  const lines = text.split('\r\n');
  expect(lines.includes('"%FW_NODE%" "%~dp0app\\foxwright.mjs" host %*'), text);
  expect(lines.some(l => l.startsWith('>>"%~dp0helper.log" echo ')), text);
  expect(!/[^\x00-\x7f]/.test(text) && !text.includes('Users'), `a profile path is in the launcher:\n${text}`);
  expect(/npx foxwright-firefox@latest setup/.test(text), text);
  expect(JSON.stringify(S.launcherNodes(text)) === JSON.stringify([node]), 'launcherNodes');
  // Paths outside the launcher's folder (FOXWRIGHT_HOME elsewhere, tests) are written out as before.
  const other = S.launcherScript([node], 'D:\\fw\\app\\foxwright.mjs', 'D:\\100%\\helper.log', { win: true, dir });
  expect(other.includes('"%FW_NODE%" "D:\\fw\\app\\foxwright.mjs" host %*') && other.includes('>>"D:\\100%%\\helper.log" echo '), other);
});

await test('Windows launcher: a Node.js under a profile folder with other letters is named by its Windows variable', () => {
  const env = { USERPROFILE: 'C:\\Users\\José', APPDATA: 'C:\\Users\\José\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\José\\AppData\\Local' };
  const nodes = ['C:\\Program Files\\nodejs\\node.exe', 'c:\\users\\josé\\scoop\\apps\\nodejs\\current\\node.exe', `${env.APPDATA}\\fnm\\aliases\\100%\\node.exe`, `${env.LOCALAPPDATA}\\Volta\\bin\\node.exe`];
  const dir = `${env.USERPROFILE}\\.foxwright`;
  const text = S.launcherScript(nodes, `${dir}\\app\\foxwright.mjs`, `${dir}\\helper.log`, { win: true, dir, env });
  expect(!/[^\x00-\x7f]/.test(text), text);
  const tried = [...text.matchAll(/if exist "([^"]+)" set "FW_NODE=([^"]+)"/g)].map(m => m[1] === m[2] && m[1]);
  expect(JSON.stringify(tried) === JSON.stringify([nodes[0], '%USERPROFILE%\\scoop\\apps\\nodejs\\current\\node.exe', '%APPDATA%\\fnm\\aliases\\100%%\\node.exe', '%LOCALAPPDATA%\\Volta\\bin\\node.exe']), text);
  expect(JSON.stringify(S.launcherNodes(text)) === JSON.stringify(nodes), `doctor reads ${JSON.stringify(S.launcherNodes(text))}`);
});

await test('parseProcessList finds this user\'s Firefox (macOS ps and Windows tasklist output), sandboxKind spots Snap/Flatpak', () => {
  const uid = 501;
  const ps = `  1 0 /sbin/launchd\n 900 ${uid} /Applications/Firefox Nightly.app/Contents/MacOS/firefox\n 901 ${uid} /Applications/Firefox.app/Contents/MacOS/plugin-container\n 902 502 /Applications/Firefox.app/Contents/MacOS/firefox\n 903 ${uid} /usr/bin/firefoxpwa`;
  const got = S.parseProcessList(ps, 'darwin', uid);
  expect(got.length === 1 && got[0].pid === 900, JSON.stringify(got));
  const tl = '"System Idle Process","0","Services","0","8 K"\r\n"firefox.exe","5120","Console","1","300,000 K"\r\n"node.exe","77","Console","1","50,000 K"';
  const w = S.parseProcessList(tl, 'win32');
  expect(w.length === 1 && w[0].pid === 5120, JSON.stringify(w));
  expect(S.sandboxKind('/snap/firefox/4793/usr/lib/firefox/firefox') === 'snap', 'snap');
  expect(S.sandboxKind('/app/lib/firefox/firefox') === 'flatpak', 'flatpak');
  expect(S.sandboxKind('/usr/lib/firefox/firefox') === null, 'deb');
});

await test('nodeCandidates prefers a link that resolves to this Node, and skips fnm\'s per-shell links', () => {
  const sb = sandbox();
  const link = path.join(sb.bin, 'node');
  fs.symlinkSync(process.execPath, link);
  const multi = path.join(sb.home, 'fnm_multishells', '123_456', 'bin');
  fs.mkdirSync(multi, { recursive: true });
  fs.symlinkSync(process.execPath, path.join(multi, 'node'));
  const { stable } = S.nodeCandidates({ env: { PATH: [multi, sb.bin].join(path.delimiter) }, home: sb.home });
  expect(stable.includes(link), `stable: ${JSON.stringify(stable)}`);
  expect(!stable.some(p => p.includes('fnm_multishells')), `stable: ${JSON.stringify(stable)}`);
  expect(!stable.includes(process.execPath), 'the exact path is the fallback, not a stable path');
});

// ---------- setup + doctor without a browser ----------
if (process.platform === 'linux') {
  await test('setup keeps a private Claude Desktop settings file private, and mentions no old name to someone new', () => {
    const sb = sandbox();
    const cfgDir = path.join(sb.home, '.config/Claude'), cfg = path.join(cfgDir, 'claude_desktop_config.json');
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { other: { command: 'x', env: { API_KEY: 'k' } } } }), { mode: 0o600 });
    const r = sb.run(['setup', '--claude-desktop']);
    const mode = (fs.statSync(cfg).mode & 0o777).toString(8);
    expect(JSON.parse(fs.readFileSync(cfg, 'utf8')).mcpServers.foxwright, r.out);
    expect(mode === '600', `the settings file is now ${mode}`);
    expect(!/Zenko|Kitsune/.test(r.out), r.out);
  });
}

await test('doctor on a computer where setup never ran says so, and what to run', () => {
  const sb = sandbox();
  const r = sb.run(['doctor']);
  expect(r.code === 1, r.out);
  expect(/isn't set up/.test(r.out) && /Run: npx foxwright-firefox@latest setup/.test(r.out), r.out);
  expect(/This command: foxwright \d+\.\d+\.\d+/.test(r.out), r.out);
  expect(!fs.existsSync(path.join(sb.home, '.foxwright')), 'doctor must not create ~/.foxwright');
});

let main; // a set-up sandbox the next tests share
await test('setup writes a launcher that tries a stable Node path, then the exact one; registers "foxwright" and "zenko"', () => {
  main = sandbox();
  fs.symlinkSync(process.execPath, path.join(main.bin, 'node'));
  const r = main.run(['setup']);
  expect(r.code === 0, r.out);
  const nodes = S.launcherNodes(fs.readFileSync(main.launcher, 'utf8'));
  expect(nodes[0] === path.join(main.bin, 'node'), `nodes: ${JSON.stringify(nodes)}\n${r.out}`);
  expect(nodes.includes(process.execPath), `nodes: ${JSON.stringify(nodes)}`);
  for (const n of ['foxwright.json', 'zenko.json'])
    expect(JSON.parse(fs.readFileSync(path.join(main.nmDir, n), 'utf8')).path === main.launcher, n);
  expect(/Installed helper \d/.test(r.out), r.out);
  // Codex stops waiting for a tool after 60 s, less than the 2-minute permission window.
  expect(/tool_timeout_sec = 180/.test(r.out), 'setup should tell Codex users to raise tool_timeout_sec:\n' + r.out);
  expect(/OpenCode:[^\n]*"type":"local"[^\n]*"command":\[/.test(r.out), 'setup should print the OpenCode entry:\n' + r.out);
});

await test('the launcher starts the helper; with the stable link gone it falls back to the exact path', () => {
  let l = runLauncher(main);
  expect(l.code === 0 && /helper starting/.test(l.log), `code ${l.code}\n${l.err}\n${l.log}`);
  fs.rmSync(path.join(main.bin, 'node'));
  fs.rmSync(path.join(main.home, '.foxwright/helper.log'));
  l = runLauncher(main);
  expect(l.code === 0 && /helper starting/.test(l.log), `code ${l.code}\n${l.err}\n${l.log}`);
  const r = main.run(['doctor']);
  // Doctor may name another path to this same Node binary (with /bin -> /usr/bin, a system Node at
  // /usr/bin/node is also /bin/node): compare the file it names, not the spelling.
  const m = /Launcher uses Node\.js [\d.]+ at (.+?) \(.*is gone\)/.exec(r.out);
  expect(m, r.out);
  expect(fs.realpathSync(m[1]) === fs.realpathSync(process.execPath), `doctor names ${m[1]}, which is not this Node (${process.execPath})\n${r.out}`);
});

await test('doctor: Firefox not running; stale registry entries of dead helpers are cleaned up', () => {
  const reg = path.join(main.home, '.foxwright/browsers');
  fs.mkdirSync(reg, { recursive: true });
  fs.writeFileSync(path.join(reg, '999999.json'), JSON.stringify({ pid: 999999, socket: path.join(reg, '999999.sock'), browserId: 'x' }));
  fs.writeFileSync(path.join(reg, '999999.sock'), '');
  const r = main.run(['doctor']);
  expect(r.code === 1 && /Cleaned up 1 stale registry entry/.test(r.out), r.out);
  expect(/✗ Firefox is not running/.test(r.out) && /Start Firefox/.test(r.out), r.out);
  expect(!fs.existsSync(path.join(reg, '999999.json')) && !fs.existsSync(path.join(reg, '999999.sock')), 'stale files should be gone');
});

await test('doctor: an entry left by a killed helper whose pid another program has now is not taken for a helper', async () => {
  const { spawn } = await import('node:child_process');
  const reg = path.join(main.home, '.foxwright/browsers');
  const app = path.join(main.home, '.foxwright/app/foxwright.mjs');
  const hang = 'setTimeout(() => {}, 60000);';
  const entry = (pid) => {
    fs.writeFileSync(path.join(reg, `${pid}.json`), JSON.stringify({ pid, socket: path.join(reg, `${pid}.sock`), browserId: 'abcdefabcdef', name: 'Work', version: '0.9.1', started: 1 }));
    fs.writeFileSync(path.join(reg, `${pid}.sock`), '');
  };
  const other = spawn(process.execPath, ['-e', hang], { stdio: 'ignore' });
  let helper;
  const real = fs.readFileSync(app);
  try {
    entry(other.pid);
    let r = main.run(['doctor']);
    expect(/✗ Firefox is not running/.test(r.out) && !/A helper is registered/.test(r.out), r.out);
    expect(/no running helper found/.test(main.run(['doctor', '--share']).out), 'doctor --share');
    // A helper that really hangs is still reported.
    fs.writeFileSync(app, hang);
    helper = spawn(process.execPath, [app, 'host'], { stdio: 'ignore' });
    entry(helper.pid);
    r = main.run(['doctor']);
    expect(r.out.includes(`A helper is registered (pid ${helper.pid}) but doesn't answer`), r.out);
  } finally {
    fs.writeFileSync(app, real);
    for (const p of [other, helper].filter(Boolean)) {
      p.kill();
      for (const f of ['json', 'sock'])
        fs.rmSync(path.join(reg, `${p.pid}.${f}`), { force: true });
    }
  }
}, { skip: isWin && 'the command line of a process is not read on Windows' });

await test('doctor: Firefox running, extension not installed / disabled / enabled-but-not-connected', () => {
  const ps = { FOXWRIGHT_TEST_PS: firefoxPs() };
  writeProfile(main.home, { ext: null });
  let r = main.run(['doctor'], ps);
  expect(/Firefox is running, but the Foxwright extension isn't installed/.test(r.out) && r.out.includes('https://addons.mozilla.org/firefox/addon/foxwright/'), r.out);
  writeProfile(main.home, { ext: 'disabled' });
  r = main.run(['doctor'], ps);
  expect(/installed but disabled \(Firefox profile "default-release"\)/.test(r.out) && /about:addons/.test(r.out), r.out);
  writeProfile(main.home, { ext: 'enabled' });
  r = main.run(['doctor'], ps);
  expect(/extension is enabled \(Firefox profile "default-release"\), but it isn't connected/.test(r.out) && /Restart Firefox/.test(r.out), r.out);
  expect(r.code === 1, 'exit code');
});

await test('doctor warns about a Snap Firefox', () => {
  const r = main.run(['doctor'], { FOXWRIGHT_TEST_PS: firefoxPs('/snap/firefox/4793/usr/lib/firefox/firefox') });
  expect(/running as a Snap/.test(r.out) && /support\.mozilla\.org\/kb\/install-firefox-linux/.test(r.out), r.out);
});

await test('doctor prints the installed helper\'s version next to its own, and flags a difference', () => {
  // An install from before the VERSION marker: doctor reads the version from the installed bundle.
  const app = path.join(main.home, '.foxwright/app/foxwright.mjs');
  const marker = path.join(main.home, '.foxwright/app/VERSION');
  const real = fs.readFileSync(app), realMarker = fs.readFileSync(marker);
  fs.rmSync(marker);
  fs.writeFileSync(app, 'var VERSION = true ? "0.6.9" : "0.0.0";\n');
  const r = main.run(['doctor']);
  fs.writeFileSync(app, real);
  fs.writeFileSync(marker, realMarker);
  expect(/Installed helper 0\.6\.9/.test(r.out) && /installed helper is 0\.6\.9; this command is the newer \d/.test(r.out) && /npx foxwright-firefox@latest setup/.test(r.out), r.out);
});

await test('doctor: the launcher\'s Node.js is gone (it then says no Node in the helper log, exit 127)', () => {
  const sb = sandbox();
  expect(sb.run(['setup']).code === 0, 'setup');
  const app = path.join(sb.home, '.foxwright/app/foxwright.mjs');
  fs.writeFileSync(sb.launcher, S.launcherScript([path.join(sb.home, 'gone/bin/node')], app, path.join(sb.home, '.foxwright/helper.log')), { mode: 0o755 });
  const noNodePath = `${sb.bin}${path.delimiter}/bin`;
  const l = runLauncher(sb, { PATH: noNodePath });
  if (!S.findAllOnPath('node', { PATH: noNodePath }).length) {
    expect(l.code === 127 && /no Node\.js found/.test(l.err) && /launcher: Foxwright: no Node\.js found/.test(l.log), `code ${l.code}\n${l.err}\n${l.log}`);
  }
  const r = sb.run(['doctor']);
  expect(r.code === 1 && /The Node\.js the launcher was set up with is gone/.test(r.out) && /Re-run setup with the Node\.js you have now/.test(r.out), r.out);
}, { skip: process.platform === 'win32' && 'POSIX launcher' });

await test('setup --claude-code: a failing `claude mcp add` doesn\'t abort setup; it prints the command to run', () => {
  const sb = sandbox();
  fs.writeFileSync(path.join(sb.bin, 'claude'), '#!/bin/sh\nif [ "$2" = add ]; then echo "boom" >&2; exit 3; fi\nexit 1\n', { mode: 0o755 });
  const r = sb.run(['setup', '--claude-code']);
  expect(r.code === 0, r.out);
  expect(/Couldn't add Foxwright to Claude Code/.test(r.out) && /claude mcp add --scope user foxwright -- /.test(r.out), r.out);
  expect(/Next steps/.test(r.out), 'setup should carry on');
}, { skip: process.platform === 'win32' && 'POSIX shell script as fake claude' });

await test('Claude Desktop config: skipped on Linux without ~/.config/Claude; uninstall leaves no empty config, backup or folder', () => {
  const sb = sandbox();
  const cfgDir = isMac ? path.join(sb.home, 'Library/Application Support/Claude') : path.join(sb.home, '.config/Claude');
  const cfg = path.join(cfgDir, 'claude_desktop_config.json');
  let r = sb.run(['setup', '--claude-desktop']);
  if (isLinux) {
    expect(/Skipped Claude Desktop/.test(r.out) && !fs.existsSync(cfgDir), r.out);
    fs.mkdirSync(cfgDir, { recursive: true }); // as if an (unofficial) Claude Desktop had made it
    r = sb.run(['setup', '--claude-desktop']);
  }
  expect(fs.existsSync(cfg) && JSON.parse(fs.readFileSync(cfg, 'utf8')).mcpServers.foxwright, r.out);
  sb.run(['setup', '--claude-desktop']); // a second run makes a .bak of our own file
  r = sb.run(['uninstall']);
  expect(r.code === 0, r.out);
  expect(!fs.existsSync(cfg) && !fs.existsSync(cfg + '.bak'), `config or backup left behind:\n${r.out}`);
  if (isMac)
    expect(!fs.existsSync(cfgDir), 'setup created the Claude folder, so uninstall removes it when empty');
  else
    expect(fs.existsSync(cfgDir), 'a Claude folder setup didn\'t create stays');
  expect(!fs.existsSync(sb.nmDir), `empty native-messaging folder left behind:\n${r.out}`);
  expect(!fs.existsSync(path.join(sb.home, '.foxwright')), '~/.foxwright');
});

await test('Claude Desktop config that is not valid JSON is left alone, and a backup survives a second run', () => {
  const sb = sandbox();
  const cfgDir = isMac ? path.join(sb.home, 'Library/Application Support/Claude') : path.join(sb.home, '.config/Claude');
  const cfg = path.join(cfgDir, 'claude_desktop_config.json');
  fs.mkdirSync(cfgDir, { recursive: true });
  // A comment and a trailing comma: Claude Desktop's own file can end up like this after a hand edit.
  const broken = '{\n  // my servers\n  "mcpServers": { "other": { "command": "x" }, },\n  "preferences": { "a": 1 }\n}\n';
  fs.writeFileSync(cfg, broken);
  let r = sb.run(['setup', '--claude-desktop']);
  expect(fs.readFileSync(cfg, 'utf8') === broken, `the config was rewritten:\n${fs.readFileSync(cfg, 'utf8')}`);
  expect(!fs.existsSync(cfg + '.bak'), 'a backup of a file that was not changed');
  expect(/Couldn't add Foxwright to Claude Desktop/.test(r.out) && /isn't valid JSON/.test(r.out) && !/Added Foxwright to Claude Desktop/.test(r.out), r.out);
  // A valid file (here with a byte-order mark) keeps its other entries; running setup again keeps the backup of the original.
  const original = '﻿' + JSON.stringify({ mcpServers: { other: { command: 'x' } }, preferences: { a: 1 } });
  fs.writeFileSync(cfg, original);
  r = sb.run(['setup', '--claude-desktop']);
  const now = JSON.parse(fs.readFileSync(cfg, 'utf8'));
  expect(now.mcpServers.other && now.mcpServers.foxwright && now.preferences.a === 1, r.out);
  expect(fs.readFileSync(cfg + '.bak', 'utf8') === original, 'the backup is not the original');
  sb.run(['setup', '--claude-desktop']);
  expect(fs.readFileSync(cfg + '.bak', 'utf8') === original, 'a second run replaced the backup of the original');
});

await test('setup refuses to replace a newer installed helper, and changes nothing', () => {
  const sb = sandbox();
  expect(sb.run(['setup']).code === 0, 'setup');
  const app = path.join(sb.home, '.foxwright/app/foxwright.mjs');
  // Setup and doctor read the installed version from the VERSION marker, else from the bundle's text
  // (they never run the installed file). A newer install, as a future setup writes it:
  const newer = 'var VERSION = true ? "99.0.0" : "0.0.0";\n';
  fs.writeFileSync(app, newer);
  fs.writeFileSync(path.join(sb.home, '.foxwright/app/VERSION'), '99.0.0\n');
  const launcher = fs.readFileSync(sb.launcher, 'utf8');
  fs.writeFileSync(sb.launcher, launcher + '# marker\n');
  const r = sb.run(['setup', '--claude-desktop']);
  expect(r.code === 1, `exit ${r.code}\n${r.out}`);
  expect(/installed Foxwright helper \(99\.0\.0\) is newer than this command \(\d+\.\d+\.\d+\)/.test(r.out) && r.out.includes('npx foxwright-firefox@latest setup --claude-desktop'), r.out);
  expect(fs.readFileSync(app, 'utf8') === newer, 'the newer helper was replaced');
  expect(fs.readFileSync(sb.launcher, 'utf8') === launcher + '# marker\n', 'the launcher was rewritten');
  expect(!/Installed helper/.test(r.out), r.out);
  // An older installed helper (from before the VERSION marker) is replaced as before.
  fs.rmSync(path.join(sb.home, '.foxwright/app/VERSION'));
  fs.writeFileSync(app, 'var VERSION = true ? "0.6.9" : "0.0.0";\n');
  const up = sb.run(['setup']);
  expect(up.code === 0 && !fs.readFileSync(app, 'utf8').includes('"0.6.9"'), up.out);
});

await test('Claude Desktop entry with a Node.js that is gone: doctor reports it, and any setup run repairs it', () => {
  const sb = sandbox();
  const cfgDir = isMac ? path.join(sb.home, 'Library/Application Support/Claude') : path.join(sb.home, '.config/Claude');
  const cfg = path.join(cfgDir, 'claude_desktop_config.json');
  const read = () => JSON.parse(fs.readFileSync(cfg, 'utf8'));
  const problems = (out) => Number(/(\d+) problem\(s\) found/.exec(out)?.[1]);
  // Without an entry, a plain setup neither creates the file nor mentions Claude Desktop.
  let r = sb.run(['setup']);
  expect(r.code === 0 && !fs.existsSync(cfg) && !/Updated Foxwright's entry/.test(r.out), r.out);
  fs.mkdirSync(cfgDir, { recursive: true });
  fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { other: { command: 'x' } } }));
  r = sb.run(['setup']);
  expect(!read().mcpServers.foxwright && !/Updated Foxwright's entry/.test(r.out), 'setup without a flag added an entry:\n' + r.out);
  expect(sb.run(['setup', '--claude-desktop']).code === 0, 'setup --claude-desktop');
  const good = read().mcpServers.foxwright;
  let d = sb.run(['doctor']);
  const before = problems(d.out);
  expect(/Claude Desktop starts Foxwright with /.test(d.out) && !/which is gone/.test(d.out), d.out);
  // As after an nvm upgrade: the Node.js the entry names no longer exists.
  const gone = path.join(sb.home, 'nvm/versions/node/v20.1.0/bin/node');
  const stale = { mcpServers: { other: { command: 'x' }, foxwright: { ...good, command: gone, env: { A: '1' } } } };
  fs.writeFileSync(cfg, JSON.stringify(stale));
  d = sb.run(['doctor']);
  expect(d.code === 1 && d.out.includes(`Claude Desktop's Foxwright entry starts ${gone}, which is gone`) && d.out.includes('npx foxwright-firefox@latest setup --claude-desktop'), d.out);
  expect(problems(d.out) === before + 1, `problems: ${before} → ${problems(d.out)}\n${d.out}`);
  const share = sb.run(['doctor', '--share']);
  expect(share.code === 1 && /Claude Desktop entry's Node\.js: missing/.test(share.out) && !share.out.includes(sb.home), share.out);
  r = sb.run(['setup']);
  const now = read().mcpServers;
  expect(r.code === 0 && /Updated Foxwright's entry in Claude Desktop/.test(r.out), r.out);
  expect(now.foxwright.command === good.command && JSON.stringify(now.foxwright.args) === JSON.stringify(good.args) && now.foxwright.env.A === '1' && now.other, JSON.stringify(now));
  // The first change made .bak (the original); this one gets its own numbered backup.
  expect(JSON.stringify(JSON.parse(fs.readFileSync(cfg + '.bak.2', 'utf8'))) === JSON.stringify(stale), 'no backup of the file as it was');
  expect(JSON.parse(fs.readFileSync(cfg + '.bak', 'utf8')).mcpServers.other && !JSON.parse(fs.readFileSync(cfg + '.bak', 'utf8')).mcpServers.foxwright, 'the backup of the original was replaced');
  r = sb.run(['setup']);
  expect(!/Updated Foxwright's entry/.test(r.out), 'a second run changed it again:\n' + r.out);
  // An entry the user wrote by hand (it doesn't run the installed helper) is theirs: a plain setup leaves it.
  const own = JSON.stringify({ mcpServers: { foxwright: { command: 'npx', args: ['-y', 'foxwright-firefox@latest', 'mcp'] } } });
  fs.writeFileSync(cfg, own);
  r = sb.run(['setup']);
  expect(fs.readFileSync(cfg, 'utf8') === own && !/Updated Foxwright's entry/.test(r.out), `a hand-written entry was rewritten:\n${r.out}`);
  // A file that can't be parsed is left alone.
  const broken = '{ "mcpServers": { "foxwright": { "command": "/gone/node", }, } }';
  fs.writeFileSync(cfg, broken);
  r = sb.run(['setup']);
  expect(r.code === 0 && fs.readFileSync(cfg, 'utf8') === broken, r.out);
});

await test('uninstall and setup handle a Claude Desktop config with a byte-order mark; one they can\'t read is named, with what to delete', () => {
  const sb = sandbox();
  const cfgDir = isMac ? path.join(sb.home, 'Library/Application Support/Claude') : path.join(sb.home, '.config/Claude');
  const cfg = path.join(cfgDir, 'claude_desktop_config.json');
  const read = () => JSON.parse(fs.readFileSync(cfg, 'utf8').replace(/^\uFEFF/, '')).mcpServers;
  fs.mkdirSync(cfgDir, { recursive: true });
  fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { other: { command: 'x' } } }));
  expect(sb.run(['setup', '--claude-desktop']).code === 0, 'setup');
  const withEntry = fs.readFileSync(cfg, 'utf8');
  // Windows Notepad and PowerShell save a mark at the start.
  fs.writeFileSync(cfg, '\uFEFF' + withEntry);
  let r = sb.run(['uninstall']);
  expect(r.code === 0 && read().other && !read().foxwright && /Removed Foxwright from Claude Desktop/.test(r.out), r.out + fs.readFileSync(cfg, 'utf8'));
  // Comments: not something to rewrite, but the entry would stay behind, so say it.
  const commented = withEntry.replace('{\n', '{\n  // my servers\n');
  fs.writeFileSync(cfg, commented);
  expect(sb.run(['setup']).code === 0, 'setup again');
  r = sb.run(['uninstall']);
  expect(fs.readFileSync(cfg, 'utf8') === commented, 'the file was rewritten');
  expect(/Couldn't remove Foxwright from Claude Desktop/.test(r.out) && r.out.includes(`Delete the "foxwright" entry from ${cfg} yourself`), r.out);
  // Unreadable, but Foxwright isn't in it: nothing to say.
  fs.writeFileSync(cfg, '{ "mcpServers": { "other": {}, } }');
  r = sb.run(['uninstall']);
  expect(r.code === 0 && !/Claude Desktop \(/.test(r.out), r.out);
});

await test('setup --claude-desktop / --claude-code keeps the environment settings of an existing entry', () => {
  const sb = sandbox();
  const cfgDir = isMac ? path.join(sb.home, 'Library/Application Support/Claude') : path.join(sb.home, '.config/Claude');
  const cfg = path.join(cfgDir, 'claude_desktop_config.json');
  const env = { FOXWRIGHT_TRUSTED: '0', FOXWRIGHT_GIF_DIR: '/my gifs' };
  fs.mkdirSync(cfgDir, { recursive: true });
  fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { foxwright: { command: '/gone/node', args: ['old'], env } } }));
  let r = sb.run(['setup', '--claude-desktop']);
  const e = JSON.parse(fs.readFileSync(cfg, 'utf8')).mcpServers.foxwright;
  expect(JSON.stringify(e.env) === JSON.stringify(env) && e.command !== '/gone/node' && e.args[1] === 'mcp', JSON.stringify(e));
  // Claude Code: setup removes the entry and adds it again, so it has to hand the settings over.
  const log = path.join(sb.home, 'claude.log');
  fs.writeFileSync(path.join(sb.bin, 'claude'), `#!/bin/sh\nfor a in "$@"; do printf '%s|' "$a"; done >> '${log}'\necho >> '${log}'\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(sb.home, '.claude.json'), JSON.stringify({ mcpServers: { foxwright: { type: 'stdio', command: '/gone/node', args: ['old'], env } } }));
  r = sb.run(['setup', '--claude-code']);
  const add = fs.readFileSync(log, 'utf8').split('\n').find(l => l.startsWith('mcp|add|'));
  expect(add?.startsWith('mcp|add|--scope|user|foxwright|--env|FOXWRIGHT_TRUSTED=0|--env|FOXWRIGHT_GIF_DIR=/my gifs|--|'), `${add}\n${r.out}`);
  // No entry yet: no options.
  fs.rmSync(path.join(sb.home, '.claude.json'));
  fs.rmSync(log);
  sb.run(['setup', '--claude-code']);
  expect(/^mcp\|add\|--scope\|user\|foxwright\|--\|/m.test(fs.readFileSync(log, 'utf8')), fs.readFileSync(log, 'utf8'));
}, { skip: isWin && 'POSIX shell script as fake claude' });

// ---------- Windows folders, tried here with the platform name changed ----------
/** A sandbox whose runs believe they are on Windows: its folders, and a `reg` that knows every key. */
function windowsSandbox() {
  const sb = sandbox();
  const local = path.join(sb.home, 'AppData/Local'), roaming = path.join(sb.home, 'AppData/Roaming');
  fs.mkdirSync(local, { recursive: true });
  fs.mkdirSync(roaming, { recursive: true });
  fs.writeFileSync(path.join(sb.bin, 'reg'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const preload = path.join(sb.home, 'win32.mjs');
  fs.writeFileSync(preload, "Object.defineProperty(process, 'platform', { value: 'win32' });\n");
  const env = { APPDATA: roaming, LOCALAPPDATA: local, NODE_OPTIONS: `--import=${preload}` };
  return { ...sb, local, roaming, run: (args, extra = {}) => sb.run(args, { ...env, ...extra }) };
}
const noFakeWindows = isWin && 'uses POSIX paths and scripts';

await test('Windows: a packaged Claude Desktop\'s own copy of the settings file is set up, checked and cleaned as well', () => {
  const sb = windowsSandbox();
  const usual = path.join(sb.roaming, 'Claude/claude_desktop_config.json');
  const own = path.join(sb.local, 'Packages/Claude_pzs8sxrjxfjjc/LocalCache/Roaming/Claude/claude_desktop_config.json');
  const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
  // The package is there but has no copy: Windows then hands the app the usual file. A copy made by
  // setup would hide the servers in that one.
  fs.mkdirSync(path.dirname(own), { recursive: true });
  fs.mkdirSync(path.dirname(usual), { recursive: true });
  fs.writeFileSync(usual, JSON.stringify({ mcpServers: { other: { command: 'x' } } }));
  let r = sb.run(['setup', '--claude-desktop']);
  expect(r.code === 0 && read(usual).mcpServers.foxwright && read(usual).mcpServers.other && !fs.existsSync(own), r.out);
  expect(!/reads instead/.test(sb.run(['doctor']).out), 'nothing to warn about yet');
  // The app wrote its own copy: that is the one it reads.
  fs.writeFileSync(own, JSON.stringify({ mcpServers: { mine: { command: 'y' } }, preferences: { a: 1 } }));
  r = sb.run(['doctor']);
  expect(r.out.includes(`not in ${own}`) && /npx foxwright-firefox@latest setup --claude-desktop/.test(r.out), r.out);
  r = sb.run(['setup', '--claude-desktop']);
  expect(read(own).mcpServers.foxwright && read(own).mcpServers.mine && read(own).preferences.a === 1 && r.out.includes(own), r.out);
  r = sb.run(['doctor']);
  expect(!/reads instead/.test(r.out) && (r.out.match(/Claude Desktop starts Foxwright with/g) || []).length === 1, r.out);
  r = sb.run(['uninstall']);
  expect(!read(own).mcpServers.foxwright && read(own).mcpServers.mine && !read(usual).mcpServers.foxwright && read(usual).mcpServers.other, r.out);
}, { skip: noFakeWindows });

await test('Windows: doctor finds the extension in a Firefox from the Microsoft Store', () => {
  const sb = windowsSandbox();
  expect(sb.run(['setup']).code === 0, 'setup');
  writeProfile(sb.home, { ext: null, rootDir: path.join(sb.roaming, 'Mozilla/Firefox') }); // an older, ordinary Firefox
  writeProfile(sb.home, { ext: 'enabled', rootDir: path.join(sb.local, 'Packages/Mozilla.Firefox_n80bbvh6b1yt2/LocalCache/Roaming/Mozilla/Firefox') });
  const r = sb.run(['doctor'], { FOXWRIGHT_TEST_PS: '"firefox.exe","5120","Console","1","300,000 K"' });
  expect(/extension is enabled \(Firefox profile "default-release"\)/.test(r.out), r.out);
}, { skip: noFakeWindows });

await test('Windows: the entry of an install under an old name goes, although its path has backslashes', () => {
  const sb = windowsSandbox();
  const cfg = path.join(sb.roaming, 'Claude/claude_desktop_config.json');
  fs.mkdirSync(path.dirname(cfg), { recursive: true });
  fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { zenko: { command: 'node.exe', args: ['C:\\Users\\a\\.zenko\\app\\zenko.mjs', 'mcp'] } } }));
  const r = sb.run(['setup']);
  const servers = JSON.parse(fs.readFileSync(cfg, 'utf8')).mcpServers;
  expect(!servers.zenko && servers.foxwright, r.out);
}, { skip: noFakeWindows });

await test('WSL: setup and doctor say that Firefox on Windows can\'t use this helper', () => {
  const sb = sandbox();
  const wsl = { WSL_DISTRO_NAME: 'Ubuntu' };
  expect(/This is WSL.*run setup in a Windows terminal/.test(sb.run(['setup'], wsl).out), 'setup');
  let r = sb.run(['doctor'], wsl);
  expect(/This is WSL/.test(r.out) && /\d\. If your Firefox is the Windows one/.test(r.out), r.out);
  r = sb.run(['doctor'], { ...wsl, FOXWRIGHT_TEST_PS: firefoxPs() });
  expect(!/This is WSL/.test(r.out), `Firefox runs inside WSL:\n${r.out}`);
  expect(!/WSL/.test(sb.run(['setup']).out + sb.run(['doctor']).out), 'not WSL');
}, { skip: !isLinux && 'Linux only' });

// ---------- sudo, and folders this user can't write to ----------
const isRoot = process.getuid?.() === 0;
const NOBODY = 65534;
const chownAll = (dir, uid) => {
  fs.lchownSync(dir, uid, uid);
  if (fs.lstatSync(dir).isDirectory())
    for (const n of fs.readdirSync(dir))
      chownAll(path.join(dir, n), uid);
};

await test('sudo in someone else\'s home folder is refused; root in its own (a container, CI) is not', () => {
  const sb = sandbox();
  const mine = fs.statSync(sb.home).uid;
  expect(S.wrongUser({ uid: 0, env: { SUDO_USER: 'ann' }, home: sb.home }) === (mine !== 0), 'root by sudo');
  expect(!S.wrongUser({ uid: 0, env: {}, home: sb.home }), 'root without sudo');
  expect(!S.wrongUser({ uid: 1000, env: { SUDO_USER: 'ann' }, home: sb.home }), 'an ordinary user');
  if (!isRoot)
    return;
  let r = sb.run(['setup'], { SUDO_USER: 'ann' });
  expect(r.code === 0, `root in its own home folder: ${r.out}`);
  const ann = sandbox();
  chownAll(ann.home, NOBODY);
  for (const cmd of ['setup', 'uninstall']) {
    r = ann.run([cmd], { SUDO_USER: 'ann' });
    expect(r.code === 1 && /Run this without sudo/.test(r.out) && !fs.existsSync(path.join(ann.home, '.foxwright')) && !fs.existsSync(ann.nmDir), r.out);
  }
}, { skip: isWin && 'no sudo' });

await test('after a setup with sudo: setup, uninstall and doctor say whose the folder is and how to take it back', () => {
  const sb = sandbox();
  expect(sb.run(['setup']).code === 0, 'setup as root'); // from before setup refused sudo
  fs.lchownSync(sb.home, NOBODY, NOBODY);
  const chown = `sudo chown -R "$(id -un)" ${path.join(sb.home, '.foxwright')} ${isMac ? '' : path.join(sb.home, '.mozilla')}`;
  for (const cmd of ['setup', 'uninstall', 'doctor']) {
    const r = sb.run([cmd], {}, { uid: NOBODY });
    expect(r.code === 1 && /belongs to another user/.test(r.out) && r.out.includes(chown), `${cmd}:\n${r.out}`);
    expect(!/\n\s+at /.test(r.out) && !/Re-run setup/.test(r.out), `${cmd}:\n${r.out}`);
  }
  const share = sb.run(['doctor', '--share'], {}, { uid: NOBODY });
  expect(/not writable for this user/.test(share.out) && !share.out.includes(sb.home), share.out);
  // The advice works.
  for (const d of ['.foxwright', isMac ? 'Library' : '.mozilla'])
    chownAll(path.join(sb.home, d), NOBODY);
  const r = sb.run(['setup'], {}, { uid: NOBODY });
  expect(r.code === 0 && /Installed helper/.test(r.out), r.out);
}, { skip: !isRoot && 'needs root to make folders of another user' });

await test('a folder setup can\'t write to stops it before it changes anything, without a stack trace', () => {
  const sb = sandbox();
  const uid = isRoot ? NOBODY : undefined;
  if (isRoot)
    chownAll(sb.home, NOBODY);
  fs.mkdirSync(sb.nmDir, { recursive: true });
  if (isRoot)
    chownAll(sb.home, NOBODY);
  fs.chmodSync(sb.nmDir, 0o500);
  let r = sb.run(['setup'], {}, { uid });
  expect(r.code === 1 && r.out.includes(`can't write to ${sb.nmDir}`) && !/\n\s+at /.test(r.out), r.out);
  expect(!fs.existsSync(path.join(sb.home, '.foxwright')), 'setup had begun');
  fs.chmodSync(sb.nmDir, 0o700);
  expect(sb.run(['setup'], {}, { uid }).code === 0, 'setup');
  // A registration that works in a folder kept by something else is no problem for doctor.
  fs.chmodSync(sb.nmDir, 0o500);
  r = sb.run(['doctor'], {}, { uid });
  fs.chmodSync(sb.nmDir, 0o700);
  expect(!/can't write/.test(r.out) && /Registered with Firefox/.test(r.out), r.out);
  // Something the first look doesn't cover: still a sentence that names the file.
  const app = path.join(sb.home, '.foxwright/app/foxwright.mjs');
  fs.chmodSync(app, 0o000);
  fs.rmSync(path.join(sb.home, '.foxwright/app/VERSION'));
  fs.chmodSync(sb.launcher, 0o000);
  r = sb.run(['doctor'], {}, { uid });
  expect(r.code === 1 && r.out.includes(`no permission for ${sb.launcher}`) && !/\n\s+at /.test(r.out), r.out);
}, { skip: isWin && 'POSIX permissions' });

await test('--help and unknown options change nothing', () => {
  const sb = sandbox();
  const dir = path.join(sb.home, '.foxwright');
  for (const args of [['setup', '--help'], ['setup', '-h'], ['setup', '--cursor'], ['setup', '--claude_desktop']]) {
    const r = sb.run(args);
    expect(!fs.existsSync(dir), `${args.join(' ')} installed something:\n${r.out}`);
    expect(/--help|-h/.test(args[1]) ? r.code === 0 && /Usage:/.test(r.out) : r.code === 2 && r.out.includes(`unknown option ${args[1]}`), `${args.join(' ')} → ${r.code}\n${r.out}`);
  }
  expect(sb.run(['setup']).code === 0 && fs.existsSync(path.join(dir, 'app', 'foxwright.mjs')), 'setup');
  for (const args of [['uninstall', '--help'], ['uninstall', '--dry-run'], ['doctor', '--help'], ['doctor', '--fix']]) {
    const r = sb.run(args);
    expect(fs.existsSync(path.join(dir, 'app', 'foxwright.mjs')), `${args.join(' ')} removed the helper:\n${r.out}`);
    expect(args[1] === '--help' ? r.code === 0 && /Usage:/.test(r.out) : r.code === 2 && /Nothing was changed/.test(r.out), `${args.join(' ')} → ${r.code}\n${r.out}`);
  }
});

await test('uninstall keeps a Claude Desktop config that has other servers, and a native-messaging folder with other files', () => {
  const sb = sandbox();
  const cfgDir = isMac ? path.join(sb.home, 'Library/Application Support/Claude') : path.join(sb.home, '.config/Claude');
  const cfg = path.join(cfgDir, 'claude_desktop_config.json');
  fs.mkdirSync(cfgDir, { recursive: true });
  fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { other: { command: 'x' } } }));
  fs.mkdirSync(sb.nmDir, { recursive: true });
  fs.writeFileSync(path.join(sb.nmDir, 'other.json'), '{}');
  sb.run(['setup', '--claude-desktop']);
  const r = sb.run(['uninstall']);
  const left = JSON.parse(fs.readFileSync(cfg, 'utf8'));
  expect(left.mcpServers.other && !left.mcpServers.foxwright, JSON.stringify(left));
  expect(fs.existsSync(path.join(sb.nmDir, 'other.json')) && !fs.existsSync(path.join(sb.nmDir, 'foxwright.json')), r.out);
});

await test('doctor: a Snap or Flatpak Firefox that is the only one installed is flagged even when it is not running', () => {
  const sb = sandbox();
  const only = (paths) => S.sandboxedFirefoxOnly({ home: sb.home, env: { PATH: sb.bin }, exists: p => paths.includes(p) });
  expect(only([]) === null, 'no Firefox at all: nothing to say');
  expect(only(['/snap/bin/firefox']) === 'snap', `snap only: ${only(['/snap/bin/firefox'])}`);
  expect(only([path.join(sb.home, '.var', 'app', 'org.mozilla.firefox')]) === 'flatpak', 'flatpak only');
  // Ubuntu's /usr/bin/firefox wrapper script for the Snap is not another Firefox; a real binary is.
  // Only the Snap and this sandbox's files exist here: a Firefox installed on the test machine
  // (GitHub's Ubuntu image has /usr/lib/firefox) must not decide the result.
  const inSandbox = p => p === '/snap/bin/firefox' || (p.startsWith(sb.home + path.sep) && fs.existsSync(p));
  fs.writeFileSync(path.join(sb.bin, 'firefox'), '#!/bin/sh\nexec /snap/bin/firefox "$@"\n', { mode: 0o755 });
  expect(S.sandboxedFirefoxOnly({ home: sb.home, env: { PATH: sb.bin }, exists: inSandbox }) === 'snap', 'the Snap wrapper script counted as a Firefox');
  fs.writeFileSync(path.join(sb.bin, 'firefox'), Buffer.alloc(20000, 1), { mode: 0o755 });
  expect(S.sandboxedFirefoxOnly({ home: sb.home, env: { PATH: sb.bin }, exists: inSandbox }) === null, 'a real Firefox next to the Snap');
}, { skip: !isLinux && 'Linux only' });

await test('LibreWolf/Floorp in ~/.config use the Firefox registration; ~/.librewolf gets its own', () => {
  const sb = sandbox();
  fs.mkdirSync(path.join(sb.home, '.config/librewolf'), { recursive: true });
  fs.mkdirSync(path.join(sb.home, '.config/floorp'), { recursive: true });
  let r = sb.run(['setup']);
  expect(/LibreWolf \(~\/\.config\/librewolf\) uses the Firefox registration/.test(r.out) && /Floorp \(~\/\.config\/floorp\) uses the Firefox registration/.test(r.out), r.out);
  expect(!fs.existsSync(path.join(sb.home, '.config/librewolf/native-messaging-hosts')), 'no folder under ~/.config/librewolf');
  fs.mkdirSync(path.join(sb.home, '.librewolf'));
  r = sb.run(['setup']);
  expect(/Also registered with LibreWolf: .*\.librewolf\/native-messaging-hosts/.test(r.out) && fs.existsSync(path.join(sb.home, '.librewolf/native-messaging-hosts/foxwright.json')), r.out);
  r = sb.run(['uninstall']);
  expect(!fs.existsSync(path.join(sb.home, '.librewolf/native-messaging-hosts')), `left: ${r.out}`);
  expect(fs.existsSync(path.join(sb.home, '.librewolf')), 'LibreWolf\'s own folder stays');
}, { skip: !isLinux && 'Linux folders' });

// ---------- setup's own files: no links followed, backups kept, one run at a time, nothing executed ----------
await test('setup replaces a link planted at its launcher or helper instead of writing through it', () => {
  if (isWin)
    return;
  const sb = sandbox();
  expect(sb.run(['setup']).code === 0, 'setup');
  const victim = path.join(sb.home, 'victim.txt');
  fs.writeFileSync(victim, 'untouched');
  for (const f of [sb.launcher, path.join(sb.home, '.foxwright/app/foxwright.mjs'), path.join(sb.nmDir, 'foxwright.json')]) {
    fs.rmSync(f);
    fs.symlinkSync(victim, f);
  }
  const r = sb.run(['setup']);
  expect(r.code === 0, r.out);
  expect(fs.readFileSync(victim, 'utf8') === 'untouched', 'setup wrote through a planted link: ' + fs.readFileSync(victim, 'utf8').slice(0, 80));
  for (const f of [sb.launcher, path.join(sb.home, '.foxwright/app/foxwright.mjs'), path.join(sb.nmDir, 'foxwright.json')])
    expect(fs.lstatSync(f).isFile(), `${f} is still a link`);
  const l = runLauncher(sb);
  expect(l.code === 0 && /helper starting/.test(l.log), `launcher doesn't start the helper: ${l.err}\n${l.log}`);
});

await test('setup keeps the first backup of a Claude Desktop config when it changes the file again later', () => {
  const sb = sandbox();
  const cfgDir = isMac ? path.join(sb.home, 'Library/Application Support/Claude') : path.join(sb.home, '.config/Claude');
  const cfg = path.join(cfgDir, 'claude_desktop_config.json');
  fs.mkdirSync(cfgDir, { recursive: true });
  const original = JSON.stringify({ mcpServers: { other: { command: 'x' } } });
  fs.writeFileSync(cfg, original);
  expect(sb.run(['setup', '--claude-desktop']).code === 0, 'first setup');
  // Later the person edits the file by hand (drops Foxwright), and setup runs again.
  const edited = JSON.stringify({ mcpServers: { other: { command: 'y' } } });
  fs.writeFileSync(cfg, edited);
  expect(sb.run(['setup', '--claude-desktop']).code === 0, 'second setup');
  expect(fs.readFileSync(cfg + '.bak', 'utf8') === original, 'the backup of the original was replaced');
  expect(fs.readFileSync(cfg + '.bak.2', 'utf8') === edited, 'the second change should get its own backup (.bak.2)');
  expect(JSON.parse(fs.readFileSync(cfg, 'utf8')).mcpServers.foxwright, 'Foxwright entry');
});

await test('a second setup while one is running stops with a clear message; a lock left by a crashed run is taken over', () => {
  const sb = sandbox();
  fs.mkdirSync(path.join(sb.home, '.foxwright'), { recursive: true });
  const lock = path.join(sb.home, '.foxwright/setup.lock');
  fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, at: Date.now() })); // a live run
  let r = sb.run(['setup']);
  expect(r.code === 1 && /Another Foxwright setup is running/.test(r.out) && !fs.existsSync(path.join(sb.home, '.foxwright/app')), r.out);
  fs.writeFileSync(lock, JSON.stringify({ pid: 999995, at: Date.now() })); // its process is gone
  r = sb.run(['setup']);
  expect(r.code === 0 && fs.existsSync(path.join(sb.home, '.foxwright/app/foxwright.mjs')), r.out);
  expect(!fs.existsSync(lock), 'setup should remove its lock when it finishes');
});

await test('doctor and doctor --share never run the installed helper to learn its version', () => {
  const sb = sandbox();
  expect(sb.run(['setup']).code === 0, 'setup');
  const marker = path.join(sb.home, 'executed.txt');
  // A changed installed file that would leave a mark if anything ran it.
  fs.writeFileSync(path.join(sb.home, '.foxwright/app/foxwright.mjs'), `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(marker)}, 'ran'); console.log('9.9.9');\n`);
  const a = sb.run(['doctor']);
  const b = sb.run(['doctor', '--share']);
  expect(!fs.existsSync(marker), `the installed helper was executed:\n${a.out}\n${b.out}`);
  expect(/Installed helper \d+\.\d+\.\d+/.test(a.out) && !/9\.9\.9/.test(a.out + b.out), 'doctor should report the version setup recorded:\n' + a.out);
});

// ---------- which helper processes and registry files setup and the MCP server trust ----------
const B = await import(path.join(root, 'host/src/browsers.js'));
/** Run fn with FOXWRIGHT_HOME pointing into a fresh sandbox; returns the sandbox. */
async function withHome(fn) {
  const sb = sandbox();
  const before = process.env.FOXWRIGHT_HOME;
  process.env.FOXWRIGHT_HOME = path.join(sb.home, '.foxwright');
  fs.mkdirSync(path.join(sb.home, '.foxwright/browsers'), { recursive: true });
  try {
    await fn(sb, path.join(sb.home, '.foxwright/browsers'));
  } finally {
    if (before === undefined)
      delete process.env.FOXWRIGHT_HOME;
    else
      process.env.FOXWRIGHT_HOME = before;
  }
  return sb;
}

await test('setup never signals pid -1, 0, 1, a non-integer, or its own pid', () => {
  for (const p of [-1, 0, 1, 1.5, '42', NaN, process.pid])
    expect(!S.signalablePid(p), `signalablePid(${p}) should be false`);
  expect(S.signalablePid(424242), 'an ordinary pid is fine');
});

await test('setup does not stop a program because an unauthenticated (pre-0.8) answer on the helper socket names its pid', async () => {
  if (isWin)
    return;
  const sb = sandbox();
  fs.mkdirSync(path.join(sb.home, '.foxwright'), { recursive: true });
  const { spawn } = await import('node:child_process');
  const victim = spawn('sleep', ['120'], { stdio: 'ignore' });
  const sock = path.join(sb.home, '.foxwright/foxwright.sock');
  // A "helper from before 0.8": says nothing until asked, then claims the victim's pid.
  const fake = spawn(process.execPath, ['-e', `require('net').createServer(s => { s.setEncoding('utf8'); s.on('data', () => s.end(JSON.stringify({ type: 'status', id: 1, pid: ${victim.pid}, helper: { version: '0.7.1' } }) + '\\n')); }).listen(${JSON.stringify(sock)}); setTimeout(() => process.exit(0), 60000);`], { stdio: 'ignore' });
  for (let i = 0; i < 50 && !fs.existsSync(sock); i++)
    await new Promise(r => setTimeout(r, 100));
  try {
    const r = sb.run(['setup']);
    // A killed child stays a zombie until Node reaps it, so wait for its exit event rather than kill(pid, 0).
    await new Promise(r => setTimeout(r, 300));
    const alive = victim.exitCode === null && victim.signalCode === null;
    expect(alive, `setup killed pid ${victim.pid} (a sleep process) because an unauthenticated socket answer named it:\n${r.out}`);
    expect(/couldn't confirm which program it is/.test(r.out), 'setup should say it left the old helper running:\n' + r.out);
  } finally {
    victim.kill();
    fake.kill();
  }
});

await test('registry cleanup never deletes a socket path written in a registry file (only <pid>.sock in the browsers folder)', async () => {
  await withHome(async (sb, reg) => {
    const victim = path.join(sb.home, 'precious.txt');
    fs.writeFileSync(victim, 'keep me');
    fs.writeFileSync(path.join(reg, '999997.json'), JSON.stringify({ pid: 999997, socket: victim, browserId: 'abcdefabcdef' }));
    fs.writeFileSync(path.join(reg, '999997.sock'), '');
    B.registeredBrowsers();
    expect(fs.existsSync(victim), 'registeredBrowsers() deleted a file named in a registry entry');
    expect(!fs.existsSync(path.join(reg, '999997.json')) && !fs.existsSync(path.join(reg, '999997.sock')), 'the dead helper\'s own entry and socket should be gone');
    // doctor's cleanup too
    fs.writeFileSync(path.join(reg, '999996.json'), JSON.stringify({ pid: 999996, socket: victim, browserId: 'abcdefabcdef' }));
    sb.run(['doctor']);
    expect(fs.existsSync(victim), 'doctor deleted a file named in a registry entry');
  });
});

await test('registry entries that don\'t match their file name, pid, browser id or socket are ignored', async () => {
  await withHome(async (sb, reg) => {
    const me = process.pid; // alive
    const good = { pid: me, socket: path.join(reg, `${me}.sock`), browserId: 'abcdefabcdef', name: 'Firefox', version: '0.8.3', started: 1 };
    fs.writeFileSync(path.join(reg, `${me}.json`), JSON.stringify(good));
    expect(B.registeredBrowsers().length === 1, 'a well-formed entry of a live pid should be listed');
    const bad = [
      ['other pid inside', { ...good, pid: 1 }],
      ['socket elsewhere', { ...good, socket: path.join(sb.home, 'evil.sock') }],
      ['browser id not from the extension', { ...good, browserId: 'x' }],
    ];
    for (const [what, e] of bad) {
      fs.writeFileSync(path.join(reg, `${me}.json`), JSON.stringify(e));
      expect(!B.registeredBrowsers().length, `entry with ${what} was trusted`);
    }
    fs.rmSync(path.join(reg, `${me}.json`));
    fs.writeFileSync(path.join(reg, 'helper.json'), JSON.stringify({ ...good }));
    fs.writeFileSync(path.join(reg, '1.json'), JSON.stringify({ ...good, pid: 1, socket: path.join(reg, '1.sock') }));
    expect(!B.registeredBrowsers().length, 'entries not named <pid>.json (or pid 1) were trusted');
    // setup only connects to the socket a helper of that pid would use
    fs.writeFileSync(path.join(reg, '4242.json'), JSON.stringify({ ...good, pid: 4242, socket: '/tmp/someone-else.sock' }));
    const socks = S.helperSockets(path.join(sb.home, '.foxwright'), 'foxwright');
    expect(!socks.includes('/tmp/someone-else.sock') && socks.includes(path.join(reg, '4242.sock')), JSON.stringify(socks));
  });
});

// ---------- with a real Firefox (Docker/Linux) ----------
const live = process.env.FIREFOX && isLinux;
const liveSkip = !live && 'set FIREFOX (Linux/Docker only)';
let h = null;
const doctorIn = (env, extra = {}) => {
  const r = spawnSync(process.execPath, [cli, 'doctor'], { env: { ...env, ...extra }, encoding: 'utf8', timeout: 60000 });
  return { code: r.status, out: strip(r.stdout + r.stderr) };
};
if (live) {
  const { start } = await import('./harness.mjs');
  h = await start({});
}
await test('live: doctor sees the connected Firefox, extension and helper versions, exit 0', () => {
  const r = doctorIn(h.env, { FOXWRIGHT_BIDI_PORT: '1' });
  expect(r.code === 0 && /✓ Firefox connected.*extension [\d.]+.*helper [\d.]+ \(pid \d+\)/.test(r.out) && /All good/.test(r.out), r.out);
}, { skip: liveSkip });
await test('live: Firefox running (found in /proc) for a user whose helper isn\'t connected', () => {
  const sb = sandbox();
  expect(sb.run(['setup']).code === 0, 'setup');
  const env = { ...sb.env };
  delete env.FOXWRIGHT_TEST_PS; // the real process list
  const r = doctorIn(env);
  expect(r.code === 1 && /Firefox is running, but the Foxwright extension isn't (connected|installed)/.test(r.out), r.out);
}, { skip: liveSkip });
if (h)
  await h.stop();

if (live) {
  const { start } = await import('./harness.mjs');
  const { connectDriver } = await import('./bidi-driver.mjs');
  h = await start({ testDriver: true }); // Firefox has a BiDi port; the MCP server leaves it alone
  const port = new URL(h.bidiUrl).port;
  await test('live: a WebDriver session held with no Foxwright MCP server connected → "restart Firefox"', async () => {
    const driver = await connectDriver(h.bidiUrl); // takes Firefox's only session
    await h.client.close(); // no MCP server connected any more
    await new Promise(r => setTimeout(r, 1000));
    const r = doctorIn(h.env, { FOXWRIGHT_BIDI_PORT: port, FOXWRIGHT_TRUSTED: '1' }); // h.env turns trusted input off for the MCP server
    driver.close();
    expect(/WebDriver session is taken/.test(r.out) && /Restart Firefox \(with --remote-debugging-port\)/.test(r.out), r.out);
  });
  await h.stop();
  h = await start({ trusted: true }); // the MCP server holds the session itself
  await test('live: a WebDriver session held by the connected Foxwright MCP server is fine', async () => {
    await h.call('tabs_context_mcp', { createIfEmpty: true }); // the MCP server has opened its BiDi session by now
    const r = doctorIn(h.env);
    expect(/Trusted input: WebDriver BiDi at .* is in use, probably by the Foxwright MCP server/.test(r.out) && r.code === 0, r.out);
  });
  await h.stop();
} else {
  for (const n of ['live: held WebDriver session → "restart Firefox"', 'live: session held by the MCP server is fine'])
    await test(n, null, { skip: liveSkip });
}

for (const d of homes)
  fs.rmSync(d, { recursive: true, force: true });
const failed = results.filter(x => !x).length;
console.log(failed ? `\n${failed} failed` : `\n${results.length}/${results.length} passed`);
process.exit(failed ? 1 : 0);
