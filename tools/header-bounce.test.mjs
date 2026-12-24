/** The header during a browser's bounce past the end of the page (the owner, 2026-12-24: "when I scroll to
 *  the bottom, the top tab bar is not fixed"), in a real browser over the COMMITTED bundle, served as the
 *  live one is (`testing/dashboard.mjs`).
 *
 *  A bounce moves the finished picture and nothing the page can ask about — the header's own box reads 0
 *  all through it — so the header's lower edge is found in the picture. Only the whole browser bounces,
 *  and only when asked to; the headless shell the page's own suites run in never does. So each case first
 *  makes the same gesture with the page's rule taken away, and must see the header move: without that, a
 *  header that stays would say nothing. */
import { chromium, devices } from "playwright";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { DIST, serveDashboard } from "./testing/dashboard.mjs";
import { NOW, stubApi } from "./testing/ui-smoke.mjs";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const { defaultBrowserType: _, ...IPHONE } = devices["iPhone 13"];
const SIZES = { "a phone": IPHONE, "the desk": { viewport: { width: 1440, height: 600 } } };

let api, site, browser, reader;
beforeAll(async () => {
  api = await stubApi();
  site = await serveDashboard({ root: DIST, api: api.port });
  browser = await chromium.launch({ channel: "chromium", args: ["--enable-features=ElasticOverscroll"] });
  reader = await browser.newPage();
});
afterAll(async () => { await browser?.close(); site?.stop(); api?.close(); });

/** Where the header's lower edge is in a picture of the page, in CSS px from the top: the first change
 *  of colour down its left margin, where a header has no words. */
async function headerEdge(tab, scale) {
  const shot = `data:image/png;base64,${(await tab.screenshot()).toString("base64")}`;
  return await reader.evaluate(async (url) => {
    const im = new Image();
    im.src = url;
    await im.decode();
    const c = Object.assign(document.createElement("canvas"), { width: im.width, height: im.height });
    const g = c.getContext("2d");
    g.drawImage(im, 0, 0);
    const d = g.getImageData(3, 0, 1, im.height).data;
    const at = (n) => d[n * 4] + d[n * 4 + 1] + d[n * 4 + 2];
    for (let n = 1; n < im.height; n++) if (Math.abs(at(n) - at(n - 1)) > 12) return n;
    return -1;
  }, shot) / scale;
}

/** The furthest the header's edge went from where it rests, while a gesture pushes on past the end. */
async function lifted(tab, cdp, scale, source) {
  await tab.evaluate(() => window.scrollTo(0, 1e6));
  await tab.waitForTimeout(400);
  const rest = await headerEdge(tab, scale);
  expect(rest, "the header's edge, at rest").toBeGreaterThan(30);
  let done = false, most = 0;
  const gesture = cdp.send("Input.synthesizeScrollGesture", {
    x: 200, y: 330, yDistance: -300, speed: 300, gestureSourceType: source, preventFling: true,
  }).then(() => { done = true; });
  while (!done) most = Math.max(most, Math.abs(await headerEdge(tab, scale) - rest));
  await gesture;
  return most;
}

describe.each(Object.keys(SIZES))("a bounce past the end of the page, on %s", (size) => {
  it.each([["the book", "/opt/"], ["the account page", "/opt/account"]])("leaves %s's header where it is", async (_name, path) => {
    const context = await browser.newContext(SIZES[size]);
    try {
      const tab = await context.newPage();
      await tab.clock.setFixedTime(new Date(NOW));
      await tab.goto(`http://127.0.0.1:${site.port}${path}`);
      await tab.locator(".nx-head").waitFor();
      await tab.waitForTimeout(900);
      const cdp = await context.newCDPSession(tab);
      const [scale, source] = size === "a phone" ? [IPHONE.deviceScaleFactor, "touch"] : [1, "mouse"];
      const off = await tab.addStyleTag({ content: "html { overscroll-behavior-y: auto !important; }" });
      const without = await lifted(tab, cdp, scale, source);
      await off.evaluate((s) => s.remove());
      await tab.waitForTimeout(500);
      const now = await lifted(tab, cdp, scale, source);
      expect(without, "the same gesture without the page's rule moves it").toBeGreaterThan(2);
      expect(now).toBeLessThan(0.5);
    } finally {
      await context.close();
    }
  });
});
