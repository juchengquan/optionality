/** Settings' notes on the desk (the owner, 2026-12-23): each opens inside the window and closes on its
 *  own, with Settings left open. What they say is `__tests__/NextSettingsNotes.test.tsx`'s, and their
 *  contrast `NextReadable.test.tsx`'s. The phone's half is `NextSettingsNotes.iphone.test.tsx`. */
import { cleanup } from "@testing-library/react";
import { page } from "vitest/browser";
import { afterEach, describe, expect, it } from "vitest";

import { faultsOfNotes, GROUPS, openGroup } from "../testing/settingsNotes";

afterEach(() => {
  cleanup();
  document.cookie = "ui_arrangement=;path=/;max-age=0";
});

describe("a note on the desk", () => {
  it.each(GROUPS)("stays in the window and closes on its own, in %s", async (group) => {
    await page.viewport(1440, 900);
    expect(await faultsOfNotes(await openGroup("desk", group), group)).toEqual([]);
  }, 60_000);
});
