# Tests

These tests run a real Firefox (via `web-ext run`, headless by default) with the Foxwright extension. They start the MCP server and drive it with an MCP client, against local fixture pages in `fixtures/`, served on two free local ports (`FOXWRIGHT_P1`, `FOXWRIGHT_P2`) that the harness picks.

| Script | What it covers |
|---|---|
| `e2e.mjs` | 60 scenarios: outline and find, forms, React, ProseMirror, iframes (including `about:blank`/`srcdoc` editors), closed shadow roots, password masking, dialogs, drag-and-drop, keys, console, network, tabs, parallel calls, GIFs. Set `FOXWRIGHT_E2E_TRUSTED=1` to run them all through WebDriver BiDi. |
| `e2e-safety.mjs` | Presses the real buttons in the permission window and the toolbar popup through the test's own WebDriver BiDi session: Deny, Allow this session, Always allow + revoke, Pause/Resume (also while typing and while a prompt is open), upload approval. |
| `e2e-permissions.mjs` | Approval timeouts, concurrent-call blocking, frame gating, upload confirmation, credential-file refusal. |
| `e2e-store.mjs` | Smoke test of the AMO build (no `javascript_tool`). |
| `e2e-storebuild.mjs` | The core flows on the store build, with page state read through `pageEval` instead of `javascript_tool`: outline/find, forms, React, clicks, typing, keys, drag-and-drop, dialogs, iframes, tabs, and (synthetic mode) screenshot masking of an unapproved frame, permission window Allow/Deny, Pause. Runs in both input modes; `FOXWRIGHT_E2E_BUILD=dist/amo` runs it against the signed AMO XPI (see `fetch-amo-xpi.mjs`). |
| `e2e-smoke.mjs` | Six-step smoke test (tabs, navigate, read_page, click, type, screenshot) plus `doctor` while Firefox is connected. What CI runs first on Windows, in both input modes (`FOXWRIGHT_E2E_TRUSTED=1`). |
| `e2e-resilience.mjs` | Two MCP clients at once, latency, helper crash, Firefox restart. |
| `e2e-multi.mjs` | Two Firefox profiles at once: list_connected_browsers, select_browser, switch_browser (the test clicks Connect), and the shared socket moving to the other browser when the first closes. |
| `e2e-gaps-*.mjs` | Seven suites written after the 0.6.0 store release: `hostile` (pages against the permission window), `stop` (the in-page pill and Alt+Shift+K, pressed for real), `trusted` (Stop and the pill in real-input mode), `boundary` (tabs outside the group, private windows, special URLs), `secrets` (uploads, password masking), `fuzz` (malformed arguments), `persistence` (approvals and pause across restarts). They run headful under Xvfb, need `xdotool`, and need `a.test`, `sub.a.test`, `b.test`, `c.test` and `xn--pple-43d.test` pointing to 127.0.0.1 in `/etc/hosts` (a suite that finds one of them resolving anywhere else stops before Firefox starts and is reported NOT RUN). Linux only so far. `npm run test:gaps` runs all of them (under `xvfb-run` when there is no display). |
| `e2e-idle.mjs` | Still answers after the event page's idle timeout (takes about 75 s). |
| `rename-cleanup.mjs` | `setup` removes an install from before the Kitsune → Foxwright rename, without touching another program's files in `~/.kitsune`. Fake home folders; no browser needed. |
| `startup-guards.mjs` | The extension never saves settings before it has loaded them (a stubbed `browser.storage`), and the helper keeps running when it can't write `helper.log`. No browser needed. |
| `mcp-offline.mjs`, `mcp-input.mjs`, `socket-auth.mjs`, `socket-hostile.mjs`, `compat-offline.mjs`, `setup-doctor.mjs`, `actionlog-privacy.mjs`, `pdf-text.mjs`, `pdf-fuzz.mjs` | The MCP server against a fake extension, real input against a fake Firefox (Stop, lost connections, key names), the helper socket's key handshake and hostile clients, old/new version combinations, setup/doctor/uninstall in throwaway home folders, activity-log privacy, PDF text extraction. No browser needed; `npm run test:offline` runs them all (with `startup-guards`, `bidi-connect` and `rename-cleanup`). |
| `capture-zoom.mjs` | Screenshots and the zoom action at page zoom 30 % to 300 %: the image has the size the tool reports and the grey boxes cover secret fields and unapproved frames. The real background script against a stand-in for Firefox (`fake-firefox.mjs`); no browser needed. |
| `typing.mjs` | Simulated typing: number fields keep `19.99`, `-5` and `.5`, `maxlength` holds, and nothing goes in twice. The real `src/content/input.ts` on a page in jsdom (`fake-page.mjs`) with the editing rules of Firefox's text fields; no browser needed. |
| `page-outline.mjs` | What the agent reads: the real outline code with Foxwright's patches, in jsdom. No secret value in any output (also not in a neighbour's name), ordinary "code" fields still readable, greyed-out buttons listed, Chinese and Japanese words found, what get_page_text leaves out. |
| `page-actions.mjs` | What simulated keys, drags, hovering and `form_input` do to a page, Stop included. Same stand-in page as `typing.mjs`. |
| `background-rules.mjs` | What the network list shows, what Stop and a cancelled call end, what a call that takes too long says, how read_page diffs and get_page_text name what was left out, where a real click landed. The real background script against the stand-in of `capture-zoom.mjs`. |
| `background-rules.mjs` | What the network list shows, what Stop and a cancelled call end, what a call that takes too long says. The real background script against the stand-in of `capture-zoom.mjs`. |
| `unapproved-pages.mjs` | Pages the person hasn't approved, or approved for reading only: no picture, address or title reaches the agent, and none is loaded without asking. Same stand-in. |
| `background-guards.mjs` | The background script's safety rules, one test each: Stop and a cancelled call reach the page, the open windows and what waits its turn; real input asks before it presses; read-only, 1-hour, container and private-window rules; uploads. Same stand-in. |
| `agent-feature-verifiers.mjs` | The checks of the agent evaluation: right results pass, wrong ones don't. |
| `upload-refusals.mjs` | Which paths `file_upload` refuses as keys or credentials, and which ordinary files it must not. |
| `e2e-zoom-number.mjs` | For a real Firefox: grey boxes and coordinates at page zoom 50 % to 200 %, and typing into number fields. CI runs it on Linux (Firefox 152 and latest). |
| `e2e-stop-and-input.mjs` | For a real Firefox: Stop and cancelled calls during a wait, typing, a drag and `form_input`; dates and disabled fields; an unapproved frame that moves while screenshots are taken; the network list when the tab changes sites; and, with real input, "Ask before sending, buying or deleting" for a space or a drag on a button. Two Firefox starts, `127.0.0.1` and `localhost` only. |
| `screens.mjs` | The toolbar popup, the permission window, the setup page and the Stop pill (real HTML, CSS and scripts in jsdom): what they say, which button has focus, and when an answer counts. |
| `e2e-zoom-number.mjs` | For a real Firefox: grey boxes and coordinates at page zoom 50 % to 200 %, and typing into number fields. Written with the fixes after 0.9.1 and not run yet; CI runs it on Linux. |
| `bidi-connect.mjs` | The real-input (WebDriver BiDi) client against a fake Firefox that allows one session: overlapping connection attempts share one session. No browser needed. |
| `sandbox-probe.mjs` | Records what happens with a Snap or Flatpak Firefox (does Firefox start the helper, the exact errors). CI runs it, non-blocking. |
| `bench-actions.mjs` | Median latency of common tool calls. |
| `realsites.mjs` | 52 tasks on real websites (needs internet access). |
| `agent-eval.mjs` + `agent-tasks.mjs` | A real agent does 26 everyday tasks (25 without `--ask`); independent checks. Needs the agent CLI, logged in; a Claude run costs about $4 with Opus 5.5 (less with a cheaper --model). Options: `--agent claude|codex|opencode|qwen` (e.g. `--agent opencode --model deepseek/deepseek-flash`), `--trusted`, `--ask`, `--repeat N`, `--only REGEX`; `--serve`/`--runner` keep Firefox in Docker and the agent CLI on your computer (see the script header and docs/evaluations/0.8.1). |
| `measure-outline.mjs` | Outline sizes on real sites. |

Helpers: `harness.mjs` (fixture servers, Firefox, MCP client, `pageEval`, suite watchdog), `gap-lib.mjs` (test runner with known limits, extra fixture server, "person at the computer" helpers), `bidi-driver.mjs` (acts as the person at the computer), `ws-shim.mjs` (WebSocket on Node 20 too), `run-suites.mjs` (runs several suites or the groups `offline`, `gaps` and `all`, prints a pass/fail table; a suite that couldn't run is NOT RUN, never a pass, and makes it exit 2), `fetch-amo-xpi.mjs` (downloads and unpacks the signed AMO XPI when it matches `package.json`'s version), `build-fixtures.mjs` (bundles the React and ProseMirror fixtures).

## Before running

- Build with `npm run build` and `node test/build-fixtures.mjs`.
- Set `FIREFOX` to a Firefox 152+ binary (there's no default). The harness writes a `policies.json` next to it (the extension's test policy, plus `DisableAppUpdate` so the test Firefox never updates itself mid-run), so use a copy of Firefox, not your installed one.
- On Linux the harness sets up the helper in a temporary home folder, so your own `~/.foxwright` and native-messaging registration aren't touched (set `FOXWRIGHT_E2E_ISOLATE=0` to use them instead). On macOS and Windows the tests use your real home folder; on a Mac see below.
- To see the browser, set `FOXWRIGHT_E2E_HEADFUL=1` (under Xvfb on a server).
- Behind a TLS-intercepting proxy (e.g. a CI sandbox), set `FOXWRIGHT_E2E_PROXY=host:port` and `FOXWRIGHT_E2E_PROXY_CA=/path/to/proxy-ca.crt` for the real-site suites.
- Node 20, 22 and 24 all work (`ws-shim.mjs` supplies WebSocket on Node 20).

## Harness options (environment)

| Variable | Effect |
|---|---|
| `FOXWRIGHT_E2E_BUILD=store\|full\|<folder>` | Which extension build a suite runs against when it doesn't pick one itself (default `full`). A folder is an unpacked extension, e.g. `dist/amo` from `fetch-amo-xpi.mjs`. |
| `FOXWRIGHT_E2E_TRUSTED=1` | Trusted (WebDriver BiDi) input. The harness waits until Firefox's BiDi endpoint opens sessions promptly before the first test (`FOXWRIGHT_E2E_TRUSTED_WAIT_SEC`, default 90) and, if the MCP server's first connection still lost a race with a busy Firefox, waits for it to switch to trusted input instead of letting the run test synthetic input; it fails with a clear message if trusted input never comes up. |
| `FOXWRIGHT_E2E_SUITE_TIMEOUT_MIN` | Give up on a whole suite after this many minutes (default 25; 120 for `realsites.mjs` and `agent-eval.mjs`), printing the current test, the last tool call and whether it was answered, and the tail of the helper log, and exit with code 124. Also written to `test/results/<suite>-timeout.txt`. |
| `FOXWRIGHT_E2E_PAGE_EVAL=bidi\|beacon` | Force how `pageEval` reads page state (see below). |
| `FOXWRIGHT_E2E_PREFS='{"privacy.resistFingerprinting":true}'` | Extra Firefox prefs (JSON) for every Firefox a suite starts: run any suite under a setup real people have (locale, `layout.css.devPixelsPerPx`, resistFingerprinting, strict tracking protection). |
| `FOXWRIGHT_E2E_POLICIES='{"ExtensionSettings":{...}}'` | Extra enterprise policies (JSON), merged with the suite's own, e.g. to force-install a language pack. |
| `FOXWRIGHT_E2E_FIREFOX_ARGS='--window-size=400,300'` | Extra Firefox arguments. Headless Firefox keeps a 1366x768 screen; for other sizes run headful under Xvfb with a matching `-screen`. |
| `FOXWRIGHT_REALSITES_MAX_FAIL` | `realsites.mjs` exits 1 when more tasks than this fail (default 3; real sites change and sometimes block test machines). |

### Reading page state without `javascript_tool` (`pageEval`)

The store build has no `javascript_tool`, so checks that read the page through it can't run there. The harness offers:

- `h.pageEvalText(tabId, code)`: runs `code` in the tab's top document and returns the result formatted exactly like `javascript_tool`'s text (same REPL semantics, JSON for values).
- `h.pageEval(tabId, code)`: the same, parsed.
- `h.js(tabId, code)`: `javascript_tool` on the full build, `pageEvalText` on the store build (or when `FOXWRIGHT_E2E_PAGE_EVAL` is set). A drop-in for the suites' `js()` helpers.

Two routes, picked automatically: with `testDriver: true` (or `pageEval: 'bidi'`) through a WebDriver BiDi session of the test's own (`script.evaluate` in the tab's browsing context; if the suite opened that session itself, pass it with `h.useDriver(driver)`, since Firefox allows only one); in trusted mode, where the MCP server holds that one session, and for the store build, through a probe script the fixture servers add to every page they serve (it connects back to the fixture server over a WebSocket and runs what the test sends). The tab is matched by its URL, so two tabs showing the same URL need distinct query strings.

Converting `e2e.mjs` to run on the store build is one line: replace the body of its `js()` helper with `return h.js(tabId, code);`. Run with `FOXWRIGHT_E2E_BUILD=store`. `e2e-safety.mjs` needs `h.useDriver(driver)` after it connects its driver and its one `javascript_tool` call replaced by `h.js(tabId, ...)`.

### Known limits (gap suites)

`gap-lib.mjs` has a `KNOWN_LIMITS` list: tests that fail today for an accepted reason. They print `~ ... (known limit: ...)` and don't fail the suite, but only while they fail with the expected message; any other failure is a real one, and a known limit that starts passing fails the suite so its entry gets deleted.

## Running several suites

```
npm run test:gaps                                      # the seven gap suites, headful (xvfb-run on Linux without a display)
npm run test:storebuild                                # store build, synthetic then trusted input
node test/run-suites.mjs e2e-safety e2e-multi          # any suites; a pass/fail table at the end, exit 1 if any failed
```

Each suite's output is also written to `test/results/<suite>.log`.

## Testing on your own Mac

`bash scripts/mac-test.sh` copies Firefox.app to a temporary folder (your Firefox is never modified), builds (`npm ci`), runs the suites and ends with a pass/fail table (non-zero exit if any suite failed). `FOXWRIGHT_MAC_FIREFOX_APP=/path/to/Other.app` tests another Firefox. `e2e-permission-modes` runs only when `a.test`, `sub.a.test`, `b.test` and `c.test` resolve to 127.0.0.1; the gap suites and `e2e-onboarding` are Linux only. The tests use your real home folder on macOS, so by default they share `~/.foxwright` (socket, browser registry) with your own Foxwright install.

To keep a run's socket and registry apart from your install:

```
HOME=/private/tmp/fwt bash scripts/mac-test.sh quick
```

Why this works, and its limits:

- Firefox ignores `HOME` when it looks for the native-messaging manifest (it uses your real `~/Library/Application Support/Mozilla/NativeMessagingHosts`), so it starts your **installed** helper. That helper, however, follows `HOME`, so its socket, registry and log go to `/private/tmp/fwt/.foxwright`, and the test's MCP server looks there too.
- So it is only valid while the installed helper is the same build as the one under test (the script warns when it isn't). If you changed the helper (`host/src`), install it first (`node host/dist/foxwright.mjs setup` with your real HOME) or test on Linux, where the harness isolates fully.
- Keep the path short: a Unix socket path is limited to 104 bytes on macOS, and the helper's per-browser socket lives at `<HOME>/.foxwright/browsers/<pid>.sock`.
- Never run the browser suites against your installed Firefox or while you depend on your real install; on Linux, prefer a container.
- Firefox Developer Edition can't be tested this way on macOS 27: a copy with the harness's `policies.json` added is killed at launch (code signature), and macOS write-protects a copy once it has run.

## CI

`.github/workflows/ci.yml`: Linux with Firefox latest and 152.0 runs the offline suites (`run-suites.mjs offline`), `e2e` in both modes, safety, permissions, store, resilience, multi, `e2e-zoom-number`, `e2e-stop-and-input`, onboarding, permission modes, the store-build suite in both modes and the gap suites (hosts entries, Xvfb, xdotool), all blocking, and the idle test on latest. Node 20 and 24 jobs (the main job uses 22) run the offline suites and the main browser suites. Non-blocking jobs: the signed AMO XPI (skipped with a message when AMO's version differs from `package.json`), Windows in both input modes (`e2e-smoke.mjs` after `setup`, then the full `e2e.mjs`; the trusted leg starts Firefox with `--remote-debugging-port`), the store build on Windows (`e2e-store`, `e2e-storebuild` in both modes), macOS (`e2e`, `e2e-safety`, `e2e-permissions`, `e2e-storebuild`, `e2e-smoke`, then `e2e`, `e2e-storebuild` and `e2e-smoke` with trusted input), and the Snap/Flatpak sandbox probes. Not in CI: `realsites.mjs` and `agent-eval.mjs` (need the internet or a paid agent), the compatibility suite `e2e-compat.mjs` (needs downloaded old releases).

`npm run test:all` (`run-suites.mjs all`) runs everything that needs no internet, about an hour.
