// What the agent reads from a page, without a browser: the real page script with the real, patched
// outline code (fake-page.mjs leaves the outline out), bundled the way scripts/build.mjs does it, in
// jsdom. jsdom has no layout: an element's box is its data-box="x,y,width,height" attribute, or a
// small box on screen. innerText leaves out what is in fields and shadow roots, as Firefox's does.
//   node test/page-outline.mjs
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { JSDOM, VirtualConsole } from 'jsdom';
import { offlineRunner, expect } from './fake-firefox.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.argv.push('--target=none'); // take the patches from the build script, without building
const { patchPlugin } = await import('../scripts/build.mjs');
const bundle = (await esbuild.build({
  entryPoints: [path.join(root, 'src/content/index.ts')],
  bundle: true, write: false, format: 'iife', logLevel: 'error',
  alias: { '@isomorphic': path.join(root, 'vendor/playwright/isomorphic') },
  plugins: [patchPlugin],
})).outputFiles[0].text;

async function page(html, setUp = () => {}) {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, { url: 'https://shop.test/page', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
  const w = dom.window;
  const d = w.document;
  w.Element.prototype.getBoundingClientRect = function () {
    const [x, y, width, height] = (this.getAttribute('data-box') || '10,10,100,20').split(',').map(Number);
    return { x, y, left: x, top: y, width, height, right: x + width, bottom: y + height };
  };
  w.Range.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, width: 10, height: 10, right: 10, bottom: 10 });
  const editable = e => !!e.closest('[contenteditable=""], [contenteditable="true"]');
  Object.defineProperty(w.HTMLElement.prototype, 'isContentEditable', { get() { return editable(this); } });
  const inner = n => (n.nodeType === 3 ? n.nodeValue : /^(TEXTAREA|SELECT|STYLE|SCRIPT)$/.test(n.nodeName) ? '' : [...n.childNodes].map(inner).join('') + (/^(P|DIV|MAIN|ASIDE|LI)$/.test(n.nodeName) ? '\n' : ''));
  Object.defineProperty(w.HTMLElement.prototype, 'innerText', { get() { return inner(this); } });
  // jsdom drops -webkit-text-security, so data-masked stands for it (it is inherited).
  const styles = w.getComputedStyle.bind(w);
  w.getComputedStyle = (e, p) => {
    const cs = styles(e, p);
    const get = cs.getPropertyValue.bind(cs);
    cs.getPropertyValue = k => (k === '-webkit-text-security' ? (e.closest('[data-masked]') ? 'disc' : 'none') : get(k));
    return cs;
  };
  (w.CSS ||= {}).escape ||= s => s;
  let onMessage;
  w.browser = { runtime: { getFrameId: () => -1, sendMessage() {}, onMessage: { addListener: (f) => { onMessage = f; } } } };
  setUp(w, d);
  w.eval(bundle);
  const send = async (cmd, args = {}) => {
    const r = await onMessage({ foxwright: true, cmd, args, prefix: 'f0' });
    if (!r.ok)
      throw new Error(r.error);
    return r.result;
  };
  return {
    w, d, send,
    read: async (args = {}) => (await send('snapshot', args)).yaml,
    find: async query => (await send('find', { query })).items.map(i => i.line + (i.note ? ` ${i.note}` : '')),
    close: () => w.close(),
  };
}

const { test, finish } = offlineRunner('Foxwright: what the agent reads from a page');

// ---------- secrets ----------

const SECRET = /hunter2|4111111111111111|987654/;
/** Every way to read the page; returns those in which a secret shows. */
async function leaks(html, setUp) {
  const p = await page(html, setUp);
  const out = [];
  for (const args of [{}, { depth: 1 }, { depth: 2 }, { depth: 3 }, { filter: 'interactive' }, { visible_only: true }])
    out.push([`read_page ${JSON.stringify(args)}`, await p.read(args)]);
  for (const q of ['password code card', 'textbox', 'button', 'hunter2 987654'])
    out.push([`find ${q}`, (await p.find(q)).join('\n')]);
  out.push(['get_page_text', (await p.send('pageText')).text]);
  p.close();
  return out.filter(([, t]) => SECRET.test(t)).map(([k, t]) => `${k}: ${t.split('\n').find(l => SECRET.test(l)).trim()}`);
}

const NEIGHBOURS = {
  'a checkbox whose label holds a one-time code': '<label><input type=checkbox checked> I have a code <input name=otp value=987654></label>',
  'a radio button whose label holds a card number': '<label><input type=radio> Pay with card <input autocomplete=cc-number value=4111111111111111></label>',
  'a button named by a block with a password': '<div id=l>Current password <input type=password value=hunter2></div><button aria-labelledby=l>x</button>',
  'a table row with a password': '<table><tr><td>Password:</td><td><input type=password value=hunter2></td></tr></table>',
  'a table cell with a password that takes no clicks': '<table><tr><td>Password:</td><td><input type=password value=hunter2 style="pointer-events:none"></td></tr></table>',
  'a deeply nested login table': `${'<div role=group aria-label=g>'.repeat(24)}<table><tr><td>Password:</td><td><input type=password value=hunter2></td></tr></table>${'</div>'.repeat(24)}`,
  'a number field (a PIN) in a label': '<label><input type=checkbox> Use PIN <input type=number name=pin value=987654></label>',
  'a PIN field with aria-valuetext': '<label><input type=checkbox> Use PIN <input type=number name=pin aria-valuetext=987654 value=987654></label>',
  'a one-time code with a list of suggestions': '<label><input type=checkbox> Code <input role=combobox name=otp value=987654></label>',
  'a one-time code with a datalist': '<label><input type=checkbox> Code <input list=dl name=otp value=987654><datalist id=dl></datalist></label>',
  'a link around a password': '<a href="/x">Sign in <input type=password value=hunter2></a>',
  'a list box option around a code': '<div role=listbox><div role=option>By text <input name=otp value=987654></div></div>',
  'a masked text area in a label': '<label data-masked><input type=checkbox> Recovery words <textarea>hunter2</textarea></label>',
  'a masked text area that names itself': '<label data-masked><textarea id=t aria-labelledby=t>hunter2</textarea></label>',
  'a masked text area shown as a combo box': '<div data-masked><textarea role=combobox>hunter2</textarea></div>',
  'a masked editor in a label': '<label><input type=checkbox> Key <span contenteditable=true data-masked>hunter2</span></label>',
  'a masked editor with paragraphs': '<div contenteditable=true data-masked aria-label=Key><p>hunter2</p><p>more</p></div>',
  'a text area labelled "Password"': '<label>Password <textarea>hunter2</textarea></label>',
  'a closed section with a labelled text area': '<details><summary>More</summary><label>My notes <textarea>hunter2</textarea></label></details>',
};
for (const [name, html] of Object.entries(NEIGHBOURS)) {
  await test(`no secret in any output: ${name}`, async () => {
    // jsdom has no checkVisibility; content of a closed <details> is what it is asked about here.
    const bad = await leaks(html, (w) => { w.Element.prototype.checkVisibility = function () { return !this.closest('details:not([open])'); }; });
    expect(!bad.length, bad.join('\n'));
  });
}

await test('the name keeps its words, and the field keeps its own masked line', async () => {
  const p = await page(NEIGHBOURS['a checkbox whose label holds a one-time code'] + '<label><input type=checkbox> Gift for <input value="Ada"></label>');
  const y = await p.read();
  expect(/checkbox "I have a code" \[checked\]/.test(y) && /\(secret value, 6 characters\)/.test(y), y);
  expect(/checkbox "Gift for Ada"/.test(y), `an ordinary field's value no longer counts for the name: ${y}`);
  p.close();
});

await test('waiting for a secret\'s text does not find it', async () => {
  const p = await page(NEIGHBOURS['a checkbox whose label holds a one-time code']);
  expect((await p.send('waitCheck', { text: 'I have a code', sliceMs: 50 })).met, 'the label is not found either');
  expect(!(await p.send('waitCheck', { text: '987654', sliceMs: 50 })).met, 'the code counts as text on the page');
  p.close();
});

const secretly = async (html) => {
  const p = await page(html);
  const y = await p.read();
  const n = (await p.send('secretRects')).length;
  p.close();
  return { y, n };
};
const MASKED = [
  ...['cardNumber', 'card_number', 'cardnumber', 'creditCardNumber', 'creditcardnumber', 'ccNumber', 'cc_num', 'cardNo', 'securityCode', 'security_code', 'verificationCode', 'verify_code', 'twoFactorCode', 'two_factor_code', 'authCode', 'authenticationCode', 'mfaCode', 'mfa-code', '2faCode', 'smsCode', 'loginCode', 'oneTimeCode', 'OTPCode', 'otc', 'confirmPassword', 'user[otp_attempt]'].map(n => `<input name="${n}" value="VALUE-1">`),
  ...['6-digit code', 'Enter the 6 digit code', 'six-digit code', 'Authentication code', 'Authenticator code', 'Two-factor code', '2FA code', 'SMS code', 'Login code', 'Security code', 'Card number'].map(l => `<label>${l} <input value="VALUE-1"></label>`),
  '<input aria-label="Digit 1 of 6" maxlength=1 value="V">',
  '<input placeholder="Authentication code" value="VALUE-1">',
  '<div data-masked><textarea aria-label="Recovery phrase">VALUE-1</textarea></div>',
  '<textarea aria-label="Password">VALUE-1</textarea>',
  '<div contenteditable=true data-masked aria-label=Key>VALUE-1</div>',
];
await test('card numbers, codes and masked fields are hidden under their usual names and labels', async () => {
  const bad = [];
  for (const html of MASKED) {
    const { y, n } = await secretly(html);
    if (/VALUE-1|: V$/m.test(y) || !/\(secret value|\(password/.test(y) || n !== 1)
      bad.push(`${html} -> ${y.trim()} (${n} greyed out in screenshots)`);
  }
  expect(!bad.length, bad.join('\n'));
});

await test('a password inside a web component stays hidden after "Show password", also when only its label says what it is', async () => {
  const p = await page('<x-field></x-field>', (w, d) => {
    d.querySelector('x-field').attachShadow({ mode: 'open' }).innerHTML = '<input id=a type=password name=q1 value="VALUE-1"><span id=l>Password</span><input name=q2 aria-labelledby=l value="VALUE-2">';
  });
  expect(!/VALUE/.test(await p.read()), await p.read());
  p.d.querySelector('x-field').shadowRoot.getElementById('a').type = 'text';
  const y = await p.read();
  expect(!/VALUE/.test(y) && /\(secret value, 7 characters\)/.test(y), y);
  p.close();
});

await test('describing an element prints no secret either: not a masked editor around it, not a text area in it', async () => {
  const p = await page('<div id=ed contenteditable=true data-masked><p id=inside>VALUE-1</p></div><div id=around>Your key <textarea name=password>VALUE-1</textarea></div>');
  const describe = p.w.__foxwrightDescribe;
  const [inside, around] = ['inside', 'around'].map(id => describe(p.d.getElementById(id)));
  expect(inside === '<p#inside>' && around === '<div#around> "Your key"', `${inside} ${around}`);
  p.close();
});

const ORDINARY = [
  '<label>Email (we will send a verification code) <input autocomplete=email value="VALUE-1"></label>',
  '<label>Mobile number for one-time codes <input type=tel autocomplete="section-a shipping tel" value="VALUE-1"></label>',
  '<label>Name on the credit card <input autocomplete=cc-name value="VALUE-1"></label>',
  ...['code', 'postalCode', 'postal_code', 'zipCode', 'postcode', 'countryCode', 'country_code', 'phoneCode', 'areaCode', 'promoCode', 'promo_code', 'couponCode', 'discountCode', 'referralCode', 'inviteCode', 'qrCode', 'barcode', 'colorCode', 'colour_code', 'hexCode', 'languageCode', 'productCode', 'sourceCode', 'author_code', 'passport', 'passenger', 'bypass', 'compass', 'spinner', 'shipping', 'mapping', 'otc_medicine', 'discard_notes', 'cardholder', 'cardName', 'card_note', 'postcard_no', 'dashboard_number', 'accountNote', 'loginName', 'authorName', 'confirmationCode', 'securityQuestionHint'].map(n => `<input name="${n}" value="VALUE-1">`),
  ...['Postal code', 'ZIP code', '5-digit ZIP code', 'Promo code', 'Enter code', 'Discount code', 'Country code', 'Area code', '3-digit area code', 'QR code', 'Colour code', '6-digit colour code', 'Code', 'Name on card', 'Digit grouping', 'Booking confirmation code'].map(l => `<label>${l} <input value="VALUE-1"></label>`),
  '<input placeholder="Enter code" value="VALUE-1">',
  '<textarea name=code aria-label="Code editor">VALUE-1</textarea>',
  '<textarea name="password_policy">VALUE-1</textarea>',
  '<label>What happened when you typed your password? <textarea>VALUE-1</textarea></label>',
  '<label>Notes <textarea>VALUE-1 and my password</textarea></label>',
  '<div contenteditable=true aria-label="Message">VALUE-1</div>',
];
await test('ordinary fields stay readable: postal, promo, country, area, QR and colour codes, code editors, prose', async () => {
  const bad = [];
  for (const html of ORDINARY) {
    const { y, n } = await secretly(html);
    if (!/VALUE-1/.test(y) || n)
      bad.push(`${html} -> ${y.trim()} (${n} greyed out)`);
  }
  expect(!bad.length, bad.join('\n'));
});

await test('get_page_text shows how long the text in a masked editor is, not the text', async () => {
  const p = await page('<p>Your key</p><div contenteditable=true data-masked><p>hunter2</p></div>');
  const { text } = await p.send('pageText');
  expect(/Your key/.test(text) && /\(secret value, 7 characters\)/.test(text) && !SECRET.test(text), text);
  p.close();
});

// ---------- controls that take no clicks ----------

const GREYED = '<main data-box="0,0,800,5000"><button>Back</button><button disabled style="pointer-events:none">Place order</button><button disabled style="pointer-events:none" data-box="0,4000,100,20">Far below</button><input type=checkbox aria-label="Styled elsewhere" data-box="0,0,0,0"></main>';

await test('find lists a greyed-out button that takes no clicks, without a ref', async () => {
  const p = await page(GREYED);
  const lines = await p.find('Place order button');
  expect(lines[0] === '- button "Place order" [disabled] (can\'t be clicked now)', lines.join('\n'));
  p.close();
});

await test('so do the interactive and visible_only outlines, and only what is on screen', async () => {
  const p = await page(GREYED);
  const inter = await p.read({ filter: 'interactive' });
  expect(/button "Place order" \[disabled\]: \(can't be clicked now\)/.test(inter) && /button "Far below"/.test(inter), inter);
  expect(!/Styled elsewhere/.test(inter), `a control without a size (hidden behind a styled one) is listed: ${inter}`);
  const vis = await p.read({ visible_only: true });
  expect(/button "Place order" \[disabled\]/.test(vis) && !/Far below/.test(vis), vis);
  const both = await p.read({ filter: 'interactive', visible_only: true });
  expect(/button "Back" \[ref=/.test(both) && /button "Place order"/.test(both) && !/Far below/.test(both), both);
  expect(![inter, vis, both].some(y => /box=/.test(y)), 'boxes are printed');
  p.close();
});

await test('behind an open dialog, buttons that only can\'t be reached are not listed, and the dialog\'s own comes first', async () => {
  const off = Array.from({ length: 25 }, (_, i) => `<button style="pointer-events:none" data-box="0,${i * 20},100,20">Delete</button>`).join('');
  const p = await page(`<main>${off}<button disabled style="pointer-events:none">Delete</button></main><div role=dialog aria-label="Sure?"><button>Delete</button></div>`);
  const lines = await p.find('Delete button');
  expect(/^- button "Delete" \[ref=/.test(lines[0]) && lines.filter(l => /can't be clicked/.test(l)).length === 1, lines.join('\n'));
  p.close();
});

// ---------- finding words in Chinese and Japanese ----------

await test('find sees a two-character word inside a Chinese or Japanese label', async () => {
  const p = await page('<button>返回</button><button>取消</button><button>提交订单</button><button>注文確定</button>');
  expect(/提交订单/.test((await p.find('提交 button'))[0]), (await p.find('提交 button')).join('\n'));
  expect(/注文確定/.test((await p.find('確定'))[0] || ''), 'nothing for 確定');
  p.close();
  const q = await page('<button>Notify</button><button>Go</button>');
  expect((await q.find('if zzz')).length === 0, 'two Latin letters inside a word count as a match');
  q.close();
});

// ---------- get_page_text ----------

const LONG = `<main>${'<p>A sentence of the article about chairs.</p>'.repeat(30)}</main>`;

await test('a query with no match in the main article is looked for in the rest of the page', async () => {
  const p = await page(`${LONG}<aside>Return window: refunds within 30 days</aside>`);
  const miss = await p.send('pageText', { words: ['refunds'] });
  expect(/refunds within 30 days/.test(miss.text) && /nothing in main/.test(miss.source) && !miss.leftOut, `${miss.source}: ${miss.text.slice(-80)}`);
  const hit = await p.send('pageText', { words: ['chairs'] });
  expect(hit.source === 'main' && !/refunds/.test(hit.text) && hit.leftOut >= 38, `${hit.source}, left out ${hit.leftOut}`);
  p.close();
});

await test('get_page_text says when text sits inside web components', async () => {
  const p = await page('<p>Hello</p><x-balance></x-balance>', (w, d) => { d.querySelector('x-balance').attachShadow({ mode: 'open' }).innerHTML = '<style>p{}</style><div>Balance 1,234</div>'; });
  expect((await p.send('pageText')).shadowText === true, 'not reported');
  p.close();
  const q = await page('<p>Hello</p><x-icon></x-icon>', (w, d) => { d.querySelector('x-icon').attachShadow({ mode: 'open' }).innerHTML = '<style>p{}</style><svg></svg>'; });
  await q.send('activity', { label: 'Reading the page' });
  expect((await q.send('pageText')).shadowText === false, 'reported for an icon, or for Foxwright\'s own pill');
  q.close();
});

finish();
