/** Settings' notes on a phone (the owner, 2026-12-23), under Playwright's iPhone profile and on the
 *  narrowest one, 320px: each opens inside the screen and closes on its own, with Settings left open,
 *  and its icon is a finger's 44pt. The desk's half is `NextSettingsNotes.test.tsx`. */
import { cleanup } from "@testing-library/react";
import { page } from "vitest/browser";
import { afterEach, describe, expect, it } from "vitest";

import { faultsOfNotes, GROUPS, icons, openGroup } from "../testing/settingsNotes";
import { tooSmall } from "./targets";

afterEach(async () => {
  cleanup();
  document.cookie = "ui_arrangement=;path=/;max-age=0";
  await page.viewport(390, 664);
});

describe.each([[390, 664], [320, 568]] as const)("a note on a phone %s wide", (width, height) => {
  it.each(GROUPS)("stays on the screen and closes on its own, in %s", async (group) => {
    await page.viewport(width, height);
    const sheet = await openGroup("phone", group);
    expect(document.documentElement.clientWidth).toBe(width);
    expect(tooSmall(icons())).toEqual([]);
    expect(await faultsOfNotes(sheet, group)).toEqual([]);
  }, 60_000);
});
