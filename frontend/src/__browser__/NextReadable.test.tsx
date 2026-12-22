/** Every word the desk draws, in every place and state of it, at the 4.5:1 small text needs against the
 *  ground it is on, fading counted (`readable.tsx`; 2026-12-22, when an opened "delete…" was 1.8:1).
 *  The phone's half is `NextReadable.iphone.test.tsx`. */
import { commands, page } from "@vitest/browser/context";
import { afterEach, describe, expect, it } from "vitest";

import { computedGround } from "./outcomes";
import { clearPage, deleteColours, unreadableWords } from "../testing/readable";

afterEach(async () => {
  clearPage();
  await commands.reducedMotion("no-preference");
  await commands.colorScheme("light");
  await page.viewport(1280, 900);
});

describe("every word on the desk is readable where it is drawn", () => {
  for (const scheme of ["light", "dark"] as const) {
    it(`in the ${scheme} scheme`, async () => {
      await page.viewport(1440, 900);
      expect(await unreadableWords("desk", scheme)).toEqual([]);
    }, 60_000);
  }
});

/** One colour for deleting, everywhere (the owner, 2026-12-22): the destructive red, as words where a
 *  question follows — on the soft ground an open button is drawn on — and solid where it is done. */
it("draws every delete in the one red, its last button solid", async () => {
  await page.viewport(1440, 900);
  await commands.reducedMotion("reduce");
  const drawn = await deleteColours("desk");
  const [red, ink, open] = ["var(--destructive)", "var(--destructive-foreground)", "var(--muted)"].map(computedGround);
  expect(drawn).toEqual({
    "a rule's delete…": [red, open], "a rule's delete it": [ink, red],
    "a holding's delete…": [red, open], "a holding's delete it": [ink, red],
    "a Reference's delete it": [ink, red],
  });
}, 30_000);
