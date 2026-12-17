/** The suite measures the page in Geist (2026-12-17), so every test starts with it LOADED
 *  (`fonts.setup.ts`): without that, a test that measured before the file arrived measured the
 *  system face, which `swap` draws in the meantime, and nothing said so (review of #505: 41 of
 *  `NextDesk`'s 71 tests started with Geist unloaded). A file of its own, so its first test runs in
 *  a document no earlier test has loaded the font into. */
import { describe, expect, it } from "vitest";

import "../next.css";

const geist = () => [...document.fonts].filter((f) => f.family.replace(/"/g, "") === "Geist Variable");

describe("the suite's fonts", () => {
  it("starts a test with Geist declared and loaded, before the test has drawn or waited for anything", () => {
    expect(geist().length, "Geist is declared").toBeGreaterThan(0);
    // the latin subset, whose range starts at U+0000: the one the page's words are drawn from
    expect(geist().filter((f) => f.status === "loaded" && f.unicodeRange.startsWith("U+0-FF,"))).toHaveLength(1);
  });
});
