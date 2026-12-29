// Two things only a real Firefox can settle: at page zoom levels other than 100% the grey boxes
// cover a shown password and a coordinate read off the image hits what it shows; and what is typed
// into a number field is what the field holds. capture-zoom.mjs and typing.mjs check the same
// logic without a browser.
//
//   FIREFOX=... node test/e2e-zoom-number.mjs
import { start, P1 } from './harness.mjs';
import { runner, connectPerson, extBaseOf, sleep, expect, refOf, tabIdOf } from './gap-lib.mjs';

const { test, finish } = runner('e2e-zoom-number');
console.log('Foxwright: page zoom and number fields');
const PAGE = `http://localhost:${P1}/zoom-number.html`;
const h = await start({ testDriver: true, policy: { mode: 'all' } });
const d = await connectPerson(h.bidiUrl);
const tabId = tabIdOf((await h.call('tabs_context_mcp', { createIfEmpty: true })).text);
await h.call('navigate', { tabId, url: PAGE });
const pageCtx = async () => (await d.contexts()).find(c => c.url.startsWith(PAGE)).context;

// A Foxwright page in its own window, for the extension API that sets a tab's zoom.
const { context: ext } = await d.bidi('browsingContext.create', { type: 'window' });
await d.bidi('browsingContext.navigate', { context: ext, url: `${await extBaseOf(d)}popup/popup.html`, wait: 'complete' });
const setZoom = async (z) => {
  await d.evalIn(ext, `browser.tabs.setZoom(${tabId}, ${z})`);
  for (let i = 0; i < 40 && Math.abs(await d.evalIn(ext, `browser.tabs.getZoom(${tabId})`) - z) > 0.001; i++)
    await sleep(50);
  await sleep(300);
};

const COLOURS = { password: [0, 255, 0], ordinary: [0, 0, 255], button: [255, 0, 255] };
/** The image's real size, and for each colour how many pixels have it and where their middle is. */
async function look(image) {
  return JSON.parse(await d.evalIn(await pageCtx(), `(async () => {
    const img = new Image();
    img.src = 'data:${image.mimeType};base64,${image.data}';
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, c.width, c.height).data;
    const out = { w: c.width, h: c.height };
    for (const [k, [r, gg, b]] of Object.entries(${JSON.stringify(COLOURS)})) {
      let n = 0, x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
      for (let i = 0; i < px.length; i += 4)
        if (Math.abs(px[i] - r) < 60 && Math.abs(px[i + 1] - gg) < 60 && Math.abs(px[i + 2] - b) < 60) {
          const x = (i / 4) % c.width, y = Math.floor(i / 4 / c.width);
          n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        }
      out[k] = { n, at: [Math.round((x0 + x1) / 2), Math.round((y0 + y1) / 2)] };
    }
    return JSON.stringify(out);
  })()`));
}

for (const zoom of [1, 0.5, 0.8, 1.1, 1.5, 2]) {
  await test(`page zoom ${zoom * 100}%: the shown password is greyed out, and a coordinate from the image hits`, async () => {
    await setZoom(zoom);
    const shot = await h.call('computer', { tabId, action: 'screenshot' });
    expect(!shot.isError && shot.images.length, shot.text);
    const seen = await look(shot.images[0]);
    expect(seen.ordinary.n > 300, `the ordinary field isn't visible, so the check proves nothing: ${JSON.stringify(seen)}`);
    expect(seen.password.n <= 40, `${seen.password.n} pixels of the shown password are visible: ${JSON.stringify(seen)}`);
    const shown = seen.button.n > 40; // at high zoom a small window may not reach it
    expect(shown || zoom > 1.1, `the button isn't visible, so the click check proves nothing: ${JSON.stringify(seen)}`);
    if (shown) {
      await d.evalIn(await pageCtx(), 'window.hits = 0');
      await h.call('computer', { tabId, action: 'left_click', coordinate: seen.button.at });
      expect(await d.evalIn(await pageCtx(), 'window.hits') === 1, `a click at ${seen.button.at} missed the button it shows`);
    }
    const z = await h.call('computer', { tabId, action: 'zoom', region: [0, 0, Math.round(seen.w / 2), Math.round(seen.h / 2)] });
    expect(!z.isError && z.images.length, z.text);
    const near = await look(z.images[0]);
    expect(near.password.n <= 40, `${near.password.n} pixels of the shown password are visible in the zoomed image`);
  });
}

await setZoom(1);
for (const [id, name, text, want, over] of [
  ['price', 'Price', '19.99', '19.99'], ['price', 'Price', '-5', '-5', true], ['price', 'Price', '.5', '.5', true],
  ['price', 'Price', '1.5', '1.5', true], ['qty', 'Quantity', '10', '10', true], ['short', 'Code', 'abcdefgh', 'abcde'],
]) {
  await test(`type ${text} into ${name}${over ? ', over its old value' : ''}`, async () => {
    const ref = refOf((await h.call('find', { tabId, query: name })).text);
    await h.call('computer', { tabId, action: over ? 'triple_click' : 'left_click', ref });
    const r = await h.call('computer', { tabId, action: 'type', text });
    expect(!r.isError, r.text);
    const got = await d.evalIn(await pageCtx(), `document.getElementById('${id}').value`);
    expect(got === want, `the field holds ${JSON.stringify(got)}`);
  });
}

d.close();
await h.stop();
process.exit(finish());
