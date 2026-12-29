# Releasing Foxwright

The code side is automated. What's left needs your accounts. `X.Y.Z` below is the new version.

## Every release

1. Make sure `main` is green in CI (GitHub → Actions).
2. Run the checks that CI can't:
   ```sh
   export FIREFOX=/path/to/firefox
   node test/agent-eval.mjs            # a real agent, about $6 of Claude usage with Opus 5.5; also --trusted, --ask
   bash scripts/mac-test.sh quick      # on the Mac
   ```
   and the items in [MANUAL-CHECKS.md](MANUAL-CHECKS.md) that the change touches.
3. Write the notes for addons.mozilla.org: `### X.Y.Z reviewer notes` in [AMO-SUBMISSION.md](AMO-SUBMISSION.md) and `## Release notes for X.Y.Z` in [amo/LISTING.md](amo/LISTING.md). The release stops before it publishes anything if one is missing. Then set the version and date:
   ```sh
   node scripts/version.mjs bump X.Y.Z   # package.json, host/package.json, extension/manifest.json, server.json, CHANGELOG
   npm install && npm install --prefix host   # refresh the lockfiles
   git commit -am "X.Y.Z" && git tag vX.Y.Z && git push origin main vX.Y.Z
   ```
4. The tag starts `.github/workflows/release.yml`. It builds and lints everything once, attests every file, creates a GitHub release with `foxwright-store-X.Y.Z.zip`, `foxwright-full-X.Y.Z.zip` and `foxwright-source-X.Y.Z.zip` and the CHANGELOG section as notes, and, depending on the variables set in the one-time setup below, also signs the full build, submits the store build to AMO and publishes to npm. A failed signing of the full build does not stop the release; it is then published without the `.xpi`. If a later job fails, use **Re-run failed jobs** (the built files are kept for 3 days); a full re-run would rebuild, and AMO refuses the same version twice.
5. With `AMO_SUBMIT` set, CI submits the store build with its source zip, the version's reviewer notes from [AMO-SUBMISSION.md](AMO-SUBMISSION.md) (`### X.Y.Z reviewer notes`) and its release notes from [amo/LISTING.md](amo/LISTING.md) (`## Release notes for X.Y.Z`); check the review on AMO. Otherwise submit it by hand (below).
6. Without `NPM_PUBLISH`, publish the helper to npm by hand (below).
7. When npm has the new version, update the MCP Registry entry, which directories copy (it checks the npm package's `mcpName`). In the repository folder:
   ```sh
   mcp-publisher login github
   mcp-publisher publish      # sends server.json
   ```
8. If the Description in [amo/LISTING.md](amo/LISTING.md) or [PRIVACY.md](../PRIVACY.md) changed since the last release, paste the new text on addons.mozilla.org (Edit Product Page → Description, and Privacy Policy). No script does this. The *AMO listing* workflow sends the summary, icon and screenshots.

## One-time setup

The release workflow gives each secret and write permission to one small job; builds run without any. Publishing jobs only run in `william-ricchiuti/FoxWright`, so tags pushed to forks publish nothing.

### Repository settings (about 5 minutes)

1. Settings → Environments → **New environment** `amo`, then `npm`. For each: *Deployment branches and tags* → **Selected branches and tags** → add a **tag** rule `v*`. (Required reviewers are optional; with them, each release waits for a click per environment.)
2. Settings → Secrets and variables → Actions → **Variables**, each set to `true` once the matching setup below is done:
   - `AMO_SUBMIT`: submit the store build to the listed channel on AMO.
   - `AMO_SIGN_FULL`: sign the full build (unlisted) and attach the `.xpi` to the release. The full build has `javascript_tool` and may be rejected even unlisted (see [AMO-SUBMISSION.md](AMO-SUBMISSION.md)); leave it unset to skip.
   - `NPM_PUBLISH`: publish the helper to npm.

   Without them, the release only builds, attests and creates the GitHub release.
3. Optional: Settings → Rules → Rulesets → **New tag ruleset**: target `v*`, restrict updates and deletions, so a released tag can't be moved.
4. Optional: Settings → General → Releases → enable **immutable releases**, so released files can't be replaced. Files can then no longer be attached to a published release either, for example an `.xpi` signed by hand later.

### npm (about 5 minutes)

The npm package `foxwright-firefox` is the helper plus MCP server that `npx foxwright-firefox setup` runs.

- Publish by hand from a terminal (npm shows a link to approve in the browser; without a terminal it fails with `EOTP`):
  ```sh
  npm login
  npm run build --prefix host
  cd host && npm publish --access public
  ```
- Then, for automatic publishing, use **trusted publishing** (no token): npmjs.com → `foxwright-firefox` → Settings → Trusted publishing → GitHub Actions, with owner `william-ricchiuti`, repository `FoxWright`, workflow `release.yml`, environment `npm`, and tick **Allow npm publish**. A new trusted publisher expires if it isn't used within 2 days, so set it up right before a release. npm adds provenance to every package published this way.
- Then, in the package's Settings → Publishing access, choose **Require two-factor authentication and disallow tokens**, and delete any `NPM_TOKEN` repository secret.
- The name `foxwright-firefox` was free on 2026-11-13 (the project was called Zenko, npm `zenko-firefox`, in 0.6.x, and Kitsune, npm `kitsune-firefox`, before that; deprecate both, so that people with an old install learn the new name: `npm deprecate kitsune-firefox "Renamed to foxwright-firefox: npx foxwright-firefox@latest setup"`, and the same for `zenko-firefox`). If it's taken when you publish, change `name` in `host/package.json` and every `npx foxwright-firefox` in the README and docs.
- Check it worked on another machine, or after `npx clear-npx-cache`: `npx foxwright-firefox@latest doctor`.

### addons.mozilla.org

1. Make or sign in to a Firefox account at <https://addons.mozilla.org/developers/>.
2. For automatic signing of the full build and submission of the store build, create API keys at <https://addons.mozilla.org/developers/addon/api/key/> and add them as the secrets `AMO_JWT_ISSUER` and `AMO_JWT_SECRET` of the **`amo` environment** (Settings → Environments → amo), not as repository secrets. Delete repository secrets of the same name if they exist.

## Submitting the store build by hand (without `AMO_SUBMIT`, or the first time)

1. From the GitHub release, download `foxwright-store-X.Y.Z.zip` and `foxwright-source-X.Y.Z.zip` (or build them yourself: `npm run package && bash scripts/make-source-zip.sh`).
2. On AMO: *Submit a New Add-on* (first time) or *Upload New Version*, choose **On this site** and **Firefox (desktop) only**, and upload the store zip.
3. When asked for source code, upload the source zip.
4. Paste the reviewer notes from [AMO-SUBMISSION.md](AMO-SUBMISSION.md), and (first time) the listing text and screenshots from [amo/LISTING.md](amo/LISTING.md).
5. Expect a manual review, because of `nativeMessaging` + `<all_urls>`. That can take days to a few weeks.

The full build (with `javascript_tool`) is not listed on AMO; AMO-SUBMISSION.md explains why. The release workflow signs it as "unlisted" and attaches the `.xpi` to the GitHub release.

## Let people know (first release)

- **Where:**
  - Hacker News (Show HN)
  - r/firefox
  - r/ClaudeAI
  - MCP server lists: github.com/modelcontextprotocol/servers, mcpservers.org, glama.ai
  - X
- **Angle:** "Claude in Chrome, but for Firefox, with a real-agent benchmark" is concrete and checkable. Include the demo GIF and the agent-evaluation table.
- **MCP directories** usually want a one-line description, the install command (`npx foxwright-firefox setup`) and the repo link.

## Verifying a release

The release workflow attests every released file with [build provenance](https://docs.github.com/actions/how-tos/secure-your-work/use-artifact-attestations) (Sigstore), and once trusted publishing is set up (above), npm adds [provenance](https://docs.npmjs.com/generating-provenance-statements) to the published package; the versions up to 0.9.1 don't have it. To check that a file was built by this repository's release workflow from tag `vX.Y.Z`:

```sh
verify() {
  gh attestation verify "$1" --repo william-ricchiuti/FoxWright \
    --signer-workflow william-ricchiuti/FoxWright/.github/workflows/release.yml \
    --source-ref refs/tags/vX.Y.Z --deny-self-hosted-runners
}
verify foxwright-store-X.Y.Z.zip               # any file of the GitHub release
verify ~/.foxwright/app/foxwright.mjs          # the installed helper
curl -sLO "$(npm view foxwright-firefox@X.Y.Z dist.tarball)" && verify foxwright-firefox-X.Y.Z.tgz
```

The listed add-on is signed by AMO, which adds `META-INF/` and drops the manifest's trailing newline. To check it against the attested store zip:

```sh
mkdir amo store
unzip -q foxwright-X.Y.Z.xpi -d amo
unzip -q foxwright-store-X.Y.Z.zip -d store
diff -r --exclude=META-INF --exclude=manifest.json amo store
cmp <(jq -S . amo/manifest.json) <(jq -S . store/manifest.json)
```

Rebuilding from source gives identical files but not identical zips (zip timestamps), so compare unpacked contents, not zip hashes.
