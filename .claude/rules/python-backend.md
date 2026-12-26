---
paths:
  - "python-backend/**"
---

# The Python backend

- `python-backend/` — `optionality_backend` (ADR 0021): the Python backend, able to run
  the whole service, one backend at a time. Ported module by module, bottom up (phase 4, every
  module since 2026-11-10):
  **read its README's "Porting a module" before porting one** — the path, the docstring, which
  JavaScript behaviours go through `optionality.js`, async on one loop, names, and how the tests
  are ported. Its `tests/` also holds the three lines `check-py-backend` runs, and only it (`make
  test` leaves them out, so `make check` runs each once) —
  `tests/test_library_boundary.py` (no `optionality._*`, no `optionality.research`, no reach into the library's source by path), `tests/test_seams.py`
  (`check-seams`' table, `SEAMS`, for the Python: the vendors' one door and the library clients
  behind it, which only the descriptors may open; the engine's door, reached by `__main__` alone;
  and `entrypoints/`, where `http/__init__.py` and `bot/bot.py` are the doors, `__main__` the only
  caller besides two declared pieces of test support, and a new surface with no door fails. A
  door hands out what its `__all__` lists and nothing else, so with the engine's withholding
  `SweepHealth` the class is unnameable from outside, as `check-seams` and `engine/index.ts` make
  it for `main.ts` — the omission alone holds nothing where any submodule is one import away. Its
  own tests live at the mirrored path under `tests/`, and only they may reach in) and
  `tests/test_no_trading.py`
  (no order placed, modified, cancelled or exercised outside `optionality_backend/trading/`, which
  must not exist until a trading ADR creates it; the forbidden names and the reader that applies
  them are the library's `optionality.no_trading`, imported by name, whose own suite re-derives
  them from `ib_async`'s source and holds the library to the same rule with no door). All three run
  against fixture trees. `tests/engine/` runs on a VIRTUAL-TIME loop (`tests/virtual_time.py`, which
  its `conftest.py` puts under it through pytest-asyncio's loop-factory hook; a test elsewhere takes it
  with `@on_virtual_time`): the scheduler's suite keeps the TypeScript's real
  intervals and deadlines and sleeps for none of them, and an exception a timer callback raised,
  which a real loop only logs, errors the test. Never released:
  it runs from the working tree, as `backend/` does.
  **`tests/scenarios/`** is the door scenarios' Python runner (ADR 0021, phase 2), mirroring
  `backend/testing/scenarios/`: `world.py` builds a scenario's database with the backend's own
  `db/open.create_database` (from `schema/schema.sql`, STAMPED), as `world.ts` calls `createDatabase`, fills it and reads it back — the TypeScript's database cell for
  cell, storage class and stored bytes, all but the stamp's own time (measured ONCE, by hand, over
  all 120 worlds on 2026-11-09: no gate can run both languages), and round-tripped against every
  file by `test_scenario_world.py`, which IS a gate; `compare.py` is the README's "Comparing" (`1` is `1.0`,
  `True` is not `1`, key order is nothing, an extra key is a difference); `doors.py` runs the
  three doors in `doors.ts`'s four steps. **`backend.py` is THE SEAM**: `build(world)` returns the
  Python backend on a world — since phase 3 the HTTP door (`create_app` on the world's database,
  Settings read from its `.env` lines), driven through `httpx2.ASGITransport` on an
  `asyncio.Runner` the service owns, in the caller's thread. Not FastAPI's `TestClient`: it runs the
  app on a loop in a thread of its own, and the database, opened with sqlite3's same-thread check ON
  so that it holds the one-loop rule, refuses the first query there. A door not yet ported must
  RAISE, never do nothing (`NotPorted`, which no door raises since phase 4): two
  scenarios expect nothing at all, and an empty backend passes both. `backlog.py` holds the
  shrinking list: a listed scenario that passes FAILS ("take it off the backlog"), one not listed
  must pass, a listed one that no longer exists fails, and the list is written out — a test reads
  its syntax — so a new scenario joins it only in a diff. `test_scenario_runner.py` holds all of
  that against small worlds and a fake backend, because a suite of skips — all 120 scenarios were,
  when it was written on 2026-11-09 — cannot show a runner compares anything.
  **How it starts**: `python -m optionality_backend --env-file=.env`, which is `__main__.py`, the
  port of `main.ts`, in the order `listen.py`'s docstring gives the lock (.env, port, settings,
  database, vendors, sweep, app, bot, startup line). `entrypoints/http/listen.py` takes the port
  first, as `listen.ts` does — a socket it binds itself and hands to uvicorn, with `SO_REUSEADDR` as
  libuv sets it (without it a restart is refused for ~30s by TIME_WAIT and reads "another backend
  is running") and uvicorn's signal handling, logging and access log off. The bot is started, as
  `main.ts` starts it, only when `OPTIONALITY_BOT=1` AND Telegram has a token and a chat, and is
  stopped first; `tests/test_main.py` boots it against a fake Telegram on 127.0.0.1 (a script
  points `telegram.API` there), never the real one. Every way out is `exit_now` — the exit line,
  then `os._exit`, as `process.exit` leaves — because the interpreter's own exit joins every
  non-daemon thread, and the moomoo SDK's connect retries a dead OpenD for ever on one: a stop
  during an OpenD outage would otherwise wait for launchd's SIGKILL (`tests/test_main.py` boots it
  against TEST-NET-1 and stops it mid-retry). Its logging is `log.py`, the port of `log.ts`, which
  `__main__` imports first and which works by being loaded: every entry starts with the time in
  `DISPLAY_TZ` (#576), INFO goes to stdout and WARNING up to stderr, as `console` splits them, and every
  library is held at WARNING: httpx2 logs each request at INFO, and Telegram's URL carries the bot token.
  What Python prints beside `logging` goes through it too — a warning, an error in a thread or a
  finalizer, one at import — and so do the moomoo SDK's own console lines, whose time it replaces.
  `.env` reaches it as `--env-file=.env`, read by `env.load_env_file`: Node's own reader ported
  branch for branch and held to the real `node --env-file`, because `python-dotenv` reads the same
  file differently (a `#` inside a value, `${VAR}`).
