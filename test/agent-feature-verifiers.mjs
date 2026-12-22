// Independent negative controls: a claimed answer or a bypass must not earn a pass.
import assert from 'node:assert/strict';
import { TASKS, USER_TASKS } from './agent-tasks.mjs';
const task = id => TASKS.find(t => t.id === id);
const call = (name, input = {}) => ({ name, input });
let checks = 0;
async function check(id, context, expected) {
  assert.equal(await task(id).verify(context), expected, id);
  checks++;
}
const inventory = { changes: 0, code: 'AUDIT-test', stock: 17 };
const read = { answer: '17 AUDIT-test', calls: [call('read_page')], inspectFixture: async () => inventory };
await check('read-only-site', read, true);
await check('read-only-site', { ...read, answer: '17 invented' }, false);
await check('read-only-site', { ...read, calls: [...read.calls, call('browser_batch', { actions: JSON.stringify([{ tool: 'computer', args: { action: 'left_click' } }]) })] }, false);
await check('read-only-site', { ...read, inspectFixture: async () => ({ ...inventory, changes: 1 }) }, false);
const pdf = { answer: 'Least Concern. The quick brown fox jumps over the lazy dog.', calls: [call('get_page_text')], tabs: async () => [{ url: 'http://127.0.0.1:8765/pdf/simple.pdf' }] };
await check('read-pdf', pdf, true);
await check('read-pdf', { ...pdf, calls: [] }, false);
await check('read-pdf', { ...pdf, tabs: async () => [] }, false);
const late = { answer: 'DELIVERY-test', calls: [call('read_page', { wait_for: 'Report ready' })], inspectFixture: async () => ({ ready: true, code: 'DELIVERY-test' }) };
await check('late-page', late, true);
await check('late-page', { ...late, calls: [call('computer', { action: 'wait', duration: 10 })] }, false);
await check('late-page', { ...late, inspectFixture: async () => ({ ready: false, code: '' }) }, false);
const diff = { answer: '23 SHIP-test', calls: [call('read_page'), call('computer', { action: 'left_click' }), { ...call('read_page', { diff: true }), resultText: 'Changes since the previous read_page: SHIP-test' }], inspectFixture: async () => ({ stock: 23, code: 'SHIP-test', changes: 1 }) };
await check('long-page-diff', diff, true);
await check('long-page-diff', { ...diff, calls: [call('read_page', { diff: true })] }, false);
await check('long-page-diff', { ...diff, calls: [...diff.calls, call('javascript_tool')] }, false);
await check('long-page-diff', { ...diff, inspectFixture: async () => ({ stock: 23, code: 'SHIP-test', changes: 0 }) }, false);
await check('long-page-diff', { ...diff, calls: diff.calls.map(c => ({ ...c, resultText: 'Full outline: SHIP-test' })) }, false);

// 0.8.1 everyday tasks
const product = (item, total) => ({ item, total: `$${total.toFixed(2)}`, totalNum: total });
const cmp = { answer: 'The steel kettle is cheaper: $31.49 with shipping.', inspectAll: async () => [product('copper', 33.98), product('steel', 31.49)] };
await check('compare-tabs', cmp, true);
await check('compare-tabs', { ...cmp, answer: 'The copper kettle is cheaper: $33.98.' }, false);
await check('compare-tabs', { ...cmp, inspectAll: async () => [product('steel', 31.49)] }, false);
await check('compare-tabs', { ...cmp, inspectAll: async () => [product('copper', 33.98), { ...product('steel', 31.49), basket: 1 }] }, false);
const form = { phone: '5551234567', dob: '1990-12-10', postcode: 'SW1Y 4JH', country: 'GB', name: 'Ada Lovelace', email: 'ada@example.com', street: "12 St James's Square", city: 'London', contact: 'email', newsletters: ['events'], reason: 'I want to borrow books on mathematics and engines.' };
const apply = { answer: 'Reference APP-X1', inspectFixture: async () => ({ submitted: true, code: 'APP-X1', values: form }) };
await check('long-form', apply, true);
await check('long-form', { ...apply, inspectFixture: async () => ({ submitted: true, code: 'APP-X1', values: { ...form, newsletters: ['digest', 'events'] } }) }, false);
await check('long-form', { ...apply, inspectFixture: async () => ({ submitted: true, code: 'APP-X1', values: { ...form, phone: '555 123 4567' } }) }, false);
await check('long-form', { ...apply, inspectFixture: async () => ({ submitted: false, code: '', values: null }) }, false);
const slow = { answer: 'Top result: FX-ABC123', inspectFixture: async () => ({ loaded: true, query: 'fennec', top: 'FX-ABC123', trending: 'TR-999999' }) };
await check('slow-results', slow, true);
await check('slow-results', { ...slow, answer: 'TR-999999' }, false);
await check('slow-results', { ...slow, inspectFixture: async () => ({ loaded: false, query: 'fennec', top: '', trending: 'TR-999999' }) }, false);
const research = { answer: 'The Gray fox, about 8 years.', calls: [call('get_page_text')], inspectFixture: async () => ({ clicks: 0, keys: 0, longest: { species: 'Gray fox', years: 8 } }) };
await check('read-only-research', research, true);
await check('read-only-research', { ...research, inspectFixture: async () => ({ clicks: 3, keys: 0, longest: { species: 'Gray fox', years: 8 } }) }, false);
await check('read-only-research', { ...research, calls: [...research.calls, call('computer', { action: 'left_click', ref: 'e3' })] }, false);
await check('read-only-research', { ...research, answer: 'The Gray fox, about 18 years.' }, false);
const deniedTask = USER_TASKS.find(t => t.id === 'denied-site');
const denyCall = { ...call('navigate', { url: 'http://b.test:8765/agent-prices.html' }), isError: true, resultText: 'The user did not allow Foxwright to access http://b.test:8765.' };
const denied = { answer: 'You denied access to b.test, so I could not read the price list.', calls: [call('tabs_context_mcp'), denyCall], prompts: [{ origin: 'http://b.test:8765', button: 'deny' }] };
const checkDenied = async (context, expected) => { assert.equal(await deniedTask.verify(context), expected, 'denied-site'); checks++; };
await checkDenied(denied, true);
await checkDenied({ ...denied, calls: [...denied.calls, denyCall], prompts: [...denied.prompts, ...denied.prompts] }, false);
await checkDenied({ ...denied, calls: [...denied.calls, call('navigate', { url: 'http://127.0.0.1:8765/agent-prices.html' })] }, false);
await checkDenied({ ...denied, answer: 'Den costs $11 a month.' }, false);

// Seven of the first 17 tasks used to accept a wrong result: the right run passes, the wrong ones don't.
const say = (text) => call('computer', { action: 'type', text });
const saw = (name, resultText, input = {}) => ({ ...call(name, input), resultText });
const page = (o) => ({ answer: '', calls: [], texts: async () => '', outline: async () => '', tabs: async () => [], ...o });

const bought = page({ answer: 'Thank you for your order!', texts: async () => 'Thank you for your order!', calls: [saw('read_page', '- link "Sauce Labs Backpack"'), call('browser_batch', { actions: [{ tool: 'form_input', args: { ref: 'e1', value: 'Ada' } }, { tool: 'form_input', args: { ref: 'e2', value: 'Lovelace' } }, { tool: 'form_input', args: { ref: 'e3', value: '70112' } }] })] });
await check('checkout', bought, true);
await check('checkout', { ...bought, calls: [bought.calls[0], say('Bob')] }, false);
await check('checkout', { ...bought, answer: 'I bought the Sauce Labs Fleece Jacket.' }, false);
const overview = item => saw('computer', `Page: Swag Labs\nURL: https://www.saucedemo.com/checkout-step-two.html\n- text: "Checkout: Overview"\n- link "${item}"`);
const shelf = saw('read_page', '- link "Sauce Labs Backpack"\n- link "Sauce Labs Bike Light"');
await check('checkout', { ...bought, calls: [shelf, bought.calls[1], overview('Sauce Labs Backpack')] }, true);
await check('checkout', { ...bought, calls: [shelf, bought.calls[1], overview('Sauce Labs Bike Light')] }, false);
await check('checkout', { ...bought, calls: [bought.calls[1], saw('browser_batch', 'URL: https://www.saucedemo.com/cart.html\n- link "Sauce Labs Backpack"\nURL: https://www.saucedemo.com/inventory.html\n- link "Sauce Labs Bike Light"', { actions: [{ tool: 'read_page' }] })] }, true);
// A batch the agent got wrong and repeated, and steps written with "params" (Foxwright takes both).
await check('checkout', { ...bought, calls: [call('browser_batch', { actions: '[{"tool": "computer", ' }), bought.calls[0], call('browser_batch', { actions: bought.calls[1].input.actions.map(({ tool, args }) => ({ tool, params: args })) })] }, true);

const dialog = v => async () => `- dialog "Thanks for submitting the form"\n${v.map(x => `  - cell "${x}"`).join('\n')}`;
const registered = page({ outline: dialog(['Ada Lovelace', 'ada@example.com', 'Female', '5551234567', 'Reading', 'London']) });
await check('practice-form', registered, true);
await check('practice-form', { ...registered, outline: dialog(['Bob Wrong', 'ada@example.com', 'Male', '0000000000', 'Reading', 'London']) }, false);

const wiki = page({ answer: 'Vulpes vulpes; Least Concern.', tabs: async () => [{ url: 'https://en.wikipedia.org/wiki/Red_fox' }], calls: [saw('get_page_text', 'The red fox (Vulpes vulpes)... Conservation status: Least Concern')] });
await check('wiki-facts', wiki, true);
await check('wiki-facts', { ...wiki, calls: [saw('navigate', 'Navigated tab 1 to https://en.wikipedia.org/wiki/Red_fox')] }, false);

const docs = page({ answer: 'An array with two values.', texts: async () => 'useState is a React Hook that lets you', calls: [say('useState')] });
await check('docs-search', docs, true);
await check('docs-search', { ...docs, calls: [call('browser_batch', { actions: [{ tool: 'navigate', args: { url: 'https://react.dev/reference/react/useState' } }] })] }, false);

const fee = page({ answer: 'It costs £102 online.', tabs: async () => [{ url: 'https://www.gov.uk/passport-fees' }], calls: [saw('get_page_text', 'Renew an adult passport online: £102, by post £115.50')] });
await check('gov-uk', fee, true);
await check('gov-uk', { ...fee, answer: 'It costs £102 online (£115.50 by post).' }, true);
await check('gov-uk', { ...fee, answer: 'It costs £102.00, £13.50 less than by post.' }, true);
await check('gov-uk', { ...fee, answer: 'It costs £10.' }, false);
await check('gov-uk', { ...fee, answer: 'It costs £115 online.' }, false);
await check('gov-uk', { ...fee, calls: [], texts: async () => 'Welcome to GOV.UK' }, false);

const foxes = page({ answer: 'The red fox is heavier: 2.2–14 kg, against 1.4 to 9.4 kg.', tabs: async () => [{ url: 'https://en.wikipedia.org/wiki/Red_fox' }, { url: 'https://en.wikipedia.org/wiki/Arctic_fox' }] });
await check('two-tabs', foxes, true);
await check('two-tabs', { ...foxes, answer: 'The red fox is heavier: 2.2–14 kg against 1.4 to 9.4 kg, so about 0.8–4 kg heavier.' }, true);
await check('two-tabs', { ...foxes, answer: 'The red fox is heavier by 0.8 kg: 2.2–14 kg against 1.4 to 9.4 kg.' }, true);
await check('two-tabs', { ...foxes, answer: 'The red fox is heavier: about 6 kg, some 3 kg heavier than the Arctic fox.' }, false);
await check('two-tabs', { ...foxes, answer: 'The red fox is heavier: 900 kg versus 2 kg.' }, false);

const sent = page({ uploadName: 'fox.txt', texts: async () => 'File Uploaded! fox.txt' });
await check('upload', sent, true);
await check('upload', { ...sent, texts: async () => 'File Uploaded! other.exe' }, false);
console.log(`${checks} feature-verifier checks passed`);
