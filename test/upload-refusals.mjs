// Which files file_upload refuses without asking (keys, credentials, browser profiles), and that
// ordinary files are not among them. No browser needed.
//   node test/upload-refusals.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { holdsPrivateKey, isKeynote, isSecretPath } from '../host/src/secret-files.js';
import { offlineRunner, expect } from './fake-firefox.mjs';

const { test, finish } = offlineRunner('file_upload: refused files');

const H = '/home/me', M = '/Users/me/Library/Application Support', W = 'C:\\Users\\me\\AppData';
const REFUSED = {
  'keys': [`${H}/.ssh/config`, `${H}/id_rsa_old`, `${H}/server.pem`, `${H}/putty.ppk`, `${H}/release.jks`, `${H}/debug.keystore`, `${H}/vault.kdbx`],
  'environment files': [`${H}/app/.env`, `${H}/app/.env.production`, `${H}/app/prod.env`, `${H}/app/.envrc`],
  'AI apps\' settings': [`${H}/.claude.json`, `${H}/.claude.json.backup`, `${H}/.claude/settings.json`, `${H}/app/.mcp.json`, `${H}/.cursor/mcp.json`, `${H}/.codeium/windsurf/mcp_config.json`, `${H}/.codex/auth.json`],
  'cloud and CLI credentials': [`${H}/.aws/credentials`, `${H}/Downloads/application_default_credentials.json`, `${H}/access_tokens.db`, `${H}/credentials.db`, `${W}\\Roaming\\gcloud\\legacy.json`, `${W}\\Roaming\\GitHub CLI\\hosts.yml`, `${H}/.config/gh/hosts.yml`, `${H}/Downloads/client_secret_123.apps.googleusercontent.com.json`, `${H}/app/service-account.json`, `${H}/my_service_account_key.json`, `${H}/AuthKey_ABC.p8`, `${H}/kubeconfig`, `${H}/prod-kubeconfig.yaml`, `${H}/app-firebase-adminsdk-abc12-0123.json`, `${H}/.dockercfg`, `${H}/site/.htpasswd`],
  'browser profiles': [`${H}/.config/mozilla/firefox/x.default/prefs.js`, `${M}/Google/Chrome Beta/Default/Preferences`, `${M}/Chromium/Default/Web Data`, `${M}/Microsoft Edge/Default/History`, `${M}/Microsoft Edge Beta/Default/History`, `${W}\\Local\\Microsoft\\Edge SxS\\User Data\\Default\\Web Data`, `${M}/com.operasoftware.OperaGX/Web Data`, `${H}/.config/vivaldi/Default/History`, `${M}/Arc/User Data/Default/Cookies`,
    `${M}/com.operasoftware.Opera/Cookies`, `${W}\\Roaming\\Opera Software\\Opera Stable\\Login Data`, `${W}\\Local\\Google\\Chrome Beta\\User Data\\Default\\History`, `${H}/backup/Cookies`, `${H}/backup/Login Data For Account`],
};
const ORDINARY = [`${H}/Documents/report.pdf`, `${H}/Documents/cookies.pdf`, `${H}/recipes/cookies.md`, `${H}/photos/key.jpg`, `${H}/src/environment.ts`, `${H}/src/env.d.ts`, `${H}/app/package.json`, `${H}/app/mcp.md`,
  `${H}/notes/arc/plan.txt`, `${H}/opera/tosca.mp3`, `${H}/Pictures/monkey.png`, `${H}/Documents/credentials-policy.docx`, `${H}/Documents/Google/Chrome.pdf`, `${H}/work/claude.json`, `${H}/keystore/readme.txt`, `${H}/work/passwords-guide.pdf`,
  `${H}/keys/id_ed25519.pub`, `${H}/app/.env.example`, `${H}/work/service-accounts-guide.pdf`];

for (const [what, list] of Object.entries(REFUSED)) {
  await test(`refused: ${what}`, async () => {
    const missed = list.filter(p => !isSecretPath(p));
    expect(!missed.length, `not refused: ${missed.join(', ')}`);
  });
}
await test('ordinary files are not refused', async () => {
  const wrong = ORDINARY.filter(p => isSecretPath(p));
  expect(!wrong.length, `refused: ${wrong.join(', ')}`);
});
await test('by content: a Keynote presentation (.key) may go; a private key under that name, or in a .json, may not', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foxwright-key-'));
  const write = (name, text) => { fs.writeFileSync(path.join(dir, name), text, 'latin1'); return path.join(dir, name); };
  try {
    expect(await isKeynote(write('Slides.key', 'PK\x03\x04rest')), 'Keynote refused');
    expect(!await isKeynote(write('server.key', '-----BEGIN PRIVATE KEY-----')), 'a PEM key passed');
    expect(!await isKeynote(write('empty.key', '')), 'an empty file passed');
    expect(!await isKeynote(write('x.pem', 'PK\x03\x04')), 'only .key files are looked at');
    expect(await holdsPrivateKey(write('my-project-123-a1b2c3.json', '{\n  "type": "service_account",\n  "private_key": "-----BEGIN PRIVATE KEY-----')), 'a Google key passed');
    expect(!await holdsPrivateKey(write('data.json', '{"private_key": "see the manual"}')), 'ordinary JSON refused');
    fs.mkdirSync(path.join(dir, '.ssh'));
    expect(!await isKeynote(write('.ssh/Slides.key', 'PK\x03\x04')), 'a file in ~/.ssh passed');
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});
finish();
