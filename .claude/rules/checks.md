---
paths:
  - "Makefile"
  - "tools/**"
  - "package.json"
  - "{backend,frontend,typescript}/package.json"
  - "bun.lock"
  - "bunfig.toml"
  - "tsconfig.base.json"
  - ".python-version"
  - ".editorconfig"
  - ".gitattributes"
  - "pyproject.toml"
  - "{python,python-backend}/pyproject.toml"
  - "uv.lock"
  - "**/vitest*.config.ts"
---

# The check, the tools and the installs

- **`make check` before every commit** — everything, in one target, and it passes in any timezone, and on
  a capped machine: every vitest run uses at most two workers (the browser suite one tab per instance, two
  in all), `VITEST_MAX_WORKERS` overriding (`tools/worker-cap.test.mjs`), because uncapped suites
  side by side took the load to 43 on 2026-12-17 — which made it about 10 minutes where it was 5½. And it passes in any timezone:
  every suite that reads a clock is pinned to `TZ=UTC` (the library's, the backend's and the
  frontend's vitest configs, the Python suite, and the case generator), because the frontend's was
  not and the gate was green only at +08. The browser
  suite is checked zone-independent instead — `env` would not reach its Chromium. Targets, in the
  order they run: lint first and alone, then TWO LANES side by side. The Python lane is `make test`,
  the Python suites (the library's, then the Python backend's), started in the background — one
  core, about a minute and a half, reading nothing the other lane writes — so it costs the wall clock
  nothing and the machine one busy core, the vitest cap untouched. The JavaScript lane is
  `check-js`, in front, in order: `check-workspace-links`, typecheck, `check-api`, `check-cases`,
  `check-scenarios`, `test-tools` (the repo-wide `tools/`, which no
  workspace's suite covers; since #483 it needs Playwright's Chromium, which its prerequisite
  `playwright-chromium` installs, and caddy, on PATH or as `CADDY_BIN`), the library suite (`test-lib`), the API suite, both UI suites,
  and `check-ui`. The Python lane writes to its own log — one fixed path per checkout
  under `$TMPDIR`, overwritten each run and printed first — shown whole when it fails and its summary
  lines when it passes; either lane failing fails the check once both have ended, and ^C, or a TERM
  to make alone, stops both at once (the `check` rule says how). This list went stale twice
  without a gate noticing, and it is worth knowing why:
  `check-make-targets` checks that every backticked invocation names a rule that EXISTS, never that a
  documented SET is complete, so a target added to the `check` or `check-js` rule is nobody's job to
  write down here. Running a subset is how a commit passes while something it touched is broken: `make test`
  alone is only the Python (every golden case, reproduced exactly, then `python-backend/`'s suite
  but its three lines, which only `check-py-backend` runs, so `make check` runs each once), each
  run listing its 20 slowest tests (`--durations=20`).
  **The one written exception: the browser suite runs only where the page could have changed**
  (the owner, 2026-12-18). In `check-js` "both UI suites" is the jsdom suite always and
  `test-ui-layout-if-page-changed`, which runs `test-ui-layout` when `tools/page-changed.mjs` finds
  a page file in the branch's difference from its merge-base with `origin/main`, the working tree
  included (staged, unstaged, untracked): anything under `frontend/`, the root `package.json`,
  `bun.lock`, `bunfig.toml`, any vitest, Vite or Playwright config, ANY change to the `Makefile` (no
  line reliably scopes the suite's target), and the three files outside `frontend/` the page reaches:
  `backend/src/schemas/sources.ts` (its one runtime import from the backend), `backend/package.json`
  (whose `exports` resolve it) and `tsconfig.base.json`. A backend, Python, tools or docs change
  cannot move the page's layout, and this suite is the check's slowest. It still runs in full on
  every frontend change, on main itself (HEAD at `origin/main`, or no commits beyond it — so the
  check after each merge runs it), with `FULL=1` (`make check FULL=1`), and on any doubt: no
  `origin/main`, a shallow clone, a detached HEAD, the script failing. A skip prints one line saying
  so and since which merge-base; `make test-ui-layout` and `make test-ui` always run it. Nothing
  else relies on the check running it: `make deploy` and `deploy-verify` run no `make check`,
  `py-release.mjs`' `make check` runs it in full at `py-tag` (on main), and the merge check runs at a
  detached merge commit.
  `make lint` is ruff over both Python packages (`check`, and `format --check`: `make format` is
  what fixes it) plus the scripts its rule names — `check-boundaries`, `check-test-support`,
  `check-seams` (the seams in its `SEAMS` table: the backend's `vendors/` and the library's,
  `engine/`, `entrypoints/`), `check-module-map`, `check-make-targets`, `check-served-root` — and
  `check-py-backend`, the Python backend's three lines (ADR 0021): it imports only the library's
  public modules, it names no order call or class outside a `trading/` that does not exist
  (the library holds itself to the second with no door at all, in its own suite), and it keeps
  `check-seams`' seams, which reads no Python: `vendors/` and the library's clients behind it,
  `engine/`, `entrypoints/`.
  `check-module-map` holds the same backend module for module: every TypeScript backend module has
  its Python port or a reason in the tool's table, landed in the same change (lockstep, ADR 0021);
  the first port's backlog emptied on 2026-11-10 and was deleted. The first:
  no package imports another's source tree, only its package.json `exports` (`backend` for `AppType`,
  `backend/schemas` for the input schemas, `optionality/...` for the library; ADR 0014) — and its
  `DEPENDS` says which may import which BY NAME at all: the library nothing, the backend the library,
  the frontend the backend (ADR 0021). A published name passes the first rule, so without the second
  the library could import the service. `make format` formats the Python only.
  **The Python is one uv workspace** (ADR 0021): the root `pyproject.toml` (virtual, no package of
  its own) with members `python/` and `python-backend/`, one root `uv.lock` and one root `.venv`.
  `python/pyproject.toml` must stay self-contained — notebooks build it alone from its subdirectory.
- **The TypeScript has no formatter, by decision** (2026-10-17). Prettier and Biome were measured
  against this code with its own settings: both rewrote about 120 of 143 files, nearly all of it
  exploding the compact parameter lists below one-per-line, and Prettier dropped grouping
  parentheses that carry meaning (`(s - t) + x` in `pySum`). The style is consistent without one —
  keep it: **double quotes, semicolons, two-space indent, about 100 columns, related parameters on
  one line**, comments as hand-wrapped prose. `.editorconfig` holds the mechanical part. Workspace
  package names are their directory names (`backend`, `frontend`), with ONE exception: the library's
  directory is `typescript/` and its package is `optionality` — the Python library's name too —
  because `typescript` is the compiler's own npm name (ADR 0021). The install links it from the
  workspace (`node_modules/optionality -> ../typescript`), never from the public registry, which
  has a package of the same name (1.2.1 when measured on 2026-11-09) — and since that held only
  because the installer behaved, **`make check-workspace-links`** (in `make check`, and in `make
  deploy` before any restart) refuses any workspace name that resolves to anything but a link to
  its own directory — from the root AND from inside each workspace, where a nested copy would
  shadow the root link — and any `bun.lock` entry, at any depth, that resolves one to the registry.
  `bunfig.toml` pins bun's `hoisted` linker (npm's layout) rather than leaving it to a default.
- **bun installs, Node runs (#412).** bun (1.3.10, `/opt/homebrew/bin/bun`) is the PACKAGE MANAGER
  only: `bun install --frozen-lockfile` from the committed `bun.lock` (there is no
  `package-lock.json`), `bun run` for a package's scripts and `bunx` for a bin — and every one of
  those still runs under `node`, because a bin's `#!/usr/bin/env node` is honoured. bun is not the
  runtime and cannot be: it has no `node:sqlite`. It links every package from one shared cache, so
  a worktree's install costs megabytes where npm copied ~360 MB into each. bun runs no dependency's
  postinstall script unless trusted, and none is declared on purpose: the one it blocks,
  `protobufjs`' (via `moomoo-api`), only makes an empty directory for the `pbjs` CLI and warns
  about version schemes, and `opend/sdk.test.ts` runs the real SDK's protobuf encode and decode to
  say so. esbuild is installed only as Vite's optional peer, its script on bun's built-in trusted
  list: since Vite 8 the build is Rolldown's, and `make build-ui` with EVERY script skipped and
  esbuild deleted was byte-identical (2026-12-22). A `trustedDependencies` list REPLACES bun's
  built-in list rather than adding to it (measured: naming `protobufjs` blocked esbuild's) — read
  what a script does before adding one.
- TypeScript: `make test-lib` (the library's suite), `make test-api` (the backend's), `make typecheck`,
  **`make check-api`** (every module of BOTH packages loads under Node — `tsc` and vitest both accept
  syntax Node refuses to run, and two classes reached main unable to load at all. It is
  `tools/check-loads.ts`, repo-wide, because walking the library from inside the backend would be a
  path into another package's source).
- `tools/guards.test.mjs` — every tree-walking guard skips the same directories. `SKIP_DIRS` is
  copied in every guard its `GUARDS` names, each with its own `walk`, which is why `.claude` was
  missing from all five at once on 2026-11-10: `.claude/worktrees/<agent>` is a checkout of this
  repository on another branch, live and registered with git, so walking into one lints that
  branch against this one's rules and `make check` goes red on a clean main. The real fix is one
  shared walk; until then this holds each list to a floor.
- `tools/use-backend.mjs` — `make use`'s guard, the plist renderer for either backend and the
  switch itself, behind one injectable system so its suite never runs launchctl;
  `tools/check-boundaries.mjs` — the package-boundary lint; `tools/check-test-support.mjs` — the
  one that keeps the harness out of the service; `tools/check-seams.mjs` — the same rule INSIDE a
  package, for a directory whose whole point is one door (`backend/src/vendors/`,
  `typescript/src/vendors/`, `src/engine/` and `src/entrypoints/`). Its `SEAMS` table carries
  each seam's doors, a `never` that
  says what may not become one, and the reason, printed on failure. A seam reached from ANOTHER
  package declares its `package`, so a name like `optionality/vendors/ibkr/client` is resolved
  through `exports` and caught like a path; its `insiders` must themselves be seams, so the
  library's clients cannot be handed to the whole backend by naming `backend/src`. The `never` exists because a
  sweep found that adding `ibkr/client.ts` to the door list passed every test the guard had: an
  exemption list that can be opened from the inside is not a guard. All three are tested against a
  FIXTURE TREE rather than against this repository, which is
  what a sweep of `check-boundaries` taught: three ways to gut it left every suite green.
