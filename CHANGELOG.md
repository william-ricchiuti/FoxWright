# Changelog

## 0.10.0 (2026-12-28)

Fixes from two independent reviews: secrets in the page outline and in screenshots, what Stop ends, pages you haven't approved, and simulated input that did something else than a person's click or key would. No new permissions and no new data collection. Update both parts: Firefox updates the extension from addons.mozilla.org, and `npx foxwright-firefox@latest setup` updates the helper (then restart your AI app).

**Safety**
- Passwords, card numbers and codes were masked in their own field, but could show in the name of an element around it (a checkbox label or a table cell with the field inside), also in `find`, `wait_for` and the "Ask before" window. They are now left out there too. More fields count as secret by their name or label (`cardNumber`, `verificationCode`, "6-digit code", one box per digit), and so do text areas and rich editors that a page masks. A password field inside a web component stays hidden after "Show password". Email, phone and cardholder-name fields that say so in `autocomplete` stay readable.
- A window that a page opens without an address and fills itself (a print view, a sign-in popup) was taken for an empty tab: it could be pictured without asking. Blank tabs now give no picture and take no keys.
- Four messages named the full address or title of a page you haven't approved. The agent now only gets the site's name.
- Going back or forward on a site approved for reading only asks first, like opening a page there. When history leads from another site into a read-only one, Foxwright can't know that before going: it steps straight back out and asks, but that page has then been requested once, with your login. A PDF or JSON document on such a site isn't requested again without asking.
- Stop ends more: a plain `wait`, a command sent again because its page had reloaded, a click held up by a busy page, calls waiting their turn and the later steps of a `browser_batch`, also when you press Resume right after. Real typing also ends when the extension is turned off. Stop reaches a tab that was dragged out of the group.
- "Allow once" for a button counts for that button only. If another with the same name takes its place while you decide, nothing is pressed.
- "Ask before sending, buying or deleting" knows more buttons: Subscribe, Book now, Reserve, Donate, Withdraw, Approve, Accept offer, Place bid, Refund, Make payment, Cancel subscription, Close account, Empty trash and the like.
- The activity log contains only Foxwright's own descriptions. It also stored the agent's words, which could quote something from a page, although the privacy policy said it doesn't. What earlier versions stored of them is removed. A refused call for a private tab, or for one of your own tabs, no longer logs its site.
- With simulated input, a link that opens a new tab is no longer opened outside its Firefox container.
- The permission window: typing while it appears no longer answers it, its buttons stay in view with long questions, and it grows to show every file of an upload.
- `select_browser` sent beside another call could leave the agent in the other Firefox profile, and the first answer after a switch came without saying so.
- Screenshots, zoom and GIF frames at a page zoom other than 100% had another size than Foxwright said, so the grey boxes over shown passwords, card numbers, one-time codes and frames from unapproved sites were drawn in the wrong place, and a click on a coordinate read off the image landed elsewhere. Foxwright now accounts for the page zoom and checks the size of the image it gets. Clicks by ref or by a coordinate from `find` were not affected. (Tested in real Firefox 152 and the latest version, at page zoom 50 % to 200 %.)
- A screenshot taken while an embedded frame from an unapproved site was moving (late layout, a sliding ad) greyed out only the place it had before. Foxwright now measures these frames after the capture too, tries once more if one in or near the picture moved, and otherwise gives an error instead of an image, as it already did for password fields.
- More files are refused for upload: Claude Code's `~/.claude.json`, `mcp.json` and the like (they hold API keys), `prod.env` and `.envrc`, PuTTY keys, Java keystores, Google Cloud and GitHub CLI credentials on Windows, Firefox's newer profile folder on Linux, Google service-account keys (under any name) and OAuth client files, Apple `.p8` keys, `kubeconfig`, and the profiles of Vivaldi, Arc (macOS), Opera and the test channels of Chrome and Edge. Keynote presentations (`.key`), public keys outside `~/.ssh` (`.pub`) and `.env.example` are no longer refused. The README no longer says key and credential files are "always" refused: it is a list, and no list is complete.
- Stop now also ends two things it missed with simulated input: `form_input` waiting for a dropdown's option to appear no longer chooses it afterwards, and a drag is let go without dropping. A command that was waiting for the one before it to stop is stopped too.
- With "Ask before sending, buying or deleting" on, three ways to press a button without the question are closed (real input only): typing text with a space while the button has focus, characters that WebDriver reads as keys such as Enter, and a drag that starts and ends on the button. With simulated input, typing right after a click asked about what had focus before the page moved it to a chat box, so a line break could send without the question; that is closed too. The last two of the three need the new helper as well: run `npx foxwright-firefox@latest setup` and restart your AI app.

**Fixed**
- `read_network_requests` listed the address of the page a tab had just moved to (which can carry a sign-in token) if the tab left the approved site while the permission window was open. It now stops and says so, and never lists pages from sites you haven't approved.
- `read_network_requests` says when it shows only the last 100 requests, and when requests were recorded but none match the filter (it said none were recorded).
- When a page took longer than 30 seconds for typing, a drag or `form_input`, Foxwright reported a bare timeout while the page went on typing, also beside the next command. It now stops the input and says that part of it may have been done.
- When the AI client gives up on a `wait`, the wait ends at once instead of holding the tab until its own time limit.
- A console or network read running beside an action no longer makes Foxwright lose track of the action, which could let it go on after Stop and Resume, or after the AI client had cancelled it.
- Simulated typing into number fields dropped or misplaced characters: `19.99` became `99`, `1.5` became `5`, `-5` became `5`, and `10` typed over a selected `1` became `110`. Foxwright took "the field's value didn't change" to mean Firefox had not typed, and typed again. It now goes by the edit events, also in rich-text boxes that Firefox edits itself. (Tested in a real Firefox too.) The same mistake could double the text in code editors that empty a hidden text area as you type.
- Simulated typing no longer goes past a field's `maxlength`, and `form_input` says when a value was cut short by it.
- Simulated typing of more than 300 characters inserts the text as one piece, so its line breaks don't press Enter (and a single-line field drops them). It did so before without saying it; now the result says so.
- `form_input` with several lines in a message or comment box uses Shift+Enter between them; plain Enter sent each line as its own message.
- With simulated input, Space presses a focused button and ticks a checkbox (it scrolled the page), and Enter no longer presses a custom button (`role=button`, a menu item) twice. The result says that Enter works on such a button only if the page handles the key.
- With simulated input, hovering reaches menus that open on the `mouseenter` of the element around the link.
- `form_input` refuses disabled controls, and a date, time or number the field can't read (naming the format it needs) instead of emptying the field. An empty value clears a searchable list instead of choosing its first option.
- A page whose text says "Using tab 7" or "Created tab 7" could send later calls without a `tabId` to that tab.
- `browser_batch` returns one block of text per step, so a page's text can't pass for the result of the next step.
- The tools that only read (`read_page`, `find`, `get_page_text`, `list_connected_browsers`) are marked as read-only for the AI client. Some apps don't ask before they run such tools.
- `setup` keeps the file permissions of Claude Desktop's settings (a private file became readable by other users of the computer), and mentions the old name Zenko only to people who had it.
- A PDF with a string of millions of characters no longer blocks the extension (and Stop) for 2 to 3 seconds while its text is read.
- Large uploads no longer keep the helper busy for seconds.
- The `ws` library is updated to 8.23.4 (security fixes).

- With simulated input, a disabled button is no longer pressed, and a double click doesn't press what moved into the place of a button that is gone (it could order or delete twice).
- With simulated input: scrolling over a wide table or a finished list scrolls the page; Enter no longer submits a form that Firefox would leave alone, and focus stays in the field; Tab stays in a dialog and goes into web components; Home, End and the arrow keys work in text areas and don't split emoji; punctuation keys carry their key code; an unknown key name is an error instead of "pressed".
- `form_input` picked the first option that contained the value's letters ("US" chose "Australia"). It now takes the option's text, its beginning or the beginning of a word in it, and chooses nothing when several fit. Greyed-out options are refused. A switch reports the state it has after the page has redrawn.
- `form_input` no longer sets a checkbox or radio button by hand when its click changed nothing. A page that keeps the old state does so on purpose (to ask "Are you sure?" first, say); the result now says the box is unchanged. Agents that relied on the old behaviour with custom checkboxes will see them stay as they were.
- Dropping files onto an element that is not a file input, and that reacts to none of the drag events, is now an error that says nothing was attached. It used to report success.
- Real input: no key or mouse button stays held down after an error, a drag that is cut short doesn't end in a click or push a slider to its end, a mistyped key is refused before anything is sent, and an option scrolled out of its list is scrolled to first.
- Misspelled arguments (`tab_id`, `direction`) were dropped without a word, so an action could go to another tab. Common spellings now work; others that may name a tab, target or value are refused with the right name.
- `find` and `filter: "interactive"` list greyed-out buttons, marked as such, and `find` sees two-character words, which is most of Chinese and Japanese.
- `read_page` with `diff` said "No changes" about text the agent never got, because the first read was cut off. `get_page_text` says what it left out, and looks in the whole page when a `query` isn't in the main text.
- `navigate` says where a tab ended up when the page moves on to a site you haven't approved, instead of "failed".
- Long calls send progress messages to AI apps that ask for them, so these don't give up while a permission window is open. The safety rules come first in the instructions to the AI app, because some cut these short.
- The toolbar button shows a `?` while a permission question waits, and its popup can bring the window to the front. The popup and the setup page name the shortcut that is really set, say when website access is off, and show temporary approvals. The in-page Stop button is no longer a stop for the Tab key.
- `setup` refuses `sudo` and says how to undo it; keeps the environment settings of existing entries; handles Claude Desktop installed as a Windows package, Node.js under a Windows profile with accents, Firefox from the Microsoft Store, and WSL (these four were tried with pretend folders, not on a real Windows computer). `uninstall` says when it can't remove an entry.
- After a crash, a leftover file could make Foxwright say that Firefox isn't running.

**Docs, tests and CI**
- The version check, the bump script and the release steps cover the MCP Registry entry (`server.json`). A release stops when its notes for addons.mozilla.org are missing, and the source zip for Mozilla contains `tsconfig.json`, without which a rebuild differs from the add-on.
- Seven more browser-free suites, and `e2e-stop-and-input` for a real Firefox.
- README: a shorter start, and corrections (which answer has the focus, tasks and costs of the agent evaluation, other projects).
- README: the 0.8.0 agent evaluation (175 runs, three agents), a corrected comparison with other Firefox tools, what clicking a link to a new site does, and login forms that put the password in the address.
- Seven checks of the agent evaluation accepted wrong results; they are tightened, with negative controls.
- New browser-free suites for typing, keys, drags, `form_input`, screenshots at page zoom, Stop, the network list and refused uploads, and a browser suite for page zoom and number fields (`e2e-zoom-number`).
- `npm run typecheck` checks the page script's types; CI runs it, and the release workflow runs it and the browser-free suites before publishing.

## 0.9.1 (2026-12-17)

Listing metadata only; no change to the extension or the helper's behavior.

- The npm package declares its MCP Registry name (`mcpName: io.github.william-ricchiuti/foxwright`), and the repository has a `server.json`, so the Official MCP Registry and the directories that read it can list Foxwright. The registry entry runs `npx foxwright-firefox mcp` and says that the extension and `npx foxwright-firefox setup` come first.
- README and listing copy: Foxwright's tool names and arguments are described as modeled on Claude in Chrome's, not the same tool set, and the password-masking claim covers screenshots, the scope verified on the released 0.9.0.

## 0.9.0 (2026-12-15)

A safety release from an outside security review of 0.8.3: secrets in screenshots and tool output, what Stop and the permission windows really stop, sites and Firefox containers, read-only sites and uploads. No new permissions and no new data collection. Update both parts: Firefox updates the extension from addons.mozilla.org, and `npx foxwright-firefox@latest setup` updates the helper (then restart your AI app). File uploads need both from 0.9 on.

**Safety**
- `find` could show the contents of a password field or a text area inside a collapsed section (a closed `<details>`, an accordion) as that field's name. A field is now named by its label, or "(password field)", "(text area)" and the like, never by what it holds.
- Fields that hold a secret without being `type=password` are hidden from the agent like passwords: card numbers and security codes, one-time codes, PINs, fields named like `confirmPassword`, and fields a page masks with CSS.
- Screenshots, zoom, GIF frames and `upload_image` showed a password in plain text after the page's "Show password" button (or the person) revealed it. Secret fields are now greyed out in images, in the page, in shadow roots and in embedded frames the agent may see. If Foxwright can't check an embedded frame it greys out the whole frame; if it can't check the page, or the fields keep moving, it returns an error instead of an image.
- When Foxwright's own time limit for a call ran out, the call was dropped but Firefox wasn't told, so a permission window could still be answered and the action carried out later. Firefox is now told to cancel it, as when the AI client gives up. The helper also cancels any call nobody has answered after 5 minutes.
- Pressing Stop now also voids what was approved just before it: an action whose permission or confirmation window was answered at the same moment, or an approved upload waiting to be sent, does not happen, even after Resume.
- When the AI client gives up on one call, only the windows that call waits on close; another call's window (another tab) stays open. The page's own typing loop is told to stop too.
- `handle_dialog`'s answer is used once, by a confirm() or prompt() (a prompt() only when it gives text to enter), within 60 seconds on the same page; an alert no longer uses it up, and Stop clears it.
- With "Ask before sending, buying or deleting" on, a confirmation is for the site it was given on: if the tab moves to another site (even an approved one) while the window is open, the action isn't done there. Real (trusted) input follows the same site rules as the extension: a frame that turns into a data: or other non-web address gets no input, and hovering and both ends of a drag are checked too.
- Real (trusted) typing, key presses, scrolling and dragging stop at the next chunk when the AI client gives up on the call, instead of typing the rest. The result says how much was already sent.
- File uploads are bound to exactly the files you approved: Foxwright fingerprints each file on your computer before the window asks you (nothing is sent before you approve), and Firefox checks the files it receives against that fingerprint, so different contents, another order or a file rewritten after you clicked Upload is refused. At most 20 files per upload, and the window lists every one (it used to list 40 and say "…and N more"). `upload_image` uses the same check.
- Uploads now need both the extension and the helper from 0.9 on: an older one couldn't check the files, so Foxwright refuses the upload with a message saying what to update.
- More credential stores are refused for upload: Codex, Gemini and OpenCode sign-ins, Zen, Floorp and LibreWolf profiles, Terraform state, wallet files, and Foxwright's own key wherever `FOXWRIGHT_HOME` puts it.
- Read only now means the agent can't load pages there on its own: opening another page on a read-only site, reloading it, going back or forward, or downloading a PDF or JSON document again asks you each time (Allow once or Deny). Loading a page sends a request with your login, and on some sites that alone signs you out, unsubscribes or confirms something. The window shows the site and path, never the query. A site you approve while the agent opens it doesn't ask twice.
- Approvals are per Firefox container: approving a site in your normal tabs no longer approves it in a container tab ("Work", "Banking") that you drag into the Foxwright group, and the other way round. The permission window names the container; the popup lists container approvals separately. Your existing approvals and sites set by policy apply to normal tabs only. An older Foxwright never reads a container approval as one for the whole site.

**Setup and helper**
- `setup` stopped an older helper by the process id that helper reported over its socket. A helper from before 0.8 answers without proving who it is, so a program listening on that socket could get any of your processes stopped. Setup now never signals process 0, 1, a negative id or itself, stops a pre-0.8 helper only when that process really runs the old helper script (otherwise it leaves it and tells you to restart Firefox), and asks each helper again right before stopping it.
- The list of connected browsers (`~/.foxwright/browsers`) is only trusted when an entry's file name, process id, browser id and socket all match what a helper of that process writes, and a browser counts as connected only if the helper that answers reports the same process and browser id. Cleaning up after a helper that has exited removes only that entry and its own socket, never a path written in the file.
- `setup` writes its own files (helper, launcher, native-messaging manifests) to a new file and renames it into place, so a link planted where one of them goes is replaced, not written through, and a crash never leaves half a file. AI client settings files that are links (a dotfiles folder) keep working: the file they point to is updated.
- A backup of Claude Desktop's settings is never replaced: the first change keeps `claude_desktop_config.json.bak`, later ones add `.bak.2`, `.bak.3`.
- Two `setup` (or `uninstall`) runs at the same time no longer interleave: the second stops with a message. A lock left by a run that crashed is taken over.
- `doctor`, the toolbar's "Report a problem" (`doctor --share`) and setup's downgrade check no longer run the installed helper to learn its version: setup records it in `~/.foxwright/app/VERSION` (for older installs it is read from the helper file).

**Tests and CI**
- CI now runs the browser-free suites (MCP server, helper socket auth and hostile clients, version compatibility, setup/doctor, activity-log privacy, PDF text) as a blocking step on Firefox latest, 152.0 and Node 20/24. `npm run test:offline` runs the same set; `npm run test:all` now really runs every suite that needs no internet.
- A suite that can't run (no display, `.test` host names that don't resolve to this computer) is reported NOT RUN and fails `run-suites.mjs` with exit code 2, instead of counting as passed.
- CI also runs the onboarding suite (setup page, popup diagnosis, activity log) and the permission-modes suite (read only, 1-hour approvals, upgrades, confirmations, private windows, containers) on every change.
- `setup-doctor` no longer fails on systems where `/bin` is a link to `/usr/bin` and Node is at `/usr/bin/node`.

## 0.8.3 (2026-12-05)

**Look**
- New logo everywhere: the orange pointer with a white tip from the addons.mozilla.org listing replaces the red fox-face tile in the toolbar, the Add-ons Manager, the popup, the permission window, the setup and Activity pages and the pill on the page.
- Foxwright's own pages show the logo as their tab icon instead of the browser's blank page icon.
- New demo GIF in the README, recorded from the current UI by `scripts/demo-gif.mjs` (the old one still showed the "Kitsune" tab group).
- New store screenshots with the new logo. The addons.mozilla.org icon, summary and screenshots can now be updated from `docs/amo` with `scripts/amo-listing.mjs` or the manual "AMO listing" workflow; AMO keeps them apart from the extension, so the store still showed screenshots from before the 0.8 UI changes.

**Firefox-based browsers**
- Zen and other Firefox-based browsers that report their own product name now tell the agent that name ("Zen") instead of "Firefox", so two connected browsers no longer both appear as "Firefox". A name you set in the popup is kept. Problem reports name the browser too.
- `setup` and `doctor` recognise Zen: a running Zen counts as Firefox running, Foxwright installed in a Zen profile is found, and setup says Zen uses the Firefox registration.

## 0.8.2 (2026-12-02)

**Look**
- The popup, permission window, setup page and Activity page show the Foxwright logo instead of the old 狐 badge, which appeared as an empty box on computers without Japanese fonts. The pill on the page and the GIF watermark use the same logo and name.
- Plain page background instead of the dotted texture, headings in normal case, and the popup footer says "Extension 0.8.1" so it can't be confused with the helper version.

**Safety**
- When an AI client gives up on a call (for example Codex's 60 s tool timeout) or disconnects, Foxwright no longer carries that call out later: calls still waiting their turn are dropped, and a permission or confirmation window that call was waiting on closes by itself. Before, approving the window after the agent had retried could click or submit twice.
- Read only: arrow keys and other reading keys no longer change a form control that the page moves focus onto part-way through the keys (for example Escape then ArrowDown changed a list). This works the same with real and simulated input.
- Real input: a page could copy Foxwright's frame marker into another frame and get the typing sent there. Foxwright now sends real input only when exactly one frame matches, and only while that frame still shows the site you approved. After you confirm a send, buy or delete, it finds the target again and stops if the page changed.
- Pressing Stop while the "allow clicking and typing here?" window is open no longer counts as declining that site for the rest of the session.
- Dragging a tab out of the Foxwright group while a permission, confirmation or upload window is open now stops the action.
- Screenshots and zoom are not taken if the tab moved to another site while a permission window was open.
- Re-reading JSON and PDF documents checks the site again, stops after 30 s and limits the download size, so a server that never finishes can't hold up Stop and later actions.
- "Ask before sending, buying or deleting" now also asks when `form_input` picks an option such as "Delete" in a custom list, or puts a line break into a comment or chat editor.
- The console message filter refuses patterns that could freeze the extension (such as `a+a+a+$`).

**For agents**
- A PDF or JSON document in a tab Foxwright didn't load itself (dragged into the group, opened by a link, restored after a restart or update) is now recognised: `get_page_text` reads it instead of reporting that the site may be down, and a failed page load after a PDF is no longer mistaken for a PDF.
- `navigate` no longer fails with "did not leave … Leave page?" when a page's beforeunload handler is slow, or a new tab starts loading late on a busy computer.
- Waiting with `wait_for` or `computer {action: "wait"}` lasts as long as the permission window can (it used to give up after 50–60 s and say Firefox didn't answer).
- `tabs_close_mcp` needs `tabId`. Without it, Foxwright used to close the last-used tab, which could be one the user shared.
- PDF errors no longer suggest screenshots (Firefox's PDF viewer can't be captured); they point to `get_page_text` or the user. An upload that timed out says to ask again; a declined one says not to retry. After Stop, every error is the same "paused, don't continue" message.
- `get_page_text` with a query of only short words (EU, UK, AI) finds them.
- Setup and docs/CLIENTS.md: Codex needs `tool_timeout_sec = 180` (its default of 60 s is shorter than the permission window); OpenCode has its own entry.

**Setup and helper**
- An extension update no longer interrupts the agent mid-task: Foxwright waits until the agent has been idle (at most 4 hours) before applying it, so running actions, open permission windows and "allow this session" approvals survive.
- `setup --claude-desktop` no longer rewrites a Claude Desktop settings file it can't read as JSON (a comment or a trailing comma was enough): before, it replaced the file with one holding only Foxwright, dropping your other MCP servers. It now leaves the file alone and says why. Running setup again no longer replaces the `.bak` copy of your original file.
- Approved sites, "Allow all sites", "Ask before sending, buying or deleting" and Stop could be reset when Firefox started with a restored Foxwright tab group: a tab event could save the default settings before the stored ones were loaded.
- The first `tabs_context_mcp` after Firefox starts could answer "The Foxwright tab group is empty" although it had just opened a tab: a group lookup begun at startup could finish afterwards and make Foxwright forget the new group. (This also failed the macOS tests now and then.)
- Windows: the helper now starts for user names with accents or other non-English letters (such as `C:\Users\José`): the launcher no longer writes the profile path into its `.bat` file. Run `npx foxwright-firefox@latest setup` once to get the new launcher.
- `setup` no longer replaces a newer installed helper with an older one (a plain `npx foxwright-firefox setup` can run an old cached copy): it stops, changes nothing and tells you to run `npx foxwright-firefox@latest setup`. `doctor` and the launcher now suggest the `@latest` command too.
- After a Node.js upgrade (nvm and similar), Claude Desktop could keep pointing at the removed Node while `doctor` said "All good". `doctor` now reports it, and any `setup` run repairs the Foxwright entry that setup wrote in Claude Desktop's settings (with a backup of the file).
- The helper no longer exits when it can't write `helper.log` (full disk, or a `~/.foxwright` owned by another user after `sudo`).
- `setup --help`, `uninstall --help` and `doctor --help` print the usage and do nothing else (before, `uninstall --help` uninstalled). An unknown option such as `setup --cursor` stops with a message instead of being ignored.

**Releases**
- Every released file (zips, signed `.xpi`, helper, npm tarball) has a signed build-provenance attestation, so you can check it was built from the tagged source by the release workflow: `gh attestation verify` (docs/RELEASE.md). Once set up (docs/RELEASE.md), npm releases can be published from CI with trusted publishing and npm provenance, and the store build can be submitted to AMO from CI.

## 0.8.1 (2026-11-17)

A fix release, prepared with a five-part review before the 0.8 extension reaches the store: agents, upgrades, security, platforms and first-time setup. No new permissions and no new data collection.

**Security**
- A crafted PDF could hang Foxwright or make it use up memory. The PDF reader now stops after 20 seconds, limits how much it decompresses, and returns the pages it read so far with a note.
- One malformed message on the helper's connection could crash the helper before any key check. Fixed; message sizes are limited and idle unchecked connections are dropped.
- The helper's key file is never read through a link, must be private to you (otherwise it is replaced), and is created in one step, so two programs starting at once agree on one key.
- Text from something that hasn't proved it is the helper is no longer passed on to the AI agent.
- A page with megabytes of spaces, or an enormous outline that keeps changing, could freeze Foxwright (`get_page_text` with `query`, `read_page` with `diff`). Fixed.

**Privacy**
- The activity log no longer keeps full addresses, file paths, typed text, form values or file names that an agent put in its own action summary. Only real key names are logged.
- The activity log now records "Allow for 1 hour", read-only approvals, read-only upgrade questions and send/buy/delete confirmations.
- Text fields named like password fields are treated as passwords, even after a page's "Show password" button.

**Approvals**
- "Ask before sending, buying or deleting" now also asks for Ctrl/Cmd+Enter, Enter in message and comment boxes and in fields outside forms, menu items chosen with the keyboard, clickable non-buttons, icon-only buttons and switches.
- Read-only approvals are stored so an older Foxwright installed over this one doesn't treat them as full access. A 1-hour approval can't outlast an hour after a clock change.
- Page- and agent-chosen text in permission windows can't close the window's quotation marks; long file lists are bounded.

**Tabs and windows**
- New agent tabs open in the Foxwright group's own window. With another window, or a private window, in front, `tabs_create_mcp` used to fail.
- Tabs in Firefox containers that are in the Foxwright group are listed to the agent. Firefox leaves them out of its tab lists, so they were invisible.

**Upgrades and versions**
- With an extension older than 0.8, `read_page {diff}`, `wait_for`, `computer wait` for text or idle, and PDF reading no longer fail silently: the agent is told they need extension 0.8, and diff and wait_for fall back to a plain read.
- Version warnings say the right thing for each case. An older extension: nothing to run, Firefox updates it from the store. An older helper: run `npx foxwright-firefox@latest setup`. An AI client still running old code: restart it. This applies to the agent, the toolbar popup, the setup page and `doctor`.
- When an AI client is still running an MCP server from before 0.8, the popup and `doctor` say "restart your AI client". Before, only the agent was told.
- `setup` restarts the helper a running Firefox uses, so an update takes effect without restarting Firefox.
- `setup` over an old Zenko or Kitsune install moves its Claude Code / Claude Desktop entry to Foxwright instead of only removing it.
- `doctor` recognises a Zenko-only install, an old helper still running, and a Snap or Flatpak Firefox that is the only one installed.

**First-time setup**
- The setup page asks which AI app you use (Claude Desktop, Claude Code, or another such as Cursor, Codex, VS Code, Gemini CLI, Windsurf or Zed) and shows the matching command and restart steps for macOS, Windows and Linux, with help when Node.js is missing or PowerShell blocks `npx`.
- On Linux, the setup page, `setup` and `doctor` say clearly that Snap/Flatpak Firefox usually can't start the helper, how to check, and what to install instead.
- `setup` prints ready-to-paste settings for Codex, Gemini CLI, VS Code, Cursor, Windsurf and Zed; new docs/CLIENTS.md lists where each app keeps them.
- Permission window: Deny sits next to "Allow this session", with "Allow for 1 hour" and "Always allow" below; it explains that a session lasts until you quit Firefox and what Read only allows.
- Better dark-mode contrast and wrapping in the popup, permission window and Activity page; the pause shortcut shows as Option+Shift+K on a Mac.
- Clearer messages from `setup`, `doctor` and `uninstall`.

**For agents**
- Tool descriptions: `browser_batch` shows that `computer` steps need `action`; `wait_for` suggests a longer `timeout` for slow results; lookups need no side-effect clicks; a denied site must not be reached another way.

**Packaging**
- The npm package contains only the helper and its notices. 0.8.0 also shipped an old, unused `dist/kitsune.mjs` (1.6 MB).

**Tests**
- Agent evaluation: Qwen Code support, a Docker-safe runner that keeps Firefox in a container, verifiers that work on the store build, and five everyday tasks (compare-tabs, long-form, slow-results, read-only-research, denied-site). Results for OpenCode, Codex and Qwen Code in docs/evaluations/0.8.1.
- New suites: `e2e-compat` (published 0.6/0.7 extensions and 0.6/0.7/0.8 helpers, five upgrade paths), `compat-offline`, `pdf-fuzz`, `socket-hostile`, `actionlog-privacy`, `e2e-gaps-windows` (other and private windows in front, containers), and `e2e-windows-users` (a second Windows account can't read the key, use the helper or squat its pipe).
- CI: Windows real-input, store-build and second-user jobs, Node 20 and 24, trusted-input suites on macOS.
- Verified on Firefox 152, 153 ESR, 160, 161 beta and Nightly 162; Node 20, 22 and 24; resistFingerprinting, strict tracking protection, German and Japanese Firefox, page zoom and HiDPI.

**Known limits**
- Read-only still allows visiting any address on an approved site, so a link such as `/logout` works.
- "Ask before sending, buying or deleting" is a safety net against agent mistakes, not a guarantee: a page can mislabel its buttons, and the word list is English.
- Snap and Flatpak Firefox, non-US keyboard layouts in real-input mode, and Windows with real input are tested only in CI or not at all; see docs/TESTING.md.

## 0.8.0 (2026-11-15)

**Upgrading.** The MCP server and the helper now check each other with a key and encrypt what they exchange, so both must be on this version. After updating, run `npx foxwright-firefox@latest setup`, restart Firefox, and restart your AI client. A helper and an MCP server from different sides of this release refuse to talk and say which one to update.

**Getting started**
- A setup page opens when you first install Foxwright. It shows the setup command for your system and a live status that switches to "Connected" by itself once the helper is installed, with no Firefox restart. Reopen it from the toolbar popup ("Setup help").
- `foxwright doctor` says what is wrong and what to do: not set up, Firefox not running, extension not installed (with the store link), disabled or not connected, a helper that doesn't answer, the launcher's Node.js gone, Snap or Flatpak Firefox, or Firefox's remote-control session held by something else. It removes entries left by crashed helpers and prints the installed helper's version next to its own.
- The helper launcher survives Node.js upgrades: it prefers a path that outlives `brew upgrade` and version-manager cleanups, then the exact path, then any Node.js on PATH, and writes a clear message to the helper log if none works.
- When the helper isn't connected, the toolbar popup says why and how to fix it. It also shows the helper's version, warns when helper and extension versions differ, and shows whether input is real or simulated.

**Approvals**
- **Read only.** Tick "Read only (no clicking or typing)" in the permission window and the agent can read, take screenshots, scroll, hover and navigate a site, but not click, type, fill in forms, upload, accept dialogs or run scripts. If it tries, Foxwright asks you once whether to allow that. Embedded frames get the same choice. Policy: new `allowedReadOnly` list.
- **Allow for 1 hour**, between "this session" and "always". It survives restarts and the popup shows when it ends.
- **Ask before sending, buying or deleting** (off by default; toolbar popup, policy `confirmActions`). Foxwright confirms form submissions and clicks on things named like Send, Pay or Delete. It judges the real element on the page, never the agent's description. A safety net, not a guarantee: it can't catch every action a site treats as "send".
- The agent never uses private windows: new agent tabs open in a normal window, and private tabs are refused. Creating an agent tab with a private window in front used to fail.
- An embedded frame whose site can't be determined is treated as unapproved.
- Re-downloading a JSON or PDF document no longer follows redirects and is refused for container tabs, which have a different cookie jar.
- A website permission you switched off in Firefox's add-on settings is reported as such, with how to turn it back on.
- A tab dragged into the Foxwright group from another window is usable at once (Firefox leaves it out of its tab list for a while).

**Activity log**
- A new Activity page (toolbar popup) lists what the agent did and how you answered permission questions: time, site, tab, a short description and the result. It keeps the last 500 entries on this computer, filters by site, exports as JSON, can be cleared and can be turned off. It never stores typed text, form values, page content, file names or full addresses.

**Real input (remote debugging)**
- Real input stops when the page leaves the approved site mid-action, for example when Enter submits a form that redirects elsewhere. Before this, the rest of a typed text could land in a field on a site you hadn't approved. The agent is told how much was delivered.
- Real input no longer goes to another Firefox profile's tab after `select_browser`, `switch_browser` or a failover.
- A real click that lands on something else, such as an overlay or an element that moved, is reported as that instead of as a click on the target.
- Stop interrupts real drags and scrolls part-way, as it does typing.

**Helper**
- The connection between the MCP server and the helper requires a shared-key handshake (`~/.foxwright/auth-token`) and is encrypted. On Windows, another local user who grabs the named pipe can no longer read or forge traffic; they can still block it.
- `file_upload` shows you the paths first and reads the files only after you approve. With an extension older than this release it works as before.
- `javascript_tool` is listed only while the Full build is connected.
- Windows: `setup --claude-code` works with an npm-installed Claude Code. If registering with Claude Code fails, setup prints the command to run instead of stopping halfway.
- Linux: `setup --claude-desktop` no longer writes a config for a Claude Desktop that isn't installed. `uninstall` removes the empty files and folders setup created. LibreWolf and Floorp profiles under `~/.config` are detected.

**For agents**
- `computer {action: "wait"}` can wait for something instead of a fixed time: `text`, `text_gone`, `ref_gone` or `until: "idle"`, with a `timeout`. `find` and `read_page` take `wait_for`.
- Clicks and key presses report dialogs, menus and listboxes that opened or closed and where focus went. Menu buttons wait briefly for their menu. `type` right after a click waits for a late dialog's field to take focus.
- `read_page {diff: true}` returns only what changed since the previous read (on a long Wikipedia article, about 200 characters instead of 527,000).
- `get_page_text` reads PDFs open in Firefox's viewer. Encrypted and scanned PDFs get a clear message. Plain-text pages are returned exactly and in full.
- `javascript_tool` (Full build) gives up after `timeout` seconds (default 10). A tab stuck in an endless loop fails fast until it is navigated or closed, instead of hanging every later call.
- `find` says when a match is inside a collapsed section and which control expands it. `form_input` handles `<select multiple>` and rich-text editors. Emoji, right-to-left and CJK text type correctly in the default input mode.

**Tests**
- CI runs the seven gap suites on Firefox latest and 152, the store build in depth in both input modes, the signed store file when its version matches, and Node 20. The non-blocking Windows smoke and macOS e2e jobs passed on the release candidate. Snap and Flatpak probes completed but did not establish a helper connection on the headless runners.
- One test harness instead of two. It stops the test Firefox from updating itself, times out a hung suite with a diagnostic dump, and can read page state without `javascript_tool`, so the main suite runs on the store build.
- `scripts/mac-test.sh` reports failures instead of always succeeding.
- New suites: `e2e-storebuild`, `e2e-onboarding`, `e2e-permission-modes`, `e2e-smoke`, `setup-doctor`, `socket-auth`, `mcp-offline`, `pdf-text`.

**Known limits**
- A page whose login form submits with GET puts the password in a URL, which `read_network_requests` shows.
- Windows smoke and synthetic e2e passed in CI; Windows real-input mode remains unverified. Snap and Flatpak need testing on a real desktop with a portal.
- PDFs: text comes in drawing order; fonts without a Unicode map can't be read.

## 0.7.1 (2026-11-13)

**Fix: the helper works with the 0.6 extension again.** Until Firefox updates the add-on to 0.7, the store's extension is still the Zenko 0.6 one, which asks Firefox for a helper named "zenko". The 0.7.0 helper only answered to "foxwright", so a new install didn't connect, and running `npx foxwright-firefox setup` on a working Zenko install disconnected it. `setup` now registers the helper under both names. `uninstall` removes both.
- `gif_creator` works with a 0.6 extension again (0.7.0 asked it for a check it doesn't have).

## 0.7.0 (2026-11-13)

**Zenko is now Foxwright.** "Zenko" turned out to be shared with a crypto token, a storage project and several other "Zen" browser tools, so the project couldn't be found by its name. What changes for you:

- The helper is now `npx foxwright-firefox setup`. Running it removes the old Zenko (and Kitsune) helper, its `~/.zenko` folder and its Claude Code / Claude Desktop entries, and installs the new one in `~/.foxwright`. Do this once after the extension updates; until then the toolbar fox shows `!`.
- The tab group is titled "Foxwright". An existing orange "Zenko" group is adopted and renamed.
- Environment variables are now `FOXWRIGHT_*` (were `ZENKO_*`), and the MCP server entry is named `foxwright`.
- The add-on's ID is unchanged, so the extension updates in place and keeps your approved sites.

This release also contains the fixes below, which were prepared as 0.6.1 and not published separately.

## 0.6.1 (2026-11-13, released as part of 0.7.0)

Fixes from a round of testing after the store listing went live. Most are in the Stop button and the per-site approval, the two things Zenko promises.

**Stop and pause**
- Stop now interrupts real (WebDriver BiDi) typing and key repeats within a few keystrokes. Before, a long text kept arriving after Stop and the agent was told it had succeeded.
- A command that was waiting behind another one on the same tab no longer runs after Stop.
- Paused stays paused across a Firefox restart or an extension update, until you resume it.
- The in-page Stop pill no longer catches clicks after it has faded out. A click on the page there used to do nothing and pause Zenko. When the agent's own real click is aimed under the visible pill, the pill moves to the top edge first.

**Site approval**
- Screenshots, zooms and GIF frames grey out embedded frames from sites you haven't approved, as `read_page` already left them out. The result names those sites.
- `read_network_requests` no longer returns requests recorded on another site: the log is cleared whenever the tab's top-level site changes, including back/forward. Requests from unapproved embedded frames are left out.
- `navigate` back/forward asks before staying on a site you haven't approved. An extension can't see where history leads, so Zenko goes, steps straight back out if the site isn't approved, asks, and goes again only if you allow. The page does load for a moment first.
- A tab dragged out of the Zenko group loses access at once (it stayed readable for about half a second).
- `tabs_context_mcp` shows only the site for a tab on an unapproved site, not its full address and title.
- `gif_creator` refuses tabs outside the group.
- A click that lands on an unapproved site no longer opens a permission window by itself; the window appears when the agent next acts there.
- The permission window strips text-direction and zero-width characters from the page title it shows.
- The `upload_image` window says which site the screenshot was taken on.

**Secrets**
- A password field stays masked after the page's "Show password" button turns it into a text field.
- More files are refused for upload without asking: `.pgpass`, `.vault-token`, `.my.cnf`, `.s3cfg`, `.boto`, rclone, Terraform and Cargo credentials, keyrings, 1Password CLI and Thunderbird folders, renamed SSH keys (`id_rsa_old`), hard links to files in those folders, and anything under `/proc` or `/sys`.

**Reliability**
- `navigate` waits as long as the permission window stays open. It used to give up after 60 seconds while the window stayed up for 120, so a late Allow navigated after the agent had been told it failed.
- `navigate` says so when the page didn't leave, which usually means a "Leave page?" dialog that only you can answer.
- In real-input mode, `type` says when no text field had focus instead of reporting that it typed into a button.
- `read_console_messages` refuses patterns that could take minutes to evaluate, such as `(a+)+`, which froze the extension.
- Reinstalling without restarting Firefox works: the helper exits when `uninstall` removes its socket, and the extension starts a fresh one after `setup`.
- The helper no longer uses a full CPU core when its socket path is longer than the system allows; it gives up and logs why.
- The MCP server releases Firefox's remote-control session when its terminal is closed (SIGHUP). If a force-quit server left the session held, the status line now says a Firefox restart frees it.

**Docs**
- The README, the npm README and `setup` link the store listing. The npm README said Firefox 140+; the minimum is 152.

**Tests**
- Seven new suites, `test/e2e-gaps-*.mjs`: hostile pages against the permission window, the Stop pill and the Alt+Shift+K shortcut pressed for real, the tab-group boundary, uploads and secrets, argument fuzzing, approvals across restarts. They need `a.test`, `sub.a.test`, `b.test`, `c.test` and `xn--pple-43d.test` pointing to 127.0.0.1, and `xdotool` under Xvfb; see `test/README.md`.

**Known limits**
- A page whose login form submits with GET puts the password in a URL, which `read_network_requests` shows.
- An endless loop in `javascript_tool` (Full build) blocks that tab until it is closed.

## 0.6.0 (2026-11-10)

**Kitsune is now Zenko** (善狐, "good fox"). Another, unrelated Firefox MCP project is also called Kitsune (github.com/junyeong-nero/kitsune), and it even uses the same `~/.kitsune` folder and Claude Code name.
- npm package `zenko-firefox` (was `kitsune-firefox`), command `npx zenko-firefox setup`. The MCP server registers as `zenko`, so tools are `mcp__zenko__*`.
- Files in `~/.zenko`, Firefox native-messaging name `zenko`, settings `ZENKO_*` (were `~/.kitsune`, `kitsune`, `KITSUNE_*`). The tab group is titled Zenko.
- `setup` (and `uninstall`) remove an old Kitsune install, but only what is provably this project's: the `kitsune.json` registration if it names this extension, the Claude entries if they run this helper, and this helper's files in `~/.kitsune` (the folder too only if nothing else is in it). `uninstall` used to delete all of `~/.kitsune`, which would also have removed the other project's files. New `test/rename-cleanup.mjs`.
- The extension's id is unchanged, so its settings and site approvals carry over, and an open Kitsune tab group is reused.

## 0.5.0 (2026-11-08)

Features from Claude in Chrome's public tool definitions (interface only; no code was copied).

**New**
- **Action summaries.** `computer` and `form_input` take `action_summary`, a few words on what the action does. The in-page pill shows it ("Kitsune: Sends the reply to pat@example.com") and the toolbar popup lists the agent's recent actions, quoting its own words and describing the rest ("Opened example.com", "Typed 12 characters"). Summaries are cleaned to one line without control or text-direction characters.
- **Several Firefox profiles at once.** `list_connected_browsers`, `select_browser` and `switch_browser` (a "Use this Firefox?" window appears in every connected browser; the one where you click Connect is used). Name each browser in its toolbar popup. The first browser to connect is the default, and the next one takes over when it closes; the agent is told when that happens. Before, a second profile got "Only one can be connected at a time".
- **`upload_image`.** Screenshot results carry an ID; `upload_image` attaches that screenshot to a file input or drop zone, after you confirm it like any upload.
- **GIF export options.** `gif_creator` export draws each action's label, drag arrows, a progress bar and a small watermark as well as click circles (now also for clicks by ref), with `options` to turn each off and `quality` 1–30. `coordinate` drops the finished GIF onto the page. The overlays are drawn by the extension with real fonts; an older extension falls back to click circles.
- The agent is told to close the tabs it opened when it's done.

**Tests**
- `test/e2e-multi.mjs` (two Firefoxes), new safety tests for `upload_image` and the popup's action list, and a GIF options test.

## 0.4.2 (2026-11-08)

**Fixes**
- Cmd/Alt/Ctrl + arrow keys, and Ctrl+Home/End, did nothing in the default (synthetic) input mode: the caret stayed where it was. They now work as on a real keyboard, in text fields, text areas and rich-text editors: Cmd+Left/Right to the start/end of the line, Alt or Ctrl+Left/Right by a word, Cmd+Up/Down and Ctrl+Home/End to the start/end of the text, and with Shift they extend the selection. Agents use these to select a word before formatting it (found in DeepSeek's transcripts from the cross-model evaluation). New e2e test with 20 cases; real-input mode was already fine.

## 0.4.1 (2026-11-08)

**Fixes**
- Real input (WebDriver BiDi) could stay off for a whole session. When the AI client's first call came while Kitsune was still connecting at startup, two connections raced for Firefox's single session; one was refused and the other was stranded. Connection attempts are now shared. New `test/bidi-connect.mjs` checks this against a fake Firefox, and CI runs it.

**Dependencies**
- The npm package bundles MCP SDK 1.32.2 (was 1.30.1), zod 4.6.7 (was 4.6.5; fixes a memory-exhaustion advisory when validating oversized input) and fast-uri 3.1.9. The SDK's advisories cover tasks, OAuth, bearer auth and HTTP transports, which Kitsune doesn't use (it runs the server over stdio only). `npm audit` for the package reports 0 vulnerabilities.
- Test and build tools: web-ext 10.8.0 (fixes shell-quote) and updated lockfile entries (undici, node-forge, hono). The extension itself is unchanged apart from its version number.

## 0.4.0 (2026-11-08)

Work from the 0.3.0 review; `docs/ROADMAP.md` tracks every item.

**Security and privacy**
- Password values are never shown to the agent: the outline says `(password, N characters)`, and click/type results leave them out.
- Kitsune's scripts go only into the frames a tool actually reaches (after that frame's site is approved), not into every ad, payment or login iframe on the page.
- Stop/Pause now interrupts work in progress: open permission windows are denied, typing and drags stop at the next step, and the running command reports that the user stopped it. The popup's Pause does the same as the shortcut and the in-page Stop.
- Trusted mode only sends input to a WebDriver BiDi endpoint that identifies as Firefox.
- A page can no longer make its own elements look like Kitsune's UI to be skipped.
- The permission window's buttons only work after it has been on screen for a moment, and are disabled in its HTML until then (clickjacking guard). *Allow this session* is now the default button, and the page title is labelled as coming from the website.
- Console capture and dialog handling moved out of the page's reach (Firefox's isolated content-script world): pages can no longer switch them off or forge the dialog reports Kitsune gives the agent.
- Dialogs are only auto-answered while the agent is working in the tab. When you use the tab yourself, the page's dialogs appear normally.
- `javascript_tool` (full build) refuses to run if the tab navigated to another site since it was approved.
- `file_upload` also refuses browser profiles (saved logins, cookies), shell history, Claude's settings and system password files, matches paths case-insensitively, and checks size and file type before reading.
- A tab group is only re-adopted after a restart if it has Kitsune's title and orange color.

**Fixes**
- Typing in a tab that isn't in front ran at about one character per second (Firefox throttles timers in background tabs). It now runs at full speed.
- Commands for the same tab run one at a time, so parallel tool calls or two agents can't interleave their typing. A second AI client gets its own tab instead of sharing the first one's, and a tab closed mid-command gives a clear message.
- The toolbar popup also works when opened in a tab.
- Editors inside `about:blank` and `srcdoc` iframes (TinyMCE, CKEditor 4, many webmail composers) can be read, clicked and typed into.
- Web components with closed shadow roots appear in the outline and can be clicked.
- The MCP server exits when the AI client closes it, releasing Firefox's single WebDriver BiDi session.
- Trusted mode survives an extension reload or Firefox restart, and a second MCP client no longer switches it off for the first.
- A command that times out says the action may still have happened.
- `npx kitsune-firefox` warns once if the MCP server, helper and extension versions don't match.
- Windows: the helper and MCP server can no longer pick different pipe names on first run.
- Links that open in a new tab get the same checks as `navigate` (http(s) only, approved sites).
- `doctor` says when the debugging port is already in use by a running Kitsune MCP server, instead of reporting real input as off.

- `read_page` waits (up to 3 s) for frames that are still loading their page, instead of showing them empty. Pages built from nested frames came back blank when read right after `navigate`.
- When real input is expected but can't start, `tabs_context_mcp` says why, and names the port actually in use.

**Packaging**
- Firefox 152 or newer is required (was 140). Firefox 140–151 give Manifest V3 extensions no way to screenshot a tab, so `screenshot`, `zoom` and `gif_creator` failed there. The current ESR, 153, works.
- `kitsune-firefox uninstall` also removes the Claude Code and Claude Desktop entries and `~/.kitsune`. `setup` also registers with Flatpak Firefox, LibreWolf, Waterfox and Floorp when they're installed. New `kitsune-firefox --version`.
- `scripts/version.mjs` checks and bumps the version in all three places.

**Docs and project**
- README: install from source until the store listing and npm package are live, per-OS commands, a fairer comparison table (now including Playwright MCP), and plainer wording about the agent evaluation.
- New SECURITY.md (private reporting), CONTRIBUTING.md, issue and pull-request templates, AMO listing text and screenshots (`docs/amo/`, made by `npm run screenshots`), and a release workflow that builds the zips, creates the GitHub release and, once secrets are set, signs the full build and publishes to npm.
- PRIVACY.md covers GIF recordings, file uploads, in-tab buffers and the real-input connection.
- `docs/ROADMAP.md` tracks the review items.

**Tests**
- The safety suite and the agent evaluation's scripted user work on Firefox 159, which replaced the `-remote-allow-system-access` flag with the `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS` environment variable.
- CI uses the Node 24 versions of GitHub's actions (v7); `scripts/version.mjs check` also compares the versions in both lockfiles.
- New `test/e2e-safety.mjs` presses the real buttons in the permission window and the toolbar popup (Deny, Allow this session, Always allow and revoke, Pause and Resume, including Pause while typing and while a permission window is open, and upload approval).
- On Linux, tests no longer touch your own Kitsune install: they set up the helper in a temporary home folder and use a free debugging port and a temporary GIF folder.
- The agent evaluation checks results more strictly (e.g. that exactly the right to-do is completed, that only "Kitsune" is bold, that the agent really used the site's search), adds a local multi-step sign-up task with validation errors, and can run with permission prompts on (`--ask`, answered by a scripted user) and repeat tasks (`--repeat N`, pass@1 and pass@N).
- CI tests the oldest supported Firefox (152) as well as the latest, runs the safety and idle suites, and installs the packed npm package on Linux, Windows and macOS.
- The npm package has no runtime dependencies (everything is bundled), so `npx` downloads one package instead of ~96.
- Built add-ons and the npm bundle include LICENSE, NOTICE and THIRD-PARTY-NOTICES.txt (Playwright's Apache-2.0 notice and the MIT/ISC notices of bundled packages).
- The AMO source zip now includes `host/` and a BUILDING.txt; rebuilding from it gives a byte-identical add-on.

**Speed and tokens**
- Actions wait on Firefox's navigation events instead of fixed sleeps, and only as long as the action could start a page load. On the local fixtures (`test/bench-actions.mjs`, medians): clicking a button 323 → 120 ms, typing 10 characters 347 → 46 ms, a key press 318 → 25 ms, clicking a link that loads a page 258 → 114 ms.
- `navigate` and clicks that load a page return once the new page's HTML is parsed, plus at most 1 s for the full load, instead of waiting for every image and tracker.
- `read_page` returns 20k characters by default (was 50k); the "on screen now" list after a navigation is capped at 1.5k, and inside `browser_batch` only the last step gets one.
- `read_page` and `find` reach into iframes in parallel.
- The tool list the AI receives with every request is ~10% smaller: alternative argument names are still accepted but no longer advertised.
- `browser_batch` steps get the same forgiving argument parsing as direct calls.
- Key presses and typing no longer read the text of the whole page to describe the focused element.
- `tabs_context_mcp` mentions the input mode only when it's new to the session.

## 0.3.0 (2026-09-23)

- New `gif_creator` tool records an agent session as an animated GIF, with clicks marked. `export` saves it to Downloads, or to `KITSUNE_GIF_DIR`. Only a file name is accepted, never a path, so an agent can't overwrite other files.
- GitHub Actions CI runs the build, lint and the end-to-end suites (both input modes) against the latest Firefox.
- `docs/MANUAL-CHECKS.md` lists the checks automation can't do: Windows, logged-in sites and safety.
- The repository moved to github.com/william-ricchiuti/Kitsune.

## 0.2.0 (2026-09-23)

Tuned with a real agent: Claude Code completed 16/16 everyday browser tasks with Kitsune in both input modes (docs/agent-eval-*.md). The first run scored 14/16 at $2.57; the same suite now costs about $1.57.

- New `browser_batch` tool: several steps in one call.
- `get_page_text` returns pages of 20k characters, and `query` returns only the relevant passages.
- `form_input` works on custom comboboxes (MUI, react-select, Radix, Headless UI): it opens them, types, and clicks the matching option.
- Double-click selects a word, and triple-click a paragraph.
- After `navigate`, and after clicks that load a new page, the result lists what's clickable on screen, so the agent doesn't need an extra `read_page`.
- More forgiving arguments:
  - `tabId` is optional and defaults to the last tab.
  - `find` also accepts `text` and `description` in place of `query`.
  - `key` is accepted as an alias for `text`.
  - Numbers sent as strings and arrays sent as JSON strings are accepted.
  - Out-of-range numbers are clamped rather than rejected.
- Clearer JavaScript error messages. The waiting-for-navigation check is skipped after clicks that can't start a page load.
- New tools for testing and releasing: `test/agent-eval.mjs` (a real-agent evaluation), `scripts/mac-test.sh agent`, and a demo GIF.

## 0.1.0 (2026-09-23)

First release.

- Firefox MV3 extension + native helper + MCP server.
- Tools compatible with Claude in Chrome: `tabs_context_mcp`, `tabs_create_mcp`, `tabs_close_mcp`, `navigate`, `read_page`, `find`, `computer`, `form_input`, `get_page_text`, `read_console_messages`, `read_network_requests`, `resize_window`, `file_upload`, plus `javascript_tool` in the full build.
- Accessibility outline via vendored Playwright aria-snapshot; same-origin and cross-origin iframes stitched in.
- Synthetic input tuned for React/Vue/rich-text editors; automatic trusted input through WebDriver BiDi when Firefox runs with `--remote-debugging-port`.
- Safety: agent tab group, per-site approval in an extension-owned window, per-frame approval, upload confirmation + credential-file denylist, Alt+Shift+K pause, owner-only local socket.

### Hardening from real-site testing (same day)

- JavaScript dialogs no longer freeze agent tabs; new `handle_dialog` tool.
- Typing yields between keystrokes (fixes Lexical and other async editors).
- Pointer-capture emulation for canvas apps (Excalidraw etc.).
- `read_page`: open popups listed first, custom combobox values shown, `visible_only` option.
- Drags and `find` coordinates work inside iframes; slider clicks jump to position.
- Clear messages for Firefox error pages and the JSON/PDF viewers; GET JSON is re-fetched.
- Better `find` ranking; navigation detection after clicks/Enter.
- New suites: real sites (51 tasks), resilience/load. See docs/TESTING.md.
