// get_page_text: readable text of the page, preferring the main article.
import { isSecretInput, secretValueText } from './secrets';

/**
 * A page that is essentially one big <pre> (plain-text files, logs, source code shown by Firefox):
 * its text is returned exactly, whitespace and blank lines included.
 */
function mainPre(body: HTMLElement, bodyLen: number): HTMLPreElement | null {
  const pres = body.querySelectorAll('pre');
  if (!pres.length || pres.length > 3)
    return null;
  let best: HTMLPreElement | null = null;
  for (const p of Array.from(pres)) {
    if (!best || (p.textContent || '').length > (best.textContent || '').length)
      best = p;
  }
  const len = (best?.textContent || '').length;
  return best && len > 200 && len >= bodyLen * 0.8 ? best : null;
}

const shadowOf = (el: Element): ShadowRoot | null => (el as any).openOrClosedShadowRoot ?? el.shadowRoot;

/** Is there text inside web components (shadow roots) that innerText left out? Foxwright's own pill sits outside <body>. */
function textInShadow(root: HTMLElement | ShadowRoot, seen: string): boolean {
  for (const el of Array.from(root.querySelectorAll('*'))) {
    const sr = /^(video|audio|input|select|textarea|details|marquee)$/.test(el.localName) ? null : shadowOf(el); // not Firefox's own controls
    if (!sr)
      continue;
    for (const c of Array.from(sr.children)) {
      const t = /^(style|script)$/.test(c.localName) ? '' : ((c as HTMLElement).innerText || '').trim();
      if (t.length > 1 && !seen.includes(t.split('\n')[0]))
        return true;
    }
    if (textInShadow(sr, seen))
      return true;
  }
  return false;
}

/** What is typed into an editor the page masks with CSS is not for the agent: innerText includes it. */
function hideMasked(text: string): string {
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('[contenteditable]'))) {
    const held = isSecretInput(el) ? (el.innerText || '').trim() : '';
    if (held)
      text = text.split(held).join(secretValueText(el));
  }
  return text;
}

/** `words` are what the agent looks for: if the main article has none of them, all of the page's text is returned. */
export function pageText(args: { maxChars?: number; words?: string[] } = {}) {
  const max = args.maxChars ?? 5000000;
  const body = document.body;
  if (!body)
    return { title: document.title, url: location.href, text: '', source: 'empty' };
  // innerText lays out the whole page; for a huge plain-text document, textContent is far cheaper.
  const rough = (body.textContent || '').length;
  const pre = mainPre(body, rough);
  if (pre) {
    let text = pre.textContent || '';
    const totalChars = text.length;
    const truncated = text.length > max;
    if (truncated)
      text = text.slice(0, max);
    return { title: document.title, url: location.href, text, source: 'pre (plain text, shown as is)', truncated, totalChars, preformatted: true };
  }
  const bodyText = hideMasked(body.innerText || '');
  const candidates = Array.from(document.querySelectorAll<HTMLElement>('article, main, [role="main"], #content, #main, .post, .article, .entry-content'));
  let best: HTMLElement | null = null;
  let bestLen = 0;
  for (const c of candidates) {
    const len = (c.innerText || '').trim().length;
    if (len > bestLen) {
      best = c;
      bestLen = len;
    }
  }
  let source = 'body';
  let text = bodyText;
  let leftOut = 0;
  if (best && bestLen > 400 && bestLen > bodyText.length * 0.35) {
    text = hideMasked(best.innerText);
    leftOut = Math.max(0, bodyText.trim().length - bestLen);
    source = best.tagName.toLowerCase() + (best.id ? '#' + best.id : '');
    const t = text.toLowerCase();
    if (leftOut && args.words?.length && !args.words.some(w => t.includes(w))) {
      source = `body (nothing in ${source}, the page's main part, matches)`;
      text = bodyText;
      leftOut = 0;
    }
  }
  // The lookbehind makes each run of spaces be tried once, not once per space (megabytes of
  // spaces would otherwise take minutes here).
  text = text.replace(/(?<![ \t])[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const totalChars = text.length;
  const truncated = text.length > max;
  if (truncated)
    text = text.slice(0, max);
  return { title: document.title, url: location.href, text, source, truncated, totalChars, leftOut, shadowText: textInShadow(body, bodyText) };
}
