/** Every browser test starts with the mouse over nothing, and an iPhone test with its touch (#567).
 *
 *  A tab runs several files one after another, and the browser keeps the mouse where the last
 *  `userEvent` click or hover left it, across files. Whatever the next page draws there takes its
 *  `:hover` colours, on the iPhone too, since most of those rules ask for no `(hover: hover)`:
 *  `NextRuleWrites.iphone` ended with a click at the height of the Settings sheet's fourth row, and
 *  `NextLayout.iphone`, run next, found that row's background unlike the fifth's. Vitest orders the
 *  files by how the last run went, so it came and went.
 *
 *  Before EACH test, as in `session.setup.ts`, so a test alone measures what it measures in the suite. */
import { beforeEach } from "vitest";
import { commands } from "vitest/browser";

declare module "vitest/browser" {
  interface BrowserCommands {
    mouseAway: () => Promise<void>;
  }
}

beforeEach(async () => {
  await commands.mouseAway();
  // A screenshot taller than the screen turns the tab's touch emulation off, and nothing turns it on
  // again: without this, every later file measures a desktop 390px wide and fails for no reason of its own
  if (/iPhone/.test(navigator.userAgent) && !matchMedia("(pointer: coarse)").matches) {
    throw new Error("This tab has lost its touch emulation, so it is no longer an iPhone. An earlier test lost it, "
      + "not this one: look for a screenshot taller than the screen (`screenshotFailures` in vitest.browser.config.ts).");
  }
});
