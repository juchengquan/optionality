/** Every browser test starts with Geist loaded (review of #505, 2026-12-17). The page draws in the
 *  system face until Geist arrives (`font-display: swap`, `shared/app.css`), and a test that measured
 *  in that gap measured the wrong face: 41 of `NextDesk`'s 71 tests started before it had. So each
 *  waits here for the weights the page sets — one variable file holds them all, but asking for each
 *  says what is used — and then for every font the document is loading.
 *
 *  Before EACH test rather than once: the faces are declared by the CSS a test file imports, which
 *  is evaluated after a setup file's top level, and a file that imports none declares no Geist,
 *  where `load` resolves at once to nothing. */
import { beforeEach } from "vitest";

const WEIGHTS = [400, 500, 600, 650, 700];

beforeEach(async () => {
  await Promise.all(WEIGHTS.map((w) => document.fonts.load(`${w} 16px "Geist Variable"`)));
  await document.fonts.ready;
});
