// Which inputs hold a secret: password fields (also after a page's "Show password" button turns
// them into ordinary text fields), card numbers and security codes, one-time codes, PINs, and
// fields a page masks with CSS. Values of these are never shown to the agent, in text or images.
// This errs on the side of hiding: an ordinary field that looks like one of these is hidden too.

const seen = new WeakSet<Element>();

// Text-like inputs that can hold a secret once a page shows it (a PIN is often type=tel or number).
const TEXTLIKE = new Set(['text', '', 'tel', 'number', 'search', 'password']);

// A field called "password", "passwd", "pwd", "pin", "otp", "cvv"... by name or id. camelCase is
// split first, so "confirmPassword" and "newPin" count. The watcher below can miss a "Show
// password" switch when the field sits in a shadow root, or was already switched before Foxwright's
// script arrived.
const SECRET_NAME = /(^|[^a-z])(pass(word|wd|phrase|code)?|pwd|pw|pin|otp|totp|cvv2?|cvc2?|csc|ccnum|cc-?number|card-?number|security-?code)([^a-z]|$)/i;
function namedLikeSecret(el: HTMLInputElement): boolean {
  const split = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  return SECRET_NAME.test(split(el.getAttribute('name') || '')) || SECRET_NAME.test(split(el.id || ''));
}

// What a person reads next to the field: its label, aria-label(ledby) or placeholder.
const SECRET_LABEL = /\b(pass ?words?|passwd|passcodes?|passphrases?|pins?( ?codes?)?|one[- ]time (pass)?codes?|otp|verification codes?|security codes?|cvv2?|cvc2?|csc|card numbers?|credit card( numbers?)?|codes? from (the|your) (app|authenticator))\b/i;
function labelledLikeSecret(el: HTMLInputElement): boolean {
  const parts = [el.getAttribute('aria-label'), el.getAttribute('placeholder')];
  try {
    for (const l of Array.from(el.labels || []))
      parts.push(l.textContent);
    for (const id of (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean))
      parts.push(el.ownerDocument.getElementById(id)?.textContent || '');
  } catch { /* detached */ }
  return parts.some(p => p && SECRET_LABEL.test(p.replace(/\s+/g, ' ')));
}

const AUTOCOMPLETE = /(^|\s)(current-password|new-password|one-time-code|cc-number|cc-csc)(\s|$)/i;

function cssMasked(el: HTMLInputElement): boolean {
  try {
    const v = getComputedStyle(el).getPropertyValue('-webkit-text-security');
    return !!v && v !== 'none';
  } catch {
    return false;
  }
}

export function isSecretInput(el: Element | null): boolean {
  if (!(el instanceof HTMLInputElement))
    return false;
  if (el.type === 'password' || seen.has(el)) {
    seen.add(el);
    return true;
  }
  if (!TEXTLIKE.has(el.type))
    return false;
  if (/password/i.test(el.getAttribute('autocomplete') || '') || AUTOCOMPLETE.test(el.getAttribute('autocomplete') || '') || namedLikeSecret(el) || labelledLikeSecret(el) || cssMasked(el)) {
    seen.add(el);
    return true;
  }
  return false;
}

/** What the agent sees instead of a secret field's value ('' when it is empty). */
export function secretValueText(el: HTMLInputElement): string {
  if (!el.value)
    return '';
  return el.type === 'password' || /pass/i.test(`${el.getAttribute('autocomplete') || ''} ${el.name} ${el.id}`) ? `(password, ${el.value.length} characters)` : `(secret value, ${el.value.length} characters)`;
}

function mark(root: ParentNode) {
  for (const el of Array.from(root.querySelectorAll('input[type=password]')))
    seen.add(el);
}

/** Remember password fields from now on (called once when the content script loads). */
export function watchSecrets() {
  (globalThis as any).__foxwrightSecret = isSecretInput; // used by the patched page-outline code
  (globalThis as any).__foxwrightSecretText = secretValueText;
  mark(document);
  try {
    new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'attributes' && r.oldValue === 'password')
          seen.add(r.target as Element);
        for (const n of Array.from(r.addedNodes)) {
          if (n instanceof HTMLInputElement && n.type === 'password')
            seen.add(n);
          else if (n instanceof Element)
            mark(n);
        }
      }
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['type'], attributeOldValue: true });
  } catch { /* document not observable */ }
}
