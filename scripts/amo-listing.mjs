#!/usr/bin/env node
// Brings the addons.mozilla.org listing in line with the repository: the icon (docs/amo/icon-128.png,
// rendered from extension/icons/foxwright.svg), the summary (docs/amo/LISTING.md "## Summary") and the
// screenshots with their captions (docs/amo/LISTING.md "## Screenshots", files in docs/amo/).
// AMO keeps these apart from the uploaded extension, so a new version does not change them.
//
//   node scripts/amo-listing.mjs --dry-run      shows what would change; needs no keys
//   AMO_JWT_ISSUER=… AMO_JWT_SECRET=… node scripts/amo-listing.mjs
//
// The keys are the AMO API credentials (https://addons.mozilla.org/developers/addon/api/key/), the
// same ones `web-ext sign` uses. API: https://mozilla.github.io/addons-server/topics/api/addons.html
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const amoDir = path.join(root, 'docs', 'amo');
const GUID = JSON.parse(fs.readFileSync(path.join(root, 'extension', 'manifest.json'), 'utf8')).browser_specific_settings.gecko.id;
const API = (process.env.AMO_API_BASE || 'https://addons.mozilla.org/api/v5').replace(/\/$/, '');
const ADDON = `${API}/addons/addon/${encodeURIComponent(GUID)}`;
const dryRun = process.argv.includes('--dry-run');

/** The summary, icon and screenshots the listing should have, from docs/amo. */
export function readListing(listingText = fs.readFileSync(path.join(amoDir, 'LISTING.md'), 'utf8')) {
  const section = (title) => {
    const lines = listingText.split('\n');
    const start = lines.findIndex(l => l.startsWith(`## ${title}`));
    if (start < 0)
      throw new Error(`docs/amo/LISTING.md has no "## ${title}" section`);
    const end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
    return lines.slice(start + 1, end < 0 ? undefined : end).join('\n').trim();
  };
  const summary = section('Summary').split('\n\n')[0].replace(/\s+/g, ' ').trim();
  if (!summary || summary.length > 250)
    throw new Error(`The summary must be 1-250 characters (it has ${summary.length})`);
  const screenshots = [];
  for (const m of section('Screenshots').matchAll(/^\d+\.\s+`([^`]+\.png)`:\s+"(.+)"\s*$/gm))
    screenshots.push({ file: path.join(amoDir, m[1]), caption: m[2] });
  if (!screenshots.length)
    throw new Error('docs/amo/LISTING.md lists no screenshots');
  for (const s of screenshots)
    if (!fs.existsSync(s.file))
      throw new Error(`Missing screenshot ${path.relative(root, s.file)} (run node scripts/amo-screenshots.mjs)`);
  const icon = path.join(amoDir, 'icon-128.png');
  if (!fs.existsSync(icon))
    throw new Error('Missing docs/amo/icon-128.png');
  return { summary, icon, screenshots };
}

/** A short-lived AMO API token (HS256 JWT, as https://mozilla.github.io/addons-server/topics/api/auth.html describes). */
function jwt(issuer, secret) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const iat = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ iss: issuer, jti: crypto.randomUUID(), iat, exp: iat + 60 })}`;
  return `${body}.${crypto.createHmac('sha256', secret).update(body).digest('base64url')}`;
}

async function api(method, url, body) {
  const headers = { Authorization: `JWT ${jwt(process.env.AMO_JWT_ISSUER, process.env.AMO_JWT_SECRET)}` };
  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const res = await fetch(url, { method, headers, body });
  const text = await res.text();
  if (!res.ok)
    throw new Error(`${method} ${url.replace(API, '')}: HTTP ${res.status} ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
}

const file = (p) => new Blob([fs.readFileSync(p)], { type: 'image/png' });

async function main() {
  const want = readListing();
  console.log(`Listing for ${GUID}:`);
  console.log(`  summary  ${want.summary}`);
  console.log(`  icon     ${path.relative(root, want.icon)}`);
  for (const [i, s] of want.screenshots.entries())
    console.log(`  shot ${i + 1}   ${path.relative(root, s.file)}: "${s.caption}"`);

  // The current listing is public, so a dry run can compare without keys.
  const current = await (await fetch(`${API}/addons/addon/${encodeURIComponent(GUID)}/?lang=en-US`)).json();
  const summaryNow = typeof current.summary === 'string' ? current.summary : current.summary?.['en-US'];
  console.log(`\nOn AMO now: summary ${summaryNow === want.summary ? 'matches' : `differs ("${summaryNow}")`}, ${current.previews?.length ?? 0} screenshot(s), icon ${current.icon_url || 'default'}.`);
  if (dryRun) {
    console.log('Dry run: would upload the icon, set the summary, add the screenshots above and then remove the old ones.');
    return;
  }
  if (!process.env.AMO_JWT_ISSUER || !process.env.AMO_JWT_SECRET)
    throw new Error('Set AMO_JWT_ISSUER and AMO_JWT_SECRET (or use --dry-run)');

  const mine = await api('GET', `${ADDON}/`);
  const oldPreviews = (mine.previews || []).map(p => p.id);

  if (summaryNow !== want.summary) {
    await api('PATCH', `${ADDON}/`, { summary: { 'en-US': want.summary } });
    console.log('Updated the summary.');
  }

  const iconForm = new FormData();
  iconForm.append('icon', file(want.icon), 'icon-128.png');
  await api('PATCH', `${ADDON}/`, iconForm);
  console.log('Uploaded the icon (AMO resizes it in the background; it can take a minute to show).');

  // Add the new screenshots first, then remove the old ones, so a failure halfway never leaves the
  // listing without screenshots. A caption can't be sent with the image, so it is a second call.
  for (const [i, s] of want.screenshots.entries()) {
    const form = new FormData();
    form.append('image', file(s.file), path.basename(s.file));
    form.append('position', String(i + 1));
    const p = await api('POST', `${ADDON}/previews/`, form);
    await api('PATCH', `${ADDON}/previews/${p.id}/`, { caption: { 'en-US': s.caption } });
    console.log(`Added screenshot ${i + 1} (${path.basename(s.file)}).`);
  }
  for (const id of oldPreviews) {
    await api('DELETE', `${ADDON}/previews/${id}/`);
    console.log(`Removed old screenshot ${id}.`);
  }
  console.log('Done: https://addons.mozilla.org/firefox/addon/foxwright/');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((e) => {
    console.error(`amo-listing: ${e.message}`);
    process.exit(1);
  });
