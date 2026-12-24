import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { devices } from "playwright";
import { playwright } from "@vitest/browser-playwright";
import type { BrowserCommand } from "vitest/node";
import { defineConfig } from "vitest/config";

/** Switch the page between the light and the dark scheme. The redesign is read at night (ADR 0023,
 *  "dark first"), so its colours are measured in BOTH schemes, and the browser context is the only
 *  thing that can set `prefers-color-scheme`. A test calls it as `commands.colorScheme("dark")`. */
const colorScheme: BrowserCommand<["light" | "dark"]> = async (context, scheme) => {
  const { page } = context as unknown as { page: { emulateMedia: (o: object) => Promise<void> } };
  await page.emulateMedia({ colorScheme: scheme });
};

/** Ask for less motion, as a reader's system setting does: the guards on animation are CSS media
 *  queries, so only the browser context can set one. A test calls it as `commands.reducedMotion("reduce")`. */
const reducedMotion: BrowserCommand<["reduce" | "no-preference"]> = async (context, value) => {
  const { page } = context as unknown as { page: { emulateMedia: (o: object) => Promise<void> } };
  await page.emulateMedia({ reducedMotion: value });
};

/** Take the mouse off the page, so nothing is under it: `pointer.setup.ts` calls it before every test.
 *  Outside the screen, because the page's own corner still has something drawn in it. */
const mouseAway: BrowserCommand<[]> = async (context) => {
  const { page } = context as unknown as { page: { mouse: { move: (x: number, y: number) => Promise<void> } } };
  await page.mouse.move(-1, -1);
};

// The cap on workers, a whole number of at least 1, or 2: the Makefile's tools run reads it the same
// way. Taken OUT of the environment here, because since vitest 4 it reads this variable itself, after
// this file, and puts it in place of `maxWorkers` whatever it says: `tools/worker-cap.test.mjs`.
const asked = Number(process.env.VITEST_MAX_WORKERS);
const workers = Number.isInteger(asked) && asked >= 1 ? asked : 2;
delete process.env.VITEST_MAX_WORKERS;

/** The small suite that needs a real layout engine.
 *
 *  jsdom has none, so it cannot answer the only question this mechanism raises: does the
 *  right set of columns actually survive at this width, with this text size, with this
 *  data in it. Everything else stays in the fast jsdom suite — asserting a request body
 *  does not need a browser. See ADR 0008.
 *
 *  Deliberately NOT given `env: { TZ: "UTC" }` like the jsdom config. That setting reaches the Node
 *  side and not the browser context, so it would read as a guarantee while guaranteeing nothing.
 *  This suite was instead CHECKED to be zone-independent — all 103 pass under TZ=America/New_York
 *  — because it asserts geometry and one `/fetched at/` regex, never a wall clock. A test here that
 *  needs a fixed zone must set it on the Playwright context, not on the process.
 */
export default defineConfig({
  // WITHOUT this the utilities do not exist and every measurement is of unstyled
  // markup — which looks like passing tests and is worth nothing
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // Vite pre-bundles the dependencies it finds by scanning the suite's entry files, and it finds
  // those through `include` — which is empty below on purpose. Without naming them here nothing was
  // pre-bundled, every dependency was discovered mid-run, and the reload that follows failed ten
  // files on every run from a cold cache (measured 2026-11-10, twice; main's config: no reload).
  optimizeDeps: { entries: ["src/__browser__/**/*.test.tsx"] },
  test: {
    // At most two test tabs in all (VITEST_MAX_WORKERS overrides, a whole number of at least 1): the
    // two instances below each get a pool of their own, run at the same time, so each takes half —
    // one tab each by default. vitest's default is one per core but one, 11 here, per instance; on
    // 2026-12-17 suites side by side beside another project's check took this machine's load to 43,
    // and the owner capped every run.
    maxWorkers: Math.max(1, Math.floor(workers / 2)),
    // EMPTY, deliberately: each instance below names its own files. An instance's list is merged
    // INTO this one, not put in its place — with the suite's pattern here every desktop test ran
    // a second time under the iPhone profile, and with nothing here vitest's own default pattern
    // was merged in and both instances ran the jsdom suite as well (measured, 2026-11-10).
    include: [],
    // the session pinned for every test, so a page that follows New York's clock measures the same
    // whenever the suite runs (#371); a test outside the session pins its own. And the jsdom suite's
    // duplicate-key guard (#368): the same page, drawn from this suite's own books.
    // And Geist loaded before each test (`fonts.setup.ts`), so nothing measures the face `swap`
    // draws while it arrives.
    // And the mouse taken off the page before each test (`pointer.setup.ts`, #567), so none starts
    // with something under it that the last one clicked.
    // And `settle.setup.ts` first: the instruments `settle()` reads (every fake fetch and every
    // timer the page sets), installed before anything a test file runs.
    setupFiles: ["src/__browser__/settle.setup.ts", "src/__browser__/session.setup.ts", "src/__browser__/fonts.setup.ts", "src/__browser__/pointer.setup.ts", "src/testing/keys.setup.ts", "src/testing/zone.setup.ts"],
    browser: {
      enabled: true,
      provider: playwright(),
      headless: true,
      commands: { colorScheme, reducedMotion, mouseAway },
      // Two instances of the one browser. The second is an iPhone as Playwright profiles it —
      // `isMobile`, touch, its user agent and its 390px width — and runs only the `.iphone.` files:
      // ADR 0023 has the redesign measured "at an iPhone profile", because a 390px desktop window
      // is not a phone (it has a fine pointer and hover, and no viewport meta to honour). Kept to
      // its own files so every existing test still runs once, at the desktop it was written for.
      instances: [
        {
          browser: "chromium",
          include: ["src/__browser__/**/*.test.tsx"],
          exclude: ["**/node_modules/**", "src/__browser__/**/*.iphone.test.tsx"],
        },
        {
          browser: "chromium", name: "iphone",
          include: ["src/__browser__/**/*.iphone.test.tsx"],
          // Chromium, not the profile's WebKit: the suite has one browser installed, and what is
          // measured here is layout and touch emulation, which Chromium does from these options
          provider: playwright({ contextOptions: { ...devices["iPhone 13"], defaultBrowserType: undefined } as never }),
          viewport: devices["iPhone 13"].viewport,
          // No picture of a failed test here: it is of the whole page, and one taller than the screen
          // turns the tab's touch emulation off for every file after it, so one failure became two (#567)
          screenshotFailures: false,
        },
      ],
    },
  },
});
