/* global browser */
const $ = (id) => document.getElementById(id);

const setTextEl = (el, t) => {
  if (el.textContent !== t)
    el.textContent = t;
};
const setText = (id, t) => setTextEl($(id), t);
let wasPaused = null;
let recentKey = '';
let sitesKey = '';
let notesKey = '[]';

/** What to tell the person when the helper isn't connected (see errorKind in native.js). */
function diagnosis(s) {
  if (s.errorKind === 'not-installed')
    return { text: "Firefox can't find Foxwright's helper program on this computer. Install it by running this in a terminal:", cmd: true };
  if (s.errorKind === 'exited')
    return { text: 'Firefox started the helper, but it stopped. Usually Node.js 20 or newer is missing: install it from nodejs.org, then run npx foxwright-firefox setup again. To see exactly what is wrong, run npx foxwright-firefox doctor in a terminal.', cmd: false };
  return { text: "Looking for Foxwright's helper program…", cmd: false };
}

function render(s) {
  const dot = $('dot');
  dot.className = 'dot ' + (s.paused ? 'bad' : s.connected ? 'ok' : 'bad');
  setText('status-text', s.paused ? 'Paused'
    : s.connected ? (s.clients ? `Connected · ${s.clients} agent${s.clients > 1 ? 's' : ''} attached` : 'Ready · waiting for your AI app')
      : 'Helper not connected');
  $('paused').hidden = !s.paused;
  document.body.classList.toggle('is-paused', !!s.paused);
  // Move focus to Resume when the popup shows the paused state, so Enter/Space resumes.
  if (s.paused && wasPaused !== true)
    $('resume').focus();
  wasPaused = !!s.paused;
  $('setup').hidden = s.connected;
  if (!s.connected) {
    const d = diagnosis(s);
    setText('diag', d.text);
    $('setup-cmd').hidden = !d.cmd;
    setText('err', s.lastError && s.errorKind === 'exited' ? `Firefox said: ${s.lastError}` : '');
  }
  // A permission window is open, perhaps behind another window.
  const asked = s.questions || [];
  $('waiting').hidden = !asked.length;
  if (asked.length) {
    const q = asked[0];
    $('show-question').dataset.id = q.id;
    setText('waiting-for', (q.type === 'pair' ? 'use this Firefox?' : q.origin.replace(/^https:\/\//, '')) + (asked.length > 1 ? ` (and ${asked.length - 1} more)` : ''));
  }
  // Different versions, or an AI client that needs a restart: what to do depends on which side is older.
  const notes = s.versionNotes || [];
  $('version-warn').hidden = !notes.length;
  const nk = JSON.stringify(notes);
  if (nk !== notesKey) {
    notesKey = nk;
    $('version-warn').textContent = '';
    for (const n of notes) { // each with its own command right under it
      const p = document.createElement('p');
      p.textContent = n.text;
      $('version-warn').append(p);
      if (n.cmd) {
        const code = document.createElement('code');
        code.textContent = n.cmd;
        const pre = document.createElement('pre');
        pre.append(code);
        $('version-warn').append(pre);
      }
    }
  }
  for (const r of document.querySelectorAll('input[name=mode]')) {
    r.checked = r.value === s.mode;
    r.disabled = !!s.managedMode;
  }
  setText('input-mode', s.bidi ? 'Real (remote debugging)' : 'Simulated');
  $('input-mode').title = s.bidi ? 'Clicks and keys go through Firefox\'s remote-debugging port, like a person\'s.' : 'Clicks and keys are simulated with page events. Start Firefox with --remote-debugging-port for real input.';
  $('input-mode').className = 'tag' + (s.bidi ? ' trusted' : '');
  setText('helper', s.connected ? (s.helperVersion ? `v${s.helperVersion}` : 'older version') : 'not connected');
  $('helper').className = 'tag' + (s.versionMismatch || (s.connected && !s.helperVersion) ? ' warn' : '');
  setText('tabs', String(s.groupTabs));
  $('pause').hidden = s.paused;
  if (document.activeElement !== $('bname'))
    $('bname').value = s.browserName || '';
  setText('build', `Extension ${s.version}${s.full ? ' · full build' : ''}`);

  const recent = s.recentActions || [];
  $('recent-card').hidden = !recent.length;
  const rl = $('recent');
  // Rebuild lists only when they change, so keyboard focus isn't lost on every refresh.
  const rk = JSON.stringify(recent.map(r => [r.at, r.text]));
  if (rk !== recentKey) {
    recentKey = rk;
    rl.textContent = '';
    for (const r of recent) {
      const li = document.createElement('li');
      const t = document.createElement('time');
      t.dataset.at = String(r.at);
      const span = document.createElement('span');
      span.textContent = r.own ? `“${r.text}”` : r.text;
      span.title = span.textContent;
      li.append(t, span);
      rl.appendChild(li);
    }
  }
  for (const t of rl.querySelectorAll('time')) {
    const ago = Math.max(0, Math.round((Date.now() - Number(t.dataset.at)) / 1000));
    setTextEl(t, ago < 60 ? `${ago}s` : `${Math.round(ago / 60)}m`);
  }

  const ul = $('sites');
  // Each approval with its kind; "read only" and "until HH:MM" tags come from the permission levels.
  const ro = (list, o) => ((list || []).includes(o) ? ' · read only' : '');
  const hhmm = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  $('confirm-actions').checked = !!s.confirmActions;
  $('confirm-actions').disabled = !!s.managedConfirm;
  // A shorter approval of a site that is also approved for good is worth a row only when it allows
  // more: "always · read only" with clicking allowed for this session is full access for now.
  const adds = (o, read) => !s.allowed.includes(o) || (!read && (s.readOnly || []).includes(o));
  const entries = [
    ...(s.managedAllowed || []).map(o => [o, 'by policy']),
    ...(s.managedReadOnly || []).map(o => [o, 'by policy · read only']),
    ...s.allowed.map(o => [o, 'always' + ro(s.readOnly, o)]),
    ...s.sessionAllowed.filter(o => adds(o, (s.sessionReadOnly || []).includes(o))).map(o => [o, 'this session' + ro(s.sessionReadOnly, o)]),
    ...(s.timed || []).filter(t => adds(t.origin, t.level === 'read')).map(t => [t.origin, `until ${hhmm(t.until)}${t.level === 'read' ? ' · read only' : ''}`]),
  ];
  $('all-note').hidden = !(s.mode === 'all' && entries.length);
  const sk = JSON.stringify([entries, s.mode]);
  if (sk === sitesKey)
    return;
  sitesKey = sk;
  // Rebuilding the list takes keyboard focus away from the ✕ that had it: remember which one it was.
  const before = [...ul.querySelectorAll('button.x')];
  const had = before.indexOf(document.activeElement);
  const hadOrigin = before[had]?.dataset.origin;
  ul.textContent = '';
  if (!entries.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = s.mode === 'all' ? 'All sites are allowed.' : 'No sites approved yet.';
    ul.appendChild(li);
  }
  for (const [origin, kind] of entries) {
    const li = document.createElement('li');
    const span = document.createElement('span');
    // A container approval is stored as "origin#container-id".
    const [site, container] = origin.split('#');
    span.textContent = site.replace(/^https:\/\//, '') + (container ? ` (container ${container.replace(/^firefox-container-/, '')})` : '');
    const em = document.createElement('em');
    em.textContent = kind;
    span.appendChild(em);
    li.append(span);
    if (!kind.startsWith('by policy')) {
      const x = document.createElement('button');
      x.className = 'x';
      x.textContent = '✕';
      x.type = 'button';
      x.dataset.origin = origin;
      x.title = `Revoke ${origin}`;
      x.setAttribute('aria-label', `Revoke access to ${origin}`);
      x.addEventListener('click', () => act({ kind: 'removeSite', origin }));
      li.append(x);
    }
    ul.appendChild(li);
  }
  // Give it back to the same site's ✕, else to the one now in its place, else to the heading. Never
  // to the "Ask on each new site" choice above: there the next arrow key turns on "Allow all sites".
  if (had >= 0) {
    const now = [...ul.querySelectorAll('button.x')];
    (now.find(b => b.dataset.origin === hadOrigin) || now[Math.min(had, now.length - 1)] || $('sites-title')).focus();
  }
}

async function act(msg) {
  render(await browser.runtime.sendMessage(msg));
}

$('resume').addEventListener('click', () => act({ kind: 'resume' }));
$('pause').addEventListener('click', () => act({ kind: 'pause' }));
$('show-question').addEventListener('click', () => act({ kind: 'show-question', id: $('show-question').dataset.id }));
$('retry').addEventListener('click', () => act({ kind: 'reconnect' }));
$('bname').addEventListener('change', () => act({ kind: 'setName', name: $('bname').value }));
$('bname').addEventListener('keydown', (e) => {
  if (e.key === 'Enter')
    $('bname').blur();
});
function openPage(page) {
  browser.runtime.sendMessage({ kind: 'open-page', page }).finally(() => window.close());
}
$('help').addEventListener('click', () => openPage('welcome'));
$('footer-help').addEventListener('click', () => openPage('welcome'));
$('open-log').addEventListener('click', () => openPage('log'));
$('footer-log').addEventListener('click', () => openPage('log'));
const reportLink = $('report-problem');
reportLink.addEventListener('click', async (event) => {
  event.preventDefault();
  if (reportLink.getAttribute('aria-busy') === 'true')
    return;
  reportLink.setAttribute('aria-busy', 'true');
  reportLink.textContent = 'Preparing report…';
  try {
    await browser.runtime.sendMessage({ kind: 'report-problem' });
  } catch {
    await browser.tabs.create({ url: reportLink.href });
  } finally {
    reportLink.removeAttribute('aria-busy');
    reportLink.textContent = 'Report a problem';
  }
  window.close();
});
for (const r of document.querySelectorAll('input[name=mode]'))
  r.addEventListener('change', () => act({ kind: 'setMode', mode: r.value }));
$('confirm-actions').addEventListener('change', () => act({ kind: 'setConfirmActions', on: $('confirm-actions').checked }));

// The Stop shortcut as it is set now: the person can change or remove it in about:addons.
// The same names as in welcome.js: on a Mac, Alt is the Option key and Ctrl means Command.
const MAC_KEYS = { Alt: 'Option', Ctrl: 'Command', MacCtrl: 'Control' };
const ARIA_KEYS = { Ctrl: 'Control', MacCtrl: 'Control', Command: 'Meta' };
async function showShortcut() {
  const { os } = await browser.runtime.getPlatformInfo();
  const stop = (await browser.commands?.getAll?.())?.find(c => c.name === 'pause-agent');
  const keys = (stop ? stop.shortcut || '' : 'Alt+Shift+K').split('+').filter(Boolean);
  setText('pause-key', keys.length ? `(${keys.map(k => (os === 'mac' && MAC_KEYS[k]) || k).join('+')})` : '');
  if (keys.length)
    $('pause').setAttribute('aria-keyshortcuts', keys.map(k => (os === 'mac' && k === 'Ctrl' ? 'Meta' : ARIA_KEYS[k] || k)).join('+'));
  else
    $('pause').removeAttribute('aria-keyshortcuts');
}
showShortcut().catch(() => {});

/** Website access can be turned off for an add-on in about:addons; the approvals listed here then don't help. */
async function checkAccess() {
  $('no-access').hidden = await browser.permissions?.contains?.({ origins: ['<all_urls>'] }) !== false;
}

act({ kind: 'status', initial: true });
checkAccess().catch(() => {});
setInterval(() => {
  act({ kind: 'status' });
  checkAccess().catch(() => {});
}, 1500);
