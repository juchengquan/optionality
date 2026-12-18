.PHONY: check lint check-boundaries check-test-support check-seams check-module-map check-make-targets cases check-cases scenarios check-scenarios format test test-ui test-ui-fast test-ui-layout test-lib test-api typecheck check-api \
	launchd-api-install launchd-api-restart launchd-api-uninstall api-logs \
	serve build-ui check-ui check-served-root resolve-ui deploy deploy-verify deploy-after-pull deploy-backup deploy-check use \
	launchd-ui-install launchd-ui-restart launchd-ui-uninstall ui-logs \
	backup restore launchd-backup-install launchd-backup-uninstall backup-logs rotate-logs \
	launchd-opend-install launchd-opend-uninstall opend-logs check-opend opend-sync \
	test-tools playwright-chromium py-cut py-tag ibkr-fake-gateway check-py-backend check-workspace-links check-js test-ui-layout-if-page-changed

API_LABEL = com.optionality.api
API_PLIST = $(HOME)/Library/LaunchAgents/$(API_LABEL).plist
UI_LABEL = com.optionality.ui
UI_PLIST = $(HOME)/Library/LaunchAgents/$(UI_LABEL).plist
OPEND_LABEL = com.optionality.opend
OPEND_PLIST = $(HOME)/Library/LaunchAgents/$(OPEND_LABEL).plist

BACKUP_LABEL = com.optionality.backup
BACKUP_PLIST = $(HOME)/Library/LaunchAgents/$(BACKUP_LABEL).plist
NODE_BIN = $(shell command -v node)
CADDY_BIN = $(shell command -v caddy)
# the service's database. The retired Python's, data/optionality.db, does not sit beside it any
# more: it went into the backups' archive/ on 2026-10-17 (see CLAUDE.md).
TS_DB = data/optionality-ts.db
# where the nightly backups go: iCloud Drive, so they leave this machine (chosen 2026-10-17). The
# default is the destination ON PURPOSE — a reinstall that forgot the argument must not quietly move
# them back onto the disk they protect. Override with BACKUP_DIR=<path>.
BACKUP_DIR ?= $(HOME)/Library/Mobile Documents/com~apple~CloudDocs/optionality-backups

# where the dashboard is mounted on the tailnet. Baked into the bundle at build time,
# because `tailscale serve` strips the prefix and the page cannot discover it (ADR 0006).
UI_BASE ?= /opt/

# the JavaScript install (#412): bun as the PACKAGE MANAGER only — Node runs everything, the service,
# the suites and every tool. bun links each package from one shared cache (~/.bun/install/cache), so
# a worktree costs megabytes where npm copied ~360 MB into every one. `--frozen-lockfile` because
# bun.lock is committed: an install that would have to rewrite it means the change carried a stale
# one, and on the live tree a rewritten lock is a dirty tree that breaks the next `git pull`.
# Not `--silent`: with it a lock that does not match prints NOTHING and the step just fails.
JS_INSTALL = bun install --frozen-lockfile
# the Python install, both workspace members; `--locked` for JS_INSTALL's reason. A variable so
# tools/deploy.test.mjs can run `make deploy` itself with the installs stubbed.
UV_SYNC = uv sync --all-packages --locked

# ruff for the Python, and the package boundaries for everything (ADR 0014): no package may reach
# into another's source tree, only into what it publishes. See tools/check-boundaries.mjs.
#
# Both Python packages are members of ONE uv workspace (the root pyproject.toml, ADR 0021), so each
# `uv run --directory` below shares the root's .venv and uv.lock and reads its own [tool.ruff].
# `format --check` because nothing ran it: the library drifted eleven files from `make format`
# while every gate stayed green. `make format` fixes what it reports.
lint: check-boundaries check-test-support check-seams check-module-map check-make-targets check-served-root check-py-backend
	uv run --directory python ruff check .
	uv run --directory python ruff format --check .
	uv run --directory python-backend ruff check .
	uv run --directory python-backend ruff format --check .

check-boundaries:
	node tools/check-boundaries.mjs

# The Python backend's three lines (ADR 0021): it reaches the library only through its public
# modules, it places, modifies, cancels and exercises no order outside a `trading/` that does not
# exist, and nothing outside the engine reaches past the engine's door (check-seams' rule, which reads
# no Python). pytest rather than a node script because all three read the Python AST; each file says
# why it refuses what it refuses. They run HERE and only here: `make test` leaves them out of the
# backend's suite, so `make check` runs each once (`lint` before `test`).
PY_BACKEND_LINES = tests/test_library_boundary.py tests/test_no_trading.py tests/test_seams.py
check-py-backend:
	uv run --directory python-backend pytest -q $(PY_BACKEND_LINES)

# `src/` is the service and `testing/` is the harness that fakes it. Nothing the service runs may
# import the harness — it prices every code it is asked for. See tools/check-test-support.mjs.
check-test-support:
	node tools/check-test-support.mjs

# and the same rule INSIDE a package, for the directories whose whole point is one door:
# `backend/src/vendors/` exists so every market-data vendor is reached through `openVendors` (ADR
# 0015, 0019), and the clients it opens live in the library, `typescript/src/vendors/`, where only
# that door may reach them (ADR 0021). IB Gateway allows one connection per client id and the
# second displaces the first in silence. See tools/check-seams.mjs.
check-seams:
	node tools/check-seams.mjs

# Module for module (ADR 0021): every TypeScript backend module has a Python counterpart, or the
# table in tools/check-module-map.mjs says why not, or it is on a backlog that may only shrink.
check-module-map:
	node tools/check-module-map.mjs

# frontend/dist is the live document root, not just a committed artefact: a target that deletes it
# takes the dashboard down. See tools/check-served-root.mjs.
check-served-root:
	node tools/check-served-root.mjs

# Every `make <target>` named in the code or in CLAUDE.md is one this file has. Two differentials
# were deleted with the Python they compared against and nine comments went on naming them as the
# live check. See tools/check-make-targets.mjs.
check-make-targets:
	node tools/check-make-targets.mjs

# Each workspace package is installed as a LINK to its own directory: `node_modules/optionality` is
# `../typescript`, never the public registry's unrelated `optionality`. Installs first, because it
# reads what the install made. See tools/check-workspace-links.mjs.
check-workspace-links:
	$(JS_INSTALL) && node tools/check-workspace-links.mjs

# the Python only: the TypeScript has no formatter, by decision (CLAUDE.md says why)
format:
	uv run --directory python ruff format .
	uv run --directory python-backend ruff format .

# the Python package's suite (ADR 0014): every golden case in testdata/golden/, and the OpenD client with fakes
# TZ=UTC, as `cases` is: the corpus is generated under it, so it must be read under it
# and then the Python backend's (ADR 0021), pinned the same way before it has a clock to read —
# all of it but its three lines, which are `check-py-backend`'s (in `lint`). `--durations=20` so a
# slow test is named in every run's log rather than found by bisecting the suite.
test:
	TZ=UTC uv run --directory python pytest --durations=20
	TZ=UTC uv run --directory python-backend pytest --durations=20 $(addprefix --ignore=,$(PY_BACKEND_LINES))

# EVERYTHING a commit must pass. Each target below guards one thing, and running a subset is how a
# commit could pass while the canonical TypeScript broke — `make test` alone is only the Python.
#
# `lint` first and alone, then TWO LANES side by side: the Python suites (`make test`, one core,
# about a minute and a half) and the JavaScript lane (`check-js`, in its own order). The Python
# reads nothing the JavaScript lane writes, and the vitest suites keep their own cap of two workers,
# so this is one busy core more than a serial run, never more.
# Each lane's output goes to its own place, so neither is interleaved with the other: the JavaScript
# lane's is the terminal, the Python's a log printed when the lane ends — whole when it fails, its
# summary lines when it passes (pytest writes `in 70.13s (0:01:10)` past a minute). The log is one
# fixed path per checkout under $TMPDIR, overwritten each run, so only the latest is kept. Either
# lane failing fails the check, after both have ended.
# ^C, TERM or HUP stops both, at once. Each lane is a background job in a process group of its own
# (`set -m`), and the shell only WAITS: bash runs a trap only between commands, so a lane run in the
# foreground held a TERM sent to make (which make 3.81 passes to this shell alone) until that lane
# had finished — measured, eight minutes on. A `wait` returns as soon as a trapped signal arrives,
# and the trap terminates both groups — make, uv, pytest, vitest — whose ends `lane` then waits for.
check: lint
	@stopped=; dir="$${TMPDIR:-/tmp}"; dir="$${dir%/}/optionality-check-$$(printf %s "$(CURDIR)" | shasum | cut -c1-12)"; \
	mkdir -p "$$dir"; rm -f "$$dir"/*.end; log="$$dir/python.log"; start=$$(date +%s); \
	echo "python lane: make test, in the background; its log: $$log"; \
	set -m; \
	( $(MAKE) --no-print-directory test; s=$$?; date +%s >"$$dir/python.end"; exit $$s ) >"$$log" 2>&1 </dev/null & py=$$!; \
	( $(MAKE) --no-print-directory check-js; s=$$?; date +%s >"$$dir/js.end"; exit $$s ) </dev/null & js=$$!; \
	set +m; \
	trap 'stopped=1; kill -TERM -$$py -$$js 2>/dev/null' INT TERM HUP; \
	lane() { wait $$1; r=$$?; while kill -0 $$1 2>/dev/null; do wait $$1; r=$$?; done; return $$r; }; \
	lane $$js; js_rc=$$?; lane $$py; py_rc=$$?; trap - INT TERM HUP; \
	if [ -n "$$stopped" ]; then echo "--- make check stopped: both lanes terminated"; exit 130; fi; \
	js_secs=$$(( $$(cat "$$dir/js.end" 2>/dev/null || date +%s) - start )); \
	py_secs=$$(( $$(cat "$$dir/python.end" 2>/dev/null || date +%s) - start )); \
	if [ $$py_rc -eq 0 ]; then \
		echo "--- python lane passed in $${py_secs}s:"; \
		grep -E '^door scenarios|^=+ .* in [0-9.]+s( \([0-9:]+\))? =+$$' "$$log"; \
	else \
		echo "--- python lane FAILED (exit $$py_rc) after $${py_secs}s; its log, $$log:"; cat "$$log"; \
	fi; \
	echo "--- javascript lane $$( [ $$js_rc -eq 0 ] && echo passed || echo "FAILED (exit $$js_rc)" ) in $${js_secs}s"; \
	[ $$js_rc -eq 0 ] && [ $$py_rc -eq 0 ] || exit 1; \
	echo "all checks passed"

# The JavaScript lane of `make check`, in order: the installs' link check, the types, that every
# module loads, the generated corpora, then the suites — test-tools (after `playwright-chromium`, its
# prerequisite), the library's, the API's, both UI suites — and check-ui last, because it rebuilds
# the bundle. The browser suite runs only where the page could have changed
# (`test-ui-layout-if-page-changed`, below); the jsdom suite always.
check-js: check-workspace-links typecheck check-api check-cases check-scenarios test-tools test-lib test-api test-ui-fast test-ui-layout-if-page-changed check-ui check-opend

# The TypeScript API, which is what "the API" has meant since phase 9 (ADR 0009) — this ran uvicorn,
# so the documented way to "run the API locally" started the retired implementation instead.
#
# Four things are forced, because the live service is always running on this box:
#   a SNAPSHOT database  taken with the online backup, never cp (CLAUDE.md). A second sweeper
#                        writing live rows can stamp last_alarm_at and suppress a real alarm's
#                        cooldown, so a local instance gets its own copy of the real data.
#   TELEGRAM_* blank     belt and braces, NOT the thing that keeps the bot off: the bot is gated on
#                        OPTIONALITY_BOT=1 (main.ts), which only the plist sets, so a local run
#                        never polls getUpdates in the first place. Blanking the pair stops a local
#                        instance SENDING anything — a sweep here must not message the owner.
#                        Shell variables beat --env-file, which is what makes the blanking bite.
#   a long sweep         one sweep at startup is unavoidable (the loop fires immediately, on
#                        purpose), and 3600 stops it becoming a second sweeper after that. The
#                        snapshot's `sweep_interval` row is CLEARED (tools/serve-db.mjs), because
#                        the page's choice overrides .env (ADR 0025) and would sweep live OpenD
#                        every 5–60s from here. Never the live file: the tool refuses it.
#   its own IB client id IB Gateway allows ONE connection per client id and the second displaces
#                        the first in silence (ADR 0019), so a local run on the live service's id
#                        (31415, the default) knocked the live service's References off the gateway
#                        with nothing logged on either side. 31417, like the port. An id rather than
#                        a blank IBKR_HOST, so a local run still reaches the gateway it is testing.
# PORT is left alone: main.ts defaults to 31417, so it cannot collide with the live 31415.
SERVE_DB = data/optionality-ts.db.serve
serve:
	node backend/tools/backup/backup.ts $(TS_DB) $(SERVE_DB)
	node tools/serve-db.mjs $(SERVE_DB) --not $(TS_DB)
	OPTIONALITY_DB_PATH=$(SERVE_DB) TELEGRAM_BOT_TOKEN= TELEGRAM_CHAT_ID= IBKR_CLIENT_ID=31417 \
	  MONITOR_INTERVAL_SECONDS=3600 node --env-file=.env backend/src/main.ts

# two suites, split by what they can prove. jsdom has no layout engine at all, so the
# fitting mechanism is invisible to it — see ADR 0008. Both run here: the reason for
# measuring rather than guessing was to catch what nobody thinks to check by hand, and a
# check you have to remember to run does not do that.
test-ui: test-ui-fast test-ui-layout

test-ui-fast:
	$(JS_INSTALL) && bun run --cwd frontend test

# NOTE: the first run downloads a headless Chromium (~95MB) into ~/Library/Caches.
# Nothing here touches the deploy path — ADR 0006 keeps node off that entirely.
UI_LAYOUT = bun run --cwd frontend test:browser
test-ui-layout: playwright-chromium
	$(UI_LAYOUT)

# The browser suite, in `make check`, only when the branch could have moved the page (the owner's
# rule, 2026-12-18): a backend, Python, tools or docs change cannot move its layout, and the suite is
# the check's slowest. tools/page-changed.mjs decides, from the branch's difference with its
# merge-base on origin/main plus the working tree: anything under frontend/, the installs, the
# vitest/Vite/Playwright configs, ANY change to this Makefile (no line reliably scopes the
# suite's target), and the three files outside frontend/ the page reaches. It runs in full on main
# itself — so the check after every merge runs it — with FULL=1, and on any doubt (no origin/main, a
# shallow clone, a detached HEAD); and on anything the script prints but `skip:`, a crash included.
# A skip says so in one line. `make test-ui-layout` and `make test-ui` always run it. Its recipe is
# `test-ui-layout`'s own (`UI_LAYOUT`), with Chromium a prerequisite here, so in `make check` it is
# installed once, by whichever target asks first, rather than again by a second make.
test-ui-layout-if-page-changed: playwright-chromium
	@verdict=$$(FULL="$(FULL)" node tools/page-changed.mjs) || verdict="run: tools/page-changed.mjs failed"; \
	case "$$verdict" in \
		skip:*) echo "skipped the browser suite (test-ui-layout): $${verdict#skip: } — FULL=1 runs it";; \
		*) echo "browser suite: $${verdict#run: }"; $(UI_LAYOUT);; \
	esac

# Playwright's Chromium, for every suite that opens one: the layout suite above and
# tools/first-load.test.mjs (#483), which `test-tools` runs BEFORE test-ui — so after a Playwright
# bump `make check` stopped there with "Executable doesn't exist" while only test-ui-layout could
# install it. A prerequisite of both; quick when the browser is already there.
playwright-chromium:
	$(JS_INSTALL) && bunx playwright install --with-deps chromium >/dev/null 2>&1 || true

# the bundle is COMMITTED, so node is needed only to change the frontend, never to run
# the service — a failed build must not become a failed deploy, and now that Caddy serves
# the files directly it would leave nothing to serve at all
build-ui:
	$(JS_INSTALL) && cd frontend && VITE_BASE=$(UI_BASE) bun run build

# A committed bundle can drift from its source; this is what catches it.
#
# It builds somewhere else and compares. frontend/dist is the directory CADDY SERVES — the UI
# agent's OPTIONALITY_UI_ROOT points straight at it and file_server reads from disk per request —
# so this used to begin `rm -rf frontend/dist` and took the live dashboard down for the length of
# every check, and left it down if the build failed. CLAUDE.md says to run `make check` before
# every commit, so that was several times a day.
#
# The rm was there for a real bug: Tailwind skips .gitignore'd paths, frontend/dist is deliberately
# not ignored, so a build with a dist in place was scanning its own previous output and emitting
# 3KB of utilities that existed only because a former build mentioned them. That cause is gone —
# shared/app.css pins `@import "tailwindcss" source("..")`, which scopes the scan to frontend/src — and the
# rm with it: measured 2026-10-31, a build with a dist present and one without are byte-identical,
# same content hashes in both filenames.
#
# Comparing the fresh build against the tree ON DISK, not `git diff`, which is a different claim.
# A rebuild renames the hashed assets, so the new files are untracked and the old ones deleted;
# git diff reported that as "stale" until they were staged, which made `make build-ui && make
# check` fail for a reason that had nothing to do with the bundle being right.
check-ui:
	@$(JS_INSTALL)
	@out=$$(mktemp -d); \
	if ! (cd frontend && VITE_BASE=$(UI_BASE) bunx vite build --outDir $$out --emptyOutDir >/dev/null 2>&1); then \
		rm -rf $$out; echo "the frontend build failed"; exit 1; \
	fi; \
	if diff -r $$out frontend/dist >/dev/null; then \
		rm -rf $$out; echo "frontend bundle matches its source"; \
	else \
		rm -rf $$out; \
		echo "frontend bundle is stale — run 'make build-ui' and commit the result"; exit 1; \
	fi

# Resolve a frontend/dist conflict, which is the only kind this repo produces regularly.
#
# Two branches that both touch the frontend commit different bundles, so dist collides as a
# rename/rename on the hashed asset plus index.html. Neither side is right and no blend of them
# is either: a build has exactly one correct answer for the merged source. So this rebuilds from
# the merged source and stages whatever comes out. (It used to `rm -rf frontend/dist` first; that
# is both unnecessary — vite empties its own outDir — and the live document root, see check-ui.) Source conflicts must be settled first — the bundle is built FROM them —
# and it refuses to run while any remain rather than baking a conflict marker into the output.
resolve-ui:
	@unresolved=$$(git diff --name-only --diff-filter=U | grep -v '^frontend/dist/' || true); \
	if [ -n "$$unresolved" ]; then \
		echo "source conflicts remain; the bundle is built from these, so settle them first:"; \
		echo "$$unresolved" | sed 's/^/  /'; \
		exit 1; \
	fi
	$(MAKE) build-ui
	git add -A frontend/dist
	@echo "frontend/dist rebuilt from the merged source and staged; continue the merge or rebase."

# The one path that keeps both services in step. Skew is the price of running them
# separately (ADR 0006); this is what stops it happening by simple forgetfulness.
#
# BOTH backends are installed, whichever is live (ADR 0021): bun for the TypeScript (#412), uv for the
# Python, so a switch never waits on an install and a merge that changes either lands in both.
# `--frozen-lockfile` and `--locked` because this is the live checkout: a lock that would have to be rewritten here means
# the merge carried a stale one, and a deploy that dirties the tree breaks the next `git pull`.
# Which backend the API agent runs is READ from its installed plist, never assumed — and a Python
# this tree cannot back (the guard in tools/use-backend.mjs) stops the deploy before the restart.
#
# CHECK FIRST, THEN MOVE THE TREE. Caddy serves frontend/dist straight from this checkout, so the
# moment the tree moves the dashboard is the new one — and this used to `git pull` first, so any
# failure after it (an install, the link check, `uv sync --locked`, the Python guard, the backup)
# left the NEW dashboard in front of the OLD API: the drift of 2026-11-12. Now:
#
#   1. fetch, and refuse what is not a fast-forward;
#   2. `deploy-verify` — the installs, the link check and the guard — for the FETCHED commit, in a
#      temporary worktree beside this one, by THAT commit's Makefile (`make -C`);
#   3. the backup (`deploy-backup`), still before anything here changes;
#   4. fast-forward to exactly the commit that was checked;
#   5. `deploy-after-pull`, by the Makefile the merge brought: the same installs here — fast, from the
#      caches step 2 warmed — then restart both agents and WAIT for /health to answer 200 from the
#      new process, failing loudly when it does not (tools/use-backend.mjs `restart`).
#
# A failure in 1–3 leaves HEAD and frontend/dist exactly as they were. tools/deploy.test.mjs runs
# this recipe against a fixture repository to hold that.
#
# Its last line, and only on success, is the command to run next: `make deploy-check` with SINCE set
# to the local time read before step 1 (#493), so the backup and the restart both fall after it.
# Only printed: deploy-check stays a step of its own (#488). Any failure prints no such line.
#
# The tree move and the rest are TWO make invocations on purpose. make reads this file once, before
# the first line runs, so a single recipe that moves the tree goes on to run the recipe it read
# BEFORE the move: the deploy that lands a change to these steps would run the old ones. #412 was
# such a change — the old recipe's `npm install`, against a tree whose package-lock.json the pull
# had just deleted, would have re-resolved packages with no lock and restarted the live API on them.
# A second make reads the file the merge brought, so what runs is always what was merged — and the
# same holds for step 2, which runs the fetched commit's own `deploy-verify`.
#
# The schema step is the backend's own: whichever runs applies what is pending in
# schema/migrations/ at boot and fails fatally if one does not (ADR 0011).
deploy:
	@set -e; \
	since=$$(date '+%Y-%m-%d %H:%M:%S'); \
	git fetch --quiet; \
	from=$$(git rev-parse HEAD); to=$$(git rev-parse '@{u}'); \
	unchanged="nothing here changed: HEAD is still $$(git rev-parse --short $$from), and so is the dashboard"; \
	if ! git merge-base --is-ancestor $$from $$to; then \
		echo "make deploy: $$(git rev-parse --short $$to) is not a fast-forward of HEAD; $$unchanged"; exit 1; \
	fi; \
	wt=$$(mktemp -d "$${TMPDIR:-/tmp}/optionality-deploy.XXXXXX"); \
	cleanup='git worktree remove --force "$$wt" >/dev/null 2>&1 || true; rm -rf "$$wt"'; \
	trap "$$cleanup" EXIT; trap "$$cleanup; exit 130" INT TERM HUP; \
	git worktree add --quiet --detach "$$wt" $$to; \
	echo "checking $$(git rev-parse --short $$to) in $$wt, before anything here changes"; \
	if ! $(MAKE) --no-print-directory -C "$$wt" deploy-verify; then \
		echo "make deploy: the checks failed for $$(git rev-parse --short $$to) (above); $$unchanged"; exit 1; \
	fi; \
	git worktree remove --force "$$wt"; \
	if ! $(MAKE) --no-print-directory deploy-backup; then \
		echo "make deploy: the backup failed (above); $$unchanged"; exit 1; \
	fi; \
	git merge --ff-only --quiet $$to; \
	if ! $(MAKE) --no-print-directory deploy-after-pull DEPLOY_BACKED_UP=1; then \
		echo "make deploy: the tree is at $$(git rev-parse --short $$to) and the dashboard serves its bundle, but the"; \
		echo "  API is not confirmed on it (above). Fix what it says and run 'make deploy' again."; exit 1; \
	fi; \
	echo "next: make deploy-check SINCE=\"$$since\""

# What a commit must pass before the live tree moves to it, run in the tree it is to check: the
# installs, the workspace links and the Python guard. `make deploy` runs the FETCHED commit's copy in
# a temporary worktree; `deploy-after-pull` runs it again here.
deploy-verify:
	$(JS_INSTALL)
	node tools/check-workspace-links.mjs
	$(UV_SYNC)
	@backend=$$(node tools/use-backend.mjs installed) && echo "$(API_LABEL) runs the $$backend backend, and this tree can back it"

# `make deploy` past the tree move; not for running alone. It takes the backup itself unless
# deploy says it has (DEPLOY_BACKED_UP), because the deploy that FIRST lands this recipe is run by
# the one before it, which pulled and then called this with nothing.
deploy-after-pull: deploy-verify
	$(if $(DEPLOY_BACKED_UP),,$(MAKE) --no-print-directory deploy-backup)
	$(MAKE) --no-print-directory launchd-ui-restart
	@$(MAKE) --no-print-directory launchd-api-restart || { \
		echo "make deploy: the API did not come back on $$(git rev-parse --short HEAD), and the dashboard already serves"; \
		echo "  its bundle. Read ~/Library/Logs/optionality-api.log ('make api-logs')."; exit 1; }
	@echo "both services restarted, and /health answers 200"

# The backup every restart takes first, so it predates whatever migration the restarted backend
# applies at boot: `make deploy`'s and `make use`'s, which are the same backup on purpose.
#
# It is taken with SQLite's online backup, NOT `cp`. In WAL mode `cp` copies the main file
# and leaves the write-ahead log beside it, so the copy is current only as far as the last
# checkpoint — measured at 1 row of 500 on a scratch database, and still valid SQLite, which is
# what makes it dangerous.
deploy-backup:
	node backend/tools/backup/backup.ts $(TS_DB) $(TS_DB).bak-$$(date +%Y%m%d-%H%M%S)
	node backend/tools/backup/prune-deploy.ts data

# The live dashboard checked after `make deploy` (#488), read-only: /health, the API's start time,
# the newest deploy backup, the tailnet URL's cache headers and compression, and both pages in
# Chromium with every non-GET aborted — one PASS or FAIL line each, non-zero when any fails, and the
# screenshots' directory (a temporary one, never beside the repository) printed last. Run from the
# live tree; SINCE="2026-11-30 10:00:00" judges the start time and the backup against the deploy.
# Never part of `deploy`: by then the tree has moved, and a failed screenshot check must not look
# like a failed deploy. Never part of `check` either: it reads the live service. Its test,
# tools/deploy-check.test.mjs, runs it against a local fixture.
# NOT `playwright-chromium` as a prerequisite: that runs `bun install`, and in the live tree only
# `make deploy` may; with no Chromium the browser check fails saying to run it.
# HOST, API_PORT and DATA_DIR (another dashboard, API and backups, for a test) are passed only from
# make's command line: one some shell exports would otherwise replace the live one's in silence.
from_command_line = $(if $(filter command line,$(origin $(1))),$($(1)))
deploy-check:
	HOST="$(call from_command_line,HOST)" API_PORT="$(call from_command_line,API_PORT)" \
		DATA_DIR="$(call from_command_line,DATA_DIR)" SINCE="$(SINCE)" node tools/deploy-check.mjs

# Switch the live service between the two backends (ADR 0021, Decision 3): ONE agent label, so
# exactly one is ever loaded. Checked first — the guard and a rendering that lints — so a refused
# switch touches nothing and takes no backup (which would prune an older one); then the backup
# `make deploy` takes; then tools/use-backend.mjs boots the running backend out, waits for it and
# its port to be gone, installs the plist for BACKEND, boots it in and waits for /health to
# answer 200, saying so if it does not.
#
# BACKEND=python is REFUSED while the port is unfinished: the door-scenario backlog not empty,
# no `__main__.py`, or no uv environment for launchd to run. There is no override. A drill —
# the Python live by hand, on the owner's request, never on a schedule — waits for the port.
use:
	@case "$(BACKEND)" in ts|python) ;; *) echo "usage: make use BACKEND=ts|python"; exit 2;; esac
	node tools/use-backend.mjs check $(BACKEND)
	$(MAKE) deploy-backup
	node tools/use-backend.mjs switch $(BACKEND)

# A stub IB Gateway speaking the SOCKET protocol, for driving the TWS client by hand. It replays a
# conversation from testdata/vendors/ibkr-gateway/ (ARGS="--conversation <name>"), each recorded
# from the real gateway or constructed and labelled so, never invented in the stub — a stub
# written from the same reading as the decoder agrees with it, and agrees wrongly if the reading
# was wrong. Proves the client, never the provider.
ibkr-fake-gateway:
	node backend/tools/ibkr-fake-gateway.ts $(ARGS)

# The golden cases (ADR 0014): what the TypeScript domain computes, which the Python package must
# reproduce exactly. Generated, never edited; `test-lib` fails too when they are stale. The same
# pass writes the vendor corpus and what the IB Gateway client makes of each recorded conversation
# (testdata/vendors/ibkr-gateway/expected/, ADR 0021), replayed over loopback in about a second.
#
# TZ=UTC, for the same reason typescript/vitest.config.ts pins it: a function with a default zone
# reads the RUNNING machine's, so `displayTime(when)` wrote +08:00 here and would write +01:00 in
# Berlin. The corpus is shared ground that a third implementation has to agree with (ADR 0017), so
# it cannot depend on where it was generated. The verifier already ran under UTC and the generator
# did not, which is how a case written by `make cases` could fail `make test-api` on the same
# machine — found by adding the first case that omitted a zone.
cases:
	TZ=UTC node tools/cases.ts
	$(MAKE) scenarios

check-cases:
	TZ=UTC node tools/cases.ts --check

# The door scenarios (ADR 0021): a world, one request, Telegram message or sweep tick, and exactly
# what the service did — the shared ground a second backend is held to at the service's three
# doors. Generated from backend/testing/scenarios/inputs/, never edited; `test-api` replays every
# file and fails when a door can do something no scenario shows.
#
# Regenerated by `make cases` as well, and not merely beside it: `/health` reports the golden
# fingerprint, so a domain change that rewrites the cases rewrites a scenario too. TZ=UTC for the
# cases' reason. The generator lives under backend/testing/ because it runs the service on fake
# vendors, and only test support may import those (check-test-support).
scenarios:
	TZ=UTC node backend/testing/scenarios/generate.ts

check-scenarios:
	TZ=UTC node backend/testing/scenarios/generate.ts --check

# The repo-wide tools' own arithmetic (ADR 0016) — the release version in particular, which is
# where a version scheme goes wrong silently. Its own invocation because tools/ is not a package:
# it is what reads and writes ACROSS the packages, so neither workspace's suite covers it. Capped at
# two workers on the command line, as every package's vitest config caps it (VITEST_MAX_WORKERS overrides,
# a whole number of at least 1; anything else is 2, as the configs read it).
test-tools: playwright-chromium
	n="$${VITEST_MAX_WORKERS:-2}"; case "$$n" in ""|*[!0-9]*|0*) n=2;; esac; \
		bunx vitest run --root tools --maxWorkers=$$n --minWorkers=1

# Cutting a release of the Python package (ADR 0016). Two steps, because CLAUDE.md forbids pushing
# to main: the version bump is a commit and goes through a PR like anything else, so only the tag
# can be applied afterwards. The refusals live in the script, which is tested.
#
# TZ=UTC because the version IS a date and a notebook pins it: `calver()` reads the machine's zone,
# so a cut near midnight names a different day in Singapore than in Berlin. Its own suite passes
# explicit dates, so it can never notice — the only place the zone can be fixed is here.
py-cut:
	TZ=UTC node tools/py-release.mjs --cut

py-tag:
	node tools/py-release.mjs --tag

# the TypeScript library (ADR 0021): the domain, the vendor clients, and the golden cases' own
# guards — `cases.test.ts` is what fails when the corpus is stale or a domain export has no case.
# Named by its package name, `optionality`; its directory is `typescript/` (the compiler owns that name).
test-lib:
	$(JS_INSTALL) && bun run --cwd typescript test

# the TypeScript backend (ADR 0009). No build target: Node runs the source directly, so there
# is nothing to compile and nothing to commit — the frontend's dist has no backend equivalent.
test-api:
	$(JS_INSTALL) && bun run --cwd backend test

typecheck:
	$(JS_INSTALL) && bun run typecheck

# tsc is not enough. Node runs the TypeScript by ERASING types, so syntax that would have to EMIT
# code is rejected at load time — and tsc accepts it while vitest transforms it, so neither
# notices. Two classes reached main unable to load at all. Both packages Node runs, the library
# and the backend. See tools/check-loads.ts.
check-api:
	node tools/check-loads.ts

# A first install, for a machine with no agent loaded: the TypeScript unless BACKEND says otherwise,
# rendered by the same script `make use` uses, so the Python's guard stands here too. Switching an
# agent that is already loaded is `make use`'s.
launchd-api-install:
	mkdir -p $(HOME)/Library/LaunchAgents $(HOME)/Library/Logs
	node tools/use-backend.mjs render $(or $(BACKEND),ts) $(API_PLIST)
	launchctl bootstrap gui/$$(id -u) $(API_PLIST)

# kickstart, and wait until a NEW process answers /health with 200 (tools/use-backend.mjs `restart`)
launchd-api-restart:
	node tools/use-backend.mjs restart

launchd-api-uninstall:
	-launchctl bootout gui/$$(id -u)/$(API_LABEL)
	rm -f $(API_PLIST)

api-logs:
	tail -f $(HOME)/Library/Logs/optionality-api.log

# The nightly backup: a checked, gzipped online copy of the live database, kept 14 nights and 12
# monthly (backend/tools/backup/nightly.ts). `make backup` runs it now; the agent runs it at 06:00.
# Restore with `make restore FROM=...`, never by copying a file over $(TS_DB) (see restore.ts).
backup:
	node backend/tools/backup/nightly.ts $(TS_DB) "$(BACKUP_DIR)"

# Put a nightly backup back: checks the backup, stops the API, restores (keeping what it replaces),
# then ALWAYS starts the API again and waits for /health — its boot migrates an older file forward.
# FROM is a file from $(BACKUP_DIR). The order, and why, is tools/restore.mjs; DRY_RUN=1 prints it.
restore:
	@test -n "$(FROM)" || { echo "usage: make restore FROM=$(BACKUP_DIR)/optionality-ts-YYYYMMDD.db.gz"; exit 1; }
	node tools/restore.mjs "$(FROM)" $(TS_DB)

# The agents' logs in ~/Library/Logs, copied aside gzipped and emptied in place once over 10 MB,
# three kept (tools/rotate-logs.mjs says why copy-and-truncate). The backup agent runs it every night
# after the backup — reinstall that agent (`make launchd-backup-install`) to pick it up — and this
# runs it now. No sudo, unlike newsyslog.
rotate-logs:
	node tools/rotate-logs.mjs $(HOME)/Library/Logs

launchd-backup-install:
	@test -n "$(NODE_BIN)" || { echo "node not found"; exit 1; }
	mkdir -p $(HOME)/Library/LaunchAgents $(HOME)/Library/Logs "$(BACKUP_DIR)"
	-launchctl bootout gui/$$(id -u)/$(BACKUP_LABEL) 2>/dev/null
	sed -e 's|__NODE__|$(NODE_BIN)|g' -e 's|__REPO__|$(CURDIR)|g' -e 's|__HOME__|$(HOME)|g' \
		-e "s|__BACKUP_DIR__|$$(cd "$(BACKUP_DIR)" && pwd)|g" \
		deploy/macos/optionality-backup.launchd.plist.template > $(BACKUP_PLIST)
	plutil -lint $(BACKUP_PLIST)
	launchctl bootstrap gui/$$(id -u) $(BACKUP_PLIST)

launchd-backup-uninstall:
	-launchctl bootout gui/$$(id -u)/$(BACKUP_LABEL)
	rm -f $(BACKUP_PLIST)

# Watches OpenD, the one process everything else depends on and the only one nothing was watching
# — it exited unattended on 2026-11-08 and the sweep failed 646 times over 2h42m. A TIMER rather
# than KeepAlive: `~/openD.sh` backgrounds OpenD and returns, so KeepAlive would see the script
# finish and restart it for ever; and KeepAlive can only see whether a process exists, where the
# failure that matters is an OpenD that is up with its websocket port shut. The script's `ensure`
# tells those apart. It calls ~/openD.sh, which is NOT in this repository: it is the owner's and
# predates this agent, and pointing at it beats moving it.
# The account comes from .env and is stamped into the GENERATED plist, which lives outside this
# repository — so it is on disk only where git does not look. `-f2-` keeps everything after the
# first `=`: `-f2` truncates at a second one, which is the careless extraction that wrote the
# literal string `$$ {OPEND_LOGIN_ACCOUNT:-...}` into a config file and sent OpenD into a
# restart loop on 2026-11-08.
OPEND_ACCOUNT = $(shell grep -E '^OPEND_LOGIN_ACCOUNT=' .env 2>/dev/null | head -1 | cut -d= -f2-)

launchd-opend-install:
	@test -x deploy/macos/opend.sh || { echo "deploy/macos/opend.sh missing or not executable"; exit 1; }
	@test -n "$(OPEND_ACCOUNT)" || { echo "OPEND_LOGIN_ACCOUNT is not set in .env — refusing to install an agent that would restart a failing login every 60s"; exit 1; }
	mkdir -p $(HOME)/Library/LaunchAgents $(HOME)/Library/Logs
	-launchctl bootout gui/$$(id -u)/$(OPEND_LABEL) 2>/dev/null
	sed -e 's|__HOME__|$(HOME)|g' -e 's|__REPO__|$(CURDIR)|g' \
		-e 's|__OPEND_ACCOUNT__|$(OPEND_ACCOUNT)|g' \
		deploy/macos/optionality-opend.launchd.plist.template > $(OPEND_PLIST)
	chmod 600 $(OPEND_PLIST)
	plutil -lint $(OPEND_PLIST)
	launchctl bootstrap gui/$$(id -u) $(OPEND_PLIST)
	@echo "watching OpenD every 60s; logs: $(HOME)/Library/Logs/optionality-opend.log"

# Two copies of the control script exist on purpose: this one is committed, and ~/openD.sh must
# keep working with no repository cloned. Two copies of anything drift, and the only question is
# whether you find out — so this is the same arrangement `check-ui` uses for the committed bundle.
# The account line is normalised away because it is the one difference BY DESIGN.
check-opend:
	@a=$$(mktemp); b=$$(mktemp); \
	if [ ! -f $(HOME)/openD.sh ]; then \
		rm -f "$$a" "$$b"; \
		echo "~/openD.sh absent — nothing to compare (this check is for the owner's machine)"; \
	else \
		sed -E 's|^LOGIN_ACCOUNT=.*|LOGIN_ACCOUNT=X|' $(HOME)/openD.sh > "$$a"; \
		sed -E 's|^LOGIN_ACCOUNT=.*|LOGIN_ACCOUNT=X|' deploy/macos/opend.sh > "$$b"; \
		if diff -u "$$a" "$$b" > /dev/null; then \
			rm -f "$$a" "$$b"; echo "~/openD.sh matches deploy/macos/opend.sh"; \
		else \
			echo "~/openD.sh and deploy/macos/opend.sh have DRIFTED — 'make opend-sync', or reconcile by hand:"; \
			diff -u "$$a" "$$b" || true; rm -f "$$a" "$$b"; exit 1; \
		fi; \
	fi

opend-sync:
	@test -f $(HOME)/openD.sh || { echo "~/openD.sh absent; copy deploy/macos/opend.sh there and set its account"; exit 1; }
	@acct=$$(grep -E '^LOGIN_ACCOUNT=' $(HOME)/openD.sh); \
		awk -v a="$$acct" '/^LOGIN_ACCOUNT=/ { print a; next } { print }' deploy/macos/opend.sh > $(HOME)/openD.sh.new && \
		chmod 755 $(HOME)/openD.sh.new && zsh -n $(HOME)/openD.sh.new && \
		mv $(HOME)/openD.sh.new $(HOME)/openD.sh && \
		echo "~/openD.sh synced from deploy/macos/opend.sh, account kept"

launchd-opend-uninstall:
	-launchctl bootout gui/$$(id -u)/$(OPEND_LABEL)
	rm -f $(OPEND_PLIST)

opend-logs:
	tail -f $(HOME)/Library/Logs/optionality-opend.log

backup-logs:
	tail -f $(HOME)/Library/Logs/optionality-backup.log

# the dashboard's own agent: Caddy, serving frontend/dist and nothing else
launchd-ui-install:
	@test -n "$(CADDY_BIN)" || { echo "caddy not found — brew install caddy"; exit 1; }
	mkdir -p $(HOME)/Library/LaunchAgents $(HOME)/Library/Logs
	sed -e 's|__CADDY__|$(CADDY_BIN)|g' -e 's|__REPO__|$(CURDIR)|g' -e 's|__HOME__|$(HOME)|g' \
		deploy/macos/optionality-ui.launchd.plist.template > $(UI_PLIST)
	plutil -lint $(UI_PLIST)
	OPTIONALITY_UI_ROOT=$(CURDIR)/frontend/dist $(CADDY_BIN) validate --config deploy/Caddyfile
	launchctl bootstrap gui/$$(id -u) $(UI_PLIST)

launchd-ui-restart:
	launchctl kickstart -k gui/$$(id -u)/$(UI_LABEL)

launchd-ui-uninstall:
	-launchctl bootout gui/$$(id -u)/$(UI_LABEL)
	rm -f $(UI_PLIST)

ui-logs:
	tail -f $(HOME)/Library/Logs/optionality-ui.log
