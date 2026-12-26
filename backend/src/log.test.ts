/** The time at the start of every entry in the process's log (#576).
 *
 *  Each case is a process of its own: importing `log.ts` changes the console and the way out for good, which
 *  is what it is for and what a test runner must not have done to it. `main.test.ts` boots the service itself.
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const LOG = join(import.meta.dirname, "log.ts");
/** the time in Singapore, whatever the zone of the machine the test runs on */
const TIME = String.raw`\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\+08:00`;

/** What a process that imports the log first, then does `code`, writes and how it ends. */
function run(code: string, env: Record<string, string> = {}) {
  const { stdout, stderr, status } = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", `await import(${JSON.stringify(LOG)});\n${code}`],
    { encoding: "utf8", timeout: 20_000, env: { PATH: process.env.PATH ?? "", TZ: "UTC", DISPLAY_TZ: "Asia/Singapore", ...env } },
  );
  return { out: stdout, err: stderr, code: status };
}

describe("the time at the start of every entry", () => {
  it("is before the words at every level, each still going where it went", () => {
    const { out, err } = run('console.log("one"); console.info("two"); console.debug("three"); console.warn("four"); console.error("five");');
    expect(out).toMatch(new RegExp(`^${TIME} one\n${TIME} two\n${TIME} three\n$`));
    expect(err).toMatch(new RegExp(`^${TIME} four\n${TIME} five\n${TIME} process exiting with code 0 \\(pid \\d+\\)\n$`));
  });

  it("is the time the entry was written, in DISPLAY_TZ", () => {
    const before = Math.floor(Date.now() / 1000) * 1000;
    const { out } = run('console.log("now");');
    const said = new Date(out.slice(0, 25).replace(" ", "T")).getTime();
    expect(said).toBeGreaterThanOrEqual(before);
    expect(said).toBeLessThanOrEqual(Date.now());
    expect(run('console.log("now");', { DISPLAY_TZ: "America/New_York" }).out).toMatch(/^\S+ \S+-0[45]:00 now\n$/);
  });

  it("is in the machine's own zone where DISPLAY_TZ names none it knows, or is not set", () => {
    expect(run('console.log("now");', { DISPLAY_TZ: "Nowhere/Land" }).out).toMatch(/^\S+ \S+\+00:00 now\n$/);
    expect(run('console.log("now");', { DISPLAY_TZ: "" }).out).toMatch(/^\S+ \S+\+00:00 now\n$/);
  });

  it("leaves a percent sign in a message as it is", () => {
    const { out } = run('console.log("100%s %d %% of", 7); console.log("%s");');
    expect(out).toMatch(new RegExp(`^${TIME} 100%s %d %% of 7\n${TIME} %s\n$`));
  });

  it("prints what is not a string as the console did, with one time for the whole entry", () => {
    const { err } = run('console.error("telegram send failed:", new TypeError("fetch failed")); console.error("rows", { a: [1, null] });');
    expect(err).toMatch(new RegExp(`^${TIME} telegram send failed: TypeError: fetch failed\n    at `));
    expect(err).toMatch(new RegExp(`\n${TIME} rows \\{ a: \\[ 1, null \\] \\}\n`));
    expect(err.match(new RegExp(TIME, "g"))).toHaveLength(3); // the two, and the way out
  });

  it("is on a warning Node prints, and on a trace a library asks for", () => {
    const { err } = run('console.trace("%s deprecated"); process.emitWarning("old thing", { code: "DEP1", detail: "use the new" });');
    expect(err).toMatch(new RegExp(`^${TIME} Trace: %s deprecated\n    at `));
    expect(err).toMatch(new RegExp(`\n${TIME} \\(node:\\d+\\) \\[DEP1\\] Warning: old thing\nuse the new\n`));
    expect(err.match(/old thing/g), "Node's own printer does not say it as well").toHaveLength(1);
  });

  it("is on what ends the process, thrown or rejected, and the last entry says it ended", () => {
    for (const [code, name] of [
      ['throw new Error("out");', "unhandledRejection|uncaughtException"],
      ['setTimeout(() => { throw new Error("out"); }, 0);', "uncaughtException"],
      ['void Promise.reject(new Error("out")); setTimeout(() => {}, 5000);', "unhandledRejection"],
    ] as const) {
      const { err, code: status } = run(code);
      expect(status).toBe(1);
      expect(err).toMatch(new RegExp(`^${TIME} FATAL (${name}) — exiting: Error: out\n`));
      expect(err).toMatch(new RegExp(`\n${TIME} process exiting with code 1 \\(pid \\d+\\)\n$`));
    }
  });
});
