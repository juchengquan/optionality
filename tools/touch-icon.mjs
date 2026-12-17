/** The iPhone home screen's icon, `frontend/public/apple-touch-icon.png`, rendered from its source,
 *  `frontend/icon/touch.svg`, at 180 by 180 in Playwright's Chromium — the browser `make
 *  playwright-chromium` installs, so the PNG is made again with nothing this repository does not
 *  already have. iOS wants a PNG there and draws no SVG; the tab's icon, `public/favicon.svg`, is an
 *  SVG of its own (32px, with lucide's licence inside), not this one.
 *
 *  `node tools/touch-icon.mjs` writes the PNG; `app-icon.test.mjs` holds the committed one to a fresh
 *  render, pixel for pixel within a shade, so a changed SVG with a stale PNG fails. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const TOUCH_SVG = join(ROOT, "frontend/icon/touch.svg");
export const TOUCH_PNG = join(ROOT, "frontend/public/apple-touch-icon.png");
const SIZE = 180;

async function withPage(run) {
  const browser = await chromium.launch();
  try {
    return await run(await browser.newPage({ viewport: { width: SIZE, height: SIZE }, deviceScaleFactor: 1 }));
  } finally {
    await browser.close();
  }
}

/** The SVG's text drawn at 180 by 180, as a PNG. */
export function renderTouchIcon(svg) {
  return withPage(async (page) => {
    await page.setContent(`<style>* { margin: 0 }</style>${svg}`);
    return page.locator("svg").screenshot();
  });
}

/** Whether two PNGs draw the same picture: the same size, and no channel of any pixel more than
 *  `shade` apart — slack for a Chromium whose antialiasing moved a little, never for a changed icon. */
export function samePixels(a, b, shade = 8) {
  return withPage((page) => page.evaluate(async ([a, b, shade]) => {
    const pixels = async (base64) => {
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      return { w: image.width, h: image.height, data: context.getImageData(0, 0, image.width, image.height).data };
    };
    const [x, y] = [await pixels(a), await pixels(b)];
    if (x.w !== y.w || x.h !== y.h) return false;
    return x.data.every((v, i) => Math.abs(v - y.data[i]) <= shade);
  }, [a.toString("base64"), b.toString("base64"), shade]));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(TOUCH_PNG, await renderTouchIcon(readFileSync(TOUCH_SVG, "utf8")));
  console.log(`wrote ${TOUCH_PNG}`);
}
