# Connecting your AI app to Foxwright

Foxwright's helper is also an MCP server. Your AI app starts it with two things:

- **NODE**: the full path of Node.js, for example `/opt/homebrew/bin/node` (Mac with Homebrew), `/usr/local/bin/node` (Mac installer) or `C:\Program Files\nodejs\node.exe` (Windows).
- **APP**: the helper that setup installed: `~/.foxwright/app/foxwright.mjs` written out in full, for example `/Users/you/.foxwright/app/foxwright.mjs` or `C:\Users\you\.foxwright\app\foxwright.mjs`.

**Easiest:** run `npx foxwright-firefox setup`. At the end it prints every line below with your own NODE and APP filled in, ready to copy. Use full paths, not `~` or `node` alone: apps started from the Dock or Start menu often don't see the same PATH as your terminal.

After changing the settings, restart the app, then ask it: *"Use Foxwright to open https://example.com and tell me the main heading."* Firefox asks you to approve example.com first.

## Claude Code

```sh
npx foxwright-firefox setup --claude-code
```

or by hand:

```sh
claude mcp add --scope user foxwright -- NODE APP mcp
```

Start a new Claude Code session. `/mcp` should list `foxwright`.

## Claude Desktop

```sh
npx foxwright-firefox setup --claude-desktop
```

Then quit Claude Desktop completely (on a Mac: Claude menu › Quit Claude; on Windows: right-click its icon next to the clock › Quit) and open it again. Closing the window isn't enough.

By hand: in Claude Desktop open **Settings › Developer › Edit Config**. That opens `claude_desktop_config.json`:

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- Linux: `~/.config/Claude/claude_desktop_config.json`

Add Foxwright inside `"mcpServers"` (keep any servers already there):

```json
{
  "mcpServers": {
    "foxwright": { "command": "NODE", "args": ["APP", "mcp"] }
  }
}
```

On Windows, write each backslash twice inside JSON: `"C:\\Program Files\\nodejs\\node.exe"`. Setup's printout already does this.

**Windows, Foxwright doesn't show up after the restart:** Claude Desktop may be installed as a Windows package. It then can have its own copy of the settings file and read that one instead, even though **Edit Config** may open the usual file:

`%LOCALAPPDATA%\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Roaming\Claude\claude_desktop_config.json`

If that file exists, `setup --claude-desktop` adds Foxwright there too, `doctor` says if it is missing there, and `uninstall` removes it. By hand, add the entry to that file as well. Don't create the file if it isn't there: Claude Desktop then reads the usual one. This follows [user reports](https://github.com/anthropics/claude-code/issues/26073) and [Microsoft's description of packaged apps](https://learn.microsoft.com/en-us/windows/msix/desktop/desktop-to-uwp-behind-the-scenes); it hasn't been tried on a real Windows computer yet.

## Cursor

Add the same `"mcpServers"` entry as Claude Desktop to `~/.cursor/mcp.json` (all projects) or `.cursor/mcp.json` in one project:

```json
{
  "mcpServers": {
    "foxwright": { "command": "NODE", "args": ["APP", "mcp"] }
  }
}
```

## Codex (OpenAI)

```sh
codex mcp add foxwright -- NODE APP mcp
```

or add to `~/.codex/config.toml`:

```toml
[mcp_servers.foxwright]
command = "NODE"
args = ["APP", "mcp"]
tool_timeout_sec = 180
```

**Set `tool_timeout_sec`.** Older versions of Codex give up on a tool call after 60 seconds by default (newer ones after 5 minutes), but Foxwright waits up to 2 minutes for you to answer its permission window. Without the longer timeout, an approval you give after a minute can arrive after Codex has already reported a failure. `codex mcp add` doesn't set it: add the line under `[mcp_servers.foxwright]` in `~/.codex/config.toml` afterwards.

In TOML on Windows, use single quotes so backslashes stay as they are: `command = 'C:\Program Files\nodejs\node.exe'`.

## Gemini CLI

```sh
gemini mcp add --scope user foxwright NODE APP mcp
```

Without `--scope user` it's added to the current project only. The entry lands under `"mcpServers"` in `~/.gemini/settings.json`, in the same format as Claude Desktop's.

## VS Code (GitHub Copilot agent mode)

macOS and Linux:

```sh
code --add-mcp '{"name":"foxwright","type":"stdio","command":"NODE","args":["APP","mcp"]}'
```

Or add it to a workspace's `.vscode/mcp.json`. Note that VS Code uses `"servers"`, not `"mcpServers"`:

```json
{
  "servers": {
    "foxwright": { "type": "stdio", "command": "NODE", "args": ["APP", "mcp"] }
  }
}
```

## Windsurf (Devin Desktop)

In Cascade's MCP menu choose **Open MCP config file**, add the `"mcpServers"` entry shown for Claude Desktop to the file it opens, then reload Windsurf's MCP servers. That file is normally:

- macOS and Linux: `~/.config/devin/mcp_config.json` (or `$XDG_CONFIG_HOME/devin/mcp_config.json`)
- Windows: `%APPDATA%\devin\mcp_config.json`

Earlier versions of Windsurf used `~/.codeium/windsurf/mcp_config.json`. In current ones that file is only for the editor's own MCP discovery, not for Cascade.

## Zed

In Zed's `settings.json`, Foxwright goes under `"context_servers"`:

```json
{
  "context_servers": {
    "foxwright": { "command": "NODE", "args": ["APP", "mcp"], "env": {} }
  }
}
```

## OpenCode

Add to `~/.config/opencode/opencode.json` (or an `opencode.json` in a project):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "foxwright": { "type": "local", "command": ["NODE", "APP", "mcp"], "enabled": true }
  }
}
```

OpenCode takes the command and its arguments as one list. This is the format the OpenCode evaluations used (OpenCode 1.19).

## Any other MCP app

Foxwright is a local **stdio** MCP server: command `NODE`, arguments `APP mcp`, no environment variables needed. Most apps take the `"mcpServers"` entry shown for Claude Desktop.

## Checking and removing

- `npx foxwright-firefox doctor` checks the helper, Firefox and the extension, and says what to fix.
- `npx foxwright-firefox uninstall` removes the helper and the Claude Code and Claude Desktop entries. Remove the `foxwright` entry from the other apps above by hand: `codex mcp remove foxwright`, `gemini mcp remove --scope user foxwright`, or delete it from the app's settings file.

## Where these formats come from

Checked against each app's own documentation on 2026-11-16: [Claude Desktop](https://modelcontextprotocol.io/docs/develop/connect-local-servers), [Cursor](https://cursor.com/docs/context/mcp), [Codex](https://learn.chatgpt.com/docs/extend/mcp?surface=cli), [Gemini CLI](https://geminicli.com/docs/tools/mcp-server/), [VS Code](https://code.visualstudio.com/docs/agents/reference/mcp-configuration), [Zed](https://zed.dev/docs/ai/mcp). Windsurf's paths and format come from [Devin's Windsurf plugin page](https://docs.devin.ai/windsurf/plugins/cascade/mcp), checked again on 2026-12-25, and weren't tried in the app. None of these apps were run against Foxwright for this page except Claude Code, Codex and OpenCode (see the [evaluation reports](evaluations/0.8.0/README.md)).
