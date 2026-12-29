# Publishing Foxwright on addons.mozilla.org

## Listed build (`dist/store`, id `kitsune@william-ricchiuti.com`)

1. `npm ci && npm run build && npx web-ext lint --source-dir dist/store` (expect 0 errors and 0 warnings).
2. `npm run package`. This produces `dist/zips/foxwright-store-<version>.zip`.
3. `bash scripts/make-source-zip.sh`. This produces `dist/zips/foxwright-source-<version>.zip` for the "source code" upload, because the content and background scripts are bundled with esbuild. The zip includes `BUILDING.txt` with exact steps and tool versions; rebuilding from it gives a byte-identical `dist/store` (checked 2026-09-23).
4. Submit on AMO under **On this site** and **Firefox desktop only**; answer **Yes** to "Do you need to submit source code?". Categories: *Web Development*, *Tabs*. Link the privacy policy (`PRIVACY.md`). For a later version: the add-on's page → *Upload New Version*, the store zip, then the source zip.

### Notes for the reviewer (paste into "Notes to Reviewer")

AMO limits this field to about 3,000 characters; the text below is about 2,450. For an update, start with one paragraph saying what changed in the add-on since the last reviewed version (check with `git diff --stat vOLD vNEW -- src extension vendor`), e.g. "New in 0.4.2: only content/content.js changed. ... No new permissions."

```
Foxwright lets a user-installed local AI agent (e.g. Claude Code, via MCP) operate tabs in a dedicated "Foxwright" tab group, like "Claude in Chrome" does on Chrome. Page content goes only through runtime.connectNative('foxwright') to a helper the user installs themselves (npx foxwright-firefox setup, source in host/). The add-on does nothing until that helper is installed and an agent connects.

Permissions:
- nativeMessaging: the only data channel, to the local helper.
- <all_urls> + scripting: inject the content script into agent tabs on demand, only after the user approves the site in an extension-owned popup window (prompt/prompt.html).
- tabs / tabGroups: keep agent tabs in their own group; the agent may only act on tabs in it.
- webNavigation: frame origins (per-frame permission checks), page-load detection, re-injecting the console recorder.
- webRequest: non-blocking; request URLs/status for agent tabs only (read_network_requests).
- storage: site approvals. alarms: reconnect to the helper.

No remote code: this listed build cannot run code strings. javascript_tool exists only in a separate, self-distributed build and is compiled out here.

Injected scripts (all packaged, only in agent tabs on approved sites, one frame at a time):
- content/content.js: page outline and input simulation.
- content/hooks.js (isolated world): console capture, and non-blocking alert/confirm/prompt while the agent works in the tab (exportFunction); real dialogs when the user uses the tab.
- content/page-hooks.js (MAIN world): only emulates pointer capture during Foxwright's own gestures (Firefox rejects setPointerCapture for synthetic pointers).

Password values are never sent to the agent (shown as "(password, N characters)"). Vendored Playwright files (vendor/playwright, Apache-2.0, changes listed in NOTICE) compute accessibility roles/names. LICENSE, NOTICE and THIRD-PARTY-NOTICES.txt are included.

Build: scripts are bundled with esbuild. The source zip has BUILDING.txt with exact steps and tool versions; rebuilding gives a byte-identical add-on.

To test: npx foxwright-firefox setup (or from the source zip: npm ci --prefix host && npm run build --prefix host && node host/dist/foxwright.mjs setup), connect an MCP client (claude mcp add foxwright -- node ~/.foxwright/app/foxwright.mjs mcp) and ask it to read a page. Foxwright's permission window appears the first time the agent opens a site. test/e2e-safety.mjs covers the permission window and pause controls.
```

### 0.10.0 reviewer notes (ready to paste)

Under 3,000 characters, ready to paste. The user-facing version notes are in [amo/LISTING.md](amo/LISTING.md) ("Release notes for 0.10.0").

```text
New in 0.10.0: fixes from two independent code reviews. No new permissions, no new data collection, manifest permissions unchanged.

What changed in the add-on (src/background, src/content, extension/prompt, extension/popup):
- Secret fields: the outline no longer includes the value of a password, card number or code field in the accessible name of an element around it. More fields are recognised by name or label, also in web components (src/content/secrets.ts).
- Screenshots: the page zoom is taken into account, so the grey boxes over secret fields and unapproved frames are drawn in the right place, and embedded frames are measured again during and after the capture. about:blank windows are not captured.
- Stop: pressing Stop also voids calls that wait their turn, waits, and clicks held up by a busy page.
- Unapproved pages: messages name only the origin. Going back or forward on a site approved for reading only asks the user first. When history leads from another site into a read-only one, an extension cannot see that before navigating: the add-on steps back out at once and asks, so that page has been requested once before the question (src/background/tools.js, navigate).
- Permission window: buttons become active 0.8 s after the last key press, and stay in view. The toolbar button shows "?" while a question waits.
- "Ask before sending, buying or deleting": the user's answer is tied to the element that was shown, and more button names count.
- Activity log (storage.local): the agent's own summaries are no longer stored, and those of earlier versions are removed when the log is loaded.
- Simulated input follows Firefox more closely: disabled controls, double clicks, number fields, Enter and Tab.

Foxwright lets a user-installed local AI agent operate tabs in a dedicated Foxwright tab group. Page content travels only through runtime.connectNative('foxwright') to the helper the user installs (npx foxwright-firefox@0.10.0 setup; source in host/). The extension does nothing until the helper is installed and an agent connects.

Permissions (unchanged): nativeMessaging (the only data channel, to the local helper); <all_urls> and scripting (packaged scripts in agent tabs, only after the user approves the site in an extension-owned window); tabs/tabGroups (the agent's own tab group); webNavigation (frame-origin checks, page loads); webRequest (non-blocking, read_network_requests); storage; alarms.

This listed build cannot execute agent-supplied JavaScript strings; javascript_tool is compiled out. All injected code is packaged. Private tabs are refused. The activity log stays on the device.

Scripts are bundled with esbuild; the source ZIP's BUILDING.txt rebuilds a byte-identical add-on. To test: npm ci --prefix host && npm run build --prefix host && node host/dist/foxwright.mjs setup, connect an MCP client and ask it to read a page; approve the site when the window appears.
```

### 0.9.1 reviewer notes (ready to paste)

Under 3,000 characters, ready to paste. The user-facing version notes are in [amo/LISTING.md](amo/LISTING.md) ("Release notes for 0.9.1").

```text
New in 0.9.1: no change to the add-on's code. Only the version number in manifest.json changed (0.9.0 to 0.9.1), so the add-on and the helper keep matching versions. The helper (host/, not part of the add-on) adds an "mcpName" field to its npm package.json and the repository adds server.json, so MCP server directories can list it. No new permissions, no new data collection, manifest permissions unchanged.

Foxwright lets a user-installed local AI agent operate tabs in a dedicated Foxwright tab group. Page content travels only through runtime.connectNative('foxwright') to the helper the user installs (npx foxwright-firefox@0.9.1 setup; source in host/). The extension does nothing until the helper is installed and an agent connects. The 0.9.0 notes below describe the current behavior in full.

Scripts are bundled with esbuild; the source ZIP's BUILDING.txt rebuilds a byte-identical add-on.
```

### 0.9.0 reviewer notes (ready to paste)

Under 3,000 characters, ready to paste. The user-facing version notes are in [amo/LISTING.md](amo/LISTING.md) ("Release notes for 0.9.0").

```text
New in 0.9.0: safety fixes from a security review. No new permissions, no new data collection, manifest permissions unchanged.

What changed in the add-on (src/background, src/content, extension/prompt, extension/popup):
- Secret fields: content/content.js classifies card number, security code, one-time code, PIN and CSS-masked inputs like password fields and never puts their values in tool output. Screenshots and zoom grey these fields out: the content script reports their rectangles (secretRects), measured before and after tabs.captureTab, and background/tools.js paints over them on an OffscreenCanvas. A frame that can't be checked is greyed out whole; if the page can't be checked, no image is returned.
- Stop: pressing Stop now also voids approvals given just before it, also after Resume (a counter in background/state.js, checked before any message reaches the page).
- Permission windows: cancelling one request closes only the windows that request waits on. The dialog answer set by handle_dialog is single-use and expires after 60 s.
- Read-only sites: opening another page there now asks the user first in the extension's own window.
- Firefox containers: site approvals are kept per container (tab.cookieStoreId from the tabs API; container approvals are stored as "origin#cookieStoreId" in storage.local).
- Uploads: the user approves an exact list of at most 20 files; the background script checks the received files against a SHA-256 digest of that list (crypto.subtle) before attaching them. Nothing new is read from disk by the add-on.
- New optional policy key dialogPolicySec (managed storage), used by tests.

Foxwright lets a user-installed local AI agent operate tabs in a dedicated Foxwright tab group. Page content travels only through runtime.connectNative('foxwright') to the helper the user installs (npx foxwright-firefox@0.9.0 setup; source in host/). The extension does nothing until the helper is installed and an agent connects.

Permissions (unchanged): nativeMessaging (the only data channel, to the local helper); <all_urls> and scripting (packaged scripts in agent tabs, only after the user approves the site in an extension-owned window); tabs/tabGroups (the agent's own tab group); webNavigation (frame-origin checks, page loads); webRequest (non-blocking, read_network_requests); storage; alarms.

This listed build cannot execute agent-supplied JavaScript strings; javascript_tool is compiled out. All injected code is packaged. Private tabs are refused. The activity log stays on the device.

Scripts are bundled with esbuild; the source ZIP's BUILDING.txt rebuilds a byte-identical add-on. To test: npm ci --prefix host && npm run build --prefix host && node host/dist/foxwright.mjs setup, connect an MCP client and ask it to read a page; approve the site when the window appears.
```

### 0.8.3 reviewer notes (ready to paste)

Under 3,000 characters, ready to paste. The user-facing version notes are in [amo/LISTING.md](amo/LISTING.md) ("Release notes for 0.8.3").

```text
New in 0.8.3 (a small release; no new permissions, no new data collection, manifest permissions unchanged). New logo: icons/foxwright.svg and icons/foxwright-16.svg are redrawn (an orange pointer), the extension pages link the 16px one as their tab icon (<link rel="icon">, packaged file), and content/overlay.ts draws the same logo in the in-page pill with createElementNS (no markup strings). background/state.js reads runtime.getBrowserInfo().name once at startup and uses it as the default browser name shown to the user's own agent (so a Firefox-based browser such as Zen is not listed as "Firefox"); it is not sent anywhere else. The helper (host/, not part of the add-on) also recognises Zen in setup and doctor. All UI text is set with textContent; no remote resources.

Foxwright lets a user-installed local AI agent operate tabs in a dedicated Foxwright tab group. Page content travels only through runtime.connectNative('foxwright') to the helper the user installs (npx foxwright-firefox@0.8.3 setup; source in host/). The extension does nothing until the helper is installed and an agent connects.

Permissions:
- nativeMessaging: the only data channel, to the local helper.
- <all_urls> and scripting: inject packaged scripts into agent tabs only after the user approves the site in an extension-owned window.
- tabs/tabGroups: keep the agent in its own tab group.
- webNavigation: frame-origin checks and page-load detection.
- webRequest: non-blocking; request URLs/status of agent tabs (read_network_requests).
- storage: approvals, settings and the local activity log. alarms: reconnect to the helper.

This listed build cannot execute agent-supplied JavaScript strings; javascript_tool is compiled out. All injected code is packaged: content.js (page outline, input), hooks.js (console capture; dialogs while the agent works), page-hooks.js (pointer capture during the extension's own gestures only).

Password values are masked. The activity log stays on the device (500 entries, can be disabled or cleared) and excludes typed text, form values, page content, file names and full URLs. Private tabs are refused.

Vendored Playwright accessibility code is Apache-2.0 (NOTICE, THIRD-PARTY-NOTICES.txt). Scripts are bundled with esbuild; the source ZIP's BUILDING.txt rebuilds a byte-identical add-on.

To test from the source ZIP: npm ci --prefix host && npm run build --prefix host && node host/dist/foxwright.mjs setup. Connect an MCP client (claude mcp add foxwright -- node ~/.foxwright/app/foxwright.mjs mcp) and ask it to read a page; approve the site when the window appears. The toolbar button opens setup help, approvals and the Activity page.
```

### 0.8.2 reviewer notes (ready to paste)

Under 3,000 characters, ready to paste. The user-facing version notes are in [amo/LISTING.md](amo/LISTING.md) ("Release notes for 0.8.2").

```text
New in 0.8.2 (a fix release; no new permissions, no new data collection, manifest permissions unchanged). background/update.js: listens to runtime.onUpdateAvailable and applies an extension update only once the agent is idle (at most 4 hours later, checked with an alarm), so an update does not cut off a running action or an open permission window. background/native.js and prompt.js: when the AI client cancels a call, the helper sends {type:"cancel", id}; the extension drops that call and closes the permission window it was waiting on, unanswered. background/tabs.js: for a tab the agent did not load itself, the extension re-requests the tab's own URL (fetch, cache first, 5 s limit) to see whether it is a PDF; only for http(s) sites the user already approved, never private or container tabs, and nothing is sent anywhere else. Settings are loaded before they can be saved, so stored approvals and Stop are not overwritten at startup. UI: the Foxwright logo (packaged image) replaces a text badge; plain page background. All UI text is set with textContent; no remote resources.

Foxwright lets a user-installed local AI agent operate tabs in a dedicated Foxwright tab group. Page content travels only through runtime.connectNative('foxwright') to the helper the user installs (npx foxwright-firefox@0.8.2 setup; source in host/). The extension does nothing until the helper is installed and an agent connects.

Permissions:
- nativeMessaging: the only data channel, to the local helper.
- <all_urls> and scripting: inject packaged scripts into agent tabs only after the user approves the site in an extension-owned window.
- tabs/tabGroups: keep the agent in its own tab group.
- webNavigation: frame-origin checks and page-load detection.
- webRequest: non-blocking; request URLs/status of agent tabs (read_network_requests).
- storage: approvals, settings and the local activity log. alarms: reconnect to the helper.

This listed build cannot execute agent-supplied JavaScript strings; javascript_tool is compiled out. All injected code is packaged: content.js (page outline, input), hooks.js (console capture; dialogs while the agent works), page-hooks.js (pointer capture during the extension's own gestures only).

Password values are masked. The activity log stays on the device (500 entries, can be disabled or cleared) and excludes typed text, form values, page content, file names and full URLs. Private tabs are refused.

Vendored Playwright accessibility code is Apache-2.0 (NOTICE, THIRD-PARTY-NOTICES.txt). Scripts are bundled with esbuild; the source ZIP's BUILDING.txt rebuilds a byte-identical add-on.

To test from the source ZIP: npm ci --prefix host && npm run build --prefix host && node host/dist/foxwright.mjs setup. Connect an MCP client (claude mcp add foxwright -- node ~/.foxwright/app/foxwright.mjs mcp) and ask it to read a page; approve the site when the window appears. The toolbar button opens setup help, approvals and the Activity page.
```

### 0.8.1 reviewer notes (ready to paste)

Under 3,000 characters, ready to paste. The user-facing version notes are in [amo/LISTING.md](amo/LISTING.md) ("Release notes for 0.8.1").

```text
New in 0.8.1 (a fix release; no new permissions, no new data collection, manifest permissions unchanged): clearer first-run and permission screens. The setup page (welcome/) asks which AI app the user has and shows the matching setup command per OS, with help for a missing Node.js, Windows PowerShell's script policy, and Snap/Flatpak Firefox on Linux. The permission window (prompt/) has the same four answers in a 2x2 layout and explains "this session" and Read only. Popup, permission window and Activity page get better dark-mode contrast and wrapping. All UI text is set with textContent; no remote resources. Also: the built-in PDF text reader (background/pdftext.js) has time, size and nesting limits; agent tabs open in the group's own window and container tabs are listed; stricter permission and confirmation checks; the activity log stores less.

Foxwright lets a user-installed local AI agent operate tabs in a dedicated Foxwright tab group. Page content travels only through runtime.connectNative('foxwright') to the helper the user installs (npx foxwright-firefox@0.8.1 setup; source in host/). The extension does nothing until the helper is installed and an agent connects.

Permissions:
- nativeMessaging: the only data channel, to the local helper.
- <all_urls> and scripting: inject packaged scripts into agent tabs only after the user approves the site in an extension-owned window.
- tabs/tabGroups: keep the agent in its own tab group.
- webNavigation: frame-origin checks and page-load detection.
- webRequest: non-blocking; request URLs/status of agent tabs (read_network_requests).
- storage: approvals, settings and the local activity log. alarms: reconnect to the helper.

This listed build cannot execute agent-supplied JavaScript strings; javascript_tool is compiled out. All injected code is packaged: content.js (page outline, input), hooks.js (console capture; dialogs while the agent works), page-hooks.js (pointer capture during the extension's own gestures only).

Password values are masked. The activity log stays on the device (500 entries, can be disabled or cleared) and excludes typed text, form values, page content, file names and full URLs. Private tabs are refused.

Vendored Playwright accessibility code is Apache-2.0 (NOTICE, THIRD-PARTY-NOTICES.txt). Scripts are bundled with esbuild; the source ZIP's BUILDING.txt rebuilds a byte-identical add-on.

To test from the source ZIP: npm ci --prefix host && npm run build --prefix host && node host/dist/foxwright.mjs setup. Connect an MCP client (claude mcp add foxwright -- node ~/.foxwright/app/foxwright.mjs mcp) and ask it to read a page; approve the site when the window appears. The toolbar button opens setup help, approvals and the Activity page.
```

### 0.8.0 reviewer notes (ready to paste)

```text
New in 0.8.0: first-run setup help, an on-device activity log, read-only and one-hour site approvals, optional confirmation before sending/buying/deleting, stronger Stop and real-input checks, conditional waits, incremental page reads, and PDF text extraction. Update the helper to 0.8.0, rerun setup, and restart Firefox and the AI client: the helper/MCP connection now uses an authenticated, encrypted handshake.

Foxwright lets a user-installed local AI agent operate tabs in a dedicated Foxwright tab group. Page content travels through runtime.connectNative('foxwright') to the helper the user installs (npx foxwright-firefox@0.8.0 setup; source in host/). The extension does nothing until the helper is installed and an agent connects.

Permissions:
- nativeMessaging: communicates with the local helper.
- <all_urls> and scripting: inject packaged scripts into agent tabs only after site approval in an extension-owned window.
- tabs/tabGroups: restrict agent access to its tab group.
- webNavigation: frame-origin checks and page-load detection.
- webRequest: observes request URLs/status for agent tabs.
- storage: approvals, settings and local activity metadata. alarms: reconnects the helper.

This listed build cannot execute agent-supplied JavaScript strings; javascript_tool is compiled out. All injected code is packaged: content.js provides page outlines/input; hooks.js captures console messages and handles dialogs while the agent works; page-hooks.js emulates pointer capture only during the extension's own gestures.

Password field values are masked. The activity log is local, limited to 500 entries, can be disabled or cleared, and excludes typed text, form values, page content, filenames and full URLs. Read-only approvals prohibit clicking, typing, form filling, uploads and script execution unless the user approves an upgrade. Stop interrupts agent activity. Private tabs are refused.

Vendored Playwright accessibility code is Apache-2.0; modifications and third-party licences are documented in NOTICE and THIRD-PARTY-NOTICES.txt. Scripts are bundled with esbuild. The source ZIP contains BUILDING.txt with rebuild instructions.

To test from the source ZIP: npm ci --prefix host && npm run build --prefix host && node host/dist/foxwright.mjs setup. Connect an MCP client (claude mcp add foxwright -- node ~/.foxwright/app/foxwright.mjs mcp) and ask it to read a page. Approve the site when prompted. The toolbar opens setup help, approvals and the activity log. Safety and permission suites are in test/.
```

### Version notes ("release notes" shown to users)

Write them from the CHANGELOG section, in user terms, for the add-on only (not the helper). 0.4.2's:

```
- Keyboard shortcuts for moving around text now work when the agent uses them: Cmd+Left/Right (start/end of line), Alt or Ctrl+Left/Right (one word), Ctrl+Home/End and Cmd+Up/Down (start/end of the text), and the same with Shift to select. Before, they did nothing, so agents had trouble selecting a word to format it.
- Requires Firefox 152 or newer (153 ESR works).
- The free helper program (npx foxwright-firefox setup) is now on npm; version 0.4.2 also fixes a case where real mouse and keyboard input could stay off for a whole session.
```

### Data-collection consent

The manifest declares `required: ["websiteContent", "websiteActivity", "browsingActivity"]`: page content, interactions and URLs of agent tabs are passed to the user's AI client. Password values are masked. If the reviewer asks for more specific categories (the agent can read whatever is on an approved page, e.g. `personalCommunications` in webmail), add them to `extension/manifest.json`; nothing else changes.

### Listing text

See [amo/LISTING.md](amo/LISTING.md) for the summary, description, categories and screenshot list.

## Full build (`dist/full`, id `kitsune-full@william-ricchiuti.com`)

It adds `javascript_tool`, which runs agent-supplied JavaScript in the page. AMO policy §4 forbids that for listed add-ons, and unlisted add-ons are subject to the same policies. So choose one of:

- Sign it as **unlisted** (`npx web-ext sign --channel=unlisted --source-dir dist/full --api-key … --api-secret …`), knowing it may still be rejected or blocked later; or
- Load it unsigned in **Firefox Developer Edition / Nightly** (`xpinstall.signatures.required = false`), or temporarily via `about:debugging`.

The store build covers everything else.

## npm package (`host/`)

```sh
cd host && npm ci && npm run build && npm publish --access public   # package name: foxwright-firefox
```

Run it yourself in a terminal: the account's two-factor setting (`auth-and-writes`) shows a browser approval link for each publish. Run without a terminal (an agent, a script), it fails with `EOTP` instead.
