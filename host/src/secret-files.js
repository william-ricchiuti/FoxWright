import fs from 'node:fs/promises';

// Never upload obvious secrets, even if asked (a prompt-injected agent might try): the files that
// file_upload refuses without asking. Paths are compared in lower case, `\` and `/` alike.
export const SECRET_DIRS = [
  '.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker', '.foxwright', '.password-store', '1password', 'keychains',
  '.config/gcloud', 'appdata/roaming/gcloud', '.config/gh', 'appdata/roaming/github cli', '.config/op', '.config/rclone', '.local/share/keyrings', '.terraform.d', '.ssh2',
  '.thunderbird', 'application support/thunderbird', 'microsoft/credentials', 'microsoft/protect',
  // Claude Code / Claude Desktop settings and credentials
  '.claude', '.config/claude', 'application support/claude', 'appdata/roaming/claude',
  // browser profiles: saved logins, cookies, session tokens
  '.mozilla/firefox', '.config/mozilla/firefox', 'application support/firefox', 'appdata/roaming/mozilla', 'snap/firefox', '.var/app/org.mozilla.firefox',
  '.librewolf', 'application support/librewolf', '.waterfox', '.config/librewolf', '.floorp', '.config/floorp', 'application support/floorp',
  '.zen', '.config/zen', 'application support/zen', 'appdata/roaming/zen', 'appdata/roaming/floorp', 'appdata/roaming/librewolf',
  // other AI tools' sign-ins and tokens
  '.codex', '.gemini', '.config/opencode', '.local/share/opencode', 'application support/opencode',
  // cryptocurrency wallets
  '.bitcoin', '.electrum', '.ethereum', 'application support/bitcoin', 'appdata/roaming/bitcoin',
  'google/chrome', 'google/chrome beta', 'google/chrome dev', 'google/chrome canary', 'google/chrome sxs', 'application support/chromium',
  '.config/google-chrome', '.config/google-chrome-beta', '.config/google-chrome-unstable', '.config/chromium', 'bravesoftware',
  'microsoft/edge', 'microsoft/edge beta', 'microsoft/edge dev', 'application support/microsoft edge', 'application support/microsoft edge beta', 'application support/microsoft edge dev', 'application support/microsoft edge canary', 'microsoft/edge sxs', '.config/microsoft-edge', '.config/microsoft-edge-beta', '.config/microsoft-edge-dev',
  'application support/vivaldi', '.config/vivaldi', 'appdata/local/vivaldi', 'application support/arc', 'com.operasoftware.opera', 'com.operasoftware.operagx', '.config/opera', 'opera software',
  'system32/config', // Windows password hives
];
const SECRET_FILES = new RegExp('(^|[\\\\/])(' + [
  'id_(rsa|dsa|ecdsa|ed25519)(?![^\\\\/]*\\.pub$)[^\\\\/]*', '\\.pgpass', '\\.vault-token', '\\.my\\.cnf', '\\.s3cfg', '\\.boto', 'rclone\\.conf', 'credentials\\.(toml|tfrc\\.json)',
  '\\.env(?!\\.(example|sample|template|dist)$)(\\..*)?', '[^\\\\/]+\\.env', '\\.envrc', '\\.netrc', '\\.npmrc', '\\.pypirc', '\\.git-credentials',
  'client_secret[^\\\\/]*\\.json', '[^\\\\/]*service[-_ ]?account[^\\\\/]*\\.json', '[^\\\\/]+\\.p8', '[^\\\\/]*kubeconfig(\\.ya?ml)?', '[^\\\\/]*firebase-adminsdk[^\\\\/]*\\.json', '\\.dockercfg', '\\.htpasswd', // Google, Apple, Kubernetes, Docker, web server
  'credentials(\\.json|\\.db)?', 'application_default_credentials\\.json', 'access_tokens\\.db', '.*\\.(pem|key|p12|pfx|ppk|jks|keystore|kdbx|keychain-db|ovpn)',
  '\\.claude\\.json(\\..*)?', '\\.?mcp(_config)?\\.json', // AI apps' settings: MCP servers are listed with their API keys
  'logins\\.json', 'key[34]\\.db', 'cookies\\.sqlite', 'cookies', 'login data( for account)?', // browser secret stores, wherever they are
  '\\.(bash|zsh|sh|python|node_repl|psql|mysql)_history', '\\.histfile', 'fish_history',
  'shadow', 'gshadow', 'master\\.passwd', // Unix password databases
  '.*\\.tfstate(\\.backup)?', 'wallet\\.dat', 'auth-token', 'auth\\.json', 'oauth_creds\\.json', // Terraform state, wallets, Foxwright's own key and other tools' tokens wherever they are
].join('|') + ')$', 'i');

// Case-insensitive filesystems (macOS, Windows) make ".SSH" the same folder as ".ssh".
export function isSecretPath(abs) {
  const parts = abs.toLowerCase().split(/[\\/]/);
  const hit = SECRET_DIRS.some(d => {
    const segs = d.split('/');
    return parts.some((_, i) => segs.every((sg, j) => parts[i + j] === sg));
  });
  // /proc and /sys expose live secrets (e.g. /proc/self/environ holds this process's API keys).
  return hit || SECRET_FILES.test(abs) || /^\/(proc|sys)\//.test(abs);
}

/** The first `n` bytes of a file, as Latin-1 text ('' if it can't be read). Only for regular files. */
async function startOf(abs, n) {
  const file = await fs.open(abs).catch(() => null);
  if (!file)
    return '';
  try {
    const { bytesRead, buffer } = await file.read(Buffer.alloc(n), 0, n, 0);
    return buffer.toString('latin1', 0, bytesRead);
  } finally {
    await file.close();
  }
}

/** Apple Keynote saves presentations as .key too: those are ZIP files, which no key file is. */
export async function isKeynote(abs) {
  return /\.key$/i.test(abs) && !isSecretPath(abs.replace(/key$/i, 'keynote')) && await startOf(abs, 4) === 'PK\x03\x04';
}

/** A Google service-account key is a .json file under any name (project-123-a1b2c3.json). */
export async function holdsPrivateKey(abs) {
  return /\.json$/i.test(abs) && /"private_key"\s*:\s*"-----BEGIN/.test(await startOf(abs, 8192));
}
