import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** The owner's cap on test workers (2026-12-17), read as vitest itself settles it from each config.
 *  Asked of vitest and not of the config's own number, because since vitest 4 it reads
 *  `VITEST_MAX_WORKERS` after the config and puts it in place of `maxWorkers`: a 2 gave the browser
 *  suite four tabs, and a 0 or a word lifted the cap altogether (review of #543). */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The workers of each of a config's projects: the browser suite has two, run side by side. */
const workers = (pkg, config, asked) => {
  const script = `import { createVitest } from "vitest/node";
    const v = await createVitest("test", { config: ${JSON.stringify(config)}, watch: false });
    console.log("CAP " + JSON.stringify(v.projects.map((p) => p.config.maxWorkers)));
    process.exit(0);`;
  const { VITEST_MAX_WORKERS: _, ...env } = process.env;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: join(ROOT, pkg), encoding: "utf8", timeout: 30_000, // a hung child fails, never hangs the check
    env: asked === undefined ? env : { ...env, VITEST_MAX_WORKERS: asked },
  });
  const said = /^CAP (.*)$/m.exec(r.stdout);
  if (!said) throw new Error(`no answer from ${pkg}/${config}: ${r.error ?? r.stderr}`);
  return JSON.parse(said[1]);
};

describe("the cap on test workers", () => {
  const ASKED = [[undefined, 2], ["1", 1], ["4", 4], ["0", 2], ["many", 2]];

  for (const [pkg, config] of [["typescript", "vitest.config.ts"], ["backend", "vitest.config.ts"], ["frontend", "vitest.config.ts"]])
    it(`${pkg}: two, or the whole number asked for`, () => {
      for (const [asked, n] of ASKED) expect(workers(pkg, config, asked), `asked for ${asked}`).toEqual([n]);
    }, 60_000);

  it("the browser suite: half to each of its two instances, never under one", () => {
    for (const [asked, n] of [...ASKED, ["2", 2]]) {
      const each = Math.max(1, n / 2);
      expect(workers("frontend", "vitest.browser.config.ts", asked), `asked for ${asked}`).toEqual([each, each]);
    }
  }, 60_000);
});
