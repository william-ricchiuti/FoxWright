#!/usr/bin/env node
// Writes the AMO metadata for `web-ext sign --amo-metadata` from the per-version notes in the docs:
// reviewer notes ("### X.Y.Z reviewer notes" in docs/AMO-SUBMISSION.md) and user-facing release
// notes ("## Release notes for X.Y.Z" in docs/amo/LISTING.md). Usage: amo-metadata.mjs X.Y.Z OUT.json
import fs from 'node:fs';

const [version, out] = process.argv.slice(2);
if (!version || !out) {
  console.error('usage: amo-metadata.mjs X.Y.Z OUT.json');
  process.exit(2);
}

// AMO's limit for reviewer notes is about 3,000 characters.
const APPROVAL_MAX = 3000;

// The first fenced block after the heading line that is `heading`, optionally followed by a space and more
// text (so `0.8.1` does not match a `0.8.10` heading).
function block(file, heading) {
  const lines = fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').split('\n');
  const start = lines.findIndex((l) => l === heading || l.startsWith(`${heading} `));
  if (start < 0) return null;
  const open = lines.findIndex((l, i) => i > start && l.startsWith('```'));
  const close = lines.findIndex((l, i) => i > open && l.startsWith('```'));
  if (open < 0 || close < 0 || lines.slice(start + 1, open).some((l) => l.startsWith('#'))) return null;
  return lines.slice(open + 1, close).join('\n').trim();
}

const approval = block('docs/AMO-SUBMISSION.md', `### ${version} reviewer notes`);
const release = block('docs/amo/LISTING.md', `## Release notes for ${version}`);
const meta = { version: {} };
if (approval) meta.version.approval_notes = approval;
if (release) meta.version.release_notes = { 'en-US': release };
for (const [name, found] of [['reviewer notes', approval], ['release notes', release]])
  if (!found) console.log(`::warning::No ${name} for ${version} in the docs; AMO gets the version without them.`);
if (approval && approval.length > APPROVAL_MAX)
  console.log(`::warning::Reviewer notes for ${version} have ${approval.length} characters; AMO accepts about ${APPROVAL_MAX}.`);
fs.writeFileSync(out, `${JSON.stringify(meta, null, 2)}\n`);
