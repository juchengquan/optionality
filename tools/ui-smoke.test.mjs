/** The fast track's smoke check (`tools/testing/ui-smoke.mjs`) run against the committed bundle, and
 *  against copies of it broken the ways a hurried change breaks a page: a check that passed those
 *  would send them to the live address. */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, test } from "vitest";

import { DIST } from "./testing/dashboard.mjs";
import { smoke } from "./testing/ui-smoke.mjs";

const made = [];
afterEach(() => { for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true }); });

/** The committed build with its page rewritten by `change`. */
function broken(change) {
  const dir = mkdtempSync(join(tmpdir(), "ui-smoke-build-"));
  made.push(dir);
  cpSync(DIST, dir, { recursive: true });
  const page = join(dir, "index.html");
  const [was, now] = [readFileSync(page, "utf8")].flatMap((html) => [html, change(html)]);
  expect(now, "the fixture broke nothing").not.toBe(was);
  writeFileSync(page, now);
  return dir;
}

async function run(root, pages) {
  const lines = [];
  const failed = await smoke(root, (line) => lines.push(line), pages);
  const shots = lines.at(-1).replace("screenshots: ", "");
  made.push(shots);
  return { failed, verdicts: lines.filter((l) => /^(PASS|FAIL) /.test(l)) };
}

test("passes the committed build: both pages, desk and iPhone, light and dark", async () => {
  const { failed, verdicts } = await run(DIST);
  expect(verdicts.filter((l) => !l.endsWith(": clean"))).toEqual([]);
  expect(verdicts).toHaveLength(8);
  expect(failed).toBe(0);
}, 120_000);

test("fails a page that logs an error, and one wider than its screen", async () => {
  const { failed, verdicts } = await run(broken((html) => html.replace("</head>",
    `<script>console.error("the smoke test's own error")</script><style>body::after{content:"";display:block;width:3000px;height:1px}</style></head>`)), ["account"]);
  expect(failed).toBe(4);
  for (const line of verdicts) {
    expect(line).toContain("the smoke test's own error");
    expect(line).toContain("sideways as opened: 3000px wide");
  }
}, 120_000);

test("fails a build made for another address, which the test's own server would draw", async () => {
  const { failed, verdicts } = await run(broken((html) => html.replaceAll("/opt/assets/", "/assets/")), ["account"]);
  expect(failed).toBe(4);
  for (const line of verdicts) {
    expect(line).toContain("asked for outside /opt/: /assets/");
    expect(line).toContain("the account's own content was not drawn");
  }
}, 120_000);
