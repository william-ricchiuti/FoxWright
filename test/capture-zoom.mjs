// Screenshots at page zoom levels other than 100%: the image has the size the tool reports, and the
// grey boxes cover the secret fields and unapproved frames. No browser: the real background script
// runs against a stand-in for Firefox that sizes captures the way Firefox does (captureTab
// multiplies `scale` by the page zoom). test/e2e-zoom-number.mjs checks the same in a real Firefox.
//   node test/capture-zoom.mjs
import { fakeFirefox, offlineRunner, expect } from './fake-firefox.mjs';

const { test, finish } = offlineRunner('Foxwright screenshots: page zoom and grey boxes');
const ff = fakeFirefox({ local: { allowed: ['https://a.test'] } });

// A window whose content area is 1280x720 device pixels; page zoom shrinks its CSS size.
const DEVICE = { w: 1280, h: 720 };
const page = { secrets: [], frame: null, scrollY: 0 };
const css = () => ({ width: Math.floor(DEVICE.w / ff.zoom), height: Math.floor(DEVICE.h / ff.zoom) });
ff.addTab(1, 'https://a.test/');
ff.onContent = async (id, m) => {
  const v = css();
  const r = {
    ping: { pong: true }, viewport: { ...v, dpr: ff.zoom, scrollX: 0, scrollY: page.scrollY },
    secretRects: page.secrets, frameRects: { 55: page.frame && { ...page.frame } }, frameOffset: { x: 0, y: 0 },
  }[m.cmd];
  return { ok: true, result: r ?? true };
};

// Images are JSON here: their size, and which part of the document they show at which scale.
let zoomMultiplies = true; // Firefox today (ext-tabs-base.js, drawSnapshot(rect, scale * zoom))
let onCapture = () => {};
// Firefox widens a fractional region to whole pixels (WindowGlobalParent.cpp, IntRect::RoundOut).
const roundOut = ({ x, y, width, height }) => {
  const l = Math.floor(x), t = Math.floor(y);
  return { x: l, y: t, width: Math.ceil(x + width) - l, height: Math.ceil(y + height) - t };
};
ff.capture = async (id, o) => {
  onCapture();
  const v = css();
  const r = roundOut(o.rect || { x: 0, y: page.scrollY, width: v.width, height: v.height });
  const k = o.scale * (zoomMultiplies ? ff.zoom : 1);
  return `data:image/${o.format};base64,` + btoa(JSON.stringify({ w: Math.trunc(r.width * k), h: Math.trunc(r.height * k), at: { x: r.x, y: r.y }, kx: k, ky: k, grey: [] }));
};
globalThis.createImageBitmap = async (blob) => {
  const img = JSON.parse(await blob.text());
  return { img, width: img.w, height: img.h };
};
globalThis.OffscreenCanvas = class {
  constructor(w, h) { Object.assign(this, { width: w, height: h, grey: [] }); }
  getContext() {
    const c = this;
    return {
      drawImage(b, x, y, w = b.width, h = b.height) { c.base = { ...b.img, kx: b.img.kx * w / b.width, ky: b.img.ky * h / b.height }; },
      fillRect(x, y, w, h) { c.grey.push({ x, y, w, h }); },
      save() {}, restore() {}, beginPath() {}, rect() {}, clip() {}, moveTo() {}, lineTo() {}, stroke() {},
    };
  }
  async convertToBlob() { return new Blob([JSON.stringify({ ...this.base, w: this.width, h: this.height, grey: this.grey })]); }
};

async function shoot(args) {
  const r = await ff.call('computer', { tabId: 1, ...args });
  if (r.error)
    throw new Error(r.error);
  return { text: r.text, img: JSON.parse(atob(r.content.find(c => c.type === 'image').data)) };
}
/** Where a rectangle of the viewport (CSS px) is in the image. */
const inImage = (img, r) => ({ x: (r.x - img.at.x) * img.kx, y: (r.y + page.scrollY - img.at.y) * img.ky, w: r.w * img.kx, h: r.h * img.ky });
const covers = (g, r) => g.x <= r.x + 0.5 && g.y <= r.y + 0.5 && g.x + g.w >= r.x + r.w - 0.5 && g.y + g.h >= r.y + r.h - 0.5;
function expectCovered(img, r, what) {
  const p = inImage(img, r);
  expect(img.grey.some(g => covers(g, p)), `${what} is at ${JSON.stringify(p)} in the image, but the grey boxes are ${JSON.stringify(img.grey)}`);
}

await ff.load();
const CARD = { x: 100, y: 100, w: 160, h: 24 };
const LEVELS = [0.3, 0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.33, 1.5, 1.7, 2, 3];

await test('a shown password or card number is greyed out at every zoom level', async () => {
  page.secrets = [CARD];
  for (const z of LEVELS) {
    ff.zoom = z;
    const { text, img } = await shoot({ action: 'screenshot' });
    expect(/greyed out/.test(text), text);
    expectCovered(img, CARD, `at ${z * 100}% the card field`);
  }
});

await test('the image has the size the tool reports at every zoom level', async () => {
  page.secrets = [];
  for (const z of LEVELS) {
    ff.zoom = z;
    const { text, img } = await shoot({ action: 'screenshot' });
    const [, w, h] = /\((\d+)x(\d+)\)/.exec(text).map(Number);
    expect(Math.abs(img.w - w) <= 2 && Math.abs(img.h - h) <= 2, `at ${z * 100}% the tool says ${w}x${h}, the image is ${img.w}x${img.h}`);
    // A point read off the image, turned back into CSS px the way clicks are, is the point it shows.
    expect(Math.abs(img.kx * css().width - w) <= 2, `at ${z * 100}% a coordinate at the right edge is off by ${Math.round(img.kx * css().width - w)} px`);
  }
});

await test('an embedded frame from an unapproved site is greyed out at 150%', async () => {
  ff.zoom = 1.5;
  page.frame = { x: 300, y: 50, w: 200, h: 100 };
  ff.frames.get(1).push({ frameId: 55, parentFrameId: 0, url: 'https://ads.test/' });
  const { text, img } = await shoot({ action: 'screenshot' });
  expect(/ads\.test/.test(text), text);
  expectCovered(img, page.frame, 'the frame');
  ff.frames.get(1).pop();
  page.frame = null;
});

await test('an unapproved frame that moves during the capture: one more try, then no image', async () => {
  ff.zoom = 1;
  page.secrets = [];
  page.frame = { x: 300, y: 50, w: 200, h: 100 };
  ff.frames.get(1).push({ frameId: 55, parentFrameId: 0, url: 'https://ads.test/' });
  let n = 0;
  onCapture = () => { if (n++ === 0) page.frame.y = 260; }; // the page finishes its layout
  const { img } = await shoot({ action: 'screenshot' });
  expect(n === 2, `captured ${n} times`);
  expectCovered(img, page.frame, 'the frame');
  onCapture = () => { page.frame.y += 40; }; // an ad that never stands still
  const r = await ff.call('computer', { tabId: 1, action: 'screenshot' });
  expect(/embedded frames .* kept moving/.test(r.error), r.error || 'a screenshot was returned');
  onCapture = () => {};
  ff.frames.get(1).pop();
  page.frame = null;
});

await test('an unapproved frame that jumps away and back while the picture is taken is noticed', async () => {
  page.frame = { x: 300, y: 50, w: 200, h: 100 };
  ff.frames.get(1).push({ frameId: 55, parentFrameId: 0, url: 'https://ads.test/' });
  const take = ff.capture;
  ff.capture = async (id, o) => {
    page.frame.y = 400;
    const img = await take(id, o);
    await new Promise(r => setTimeout(r, 30));
    page.frame.y = 50;
    return img;
  };
  const r = await ff.call('computer', { tabId: 1, action: 'screenshot' });
  ff.capture = take;
  expect(/kept moving/.test(r.error), r.error || 'a screenshot was returned');
  ff.frames.get(1).pop();
  page.frame = null;
});

await test('an unapproved frame far below the picture may move, one that comes into it may not', async () => {
  page.frame = { x: 0, y: 5000, w: 300, h: 250 };
  ff.frames.get(1).push({ frameId: 55, parentFrameId: 0, url: 'https://ads.test/' });
  let n = 0;
  onCapture = () => { n++; page.frame.y -= 30; }; // an ad above it grows
  await shoot({ action: 'screenshot' });
  expect(n === 1, `captured ${n} times`);
  onCapture = () => { page.frame.y = page.frame.y > 720 ? 600 : 5000; };
  const r = await ff.call('computer', { tabId: 1, action: 'screenshot' });
  expect(/kept moving/.test(r.error), r.error || 'a screenshot was returned');
  onCapture = () => {};
  ff.frames.get(1).pop();
  page.frame = null;
});

await test('the zoom action greys out the field too, in a scrolled page, with fractional regions', async () => {
  page.secrets = [CARD];
  page.scrollY = 333;
  for (const z of LEVELS) {
    ff.zoom = z;
    const { img } = await shoot({ action: 'zoom', region: [40.5, 60.25, 400.75, 200.5] });
    expectCovered(img, CARD, `at ${z * 100}% the card field`);
  }
  page.scrollY = 0;
});

await test('if Firefox stops multiplying by the zoom, images are scaled to size and still covered', async () => {
  zoomMultiplies = false;
  page.secrets = [CARD];
  for (const z of [0.67, 1, 1.5]) {
    ff.zoom = z;
    const { text, img } = await shoot({ action: 'screenshot' });
    const [, w, h] = /\((\d+)x(\d+)\)/.exec(text).map(Number);
    expect(Math.abs(img.w - w) <= 2 && Math.abs(img.h - h) <= 2, `the tool says ${w}x${h}, the image is ${img.w}x${img.h}`);
    expectCovered(img, CARD, `at ${z * 100}% the card field`);
  }
  zoomMultiplies = true;
});

await test('zooming while the picture is taken: it is taken again', async () => {
  ff.zoom = 1;
  let n = 0;
  onCapture = () => { if (n++ === 0) ff.zoom = 1.5; };
  const { img } = await shoot({ action: 'screenshot' });
  expect(n === 2, `captured ${n} times`);
  expectCovered(img, CARD, 'the card field');
  onCapture = () => { ff.zoom = ff.zoom === 1 ? 1.5 : 1; };
  const r = await ff.call('computer', { tabId: 1, action: 'screenshot' });
  expect(/zoom or window size kept changing/.test(r.error), r.error || 'a screenshot was returned');
  onCapture = () => {};
  ff.zoom = 1;
});

await test('an image of another shape than the page is refused', async () => {
  const real = ff.capture;
  ff.capture = async (id, o) => `data:image/${o.format};base64,` + btoa(JSON.stringify({ w: 600, h: 600, at: { x: 0, y: 0 }, kx: 1, ky: 1, grey: [] }));
  const r = await ff.call('computer', { tabId: 1, action: 'screenshot' });
  ff.capture = real;
  expect(/another shape/.test(r.error), r.error || 'a screenshot was returned');
});

finish();
