/** The way out to the SPX reports and back (#554), in a real browser over the COMMITTED bundle, served
 *  as the live one is (`testing/dashboard.mjs`) with a page of the test's own at `/spx/`.
 *
 *  Only a browser that really leaves the page can say it: the phone's row is inside Settings, whose
 *  sheet holds a history entry of its own (`useDismissOnBack`), so a plain link left book, sheet,
 *  reports — and Back then showed Settings still open, or the book with an entry under it whose Back
 *  did nothing. Each test starts from a page BEFORE the book, so "no Back that does nothing" is
 *  measured: one more Back has to land there.
 *
 *  Both ways a browser brings the book back are walked: loaded again, and restored from memory (the
 *  back-forward cache), which Playwright's Chromium turns off unless it is asked not to. The live page is
 *  served `no-store`, which keeps some browsers from ever restoring it; that header is taken off
 *  for the second, so that both ends are held whichever a browser does. */
import { chromium, devices } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { serveDashboard } from "./testing/dashboard.mjs";
import { NOW, stubApi } from "./testing/ui-smoke.mjs";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const { defaultBrowserType: _, ...IPHONE } = devices["iPhone 13"];
const DESK = { viewport: { width: 1280, height: 900 } };
const html = (path, title) => `\thandle ${path} {\n\t\theader Content-Type text/html\n\t\trespond "<title>${title}</title><h1>${title}</h1>"\n\t}\n`;
const OTHERS = html("/before/*", "before") + html("/spx/*", "reports");

let api, context;
const servers = {}, browsers = {};
beforeAll(async () => {
  api = await stubApi();
  servers.again = await serveDashboard({ api: api.port, front: OTHERS });
  servers.memory = await serveDashboard({ api: api.port, front: `${OTHERS}\theader /opt/ {\n\t\t-Cache-Control\n\t\tdefer\n\t}\n` });
  browsers.again = await chromium.launch();
  // the whole browser: the headless shell the other suites open has no such cache to ask for. The one
  // `playwright install chromium` installs both
  browsers.memory = await chromium.launch({ channel: "chromium", ignoreDefaultArgs: ["--disable-back-forward-cache"] });
});
afterEach(async () => { await context?.close(); context = undefined; });
afterAll(async () => {
  for (const b of Object.values(browsers)) await b.close();
  for (const s of Object.values(servers)) s.stop();
  api?.close();
});

/** The book, opened after another page, with every request this tab makes kept. */
async function openBook(how, device) {
  context = await browsers[how].newContext(device);
  const tab = await context.newPage();
  const asked = [];
  context.on("request", (r) => asked.push(new URL(r.url()).pathname));
  const origin = `http://127.0.0.1:${servers[how].port}`;
  await tab.goto(`${origin}/before/`);
  await tab.clock.setFixedTime(new Date(NOW));
  await tab.goto(`${origin}/opt/`);
  await tab.locator(".nx-head").waitFor();
  // which document this is, and how it was shown last: lost when the book is loaded again
  await tab.evaluate(() => {
    window.sameDocument = true;
    window.addEventListener("pageshow", (e) => { window.restored = e.persisted; });
  });
  return { tab, asked };
}

const settings = (tab) => tab.getByRole("dialog", { name: "Settings" });
const row = (tab) => settings(tab).getByRole("link", { name: "Reports", exact: true });
const openSettings = async (tab) => {
  await tab.getByRole("button", { name: "settings", exact: true }).click();
  await settings(tab).getByRole("button", { name: "Done" }).waitFor();
};
const path = (tab) => new URL(tab.url()).pathname;
/** One press of the browser's Back, and what is then shown. */
async function back(tab) {
  await tab.goBack({ waitUntil: "commit" });
  return path(tab);
}

/** Back from the reports: the book, Settings closed, and nothing left under it. */
async function backToTheBook(tab, how) {
  expect(await tab.title()).toBe("reports");
  expect(await back(tab)).toBe("/opt/");
  await tab.locator(".nx-head").waitFor();
  // the precondition: it did come back the way this test is about
  expect(await tab.evaluate(() => [window.sameDocument ?? false, window.restored ?? false]))
    .toEqual(how === "memory" ? [true, true] : [false, false]);
  await expect.poll(() => settings(tab).count()).toBe(0);
  // opened and closed again, as after any visit
  await openSettings(tab);
  await settings(tab).getByRole("button", { name: "Done" }).click();
  await expect.poll(() => settings(tab).count()).toBe(0);
  await expect.poll(() => tab.evaluate(() => window.history.state?.panel ?? false)).toBe(false);
  expect(await back(tab), "a Back that did nothing").toBe("/before/");
}

describe.each([["again", "loaded again"], ["memory", "restored from memory"]])("the phone's row, the book %s", (how, words) => {
  it(`comes back in one Back with Settings closed, ${words}`, async () => {
    const { tab, asked } = await openBook(how, IPHONE);
    await openSettings(tab);
    await tab.waitForTimeout(500);
    expect(asked.filter((p) => p.startsWith("/spx")), "asked for before it was pressed").toEqual([]);
    await row(tab).tap();
    await tab.waitForURL("**/spx/");
    await backToTheBook(tab, how);
  });

  // the sheet's own back() is on its way as the row is pressed: neither may take the other's place.
  // Pressed twice at once, while it is certainly awaited; and once a frame later, when it may have
  // landed — a second press then is a link pressed twice, which starts its navigation again
  it(`leaves and comes back the same while Settings is already closing, ${words}`, async () => {
    const { tab, asked } = await openBook(how, IPHONE);
    for (const frames of [0, 1]) {
      asked.length = 0;
      await openSettings(tab);
      await tab.evaluate(async (wait) => {
        const sheet = document.querySelector('[role="dialog"]');
        const link = sheet.querySelector('a[href="/spx/"]');
        [...sheet.querySelectorAll("button")].find((b) => b.textContent === "Done").click();
        for (let i = 0; i < wait; i++) await new Promise((r) => requestAnimationFrame(r));
        link.click();
        if (wait === 0) link.click();
      }, frames).catch((e) => { if (!/context was destroyed|navigation/i.test(e.message)) throw e; });
      await tab.waitForURL("**/spx/");
      expect(asked.filter((p) => p === "/spx/"), "gone to more than once").toHaveLength(1);
      if (frames === 0) { expect(await back(tab)).toBe("/opt/"); await tab.locator(".nx-head").waitFor(); }
    }
    // the document marked on opening is the one the last press left only when it was restored
    if (how === "again") await backToTheBook(tab, how);
    else {
      expect(await back(tab)).toBe("/opt/");
      await tab.locator(".nx-head").waitFor();
      await expect.poll(() => settings(tab).count()).toBe(0);
      expect(await back(tab), "a Back that did nothing").toBe("/before/");
    }
  });
});

it.each([["⌘ or Ctrl", { modifiers: ["ControlOrMeta"] }], ["the middle button", { button: "middle" }]])(
  "a press of the phone's row with %s opens a tab of its own, and leaves the book and Settings as they were", async (_, press) => {
    const { tab } = await openBook("again", IPHONE);
    await openSettings(tab);
    const [opened] = await Promise.all([context.waitForEvent("page"), row(tab).click(press)]);
    await opened.waitForURL("**/spx/");
    expect(path(tab)).toBe("/opt/");
    expect(await settings(tab).count()).toBe(1);
    // Settings still has its entry: Back closes it and stays on the book
    expect(await back(tab)).toBe("/opt/");
    await expect.poll(() => settings(tab).count()).toBe(0);
    expect(await tab.evaluate(() => window.sameDocument)).toBe(true);
  });

it.each([["again", "loaded again"], ["memory", "restored from memory"]])("the desk's button goes there in the same tab, and one Back returns, the book %s", async (how) => {
  const { tab, asked } = await openBook(how, DESK);
  await tab.waitForTimeout(500);
  expect(asked.filter((p) => p.startsWith("/spx")), "asked for before it was pressed").toEqual([]);
  await tab.getByRole("link", { name: "reports", exact: true }).click();
  await tab.waitForURL("**/spx/");
  expect(context.pages()).toHaveLength(1);
  await backToTheBook(tab, how);
});
