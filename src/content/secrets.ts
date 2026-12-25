// Which inputs hold a secret: password fields (also after a page's "Show password" button turns
// them into ordinary text fields), card numbers and security codes, one-time codes, PINs, and
// fields a page masks with CSS (inputs, text areas and rich editors). Values of these are never shown
// to the agent, in text or images. This errs on the side of hiding: an ordinary field that looks like
// one of these is hidden too. A bare "code" isn't enough: that is a promo, postal, area or colour code.

const seen = new WeakSet<Element>();

// Text-like inputs that can hold a secret once a page shows it (a PIN is often type=tel or number).
const TEXTLIKE = new Set(['text', '', 'tel', 'number', 'search', 'password']);

// A field called "password", "passwd", "pwd", "pin", "otp", "cvv", "card_number", "smsCode"... by name
// or id. camelCase is split first, so "confirmPassword", "newPin" and "OTPCode" count. The watcher
// below can miss a "Show password" switch when the field sits in a shadow root, or was already
// switched before Foxwright's script arrived.
const CARD = '(credit|debit)?[-_ ]?card[-_ ]?(num(ber)?|no)|cc[-_ ]?(num(ber)?|no|cid)';
const CODE = '(verif(y|ication)|two[-_ ]?(factor|step)|2fa|mfa|auth(entication|enticator)?|sms|login|one[-_ ]?time|security)[-_ ]?code';
const SECRET_NAME = new RegExp(`(^|[^a-z])(pass(word|wd|phrase|code)?|pwd|pw|pin|otp|totp|cvv2?|cvc2?|csc|${CARD}|${CODE})([^a-z]|$)|^otc([-_ ]?(code|\\d+))?$`, 'i');
function namedLikeSecret(el: Field): boolean {
  const split = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2');
  return [el.getAttribute('name') || '', el.id || ''].some((s) => {
    const m = SECRET_NAME.exec(split(s));
    // A text area is for prose ("password_policy", "pin-notes"): there the whole name has to match.
    return !!m && (el instanceof HTMLInputElement || m[0].length === split(s).length);
  });
}

type Field = HTMLInputElement | HTMLTextAreaElement;

/** An element's text without what text areas, lists and masked editors in it hold (textContent includes that). */
export function ownText(el: Node | null): string {
  if (!el)
    return '';
  if (el.nodeType === Node.TEXT_NODE)
    return el.nodeValue || '';
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (isEditor(el) && isSecretInput(el)))
    return '';
  let s = '';
  for (let c = el.firstChild; c; c = c.nextSibling)
    s += ownText(c);
  return s;
}

// What a person reads next to the field: its label, aria-label(ledby) or placeholder.
const SECRET_LABEL = /\b(pass ?words?|passwd|passcodes?|passphrases?|pins?( ?codes?)?|one[- ]time (pass)?codes?|otp|verification codes?|security codes?|cvv2?|cvc2?|csc|card numbers?|credit card( numbers?)?|codes? from (the|your) (app|authenticator)|(auth(entication|enticator)?|two[- ](factor|step)( authentication)?|2fa|mfa|sms|log[- ]?in|sign[- ]?in) codes?|([4-8]|four|five|six|seven|eight)[- ]?digits? codes?)\b/i;
// One box per digit of a code: "Digit 1", "Digit 1 of 6", "Code digit 1".
const DIGIT_BOX = /^\W*((enter|code|please|the) )*(digit|character) \d\b/i;
function labelledLikeSecret(el: Field): boolean {
  const parts = [el.getAttribute('aria-label'), el.getAttribute('placeholder')];
  try {
    for (const l of Array.from(el.labels || []))
      parts.push(ownText(l));
    for (const id of (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean))
      parts.push(ownText((el.getRootNode() as Document | ShadowRoot).getElementById?.(id) || el.ownerDocument.getElementById(id)));
  } catch { /* detached */ }
  const texts = parts.map(p => (p || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  // The label of a text area can be a whole question ("What happened when you typed your
  // password?"): there only a short one counts.
  if (el instanceof HTMLTextAreaElement)
    return texts.some(t => t.length <= 24 && SECRET_LABEL.test(t));
  return texts.some(t => SECRET_LABEL.test(t) || (el.maxLength === 1 && DIGIT_BOX.test(t)));
}

// What the page itself says is something else: a hint in such a field's label ("we'll text you a
// verification code") doesn't make it a secret. Its name or id still can.
const ORDINARY = /(^|\s)(username|email|tel(-[a-z]+)*|cc-name|cc-exp(-month|-year)?|cc-type|postal-code)\s*$/i;
const AUTOCOMPLETE = /(^|\s)(current-password|new-password|one-time-code|cc-number|cc-csc)(\s|$)/i;

function cssMasked(el: Element): boolean {
  try {
    const v = getComputedStyle(el).getPropertyValue('-webkit-text-security');
    return !!v && v !== 'none';
  } catch {
    return false;
  }
}

function isEditor(el: Node): el is HTMLElement {
  return el instanceof HTMLElement && el.hasAttribute('contenteditable');
}

export function isSecretInput(el: Element | null): boolean {
  const field = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
  if (!el || (!field && !isEditor(el)))
    return false;
  if ((el as Field).type === 'password' || seen.has(el)) {
    seen.add(el);
    return true;
  }
  if (!field) {
    if (!cssMasked(el))
      return false;
    seen.add(el);
    return true;
  }
  if (el instanceof HTMLInputElement && !TEXTLIKE.has(el.type))
    return false;
  if (/password/i.test(el.getAttribute('autocomplete') || '') || AUTOCOMPLETE.test(el.getAttribute('autocomplete') || '') || namedLikeSecret(el) || (!ORDINARY.test(el.getAttribute('autocomplete') || '') && labelledLikeSecret(el)) || cssMasked(el)) {
    seen.add(el);
    return true;
  }
  return false;
}

/** How many characters a field or rich editor holds. */
export function heldLength(el: Element): number {
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value.length : (el.textContent || '').trim().length;
}

/** What the agent sees instead of a secret field's value ('' when it is empty). */
export function secretValueText(el: Element): string {
  const n = heldLength(el);
  if (!n)
    return '';
  return (el as Field).type === 'password' || /pass/i.test(`${el.getAttribute('autocomplete') || ''} ${el.getAttribute('name') || ''} ${el.id}`) ? `(password, ${n} characters)` : `(secret value, ${n} characters)`;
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
