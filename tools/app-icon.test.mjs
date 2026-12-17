/** The dashboard's icon and manifest: the tab's icon, the iPhone home screen's, and the manifest that
 *  opens it full screen from there. Held against what is actually served, as `first-load.test.mjs`
 *  holds the bundle: the COMMITTED `frontend/dist`, served by the real `deploy/Caddyfile` behind a
 *  front site that strips `/opt` (`testing/dashboard.mjs`).
 *
 *  Caddy sends every path it has no file for to `index.html` with a 200, so a link to a file the
 *  build never wrote still "loads" — the page's HTML, as an icon. Each URL is therefore held to the
 *  file in `dist`, byte for byte. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { DIST, ROOT, get, serveDashboard } from "./testing/dashboard.mjs";
import { renderTouchIcon, samePixels, TOUCH_SVG } from "./touch-icon.mjs";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const BASE = "/opt/";
const PAGES = ["/opt/", "/opt/account"];

/** What each link says it is, the file `dist` holds for it, and the type it must be served as. */
const FILES = {
  icon: { file: "favicon.svg", type: "image/svg+xml" },
  "apple-touch-icon": { file: "apple-touch-icon.png", type: "image/png" },
  // Caddy has no type for `.webmanifest` and says text/plain. A browser reads a manifest whatever
  // its type (the manifest spec checks none), so the Caddyfile was left alone; recorded here so a
  // change either way is seen.
  manifest: { file: "manifest.webmanifest", type: "text/plain" },
};

let served, port;
beforeAll(async () => { served = await serveDashboard(); ({ port } = served); });
afterAll(() => { served?.stop(); });

const html = async (page) => (await get(port, page, null)).body.toString("utf8");
const linkOf = (text, rel) => text.match(new RegExp(`<link rel="${rel}"[^>]*>`))?.[0] ?? null;
const attr = (tag, name) => tag?.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1] ?? null;
const meta = (text, name) => attr(text.match(new RegExp(`<meta name="${name}"[^>]*>`))?.[0], "content");

describe("each page's HTML", () => {
  it("links the icon, the home screen's icon and the manifest, each at the page's base", async () => {
    for (const page of PAGES) {
      const text = await html(page);
      for (const [rel, { file }] of Object.entries(FILES)) {
        expect(attr(linkOf(text, rel), "href"), `${page}: <link rel="${rel}">`).toBe(`${BASE}${file}`);
      }
      expect(attr(linkOf(text, "icon"), "type"), page).toBe("image/svg+xml");
    }
  });

  it("names the home screen's app and keeps the status bar out of the page", async () => {
    for (const page of PAGES) {
      const text = await html(page);
      expect(meta(text, "apple-mobile-web-app-title"), page).toBe("optionality");
      // "default": the status bar keeps its own space, so the sticky header is never under it
      expect(meta(text, "apple-mobile-web-app-status-bar-style"), page).toBe("default");
    }
  });
});

describe("each file the pages link", () => {
  it("is the file in dist, not index.html, served as its own type", async () => {
    const page = readFileSync(join(DIST, "index.html"));
    for (const { file, type } of Object.values(FILES)) {
      const res = await get(port, `${BASE}${file}`, null);
      expect(res.status, file).toBe(200);
      expect(res.body.equals(page), `${file} answered with index.html`).toBe(false);
      expect(res.body.equals(readFileSync(join(DIST, file))), file).toBe(true);
      expect(res.type?.split(";")[0], file).toBe(type);
    }
  });

  it("is re-read on every load, as the page is: no-store, since only /assets/ carries a hash", async () => {
    for (const { file } of Object.values(FILES)) {
      expect((await get(port, `${BASE}${file}`, "zstd")).cache, file).toBe("no-store");
    }
  });

  it("both icons are drawn on #1f6b43, exactly: a shade off would pass the PNG's pixel comparison", () => {
    for (const svg of ["frontend/public/favicon.svg", "frontend/icon/touch.svg"]) {
      const rects = [...readFileSync(join(ROOT, svg), "utf8").matchAll(/<rect\b[^>]*>/g)].map(([tag]) => attr(tag, "fill"));
      expect(rects, svg).toEqual(["#1f6b43"]);
    }
  });

  it("the tab's icon carries lucide's licence", () => {
    expect(readFileSync(join(DIST, "favicon.svg"), "utf8")).toMatch(/Lucide.*ISC License/);
  });
});

describe("the manifest", () => {
  let manifest, at;
  beforeAll(async () => {
    at = new URL(`http://127.0.0.1:${port}${BASE}manifest.webmanifest`);
    manifest = JSON.parse((await get(port, at.pathname, null)).body.toString("utf8"));
  });

  it("names the app, opens the book full screen, and in flock's colours", () => {
    expect(manifest).toMatchObject({
      name: "optionality", short_name: "optionality", display: "standalone",
      theme_color: "#1f6b43", background_color: "#faf9f5",
    });
  });

  it("starts at the book and scopes the page's base, so the account page opens inside it", () => {
    // resolved against the manifest's own URL, as a browser does, so it holds under any base
    expect(new URL(manifest.start_url, at).pathname).toBe(BASE);
    const scope = new URL(manifest.scope, at).pathname;
    expect(scope).toBe(BASE);
    for (const page of PAGES) expect(page.startsWith(scope), page).toBe(true);
  });

  it("lists the SVG and the 180 PNG, each a file that is served", async () => {
    expect(manifest.icons).toEqual([
      { src: "favicon.svg", sizes: "any", type: "image/svg+xml" },
      { src: "apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ]);
    for (const icon of manifest.icons) {
      const path = new URL(icon.src, at).pathname;
      const res = await get(port, path, null);
      expect(res.status, path).toBe(200);
      expect(res.body.equals(readFileSync(join(DIST, path.slice(BASE.length)))), path).toBe(true);
    }
  });
});

describe("the home screen's PNG", () => {
  const png = () => readFileSync(join(ROOT, "frontend/public/apple-touch-icon.png"));

  it("is 180 by 180", () => {
    // the IHDR chunk's width and height, at bytes 16 and 20 of every PNG
    expect([png().readUInt32BE(16), png().readUInt32BE(20)]).toEqual([180, 180]);
  });

  it("is touch.svg rendered: `node tools/touch-icon.mjs` makes it again", async () => {
    expect(await samePixels(await renderTouchIcon(readFileSync(TOUCH_SVG, "utf8")), png())).toBe(true);
  });
});
