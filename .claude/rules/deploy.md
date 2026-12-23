---
paths:
  - "Makefile"
  - "deploy/**"
  - "tools/{use-backend,deploy,deploy-check,restore,serve-db,rotate-logs}*.mjs"
  - "backend/tools/backup/**"
  - "backend/src/main.ts"
  - "python-backend/src/optionality_backend/__main__.py"
---

# Deploying, switching the backend, and a local run

- `make deploy` — **the only correct way to land a merge**, and it CHECKS BEFORE IT MOVES THE TREE,
  because Caddy serves `frontend/dist` from this checkout: the moment the tree moves, the dashboard
  is the new one. In order: (1) `git fetch`, refusing what is not a fast-forward; (2)
  `deploy-verify` for the FETCHED commit, by that commit's own Makefile, in a temporary worktree
  (`make -C`): install BOTH backends (`bun install --frozen-lockfile` and `uv sync --all-packages
  --locked`, whichever is live), the workspace-link check, and the Python guard — which backend
  the API agent runs is READ from its installed plist, never assumed, and a Python that commit
  cannot back stops here; (3) back up the DB; (4) fast-forward to exactly the commit checked; (5)
  `deploy-after-pull`, by the Makefile the merge brought: the same installs here, fast from the
  caches (2) warmed, restart BOTH agents (the API applies pending migrations at boot), and WAIT
  for `/health` to answer 200 from the NEW process (`make launchd-api-restart`, which is
  `tools/use-backend.mjs restart`) — exiting non-zero, and saying where to look, when it does not.
  A deploy that succeeds ends with `next: make deploy-check SINCE="…"`, the time read before (1)
  (#493); a failed one prints no such line.
  A failure in (1)–(3) leaves HEAD and `frontend/dist` exactly as they were; it used to `git pull`
  first, and on 2026-11-12 a failure after the pull left the new dashboard in front of the old API.
  `tools/deploy.test.mjs` runs the real recipe against a fixture repository to hold that.
  The tree move and the rest are two `make` runs (`deploy` moves it, then runs `deploy-after-pull`
  from the file it brought), because make reads the Makefile once: a single recipe would run
  the steps as they were BEFORE the move, and #412's own first deploy would have run `npm install`
  with no lock. `deploy-after-pull` takes the backup itself unless `deploy` says it has
  (`DEPLOY_BACKED_UP`), because the first deploy of a changed recipe is run by the recipe before
  it. launchd does not watch the repo and the agents
  run this working tree, so a merge that skips this leaves stale code running. Doing the steps by hand
  is how the dashboard and the API drift apart.
- `make use BACKEND=ts|python` — **switch the live backend** (ADR 0021, Decision 3): the guard, the
  backup `make deploy` takes, then boot the running backend out and the chosen one in under the
  same label, and wait for `/health` to answer 200. **`BACKEND=python` is refused** while the port
  is incomplete, printing `N of M door scenarios ported` and each door still missing, then
  `N of M backend modules ported` and each module with no port. Since 2026-11-10 it refuses
  nothing: every door scenario passes and every module is ported (see the guard, below).
  Never run it to "try" the Python: a drill is the owner's call.
- **`com.optionality.api` runs ONE backend under one label** (ADR 0021, Decision 3), so exactly one
  is ever loaded: one port (each backend takes it FIRST, and it is the lock), one database, one
  `getUpdates` consumer. `make use BACKEND=ts|python` switches it: `tools/use-backend.mjs` renders
  the plist from `deploy/macos/optionality-api.launchd.plist.template` (never by hand), the
  backup is `make deploy`'s, and the switch boots the running backend out, waits for it and its
  port to be gone (so a 200 cannot come from something else holding 31415), boots the chosen one in
  and waits for `/health` — saying, if any step fails, that NOTHING is loaded and that
  `make use BACKEND=ts` puts the TypeScript back. The two renderings differ in what runs and nothing
  else: `node --env-file=.env backend/src/main.ts`, or `<repo>/.venv/bin/python -m
  optionality_backend --env-file=.env` — the uv environment's interpreter by absolute path,
  because launchd's PATH is minimal, running the working tree because uv installs the workspace
  editable, plus `PYTHONUNBUFFERED=1` because the log is the only witness of a boot that failed.
  **The guard** refuses the Python while `python-backend/tests/scenarios/backlog.py` names any
  scenario (it prints `N of M door scenarios ported` and each door still missing), while any
  TypeScript backend module has no Python port (`N of M backend modules ported`, each one named —
  measured from the TREE by `check-module-map.mjs`'s `unported`), while
  `python-backend/src/optionality_backend/__main__.py` does not exist, or while `.venv/bin/python`
  is not installed. The modules as well as the scenarios, because the scenarios hold what the two
  backends DO and reach only what a door reaches: `openapi.ts` was the last module ported, and until
  its scenarios came with it `/docs` and `/openapi.json` were nobody's door.
  Every road to a Python plist goes through it — `make use`, `make launchd-api-install
  BACKEND=python` and `make deploy`'s restart — and there is no override. Since 2026-11-10 it
  refuses nothing — every scenario passes (`make test`'s last line, "door scenarios: N of M
  ported", counts them) and every module is ported — and it stays,
  because a TypeScript change that lands without its Python is a tree it must refuse.
  **A drill** — the
  Python live for a while, by hand, then back — is run when the owner asks and never on a
  schedule: only a drill shows launchd, the real vendors and the switch itself working, and it
  waits for the guard. `DRY_RUN=1 node tools/use-backend.mjs switch <backend>` prints the switch
  without doing any of it.
- `make serve` — run the TypeScript API locally (loads `.env`): on a SNAPSHOT of the live database,
  with the sweep at an hour and the Telegram variables blanked, because the live service is always up
  here and the alarm rows tolerate no second writer. The snapshot's `sweep_interval` row (ADR 0025) is
  cleared after the backup (`tools/serve-db.mjs`, which refuses the live file): the page's choice
  overrides `.env`, and would otherwise sweep live OpenD every 5–60s from here. The bot stays off by `OPTIONALITY_BOT` being
  unset (only the plist sets it); blanking the token additionally stops a local sweep from messaging
  you. Port 31417, not 31415, and IB client id 31417 for the same reason: the gateway allows one
  connection per client id, and a local run on the live service's would displace it in silence.

## A fast-track round

Relay's `iterate-live` mode, for the page only. `com.optionality.ui` serves a link,
`~/_repository/optionality-live/current`, in place of the deploy tree's `frontend/dist`, and each
update moves the link. The session that holds the round runs all of this, except **The deploy tree
again**, which a session running "deploy and check" on the owner's word runs too. Have
`/opt/homebrew/bin` on `PATH` (`command -v caddy` first: `make launchd-ui-install` refuses without it,
by when the old agent is already gone).

- **The backup**, in the deploy tree: `make deploy-backup`, then rename the copy it names to
  `data/optionality-ts.db.bak-pre-fast-track-<stamp>`. Check it with
  `sqlite3 -readonly "file:<copy>?immutable=1" "pragma integrity_check; select count(*) from positions"`:
  without `immutable` it cannot open the copy, `restore.ts --check` reads only the nightly `.gz`, and an
  empty file prints `ok` too, which is what the count is for.
- **Each build**, in the round's `frontend/`:
  `VITE_BASE=/opt/ bun run build --outDir ~/_repository/optionality-live/<sha> --emptyOutDir`. Without
  `VITE_BASE` the page asks for its files at the tailnet's root and is blank; `make build-ui` writes to
  `frontend/dist`, not here.
- **Each update, and the way back**, with no restart:
  `ln -sfn ~/_repository/optionality-live/<sha> ~/_repository/optionality-live/current`. With `-sf` alone, once `current` exists, the
  link lands INSIDE the old build and nothing changes.
- **The first update of a round, and the first after the deploy tree was served again**, once `current`
  exists: point the installed agent at it,
  `plutil -replace EnvironmentVariables.OPTIONALITY_UI_ROOT -string "$HOME/_repository/optionality-live/current" ~/Library/LaunchAgents/com.optionality.ui.plist`,
  `plutil -lint` it, and reload it (below). Never `make launchd-ui-install` in the round's worktree: it
  installs THAT tree's `frontend/dist` and Caddyfile. `make launchd-ui-restart` is not enough:
  `kickstart` keeps the plist launchd already holds. The way back from this one is **The deploy tree
  again**: a round's first update has no build before it.
- **Reload**: `launchctl bootout gui/$(id -u)/com.optionality.ui`; wait until
  `launchctl print gui/$(id -u)/com.optionality.ui` fails, because `bootout` returns before the agent is
  gone and a bootstrap that races it fails; then
  `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.optionality.ui.plist`. If that fails,
  nothing serves the page: run the bootstrap once more, and if it fails again take **The deploy tree
  again** at once and find out why afterwards.
- **The deploy tree again**: nothing to do only when the LOADED agent serves it already, so that
  `launchctl print gui/$(id -u)/com.optionality.ui | grep OPTIONALITY_UI_ROOT` names the deploy tree's
  `frontend/dist`. Never judge by the plist file: `make launchd-ui-install` writes it before the
  bootstrap, which can fail. Otherwise, from the deploy tree: `bootout` and wait as above,
  `make launchd-ui-install`, then the same `print` must name `frontend/dist` and `/opt/` must return
  its `index.html`'s bytes. Remove no build folder before both hold.
- **A deploy during a round**: `make deploy` moves the tree and the API but not the page, so the page
  can be older than the API, and `make deploy-check` FAILs `bundle matches dist`. So "deploy and check"
  takes the round's page down: tell the owner that first, serve the deploy tree again before
  `make deploy-check`, and comment the deployed commit on the round's PR, which must bring it in before
  its next update.

Where the owner asks for it, a round publishes to **the demo page** instead of the live one (below):
then nothing of the round is served to the live page at all, and a deploy during it leaves the demo
alone.

## The demo deployment

A second page for trying changes out, at `/opt-demo/` on the tailnet, fully separate from the live
one: it serves MADE-UP data, holds no database, and every write is refused. A fast-track round can
publish here instead of to the live page, and the live page, the API and the alarms are untouched by
anything done on it.

- **Where it runs:** two agents, `com.optionality.demo-api` (node, `tools/testing/demo-api.mjs`,
  127.0.0.1:31418) and `com.optionality.demo-ui` (Caddy, `deploy/Caddyfile.demo`, 127.0.0.1:31419),
  from two plists of `deploy/macos/`. `make demo-install` builds the page, installs or replaces both,
  `make demo-restart`, `make demo-uninstall`, `make demo-logs`. Neither agent reads `.env`, the
  database, the IBKR account or the Provider.
- **Its data** is the page tests' own fixtures (`frontend/src/testing/`), served through
  `tools/testing/stubApi.mjs` (shared with the fast track's smoke check), every time the page prints
  stamped with the read's own time, so a demo left running for days still reads as live. Writes are
  refused, and the page says so.
- **Its cookies are its own:** the demo is built with `VITE_COOKIE_PREFIX=demo_`
  (`frontend/src/shared/prefs.ts`), so a colour or layout chosen there never changes the live page's,
  which shares the origin. The live build sets nothing, and its cookie names are as they were.
- **The build goes out of the tree**, into `DEMO_ROOT` (`~/_repository/optionality-demo/dist`), never
  `frontend/dist`, which is the live page's: `make demo-build` builds it for `/opt-demo/`.
- **The tailnet route**, once: `tailscale serve --set-path /opt-demo http://127.0.0.1:31419`. One route
  covers page and API: the prefix is stripped (`/opt-demo/api/health` is `/api/health` here), and
  `handle_path` in `deploy/Caddyfile.demo` sends it on to the demo API, stripped again as
  `/opt/api` is for the live one. `tailscale serve status` shows it. reveille restores the live
  routes at boot, so a reboot may drop this one until it is added there too -- that is the owner's
  machine bootstrap, not this repository.
- **Held by** `tools/demo.test.mjs`: the stub (the book served, stamped, a write refused) and the
  Caddyfile (the page at `/` and any path, immutable assets, `/api` proxied and stripped).
