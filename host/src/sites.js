// Which site an address counts for, by the extension's rules for site approvals (src/background/tabs.js
// originOf). Used by the MCP server to keep real input on the site the extension approved.

export const INHERITS = 'inherits:';

/**
 * The site input to this address counts for, by the extension's rules (tabs.js originOf): an
 * http(s) origin, a local folder for file:, the page's site for blob:; INHERITS for about:blank and
 * about:srcdoc frames (their parent's site); '' for anything else (data:, unknown).
 */
export function siteOfUrl(u) {
  if (!u)
    return '';
  if (/^about:(blank|srcdoc)([?#]|$)/i.test(u))
    return INHERITS;
  try {
    const x = new URL(u);
    if (x.protocol === 'http:' || x.protocol === 'https:')
      return x.origin;
    if (x.protocol === 'file:')
      return 'file://' + x.pathname.replace(/[^/]*$/, '');
    if (x.protocol === 'blob:')
      return siteOfUrl(x.pathname);
  } catch { /* not a URL */ }
  return '';
}
