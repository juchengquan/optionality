import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { pageChanged } from "./page-changed.mjs";

/** Whether `make check` runs the browser suite, decided against a FIXTURE repository: a branch off
 *  a stand-in for `origin/main`, changed one path at a time. Every doubt must come out as "run". */

const GIT_ENV = {
  GIT_AUTHOR_NAME: "fixture", GIT_AUTHOR_EMAIL: "fixture@example.invalid",
  GIT_COMMITTER_NAME: "fixture", GIT_COMMITTER_EMAIL: "fixture@example.invalid",
  GIT_CONFIG_NOSYSTEM: "1",
};
let dir, home, repo;
const git = (args, cwd = repo) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: home, ...GIT_ENV } });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
const write = (path, text = "x\n", root = repo) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const commit = (path, text) => { write(path, text); git(["add", "-A"]); git(["commit", "-qm", path]); };
const decide = (env = {}, cwd = repo) => pageChanged({ cwd, env: { HOME: home, PATH: process.env.PATH, ...GIT_ENV, ...env } });

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "page-changed-")));
  home = join(dir, "home");
  repo = join(dir, "repo");
  mkdirSync(home);
  mkdirSync(repo);
  git(["init", "-q", "-b", "main"]);
  for (const f of ["frontend/src/App.tsx", "backend/src/main.ts", "package.json", "Makefile", "README.md"]) write(f);
  git(["add", "-A"]);
  git(["commit", "-qm", "base"]);
  git(["update-ref", "refs/remotes/origin/main", "HEAD"]);
  git(["checkout", "-qb", "branch"]);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("a branch that changed only what cannot move the page", () => {
  it("skips, naming the merge-base", () => {
    commit("backend/src/main.ts", "changed\n");
    commit("python-backend/src/x.py");
    commit("tools/x.mjs");
    commit("docs/adr/0099.md");
    const base = git(["rev-parse", "--short", "origin/main"]);
    const v = decide();
    expect(v.run).toBe(false);
    expect(v.reason).toBe(`no page files changed since ${base}`);
  });

  it("skips from the merge-base, not from where origin/main has since moved", () => {
    commit("backend/src/main.ts", "changed\n");
    const base = git(["rev-parse", "--short", "HEAD~1"]);
    git(["checkout", "-q", "main"]);
    commit("frontend/src/App.tsx", "main moved on\n");
    git(["update-ref", "refs/remotes/origin/main", "HEAD"]);
    git(["checkout", "-q", "branch"]);
    expect(decide()).toEqual({ run: false, reason: `no page files changed since ${base}` });
  });
});

describe("a branch that changed a page file runs it", () => {
  const PAGE = [
    "frontend/src/App.tsx", "frontend/dist/index.html", "frontend/package.json",
    "package.json", "bun.lock", "bunfig.toml", "Makefile",
    "vitest.config.ts", "frontend/vitest.browser.config.ts", "frontend/vite.config.ts",
    "playwright.config.ts",
    // reached by the page at runtime, or by its build
    "backend/src/schemas/sources.ts", "backend/package.json", "tsconfig.base.json",
  ];
  for (const path of PAGE) {
    it(path, () => {
      commit("backend/src/main.ts", "changed\n");
      commit(path, "changed\n");
      const v = decide();
      expect(v.run).toBe(true);
      expect(v.reason).toContain(path);
    });
  }

  it("when the page file was deleted", () => {
    git(["rm", "-q", "frontend/src/App.tsx"]);
    git(["commit", "-qm", "rm"]);
    expect(decide().run).toBe(true);
  });

  it("when a page file was renamed out of the frontend", () => {
    git(["mv", "frontend/src/App.tsx", "backend/src/App.tsx"]);
    git(["commit", "-qm", "mv"]);
    expect(decide().run).toBe(true);
  });
});

describe("the working tree counts", () => {
  it("an uncommitted edit to a page file runs it", () => {
    commit("backend/src/main.ts", "changed\n");
    write("frontend/src/App.tsx", "dirty\n");
    expect(decide().run).toBe(true);
  });

  it("a staged one runs it", () => {
    commit("backend/src/main.ts", "changed\n");
    write("bun.lock", "staged\n");
    git(["add", "bun.lock"]);
    expect(decide().run).toBe(true);
  });

  it("an untracked page file runs it", () => {
    commit("backend/src/main.ts", "changed\n");
    write("frontend/src/New.tsx");
    expect(decide().run).toBe(true);
  });

  it("an uncommitted backend edit alone still skips", () => {
    commit("backend/src/main.ts", "changed\n");
    write("backend/src/other.ts");
    expect(decide().run).toBe(false);
  });
});

describe("runs in full on doubt or when asked", () => {
  it("on main itself", () => {
    git(["checkout", "-q", "main"]);
    expect(decide()).toEqual({ run: true, reason: "on main" });
  });

  it("on any branch whose HEAD is origin/main", () => {
    write("backend/src/main.ts", "dirty\n");
    expect(decide()).toEqual({ run: true, reason: "on origin/main" });
  });

  it("on main itself even with a dirty backend-only tree", () => {
    git(["checkout", "-q", "main"]);
    write("backend/src/main.ts", "dirty\n");
    expect(decide().run).toBe(true);
  });

  it("on a local main ahead of origin/main, with a backend-only commit not yet pushed", () => {
    git(["checkout", "-q", "main"]);
    commit("backend/src/main.ts", "unpushed\n");
    expect(decide()).toEqual({ run: true, reason: "on main" });
  });

  it("with no commits beyond the merge-base (a branch behind main)", () => {
    git(["checkout", "-q", "main"]);
    commit("backend/src/main.ts", "main moved on\n");
    git(["update-ref", "refs/remotes/origin/main", "HEAD"]);
    git(["checkout", "-q", "branch"]);
    expect(decide().run).toBe(true);
  });

  it("with FULL=1", () => {
    commit("backend/src/main.ts", "changed\n");
    expect(decide({ FULL: "1" })).toEqual({ run: true, reason: "FULL=1" });
  });

  it("with FULL set to anything but blank or 0", () => {
    commit("backend/src/main.ts", "changed\n");
    expect(decide({ FULL: "yes" }).run).toBe(true);
    expect(decide({ FULL: "0" }).run).toBe(false);
    expect(decide({ FULL: "" }).run).toBe(false);
  });

  it("with no origin/main", () => {
    commit("backend/src/main.ts", "changed\n");
    git(["update-ref", "-d", "refs/remotes/origin/main"]);
    const v = decide();
    expect(v.run).toBe(true);
    expect(v.reason).toMatch(/origin\/main/);
  });

  it("on a detached HEAD", () => {
    commit("backend/src/main.ts", "changed\n");
    git(["checkout", "-q", "--detach"]);
    expect(decide().run).toBe(true);
  });

  it("in a shallow clone", () => {
    commit("backend/src/main.ts", "changed\n");
    git(["checkout", "-q", "main"]);
    commit("README.md", "two\n");
    git(["checkout", "-q", "branch"]);
    const clone = join(dir, "shallow");
    git(["clone", "-q", "--depth", "1", "--no-single-branch", `file://${repo}`, clone], dir);
    git(["checkout", "-q", "branch"], clone);
    const v = decide({}, clone);
    expect(v.run).toBe(true);
    expect(v.reason).toMatch(/shallow/);
  });

  it("outside a git repository", () => {
    const bare = join(dir, "not-a-repo");
    mkdirSync(bare);
    expect(decide({ GIT_CEILING_DIRECTORIES: dir }, bare).run).toBe(true);
  });
});
