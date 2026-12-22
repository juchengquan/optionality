import { defineConfig } from "vitest/config";

// The cap on workers, a whole number of at least 1, or 2: the Makefile's tools run reads it the same
// way. Taken OUT of the environment here, because since vitest 4 it reads this variable itself, after
// this file, and puts it in place of `maxWorkers` whatever it says: `tools/worker-cap.test.mjs`.
const asked = Number(process.env.VITEST_MAX_WORKERS);
const workers = Number.isInteger(asked) && asked >= 1 ? asked : 2;
delete process.env.VITEST_MAX_WORKERS;

export default defineConfig({
  test: {
    // At most two test workers (VITEST_MAX_WORKERS overrides): vitest's default is one per core
    // but one, 11 here, and two suites run side by side beside another project's check took this
    // machine's load to 43 on 2026-12-17. The owner's cap; the suite is slower and the machine usable.
    maxWorkers: workers,
    // The domain counts an option's life from New York's calendar day, so a date test is only
    // meaningful if the machine's own zone is known. Pinning it to UTC means the suite reads the
    // same on the owner's machine as in any other, and a port that quietly used the local zone
    // instead of the market one fails everywhere rather than only outside New York.
    env: { TZ: "UTC" },
  },
});
