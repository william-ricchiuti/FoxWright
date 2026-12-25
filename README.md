# Foxwright

[![CI](https://github.com/william-ricchiuti/FoxWright/actions/workflows/ci.yml/badge.svg)](https://github.com/william-ricchiuti/FoxWright/actions/workflows/ci.yml)
[![Foxwright MCP server – quality and maintenance score on Glama](https://glama.ai/mcp/servers/william-ricchiuti/FoxWright/badges/score.svg)](https://glama.ai/mcp/servers/william-ricchiuti/FoxWright)

**Let Claude, Codex, Cursor or another AI app use the Firefox you already have: your tabs, your logins, your extensions.** You approve each site first, the AI works in its own tab group, and you can stop it at any time.

![Foxwright asks before the agent may use a site; the agent then fills in a three-step signup form while its tab glows orange and a pill shows each action with a Stop button](docs/demo.gif)

*Recorded from the current interface by `scripts/demo-gif.mjs`, which calls Foxwright's real tools on a local test page (no AI app in the loop).*

- **You decide where it may go.** Foxwright asks in its own window before the AI reads or uses a new site. You can allow reading only.
- **Password fields stay hidden.** The AI sees `(password, 14 characters)`, and screenshots cover the field.
- **No Foxwright server.** Page content goes to a helper on your computer, and from there only to the AI app you connected.
- **Tested with real AI agents.** Codex, OpenCode and Qwen Code passed 172 of 175 runs of 25 everyday tasks (version 0.8.0, November 2026). A separate program checked each result in the browser. [All the runs](docs/evaluations/0.8.1/README.md)

**Know before you start:** a web page can still try to trick the AI, and Gmail and Google Docs are untested. See [Limitations](#limitations).

**[Install from Firefox Add-ons](https://addons.mozilla.org/firefox/addon/foxwright/)** · [First 5 minutes](#your-first-5-minutes) · [Safety model](#safety-model) · Needs Firefox 152+ and Node.js 20+

## Your first 5 minutes

1. **Install [Foxwright for Firefox](https://addons.mozilla.org/firefox/addon/foxwright/).** You’ll need Firefox 152+ and [Node.js](https://nodejs.org) 20+ (the LTS installer is fine). A setup page opens and walks you through the rest.
2. **Install the helper and connect your AI app.** In a terminal (on Windows, Command Prompt), run the line for your app, then restart the app. If npx asks *Ok to proceed?*, press Enter.
   - Claude Desktop: `npx foxwright-firefox setup --claude-desktop`, then quit Claude Desktop completely and reopen it.
   - Claude Code: `npx foxwright-firefox setup --claude-code`, then start a new session.
   - Cursor, Codex, VS Code, Gemini CLI, Windsurf, Zed or another MCP app: `npx foxwright-firefox setup`, then copy the lines it prints for your app ([where each app keeps them](docs/CLIENTS.md)).

   The setup page and the toolbar popup switch to **Connected** / **Ready** within a few seconds.
3. **Try the prompt below.** Approve example.com when Foxwright asks. **Allow this session** with **Read only** is enough.

> Use Foxwright to open https://example.com, tell me the main heading, and close the tab when you’re done.

On Ubuntu, the built-in Firefox is a Snap, which usually can't start the helper: see [Install](#install). If something doesn't connect, run `npx foxwright-firefox doctor`. You can also share the [Foxwright agent guide](docs/AGENT-GUIDE.md) with your AI app.

Foxwright is a Firefox extension plus a small helper program. The helper gives your AI client browser tools (`read_page`, `find`, `computer`, `form_input`, `navigate`, …) whose names and arguments are modeled on Claude in Chrome's published tool definitions. Foxwright is an independent project, not made by or affiliated with Anthropic, and its behavior differs where Firefox's APIs differ from Chrome's.

```
 Claude Code / Claude Desktop / any MCP client
        │  stdio (MCP)
        ▼
 foxwright mcp ──── Unix socket (~/.foxwright, owner-only) ───► foxwright helper
                                                               │ Firefox native messaging
 (optional) WebDriver BiDi on :9222 for real input             ▼
        └─────────────────────────────────────────────► Foxwright extension ──► your tabs
```

## Why this exists

Chrome extensions can call Chrome's DevTools protocol (`chrome.debugger`). That's how Claude in Chrome gets a page outline and real mouse and keyboard input. Firefox extensions have no equivalent API ([bug 1316741](https://bugzilla.mozilla.org/show_bug.cgi?id=1316741)). Several projects now connect AI agents to Firefox, each with different trade-offs. This is how they compare as of November 2026, based on each project's own code and README (the rows for Mozilla's server, FoxMCP, Claudezilla, Foxhand and kitsune were checked again in December 2026):

| | Your real profile (logins, extensions)? | Page outline for the AI | Input that React/Vue/editors accept | Security |
|---|---|---|---|---|
| Playwright MCP (with Firefox) | no: uses its own browser profile (its "attach to your browser" extension is Chrome/Edge only) | full accessibility snapshot | real (Playwright) | local process |
| Mozilla's Firefox MCP (`@mozilla/firefox-mcp`, formerly firefox-devtools-mcp) | with `--connect-existing`, after restarting Firefox with `--marionette --remote-debugging-port`; its README also says "Never run the server against your regular profile" | JS tree walk, roles from `role=` only | real (WebDriver) | debugging port open while in use |
| Blueprint MCP (Firefox) | yes | its store listing says the snapshot isn't available in Firefox | appends to `.value` (React ignores it) | local WebSocket |
| ClaudeCodeBrowser | yes | screenshots / raw DOM | basic DOM events | HTTP server on localhost; API key in the current code, none in the store version; polls twice a second |
| FoxMCP | yes, several profiles at once | run-a-script only, no page outline | none (scripts only) | local WebSocket, no caller authentication |
| Claudezilla | yes | accessibility snapshot ("screen reader view") | click and type by element; its README doesn't say which kind of events | Unix socket or Windows named pipe, no open port; optional list of allowed domains, which the agent can clear |
| browser-control-mcp, FireMCP | yes | read-only (FireMCP can also open, close and group tabs) | none (by design) | shared secret, per-site consent |
| Foxhand | yes | accessibility snapshot | clicks and types (which kind of events wasn't checked) | helper on localhost with a bearer token; a visible AI cursor that says what it's doing; 47 tools incl. bookmarks, history, cookies |
| FoxPilot | yes (also Chrome/Edge) | accessibility snapshot with stable ids | click, type, fill in an opt-in "Automation Mode" | loopback connection, per-domain consent, audit log of tool calls |
| kitsune (junyeong-nero; Python, unrelated to this project) | yes, in background tabs; your own tabs are read-only until you approve | three tools with Python scripting by default; an older set with Playwright MCP's names | its README mentions "OS-level trusted input" | local bridge with a token |
| **Foxwright** | **yes** | full accessibility outline (roles, names, states, values, refs), iframes included | synthetic events tuned per framework; **real input automatically** when Firefox runs with remote debugging | owner-only socket, no open port; per-site approval in an extension-owned window |

If you don't need your own logged-in browser, Playwright MCP is a solid choice. Among the tools here that use your own Firefox and can also click and type, Foxwright's differences are approval for each site in a window that neither the page nor the agent can press, tool names and arguments modeled on Claude in Chrome's, and real input through WebDriver BiDi when you turn it on. It also opens no TCP port in the default mode (like Claudezilla) and works with several Firefox profiles at once (like FoxMCP).

How Foxwright fills the gaps:

- **Page outline without DevTools.** It uses Microsoft Playwright's accessibility-snapshot code, vendored under Apache-2.0. That code computes WAI-ARIA roles and accessible names in plain JavaScript inside the page. `read_page` returns YAML like `- textbox "Email" [ref=e7]: ada@example.com`, and every interactive element gets a ref you can click or fill.
- **Input that frameworks accept.**
  - Clicks send the full pointer/mouse sequence, move focus like a real click, and place the caret where you clicked.
  - Typing goes through `execCommand('insertText')`, so React, Vue, ProseMirror, Lexical and Slate all see normal input events.
  - Keys like Enter, Tab, Backspace and arrows get their *default actions* reproduced: form submission, focus moves, deletion, caret moves.
  - HTML5 drag-and-drop, file inputs, `<select>`, range and date inputs are handled specially.
- **Real (trusted) input when available.** If Firefox is running with `--remote-debugging-port`, Foxwright detects it and sends clicks, keys, wheel and drags through WebDriver BiDi. Pages then see `isTrusted: true` events, including inside cross-origin iframes. If a step can't be done that way, it falls back to synthetic events, and never runs the same action twice.

## Does it actually work?

AI agents were given everyday browser tasks and allowed to use only Foxwright's tools. Each result was then checked in the browser by a separate program, not taken from the agent's word.

The largest round ran on 2026-11-16 and 17 with version 0.8.0: 25 tasks, two or three runs each, the add-ons store build in the default input mode, sites approved in advance.

| Agent and model | Runs passed | Median time | Median tool calls |
|---|---|---|---|
| Codex CLI, its default model | **50/50** (6 of them on a second try: the model was "at capacity" and never started) | 32 s | 6 |
| OpenCode, DeepSeek flash | **74/75** | 19 s | 6 |
| Qwen Code, DeepSeek flash | **48/50** | 18 s | 7 |

All three failures were in one task, comparing two products (`compare-tabs`), where the DeepSeek model pressed "Add to basket" while it was only asked to compare. After a change to the tool descriptions, 58 more runs of the affected tasks gave 52 passes; the six failures were all `compare-tabs` again. Claude wasn't part of this round, and no agent has been run on 0.8.2 or later. [Full report, with every run](docs/evaluations/0.8.1/README.md).

### Claude, and the first 17 tasks

The first 17 tasks were logins, a full shop checkout, React forms, custom dropdowns, drag-and-drop, a JavaScript confirm dialog, drawing on a canvas, a rich-text editor, file upload, research across two tabs, a site's own search, looking facts up on Wikipedia, Hacker News and gov.uk, and a local three-step sign-up form with validation errors.

Claude Code's results from 2026-11-08 (macOS, Firefox 158, Claude Opus 5.5), one run per task, with every site pre-approved. Claude hasn't been run again since. The reports don't record the Foxwright version; git shows they were committed with the 0.4.0 release:

| Input mode | Tasks completed | Median time | Median tool calls | Cost for all 17 |
|---|---|---|---|---|
| Synthetic (default) | **17/17** | 36 s | 7 | $4.05 |
| Trusted (remote debugging) | **17/17** | 31 s | 6 | $3.68 |

The same 17 tasks with other models and agents (default input mode, 2026-11-08, same checks; not recorded in the reports either, committed at 0.4.1, before the 0.4.2 release):

| Agent and model | Tasks completed | Median time | Median tool calls | Cost for all 17 |
|---|---|---|---|---|
| Codex CLI, GPT (`gpt-6-astra`) | **17/17** | 27 s | 7 | ChatGPT plan usage |
| OpenCode, DeepSeek v4-pro | **17/17** | 19 s | 6 | $0.09 |
| OpenCode, DeepSeek v4.1 flash (free) | **17/17** | 19 s | 6 | $0 |

So Foxwright's tools aren't tied to Claude: models from other vendors used them without changes. Each agent could reach the web only through Foxwright (shell, web fetch/search and built-in browsers off). DeepSeek v4-pro failed the rich-text task once in an earlier run, which is the kind of variance one run per task can hide. Reports: [GPT](docs/agent-eval-gpt.md), [DeepSeek v4-pro](docs/agent-eval-deepseek-v4-pro.md), [DeepSeek flash](docs/agent-eval-deepseek-flash.md). Run them with `node test/agent-eval.mjs --agent codex` or `--agent opencode --model provider/model`.

Version 0.3.0 scored 16/16 on the first 16 tasks with looser checks ($1.57 and $1.58; the model wasn't recorded then). The very first version scored 14/16. The agent's own transcripts drove the fixes: multi-step batching, text search within a page, a `form_input` that handles custom dropdowns, word selection on double-click, and more forgiving arguments. Full reports: [synthetic](docs/agent-eval-synthetic.md), [trusted](docs/agent-eval-trusted.md).

These numbers are a useful signal, not a guarantee: one run per task for the first 17, demo sites rather than your logged-in accounts, and no permission prompts. The checks look at what the page ended up with, for example that only the word "Kitsune" is bold in the editor task. Seven of the 17 were loose when these runs were made (the shop task didn't check the name on the order, the passport task accepted any price); they have been tightened since, and the runs haven't been repeated. The reports keep only the start of each answer; nothing in them suggests a wrong pass, but they can't rule one out. The evaluation can also run with permission prompts on (`--ask`) and repeat tasks (`--repeat N`). Run it yourself with `node test/agent-eval.mjs`. It needs the `claude` CLI; the cost depends on the model (the first 17 of the 25 tasks cost about $4 with Opus 5.5, which on a Claude subscription counts against its usage limits).

## Install

You need Firefox 152 or newer (153 ESR works) and Node.js 20 or newer.

> **Linux (Ubuntu):** Ubuntu's built-in Firefox is a Snap. Snap and Flatpak Firefox run in a sandbox that usually can't start the helper, so the setup page stays at "Helper not found" and the toolbar icon keeps its `!` badge. Check with `snap list firefox` or `flatpak list | grep -i firefox`. If either lists Firefox, install Firefox from [Mozilla's .deb repository or tarball](https://support.mozilla.org/kb/install-firefox-linux) and add Foxwright to that one (Firefox Sync can bring your bookmarks and passwords). `setup` and `doctor` both warn when they see a Snap or Flatpak Firefox. Setup also registers the helper with LibreWolf, Waterfox and Floorp when it finds them.

Run this to register the helper with Firefox and add the MCP server to both Claude apps. Use either flag on its own if you only use one of them, or neither for other apps.

```sh
npx foxwright-firefox setup --claude-code --claude-desktop
```

Run it as yourself, not with `sudo`. Setup copies one self-contained file to `~/.foxwright/app/` (on Windows, `%USERPROFILE%\.foxwright\app\`) and registers it with Firefox. At the end it prints ready-to-paste settings for Codex, Gemini CLI, VS Code, Cursor, Windsurf, Zed and other MCP apps; [docs/CLIENTS.md](docs/CLIENTS.md) shows where each app keeps them. The extension's setup page shows **Connected** as soon as Firefox finds the helper.

**Windows:** use Command Prompt. If PowerShell says "running scripts is disabled on this system", type `npx.cmd` instead of `npx`. If your Firefox runs on Windows, run setup in Windows too, not inside WSL: Firefox on Windows can't start a helper that is installed there.

**No Node.js, or an old one?** The terminal says `npx: command not found`, "'npx' is not recognized", or setup says it needs Node.js 20. Install the LTS version from [nodejs.org](https://nodejs.org), open a new terminal window, and run setup again.

Run `npx foxwright-firefox doctor` to check every link in the chain. To open a GitHub bug report with shareable diagnostics, choose **Report a problem** in the toolbar popup. Review the draft and add what happened before submitting. If the helper is unavailable, run `npx foxwright-firefox@latest doctor --share` in a terminal and paste the output into the draft.

Run `npx foxwright-firefox uninstall` to remove the helper and the Claude Code and Claude Desktop entries. Then remove the extension in `about:addons`, and the `foxwright` entry from any other AI app you added it to.

**Upgrading to 0.8 or later.** The MCP server and the helper check each other with a key stored in `~/.foxwright/auth-token` (readable only by you) and encrypt what they exchange. After updating, run `npx foxwright-firefox@latest setup`, restart Firefox, and restart your AI client so both sides are on the same version.

### Install from source

Only needed if you want to change Foxwright or run the Full build; everyone else can use the store listing above.

```sh
git clone https://github.com/william-ricchiuti/FoxWright.git && cd FoxWright
npm ci && npm ci --prefix host
npm run build                                  # extension → dist/store, helper → host/dist/foxwright.mjs
node host/dist/foxwright.mjs setup --claude-code # or --claude-desktop, or neither
```

Then load the extension: open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and pick `dist/store/manifest.json`. A temporary add-on is removed when Firefox restarts. To keep it installed, use [Firefox Developer Edition or Nightly](https://www.mozilla.org/firefox/developer/) with `xpinstall.signatures.required` set to `false` in `about:config`, and install `dist/zips/foxwright-store-*.zip` (made by `npm run package`) from `about:addons` → ⚙ → *Install Add-on From File*.

### Connecting other AI apps

Copy-paste settings for Claude Code, Claude Desktop, Cursor, Codex, Gemini CLI, VS Code, Windsurf and Zed are in [docs/CLIENTS.md](docs/CLIENTS.md). `npx foxwright-firefox setup` prints them with your own paths filled in.

### Optional: real input (WebDriver BiDi)

Quit Firefox, then start it with remote debugging on:

```sh
# macOS
/Applications/Firefox.app/Contents/MacOS/firefox --remote-debugging-port=9222
# Linux
firefox --remote-debugging-port=9222
# Windows (PowerShell)
& "C:\Program Files\Mozilla Firefox\firefox.exe" --remote-debugging-port=9222
```

Foxwright picks it up automatically. `tabs_context_mcp` then reports `Input mode: trusted`, and the toolbar popup shows *Input: Real (remote debugging)*.

**Before turning this on, know that:**

- Any program on your computer can then control Firefox through that port, with no password. Only use it on a machine you trust, and don't leave it on all the time.
- Foxwright sends keystrokes (which can include text you gave the agent for a form) to whatever answers on that port. It checks that the answer comes from Firefox, but another local program could still take the port first if Firefox isn't using it. To use a different port, start Firefox with `--remote-debugging-port=N` and set `FOXWRIGHT_BIDI_PORT=N` for the MCP server.
- Firefox shows a striped address bar and a robot icon while it's on.
- Pages can tell the browser is being automated: Firefox sets `navigator.webdriver` to `true` whenever remote debugging is on. On the author's Mac, Google showed its "unusual traffic" check in this mode but not in the default mode. Foxwright deliberately doesn't hide this.
- At startup, Firefox applies a few "automation" preferences, such as turning off update checks. Set `remote.prefs.recommended` to `false` in `about:config` to stop that.

Without it, Foxwright works on most sites. The things that need real input are listed under [Limitations](#limitations).

## Safety model

- **Agent tabs only.** The agent can only use tabs in the orange **Foxwright** tab group. To share an existing tab, drag it into the group. Popups and new tabs opened from agent tabs join the group automatically.
- **You approve every site.** Before the agent goes to a site you haven't approved by its address, or reads or acts on one, Foxwright shows you a small window owned by the extension, not by the web page. That means a page can't hide it, restyle it, or trick you into clicking it, and neither the page nor the AI can press its buttons. The choices are *Deny*, *Allow this session* (until you quit Firefox), *Allow for 1 hour* and *Always allow*.
  - A link the agent clicks, or a redirect, can still take the tab to a site you haven't approved, as it would for you. The agent sees nothing of that page beyond the site's name, and can do nothing on it, until you approve it.
  - This covers embedded frames from other sites too: they stay hidden from the agent until you approve that site.
  - You can review and revoke sites in the toolbar popup, or switch to "Allow all sites" if you prefer.
- **Read only or full access.** When you approve a site you can tick *Read only*. The agent can then read the page that is open, take screenshots, scroll, hover, use PageUp/PageDown, Home/End, the arrow keys and Escape (not on a form field). It can't click, type, fill in forms, upload files, accept dialogs or run scripts; if it tries, Foxwright asks you once whether to allow that on this site. Opening another page on a read-only site (also reloading, going back or forward, or downloading a PDF or JSON document again) asks you each time, because loading a page sends a request with your login, and on some sites that alone changes things (a sign-out link, an unsubscribe link, a one-click confirmation from an email). Two ways there don't ask: a link the agent clicks on another site where it may click, and a redirect. Going back or forward to one steps back out first, and asks. The window shows the site and the page's path, never its query.
- **Allow for 1 hour** sits between *this session* and *always*. The popup shows when it ends.
- **Ask before sending, buying or deleting** (off by default, in the toolbar popup). Foxwright asks before the agent submits a form, presses Enter in a form field, or clicks a button or link named like Send, Post, Pay, Buy, Order, Delete, Remove, Confirm, Transfer, Sign, Subscribe, Book now, Reserve, Donate, Approve, Accept offer, Refund or Cancel subscription. Your answer counts for that one button only, also if another with the same name takes its place meanwhile. The window shows the element's name as the website labels it and the agent's own description, each labelled as such. It's a safety net, not a guarantee: it can't catch every action a site treats as "send", such as Enter in a chat box, and the word list is English.
- **Private windows** are never used by the agent, even if you allow Foxwright in private windows.
- **Firefox containers** keep their approvals apart: approving a site in your normal tabs doesn't approve it in a "Work" or "Banking" container tab you drag into the Foxwright group, and the other way round. The window says when a tab is in a container, and the toolbar popup lists container approvals separately. With simulated input, a link that opens a new tab isn't opened from a container tab, because the new tab would be outside the container. Approvals from before 0.9, and sites set by an administrator's policy, apply to normal tabs only.
- **Activity log.** The Activity page (toolbar popup → Activity) lists the agent's actions and your permission answers, newest first: time, site (origin only), tab, a short description and the result. The descriptions are Foxwright's own; the agent's words appear only in the toolbar popup and aren't saved. Export it as JSON or clear it there; you can also turn it off.
- **Commands stay on the approved site.** Every command is tied to the site you approved. If the page has since navigated to another site, the content script refuses it.
- **File uploads need your OK each time.** Foxwright shows you every file's name and size (at most 20 files per upload) and waits for your confirmation. It reads the files on your computer first to fingerprint them, so that exactly the files you approved are attached and a file changed afterwards is refused; nothing is sent until you approve. Files it recognises as keys or credentials are refused without asking: `~/.ssh`, `.env`, `*.pem`, cloud CLI credentials, AI tools' settings and sign-ins (Claude, Codex, Gemini, OpenCode, `mcp.json`), browser profiles (saved passwords and cookies), Terraform state, wallets and shell history. No list knows every secret file, so read the names in the window before you click Upload. Uploads need the extension and the helper from 0.9 on; with an older one Foxwright refuses the upload and says what to update.
- **Passwords stay hidden.** Password fields appear to the agent as `(password, N characters)`, never their contents, even when Firefox has filled in a saved login or the page's "Show password" button turned them into plain text. Card numbers, security codes, one-time codes, PINs and fields a page masks with CSS are hidden the same way (`(secret value, N characters)`), also in the names of elements around such a field; an ordinary field that looks like one of these is hidden too. Screenshots grey these fields out, in the page and in embedded frames; if Foxwright can't check a frame, it greys out the whole frame, and if it can't check the page, it takes no screenshot.
- **The permission window can't be clicked by accident.** Its buttons only work after it has been on screen for a moment, so a window that pops up under your cursor mid-click can't catch that click. Typing starts that moment again, so a window that appears in mid-sentence isn't answered by your next key. Then *Deny* has the focus, so Enter denies; *Allow this session* is the highlighted button, not *Always allow*. While a question waits, the toolbar button shows a `?`, and its popup can bring the window to the front. The page's title is shown, labelled as coming from the website.
- **Stopping the agent.** Any of these pauses it:
  - the toolbar popup
  - **Alt+Shift+K** (or the shortcut you set for it in `about:addons`)
  - the in-page *Stop* pill

  Stopping interrupts work already in progress: open permission windows are denied, typing and drags stop at the next keystroke or step, and the agent is told you stopped it. What was approved before you pressed Stop (an action you allowed at the same moment, an upload waiting to be sent, an answer prepared for the next dialog) stays void after Resume.

  While the agent is working, the tab group title changes to **Foxwright ● working** and the page gets an orange glow. The in-page pill and glow are only a convenience, because a hostile page could hide or imitate them. The toolbar and the keyboard shortcut are the controls the page can't touch.
- **See what the agent is doing.** The in-page pill shows the agent's description of its latest action ("Foxwright: Sends the reply to pat@example.com"), and the toolbar popup lists its recent actions: in quotes when they're the agent's own words, otherwise Foxwright's plain description ("Opened example.com", "Typed 12 characters"). The agent's words are a convenience, not a guarantee: a manipulated agent could describe an action wrongly.
- **The local connection is authenticated.** The MCP server and the helper prove to each other that they hold the key in `~/.foxwright/auth-token` and encrypt everything after that, so another user on the same computer can't read or inject commands.
- **No open ports.** The helper talks to AI clients through a Unix socket in `~/.foxwright` that only your user can open (directory mode 0700, socket 0600). On Windows it uses a named pipe with an unguessable name. Nothing listens on TCP unless you turn on real input yourself.
- **Prompt injection is still possible.** Web pages can contain text written to manipulate an AI. Foxwright's permission windows limit the damage, but review what your agent is about to do on sensitive sites.

## Tools

Foxwright's tool names and arguments are modeled on Claude in Chrome's published tool definitions, including `action_summary`, `upload_image` and choosing between browsers; behavior can differ, because Firefox extensions have no equivalent of Chrome's DevTools protocol. Foxwright adds `handle_dialog`, `visible_only` for `read_page`, and `query`/`offset` for `get_page_text`.

| Tool | What it does |
|---|---|
| `tabs_context_mcp` | List the agent's tabs (and create one). Also reports the input mode. |
| `tabs_create_mcp` / `tabs_close_mcp` | Open or close agent tabs. |
| `navigate` | Go to a URL, or `back` / `forward`. |
| `read_page` | Accessibility outline with refs. Open popups and dialogs are listed first. Options: `filter: "interactive"`, `visible_only` (just what's on screen), `depth`, `ref_id` (a subtree, or the inside of an iframe), `max_chars`. |
| `find` | Find elements by description ("search box", "add to cart button"). |
| `computer` | `screenshot`, `zoom`, `left_click`, `right_click`, `double_click`, `triple_click`, `hover`, `type`, `key`, `scroll`, `scroll_to`, `left_click_drag`, `wait`. Coordinates, or refs for clicks. `action_summary` describes the action for you (see Safety model). |
| `form_input` | Set text fields, selects, checkboxes, radios, date/range inputs and rich-text editors by ref. On custom dropdowns and autocompletes (MUI, react-select, Radix…) it opens the list, types, and clicks the matching option. If a value could mean several options, it chooses nothing and lists them. |
| `get_page_text` | Readable text of the main content, 20k characters at a time (`offset` for more). With `query`, it returns only the passages about that topic. |
| `gif_creator` | Record the session as an animated GIF (`start_recording` → act → `stop_recording` → `export`, which saves to Downloads). Frames show click circles, drag arrows, each action's label, a progress bar and a small watermark; `options` turns these off and sets `quality`. With `coordinate`, export also drops the GIF onto the page (you confirm the upload). |
| `browser_batch` | Several of the above in one call, e.g. fill three fields and click Submit. Stops at the first error. |
| `file_upload` | Attach local files to a file input or drop zone. You confirm each upload. |
| `upload_image` | Attach a screenshot the agent just took (each screenshot result has an ID) to a file input or drop zone, e.g. for a bug report. You confirm each upload. |
| `list_connected_browsers` / `select_browser` / `switch_browser` | Work with several Firefox profiles at once (say, "Work" and "Personal"): list them, pick one by its ID, or let you pick by clicking Connect in a window that appears in each. Name each browser in its Foxwright toolbar popup. |
| `handle_dialog` | Choose how the next JavaScript `confirm()`/`prompt()` is answered (once, within 60 seconds, on the same page; alerts don't use it up; Stop clears it). While the agent is working in a tab (and for a few seconds after), dialogs don't block the page: alerts are dismissed, confirms/prompts are cancelled, and the tool result reports what the page asked. When you use the tab yourself, the page's dialogs appear normally. |
| `read_console_messages` / `read_network_requests` | Console output and HTTP requests of an agent tab. |
| `resize_window` | Resize the browser window. |
| `javascript_tool` | Run JS in the page. **Full build only** (see below). |

### Two builds

- **Foxwright** ([addons.mozilla.org](https://addons.mozilla.org/firefox/addon/foxwright/)): everything except `javascript_tool`. Mozilla's policy doesn't allow extensions to run code strings that come from outside the add-on.
- **Foxwright (Full)**: adds `javascript_tool`. Distribute it yourself (signed as "unlisted" on AMO, or unsigned in Firefox Developer Edition / Nightly). Pages with a strict Content-Security-Policy can still block it.

## Limitations

Without real input (remote debugging off):

- **Anti-bot checks.** Some sites only accept real (trusted) events: Cloudflare Turnstile, reCAPTCHA and some banking or social sites. Solve CAPTCHAs yourself.
- **Menus and dropdowns.** Firefox's own right-click menu and native `<select>` dropdowns can't be opened. Use `form_input` for selects. Custom page menus work.
- **Hover styles.** CSS `:hover` isn't triggered. JavaScript hover handlers are.
- **Clipboard.** Clipboard shortcuts (`ctrl+c/v`) mostly fail.

Also:

- **Google Docs and Gmail.** The logged-in Gmail and Google Docs checks in [MANUAL-CHECKS.md](docs/MANUAL-CHECKS.md) are still unverified; no test here establishes that reading Gmail or editing a Google Doc works. Generic rich-editor tests (Lexical, Slate, Quill, ProseMirror and others) do not establish Google Docs support: Docs uses a canvas and hidden text target. Gmail's large, changing DOM may also make reading difficult or incomplete. Treat both as manual experiments, review what the agent can actually see, and stop if it cannot confirm the result. Trusted input may help with interaction in Docs, but is not a verified fix.
- **Bot checks and CAPTCHAs.** A real-site test observed Google's unusual-traffic check in trusted mode on a home connection; another run observed Google's check from a data-center IP. The Mac real-site run also saw an Amazon CAPTCHA in trusted mode. Remote debugging makes `navigator.webdriver` true, so trusted input can trigger or fail to avoid bot checks. It is not a CAPTCHA bypass. If a site presents a CAPTCHA or bot check, pause and solve it yourself; don't ask the agent to evade it. See [TESTING.md](docs/TESTING.md) for the recorded test results.
- **Real-input mode is selective.** Start with the default synthetic mode for ordinary browsing. Turn on WebDriver BiDi only when a specific interaction needs trusted events, such as a site that rejects synthetic input; it can make anti-bot checks more likely. It does not make Google Docs, Gmail, or other logged-in sites verified or guaranteed to work.
- **Sensitive actions.** For mail and documents, ask the agent to read or draft only, and review its work yourself. Stop before sending, sharing, deleting, or otherwise committing a change unless you have explicitly reviewed and approved that action. The optional send/buy/delete confirmation is a safety net, not a guarantee.
- **Login forms that put the password in the address.** A few sites send a login form with GET, so the password ends up in the page's address. Foxwright doesn't hide it there: the agent can see it in the tab's address and in the network list.
- **Several Firefox profiles.** Several can be connected at once. An agent uses the first one that connected unless it picks another (`select_browser`, `switch_browser`). Real input (WebDriver BiDi) only works in the Firefox that was started with remote debugging; in the others, Foxwright uses synthetic input.
- **Pages extensions can't touch.** Firefox blocks all extensions on `about:` pages, `addons.mozilla.org` and a few Mozilla account pages.
- **Firefox's JSON and PDF viewers.** Pages shown in these viewers can't be read or screenshotted by extensions. For JSON loaded with GET, `get_page_text` fetches it again; otherwise Foxwright explains the problem and suggests the `devtools.jsonview.enabled` pref.
- **Snap and Flatpak Firefox.** On Linux, the sandboxed Snap/Flatpak builds may not be able to start the helper (see [Install](#install)).
- **Console capture starts when Foxwright's hooks load.** Messages logged by scripts in the page's `<head>`, before that, can be missed; reload the page to capture them.
- **Windows** hasn't been tested as thoroughly as macOS and Linux (see [docs/MANUAL-CHECKS.md](docs/MANUAL-CHECKS.md)).
- **`find`** uses word matching, not a language model, so describe elements by their visible text or role.
- **PDFs.** PDFs in Firefox's viewer are read by downloading the file again (with your cookies; not for container or private tabs) and extracting its text with a small built-in reader. Encrypted PDFs, scanned or image-only pages, and fonts without a Unicode map can't be read. Text comes in drawing order, which is usually but not always the reading order.
- **`javascript_tool` (Full build).** A script that never ends can't be stopped from an extension. After the timeout the tab is unresponsive until the agent navigates or closes it.

## Development

```sh
npm ci && npm ci --prefix host
npm run build              # extension → dist/store and dist/full, helper/MCP → host/dist/foxwright.mjs
npm run typecheck          # the page script's types
npm run test:offline       # the suites that need no browser
node test/build-fixtures.mjs

# End-to-end tests against a real Firefox. FIREFOX must point at the binary to test with.
export FIREFOX=/path/to/firefox
node test/e2e.mjs                           # 83 tests, synthetic input
FOXWRIGHT_E2E_TRUSTED=1 node test/e2e.mjs     # same tests with WebDriver BiDi input
node test/e2e-safety.mjs                    # presses the real permission-window and popup buttons
node test/e2e-permissions.mjs               # approval timeouts, frame gating, uploads
node test/e2e-store.mjs                     # AMO build smoke test
node test/e2e-resilience.mjs                # concurrent clients, latency, helper crash, Firefox restart
node test/e2e-multi.mjs                     # two Firefox profiles: list, select, switch, takeover
node test/e2e-idle.mjs                      # still answers after the event page's idle timeout (75 s)
node test/bidi-connect.mjs                  # real-input client vs a fake one-session Firefox (no browser)
node test/bench-actions.mjs                 # latency of common tool calls
node test/realsites.mjs                     # 52 tasks on real websites (needs internet)
node test/agent-eval.mjs [--trusted|--ask]  # a real Claude Code agent does 25 tasks (needs the claude CLI; the first 17 cost about $4 with Opus 5.5)
bash scripts/mac-test.sh [quick|agent]      # the main suites on macOS, against a throwaway copy of your Firefox
npx web-ext lint --source-dir dist/store
node scripts/version.mjs check              # the version numbers agree
```

On Linux the tests don't touch your own Foxwright install: they set up the helper in a temporary home folder. On macOS they use your real `~/.foxwright`, so run `node host/dist/foxwright.mjs setup` again afterwards if you use a released version.

Full local test rounds through 0.8.1 are in [docs/TESTING.md](docs/TESTING.md); for 0.9.x and later, see [CI](https://github.com/william-ricchiuti/FoxWright/actions/workflows/ci.yml). What's planned next is in [docs/ROADMAP.md](docs/ROADMAP.md). The checks automation can't do are listed in [docs/MANUAL-CHECKS.md](docs/MANUAL-CHECKS.md). The tests use `web-ext run` with a temporary profile. They configure Foxwright through an enterprise policy (`policies.json` → `3rdparty.Extensions`), which administrators can also use to pre-approve sites (`allowed`, `mode`, `promptTimeoutSec`, `confirmUploads`).

Layout:

- `src/content/`: the content script (outline, input, overlay).
- `src/background/`: the extension's event page (native messaging, tab group, permissions, tools).
- `extension/`: manifest, popup and permission window.
- `host/src/`: helper, MCP server, BiDi client, setup.
- `vendor/playwright/`: the unmodified upstream files. The build-time patches (contenteditable roles, hidden password values, closed shadow roots) are documented in its README.

## Credits

Foxwright was called Zenko in version 0.6.0, and Kitsune before that. It's unrelated to [junyeong-nero/kitsune](https://github.com/junyeong-nero/kitsune), a different project that happens to share the old name.

The accessibility-snapshot engine is from [Playwright](https://github.com/microsoft/playwright) (Apache-2.0, © Microsoft). Foxwright is not affiliated with Anthropic or Mozilla. "Claude" is a trademark of Anthropic and "Firefox" is a trademark of the Mozilla Foundation.

License: Apache-2.0.
