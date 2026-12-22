/** The instructions coding agents load, held where a mistake is silent (#544).
 *
 *  `AGENTS.md` is read by every tool at the start, `CLAUDE.md` is one import of it, and the detail
 *  is in `.claude/rules/`, each file loaded only when something its `paths:` names is opened. A
 *  mistyped path loads nothing and says nothing; frontmatter that does not parse loads its file in
 *  every session; a file the map does not name is never read in a worktree or by another tool. And
 *  Codex reads 32 KiB of AGENTS.md by default and drops the rest in silence.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, matchesGlob } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { SCAN_DIRS, SCAN_FILES } from "./check-make-targets.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RULES = ".claude/rules";
const CODEX_READS = 32 * 1024;

const read = (path) => readFileSync(join(ROOT, path), "utf8");
const agents = read("AGENTS.md");
const rules = readdirSync(join(ROOT, RULES)).sort();
const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
  .split("\0").filter(Boolean);

/** One shape only, stricter than YAML, so nothing here has to parse YAML to know it is valid. */
const FRONTMATTER = /^---\npaths:\n((?: {2}- "[^"\\]+"\n)+)---\n\n# \S/;
const patterns = (text) => {
  const list = FRONTMATTER.exec(text);
  return list && [...list[1].matchAll(/"([^"]+)"/g)].map(([, pattern]) => pattern);
};
/** Each `{a,b}` as the patterns it stands for, so one mistyped name is not hidden by the others. */
const spelled = (pattern) => {
  const braces = /\{([^{}]*)\}/.exec(pattern);
  return braces
    ? braces[1].split(",").flatMap((one) => spelled(pattern.replace(braces[0], one)))
    : [pattern];
};

describe("the rule files", () => {
  it("are there, all of them Markdown", () => {
    expect(rules.length).toBeGreaterThan(0);
    expect(rules.filter((name) => !name.endsWith(".md"))).toEqual([]);
  });

  it.each(rules)("%s says when it loads, by paths that each match a file", (name) => {
    const listed = patterns(read(`${RULES}/${name}`));
    expect(listed, "frontmatter: `paths:`, then one quoted pattern a line").not.toBeNull();
    const matchesNothing = (pattern) => !tracked.some((file) => matchesGlob(file, pattern));
    expect(listed.flatMap(spelled).filter(matchesNothing)).toEqual([]);
  });

  it("are each a row of AGENTS.md's map, and the map names no other", () => {
    const map = /^## Map\n([\s\S]*?)^## /m.exec(agents)[1];
    const named = [...map.matchAll(/^\|.*\| `([\w-]+\.md)` \|$/gm)].map(([, name]) => name);
    expect(named.sort()).toEqual(rules);
  });

  it("have their make targets checked, as AGENTS.md has", () => {
    expect(SCAN_DIRS).toContain(RULES);
    expect(SCAN_FILES).toContain("AGENTS.md");
  });
});

describe("AGENTS.md", () => {
  it("is all CLAUDE.md is, so the two cannot come to differ", () => {
    expect(read("CLAUDE.md")).toBe("@AGENTS.md\n");
  });

  it("is short enough for Codex to read whole", () => {
    expect(Buffer.byteLength(agents)).toBeLessThan(CODEX_READS);
  });
});
