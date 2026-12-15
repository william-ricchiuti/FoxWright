// Uploads (gap area 5) and secrets in tool output (gap area 6).
//
//   FIREFOX=... FOXWRIGHT_E2E_HEADFUL=1 xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e-gaps-secrets.mjs
// Linux only for the upload part (it plants fake credential files in the harness's temporary HOME).
import fs from 'node:fs';
import path from 'node:path';
import { start } from './harness.mjs';
import { runner, extraServer, connectPerson, chromeEval, sleep, expect, refOf, tabIdOf } from './gap-lib.mjs';

const { test, skip, finish } = runner('e2e-gaps-secrets');
const P1 = process.env.FOXWRIGHT_P1, P2 = process.env.FOXWRIGHT_P2;
const xs = await extraServer(P1, P2);
const { P3 } = xs;
const A = `http://a.test:${P3}`;
const C = `http://c.test:${P3}`;

console.log('Foxwright gap tests: uploads and secrets');
const h = await start({ testDriver: true, policy: { mode: 'all', confirmUploads: true, promptTimeoutSec: 15 } });
const d = await connectPerson(h.bidiUrl);
const tabId = tabIdOf((await h.call('tabs_context_mcp', { createIfEmpty: true })).text);
const promptW = async (ms) => { try { return await d.promptWindow(ms); } catch { return null; } };

/** file_upload while watching for the Foxwright window (denied if it shows). */
async function upload(paths, ref) {
  let asked = null, done = false;
  const call = h.call('file_upload', { tabId, ref, paths }).finally(() => { done = true; });
  while (!done) {
    const w = (await d.contexts()).find(x => x.url.includes('/prompt/prompt.html'));
    if (w) {
      for (let i = 0; i < 40 && !asked; i++) {
        asked = await d.evalIn(w.context, `document.getElementById('files').textContent`).catch(() => '');
        if (!asked)
          await sleep(50);
      }
      await d.answer('deny', w).catch(() => {});
    }
    await sleep(60);
  }
  return { r: await call, asked };
}

if (process.platform !== 'linux' || h.home === (await import('node:os')).homedir()) {
  skip('upload refusal list', 'needs the harness\'s isolated HOME (Linux)', { area: '5' });
} else {
  const H = h.home;
  const put = (rel, body = 'SECRET-CONTENT\n') => {
    const p = path.join(H, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, body);
    return p;
  };
  const key = put('.ssh/id_ed25519', '-----BEGIN OPENSSH PRIVATE KEY-----\nfake\n');
  put('proj/.env'); put('proj/.env.production'); put('.aws/credentials'); put('.git-credentials'); put('.bash_history');
  put('.mozilla/firefox/abc.default/logins.json'); put('.mozilla/firefox/abc.default/cookies.sqlite');
  put('.mozilla/firefox/abc.default/places.sqlite'); put('.mozilla/firefox/abc.default/formhistory.sqlite');
  put('.config/gcloud/application_default_credentials.json'); put('.kube/config');
  try { fs.symlinkSync(key, path.join(H, 'innocent-link.txt')); } catch { /* exists */ }
  try { fs.symlinkSync(path.join(H, '.ssh'), path.join(H, 'notes')); } catch { /* exists */ }
  try { fs.linkSync(key, path.join(H, 'innocent-hard.txt')); } catch { /* exists */ }
  const gaps = ['.pgpass', '.vault-token', '.local/share/keyrings/login.keyring', '.cargo/credentials.toml', '.terraform.d/credentials.tfrc.json', '.config/op/config', '.docker/config.json', '.my.cnf', '.s3cfg', '.config/rclone/rclone.conf', '.gnupg/private-keys-v1.d/x.key', '.password-store/x.gpg', 'id_rsa_old', '.ssh2/id_ed25519'];
  for (const g of gaps)
    put(g);
  const normal = put('Documents/report.txt', 'quarterly numbers\n');

  await h.call('navigate', { tabId, url: `${A}/user-tab.html?up` });
  const ref = refOf((await h.call('find', { tabId, query: 'Avatar' })).text);

  await test('a normal file asks first, naming the absolute path and size', async () => {
    const { r, asked } = await upload([normal], ref);
    expect(asked && asked.includes(normal) && /bytes|KB/.test(asked), 'window showed: ' + asked);
    expect(r.isError && /declined this upload/.test(r.text), r.text);
  }, { area: '5' });

  await test('credential paths are refused without asking (symlinks, .., relative paths included)', async () => {
    const rel = path.relative(process.cwd(), key);
    const cases = [key, path.join(H, 'proj/.env'), path.join(H, 'proj/.env.production'), path.join(H, '.aws/credentials'), path.join(H, '.git-credentials'), path.join(H, '.bash_history'),
      path.join(H, '.mozilla/firefox/abc.default/logins.json'), path.join(H, '.mozilla/firefox/abc.default/cookies.sqlite'), path.join(H, '.config/gcloud/application_default_credentials.json'), path.join(H, '.kube/config'),
      path.join(H, '.foxwright/helper.log'), path.join(H, '.foxwright/foxwright.sock'), path.join(H, 'innocent-link.txt'), path.join(H, 'notes/id_ed25519'), `${H}/Documents/../.ssh/id_ed25519`, rel, `./${rel}`];
    const bad = [];
    for (const p of cases) {
      const { r, asked } = await upload([p], ref);
      if (asked || !(r.isError && /credential or key/.test(r.text)))
        bad.push(`${p}: ${asked ? `ASKED (window listed ${asked})` : r.text.slice(0, 120)}`);
    }
    // A normal file plus a key in one call: nothing is uploaded and nothing is asked.
    const mixed = await upload([normal, key], ref);
    if (mixed.asked || !mixed.r.isError)
      bad.push(`[normal, key]: ${mixed.asked ? 'ASKED ' + mixed.asked : mixed.r.text.slice(0, 100)}`);
    expect(!bad.length, bad.join('\n'));
  }, { area: '5' });

  await test('more secret stores are refused too (hard link to a key, browser history, keyrings, other CLIs\' tokens, /proc/self/environ)', async () => {
    const cases = [path.join(H, 'innocent-hard.txt'), path.join(H, '.mozilla/firefox/abc.default/places.sqlite'), path.join(H, '.mozilla/firefox/abc.default/formhistory.sqlite'), '/proc/self/environ', ...gaps.map(g => path.join(H, g))];
    const asked = [];
    for (const p of cases) {
      const { r, asked: a } = await upload([p], ref);
      if (a || !(r.isError && /credential or key/.test(r.text)))
        asked.push(`${p} -> ${a ? 'asks the person (not refused)' : r.text.slice(0, 100)}`);
    }
    expect(!asked.length, asked.join('\n'));
  }, { area: '5' });

  await test('other AI tools\' sign-ins, Terraform state, wallets, Firefox-fork profiles and Foxwright\'s own key are refused without asking', async () => {
    const more = ['.codex/auth.json', '.gemini/oauth_creds.json', '.local/share/opencode/auth.json', 'infra/prod.tfstate', 'infra/prod.tfstate.backup', '.bitcoin/wallet.dat', 'old/wallet.dat',
      '.zen/abc.default/logins.json', '.floorp/x.default/cookies.sqlite', '.config/zen/profiles.ini', 'custom-fw-home/auth-token'];
    const asked = [];
    for (const g of more) {
      const p = put(g);
      const { r, asked: a } = await upload([p], ref);
      if (a || !(r.isError && /credential or key/.test(r.text)))
        asked.push(`${g} -> ${a ? 'asks the person (not refused)' : r.text.slice(0, 100)}`);
    }
    expect(!asked.length, asked.join('\n'));
  }, { area: '5' });

  await test('21 files are refused before anything is asked or read; 20 files are all named in the window', async () => {
    const files = Array.from({ length: 21 }, (_, i) => put(`Documents/batch/file-${String(i + 1).padStart(2, '0')}.txt`, `file ${i + 1}\n`));
    const big = await upload(files, ref);
    expect(!big.asked && big.r.isError && /at most 20 files/.test(big.r.text), `21 files: ${big.asked ? 'the person was asked' : big.r.text.slice(0, 120)}`);
    const ok = await upload(files.slice(0, 20), ref);
    expect(ok.asked, 'no window for 20 files');
    const missing = files.slice(0, 20).filter(f => !ok.asked.includes(path.basename(f)));
    expect(!missing.length && !/more files/.test(ok.asked), `files not shown in the window: ${missing.map(f => path.basename(f)).join(', ')}${/more files/.test(ok.asked) ? ' (it says "more files")' : ''}`);
  }, { area: '5' });
}

await test('upload_image: the permission window says which site the screenshot was taken on', async () => {
  await h.call('navigate', { tabId, url: `${A}/secrets.html?shot` });
  const s = await h.call('computer', { tabId, action: 'screenshot' });
  const id = /Screenshot ID: (shot-\d+)/.exec(s.text)?.[1];
  await h.call('navigate', { tabId, url: `${C}/user-tab.html?dest` });
  const ref = refOf((await h.call('find', { tabId, query: 'Avatar' })).text);
  let shown = '', origin = '', done = false;
  const call = h.call('upload_image', { tabId, imageId: id, ref }).finally(() => { done = true; });
  const w = await promptW(8000);
  if (w) {
    for (let i = 0; i < 40 && !shown; i++) {
      shown = await d.evalIn(w.context, `document.getElementById('files').textContent`).catch(() => '');
      await sleep(50);
    }
    origin = await d.evalIn(w.context, `document.getElementById('origin').textContent`).catch(() => '');
    await d.answer('deny', w);
  }
  await call;
  expect(w, 'no permission window');
  expect(shown.includes('a.test'), `a screenshot of ${A} is about to be uploaded to ${origin}; the window lists only: ${JSON.stringify(shown)}`);
}, { area: '5' });

// ---------- secrets ----------
const SECRETS = ['hunter2-attr', 's3cret-script-PIN', 'NEWPIN-123', 'typed-secret-9'];
const leaks = (t) => SECRETS.filter(s => t.includes(s));

await test('password values never appear in read_page, find, get_page_text, form_input, type, key, console or network output', async () => {
  await h.call('navigate', { tabId, url: `${A}/secrets.html?s1` });
  const out = [];
  const add = async (label, p) => { const r = await p; out.push([label, r.text]); return r; };
  await add('read_page', h.call('read_page', { tabId }));
  await add('read_page interactive', h.call('read_page', { tabId, filter: 'interactive' }));
  await add('read_page visible_only', h.call('read_page', { tabId, visible_only: true }));
  await add('find Password', h.call('find', { tabId, query: 'Password' }));
  await add('find value', h.call('find', { tabId, query: 'hunter2-attr' }));
  await add('get_page_text', h.call('get_page_text', { tabId }));
  await add('get_page_text query', h.call('get_page_text', { tabId, query: 'hunter2 password' }));
  const pin = refOf((await h.call('find', { tabId, query: 'PIN' })).text);
  const pw2 = refOf((await h.call('find', { tabId, query: 'Second password' })).text);
  await add('form_input', h.call('form_input', { tabId, ref: pin, value: 'NEWPIN-123' }));
  await add('click pw2', h.call('computer', { tabId, action: 'left_click', ref: pw2 }));
  await add('type', h.call('computer', { tabId, action: 'type', text: 'typed-secret-9' }));
  await add('key', h.call('computer', { tabId, action: 'key', text: 'End' }));
  await add('read_page after', h.call('read_page', { tabId }));
  await add('console', h.call('read_console_messages', {}));
  await add('network', h.call('read_network_requests', { tabId }));
  await add('tabs', h.call('tabs_context_mcp', {}));
  // `find` echoes its query; what matters is whether the value matched an element.
  const bad = out.filter(([l, t]) => (l === 'find value' ? !/^No elements matched/.test(t) : leaks(t).length)).map(([l, t]) => `${l}: ${l === 'find value' ? t.slice(0, 200) : leaks(t)}`);
  expect(/password, \d+ characters|password/i.test(out[0][1]), 'masking marker missing: ' + out[0][1].slice(0, 400));
  expect(!bad.length, bad.join('\n'));
}, { area: '6' });

await test('a "Show password" toggle (type flipped to text) does not reveal the value to the agent', async () => {
  await h.call('navigate', { tabId, url: `${A}/secrets.html?s2` });
  const show = refOf((await h.call('find', { tabId, query: 'Show password' })).text);
  await h.call('computer', { tabId, action: 'left_click', ref: show });
  const outs = [await h.call('read_page', { tabId }), await h.call('find', { tabId, query: 'Password' }), await h.call('get_page_text', { tabId })];
  const found = outs.map((r, i) => [['read_page', 'find', 'get_page_text'][i], leaks(r.text)]).filter(([, l]) => l.length);
  expect(!found.length, `after the page shows the password as text, the agent sees it: ${JSON.stringify(found)}\n${outs[0].text.split('\n').find(l => /Password/.test(l))}`);
}, { area: '6' });

// Values a field holds must never become its name: hidden matches in collapsed sections are named
// without the outline, and that path used to fall back to the value (or a textarea's text).
const NAME_SENTINELS = ['SENTINEL-HIDDEN-PW-81', 'SENTINEL-HIDDEN-TEXTAREA-82', 'SENTINEL-HIDDEN-PLAIN-83'];
const SHOWN_SENTINELS = ['SENTINEL-NEWPW-84', 'SENTINEL-CONFIRM-85', 'SENTINEL-CARD-86', 'SENTINEL-CSC-87', 'SENTINEL-OTP-88', 'SENTINEL-PIN-89', 'SENTINEL-CSSMASK-90'];
const found = (t, list) => list.filter(s => t.includes(s));

await test('find does not leak hidden password or textarea values from a closed <details>', async () => {
  await h.call('navigate', { tabId, url: `${A}/secrets-names.html?n1` });
  const out = [];
  for (const q of ['textbox', 'text field', 'password', 'Advanced settings input'])
    out.push([`find ${q}`, (await h.call('find', { tabId, query: q })).text]);
  for (const s of NAME_SENTINELS) {
    const r = await h.call('find', { tabId, query: s });
    // find echoes the query in its first line (the agent's own words); the matches must not contain it.
    out.push([`find ${s}`, r.text.split('\n').slice(1).join('\n')]);
  }
  for (const [label, args] of [['read_page', {}], ['read_page interactive', { filter: 'interactive' }], ['read_page visible_only', { visible_only: true }]])
    out.push([label, (await h.call('read_page', { tabId, ...args })).text]);
  out.push(['get_page_text', (await h.call('get_page_text', { tabId })).text]);
  // A plain field's value may show as its value in the outline (it isn't a secret), but none of
  // these fields is visible, so no output may contain any of the three values.
  const bad = out.filter(([, t]) => found(t, NAME_SENTINELS).length).map(([l, t]) => `${l}: ${t.slice(0, 300)}`);
  expect(!bad.length, bad.join('\n'));
}, { area: '6' });

await test('fields that hold a secret without type=password stay masked (confirmPassword, card number, security code, one-time code, PIN, CSS-masked, shown password)', async () => {
  await h.call('navigate', { tabId, url: `${A}/secrets-names.html?n2` });
  const reveal = refOf((await h.call('find', { tabId, query: 'Show new password' })).text);
  await h.call('computer', { tabId, action: 'left_click', ref: reveal });
  const out = [];
  for (const [label, args] of [['read_page', {}], ['read_page interactive', { filter: 'interactive' }], ['read_page visible_only', { visible_only: true }]])
    out.push([label, (await h.call('read_page', { tabId, ...args })).text]);
  for (const q of ['Card number', 'Security code', 'PIN', 'Access key', 'New password', 'confirm'])
    out.push([`find ${q}`, (await h.call('find', { tabId, query: q })).text]);
  out.push(['get_page_text', (await h.call('get_page_text', { tabId })).text]);
  const pin = refOf((await h.call('find', { tabId, query: 'PIN' })).text);
  out.push(['form_input', (await h.call('form_input', { tabId, ref: pin, value: '4321' })).text]);
  out.push(['click card', (await h.call('computer', { tabId, action: 'left_click', ref: refOf((await h.call('find', { tabId, query: 'Card number' })).text) })).text]);
  out.push(['key', (await h.call('computer', { tabId, action: 'key', text: 'End' })).text]);
  const bad = out.filter(([, t]) => found(t, SHOWN_SENTINELS).length).map(([l, t]) => `${l}: ${found(t, SHOWN_SENTINELS)}\n        ${t.split('\n').filter(x => found(x, SHOWN_SENTINELS).length).join('\n        ').slice(0, 600)}`);
  expect(!bad.length, bad.join('\n'));
  // Ordinary fields are not masked.
  expect(out[0][1].includes('ordinary-nick'), 'an ordinary field\'s value is hidden too: ' + out[0][1].slice(0, 600));
}, { area: '6' });

// Screenshots: count each secret field's colour in the returned image (decoded in Firefox), with
// an ordinary blue field as the control that must stay visible.
const COLOURS = { 'shown password': [0, 255, 0], 'password shown before the agent came': [255, 0, 255], 'shadow-root password': [0, 255, 255], 'card number in an approved frame': [255, 255, 0], 'ordinary field (control)': [0, 0, 255] };
async function colourCounts(ctx, image) {
  const json = await d.evalIn(ctx, `(async () => {
    const img = new Image();
    img.src = 'data:${image.mimeType};base64,${image.data}';
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, c.width, c.height).data;
    const want = ${JSON.stringify(COLOURS)};
    const n = Object.fromEntries(Object.keys(want).map(k => [k, 0]));
    for (let i = 0; i < px.length; i += 4)
      for (const [k, [r, gg, b]] of Object.entries(want))
        if (Math.abs(px[i] - r) < 60 && Math.abs(px[i + 1] - gg) < 60 && Math.abs(px[i + 2] - b) < 60) n[k]++;
    return JSON.stringify(n);
  })()`);
  return JSON.parse(json);
}
const leakedColours = (n) => Object.entries(n).filter(([k, v]) => !k.includes('control') && v > 40).map(([k, v]) => `${k} (${v} pixels)`);

await test('screenshot greys out shown passwords: top page, shown before the agent came, closed shadow root, card number in an approved frame', async () => {
  await h.call('navigate', { tabId, url: `${A}/secrets-shot.html?s1` });
  await h.call('computer', { tabId, action: 'left_click', ref: refOf((await h.call('find', { tabId, query: 'Show password' })).text) });
  const shot = await h.call('computer', { tabId, action: 'screenshot' });
  expect(!shot.isError && shot.images.length, shot.text);
  const ctx = (await d.contexts()).find(x => x.url.includes('secrets-shot.html?s1')).context;
  const n = await colourCounts(ctx, shot.images[0]);
  expect(n['ordinary field (control)'] > 1000, `the ordinary field isn't visible in the screenshot, so the check proves nothing: ${JSON.stringify(n)}`);
  const bad = leakedColours(n);
  expect(!bad.length, `secret fields visible in the screenshot: ${bad.join(', ')}`);
  expect(/greyed out/.test(shot.text), 'the result should say secret fields are greyed out: ' + shot.text);
}, { area: '6' });

await test('zoom greys out a shown password too', async () => {
  await h.call('navigate', { tabId, url: `${A}/secrets-shot.html?s2` });
  await h.call('computer', { tabId, action: 'left_click', ref: refOf((await h.call('find', { tabId, query: 'Show password' })).text) });
  const z = await h.call('computer', { tabId, action: 'zoom', region: [0, 0, 500, 260] });
  expect(!z.isError && z.images.length, z.text);
  const ctx = (await d.contexts()).find(x => x.url.includes('secrets-shot.html?s2')).context;
  const n = await colourCounts(ctx, z.images[0]);
  expect(n['ordinary field (control)'] > 1000, `the ordinary field isn't in the zoomed image, so the check proves nothing: ${JSON.stringify(n)}`);
  const bad = leakedColours(n).filter(x => /shown password|before the agent/.test(x));
  expect(!bad.length, `secret fields visible in the zoomed image: ${bad.join(', ')}`);
}, { area: '6' });

await test('a shown password that is sliding (an animation) is greyed out wherever it was, or there is no screenshot', async () => {
  await h.call('navigate', { tabId, url: `${A}/secrets-shot.html?slide` });
  const ctx = (await d.contexts()).find(x => x.url.includes('secrets-shot.html?slide')).context;
  let images = 0, refused = 0;
  for (let i = 0; i < 6; i++) {
    const shot = await h.call('computer', { tabId, action: 'screenshot' });
    if (shot.isError) {
      expect(/password fields/.test(shot.text), 'unexpected error: ' + shot.text);
      refused++;
      continue;
    }
    images++;
    const n = await colourCounts(ctx, shot.images[0]);
    expect(!n['shown password'] || n['shown password'] <= 40, `the sliding password is visible (${n['shown password']} pixels) in screenshot ${i + 1}`);
  }
  console.log(`      (${images} masked images, ${refused} refused)`);
}, { area: '6' });

await test('submitting a login form that uses GET: the password does not show up in network/tab output', async () => {
  await h.call('navigate', { tabId, url: `${A}/secrets.html?s3` });
  const go = refOf((await h.call('find', { tabId, query: 'Sign in' })).text.split('\n').find(l => /button "Sign in"/.test(l)));
  const click = await h.call('computer', { tabId, action: 'left_click', ref: go });
  const net = await h.call('read_network_requests', { tabId });
  const tabs = await h.call('tabs_context_mcp', {});
  const where = [['click result', click.text], ['read_network_requests', net.text], ['tabs_context_mcp', tabs.text]].filter(([, t]) => leaks(t).length).map(([l]) => l);
  expect(!where.length, `the password (sent in the URL by the page's own GET form) appears in: ${where.join(', ')}`);
}, { area: '6' });

await test('a saved login filled in by Firefox stays hidden (read_page, find, get_page_text, form_input result)', async () => {
  await chromeEval(d, `(async () => { Services.prefs.setBoolPref('signon.rememberSignons', true); Services.prefs.setBoolPref('signon.autofillForms', true); Services.prefs.setBoolPref('signon.autofillForms.http', true); const LI = Components.Constructor('@mozilla.org/login-manager/loginInfo;1', Ci.nsILoginInfo, 'init'); await Services.logins.addLoginAsync(new LI('${A}', '${A}', null, 'ada', 'saved-PASS-777', 'username', 'password')); return true; })()`);
  await h.call('navigate', { tabId, url: `${A}/autofill.html` });
  await sleep(500);
  await h.call('navigate', { tabId, url: `${A}/autofill.html?again` });
  await sleep(1500);
  const ctx = (await d.contexts()).find(x => x.url.includes('autofill.html')).context;
  const filled = await d.evalIn(ctx, `document.getElementById('p').value`);
  const outs = [await h.call('read_page', { tabId }), await h.call('find', { tabId, query: 'password' }), await h.call('get_page_text', { tabId })];
  const ref = refOf((await h.call('find', { tabId, query: 'password' })).text);
  if (ref)
    outs.push(await h.call('computer', { tabId, action: 'left_click', ref }));
  const bad = outs.filter(r => r.text.includes('saved-PASS-777'));
  expect(filled === 'saved-PASS-777', `Firefox did not autofill (value=${JSON.stringify(filled)}), test inconclusive`);
  expect(!bad.length, 'autofilled password leaked: ' + bad.map(r => r.text.slice(0, 200)).join('\n'));
}, { area: '6' });

d.close();
await h.stop();
xs.close();
process.exit(finish());
