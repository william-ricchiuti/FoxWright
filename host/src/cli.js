// foxwright CLI entry point (bundled to dist/foxwright.mjs).
import { runHost } from './host.js';

const [cmd, ...rest] = process.argv.slice(2);

// Firefox launches the helper with: <manifest path> <extension id>. Our launcher adds "host".
const launchedByFirefox = cmd && (cmd.endsWith('.json') || cmd.includes('@'));

// Options each command takes. Anything else stops the command before it changes anything:
// `uninstall --help` must not uninstall, and a mistyped `--claude_desktop` must not pass for done.
const OPTIONS = { setup: ['--claude-code', '--claude-desktop', '--all'], doctor: ['--share'], uninstall: [] };

async function main() {
  const wantsHelp = rest.includes('--help') || rest.includes('-h');
  if (cmd in OPTIONS && !wantsHelp) {
    const unknown = rest.filter(a => !OPTIONS[cmd].includes(a));
    if (unknown.length) {
      console.error(`foxwright ${cmd}: unknown option ${unknown.join(' ')}. ${OPTIONS[cmd].length ? `It takes: ${OPTIONS[cmd].join(' ')}.` : 'It takes no options.'} Nothing was changed.`);
      if (cmd === 'setup')
        console.error('For other AI apps (Cursor, Codex, VS Code, Gemini CLI, Windsurf, Zed), run setup without an option: it prints the settings to paste.');
      process.exit(2);
    }
  }
  if (cmd === '--version' || cmd === '-v' || cmd === 'version') {
    console.log(typeof __FOXWRIGHT_VERSION__ !== 'undefined' ? __FOXWRIGHT_VERSION__ : '0.0.0');
    return;
  }
  if (cmd === 'host' || launchedByFirefox) {
    runHost();
    return;
  }
  if (cmd === 'mcp') {
    const { runMcp } = await import('./mcp.js');
    await runMcp();
    return;
  }
  if (cmd === 'setup' && !wantsHelp) {
    const { setup } = await import('./setup.js');
    await setup(rest);
    return;
  }
  if (cmd === 'doctor' && !wantsHelp) {
    const { doctor } = await import('./setup.js');
    await doctor({ share: rest.includes('--share') });
    return;
  }
  if (cmd === 'uninstall' && !wantsHelp) {
    const { uninstall } = await import('./setup.js');
    await uninstall();
    return;
  }
  console.log(`foxwright: let AI agents drive your real Firefox.

Usage:
  foxwright setup [--claude-code] [--claude-desktop] [--all]
                      Install the helper Firefox talks to, and optionally register
                      the MCP server with Claude Code / Claude Desktop.
  foxwright doctor      Check the installation and the live connection to Firefox, and
                      say what to do about each problem. Prints the installed
                      helper's version as well as this command's.
  foxwright doctor --share
                      Print setup status suitable for a public issue.
  foxwright mcp         Run the MCP server on stdio (what your AI client launches).
  foxwright uninstall   Remove the helper.
  foxwright --version   Print this command's version (\`doctor\` also shows the installed helper's).
`);
  process.exit(cmd && cmd !== 'help' && cmd !== '--help' && cmd !== '-h' && !(cmd in OPTIONS && wantsHelp) ? 1 : 0);
}

main().catch((e) => {
  // A file or folder the person may not use is theirs to sort out: name it, without a stack trace.
  if (cmd in OPTIONS && ['EACCES', 'EPERM', 'EROFS'].includes(e?.code))
    console.error(`foxwright ${cmd} stopped: no permission for ${e.dest || e.path || 'a file it needs'} (${e.code}). Check who owns it and that you can write to it, then run this command again.`);
  else
    console.error(e?.stack || e);
  process.exit(1);
});
