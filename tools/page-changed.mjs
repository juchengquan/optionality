/** Whether `make check` runs the browser suite (`test-ui-layout`): the owner's rule of 2026-12-18.
 *
 *  The browser suite measures the page's layout in Chromium, and is the slowest thing in the check.
 *  A branch that changed only the backends, the Python, the tools or the docs cannot move that
 *  layout, so it is skipped there — and runs on everything that can: the frontend, the installs, the
 *  suite's own configs and the Makefile. Every doubt comes out as RUN: on main itself — the branch
 *  named main, even ahead of origin/main, or HEAD at origin/main — (so the check
 *  after each merge runs it in full), with FULL set, and wherever the difference cannot be computed —
 *  no origin/main, a shallow clone, a detached HEAD, not a repository at all.
 *
 *  The difference is the branch's from its merge-base with origin/main PLUS the working tree, staged,
 *  unstaged and untracked, so a dirty tree is never under-checked. Renames count both names.
 *
 *  Run as a script it prints one line, `run: <why>` or `skip: <why>`, and exits 0 either way: the
 *  Makefile runs the suite on anything that does not start `skip:`, so a crash here runs it too.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** What can change the page, or the suite that measures it.
 *
 *  The frontend, whole; the installs (`package.json`, `bun.lock`, `bunfig.toml` at the root); every
 *  vitest, Vite or Playwright config wherever it sits; the Makefile, any line of it, since the
 *  suite's target reaches shared variables (`JS_INSTALL`) and its prerequisites and no reliable line
 *  scopes it. And three files outside `frontend/` that the page itself reaches: the one backend
 *  module it imports at RUNTIME (`backend/schemas/sources`, the vendor list its References box draws),
 *  `backend/package.json`, whose `exports` resolve that import, and `tsconfig.base.json`, which
 *  `frontend/tsconfig.json` extends. The page's other backend imports are `import type`, erased. */
export const PAGE_PATHS = [
  /^frontend\//,
  /^package\.json$/, /^bun\.lock$/, /^bunfig\.toml$/,
  /(^|\/)(vitest|vite|playwright)(\.[\w-]+)*\.config\.[cm]?[jt]s$/,
  /^Makefile$/,
  /^backend\/src\/schemas\/sources\.ts$/, /^backend\/package\.json$/, /^tsconfig\.base\.json$/,
];

export const isPagePath = (path) => PAGE_PATHS.some((p) => p.test(path));

const run = (reason) => ({ run: true, reason });

/** `{ run, reason }` for the repository at `cwd`. */
export function pageChanged({ cwd = process.cwd(), env = process.env } = {}) {
  if (env.FULL !== undefined && env.FULL !== "" && env.FULL !== "0") return run("FULL=1");
  const git = (...args) => {
    const r = spawnSync("git", args, { cwd, env, encoding: "utf8" });
    return r.status === 0 ? r.stdout : null;
  };
  const line = (...args) => git(...args)?.trim() || null;

  if (line("rev-parse", "--is-inside-work-tree") !== "true") return run("not a git work tree");
  if (line("rev-parse", "--is-shallow-repository") !== "false") return run("a shallow clone");
  const head = line("rev-parse", "--verify", "--quiet", "HEAD^{commit}");
  if (!head) return run("no HEAD");
  const branch = line("symbolic-ref", "--quiet", "--short", "HEAD");
  if (branch === null) return run("a detached HEAD");
  // main itself, whatever origin/main says: a local main ahead of it is still main
  if (branch === "main") return run("on main");
  const main = line("rev-parse", "--verify", "--quiet", "refs/remotes/origin/main^{commit}");
  if (!main) return run("no origin/main to compare with");
  if (head === main) return run("on origin/main");
  const base = line("merge-base", head, main);
  if (!base) return run("no merge-base with origin/main");
  if (base === head) return run("no commits beyond origin/main");

  // NUL-separated, so no path is quoted or split; --no-renames, so a rename names both ends
  const committedAndDirty = git("diff", "--name-only", "--no-renames", "-z", base);
  const untracked = git("ls-files", "--others", "--exclude-standard", "-z");
  if (committedAndDirty === null || untracked === null) return run("git could not list the changes");
  const changed = [...committedAndDirty.split("\0"), ...untracked.split("\0")].filter(Boolean);
  const page = changed.find(isPagePath);
  if (page) return run(`${page} changed`);
  return { run: false, reason: `no page files changed since ${line("rev-parse", "--short", base) ?? base}` };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const v = pageChanged();
  console.log(`${v.run ? "run" : "skip"}: ${v.reason}`);
}
