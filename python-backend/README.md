# optionality-backend

The optionality service in Python: the standby beside the TypeScript backend, able to run the whole
service — the sweep and its alarms, the database, the API the dashboard calls and the bot — so that
either can be the live one, one at a time (ADR 0021). It was ported module by module, bottom up
(phase 4, done 2026-11-10), and `make check-module-map` holds it there.

**It is never released.** It runs from the working tree, as `backend/` does, under the launchd agent
that `make deploy` restarts — so what is checked out is what runs, and there is no version anybody
pins. `make use BACKEND=python` puts it there, and refuses to while the port is incomplete: a
scenario on the door backlog, a module with no port, or no `__main__.py` (`tools/use-backend.mjs`).
The library beside it, `python/`, is the opposite: released by git tag (ADR 0016) and installed
by notebooks from its subdirectory. The two share one uv workspace, rooted at the repository's
`pyproject.toml`, with one `uv.lock`.

It depends on `optionality` only through what the library publishes, it places no order, and its
engine is reached through one door:

- `tests/test_library_boundary.py` refuses a private `optionality._*` module or name,
  `optionality.research` (no golden case holds it, ADR 0020), and any reach into the library's
  source by path.
- `tests/test_no_trading.py` refuses any reference that places, modifies, cancels or exercises an
  order, outside a `trading/` module that does not exist until an ADR creates it (ADR 0021,
  Decision 8). The list of what it refuses, and the reader that applies it, are the library's
  (`optionality.no_trading`): the IB Gateway client is the library's too, and the library holds
  itself to the same rule with no door at all, re-deriving the list from `ib_async` in its suite.
- `tests/test_seams.py` is `check-seams`, which reads no Python, for the Python: the same seams in
  one table, `SEAMS`. `vendors/` has one door, and the library's clients behind it are opened by the
  descriptors alone (IB Gateway's second connection on a client id displaces the first in silence);
  `engine/`'s door is reached by `__main__` alone, and its `__all__` withholds `SweepHealth`, which
  makes the class unnameable from outside, as it is for `main.ts` (`engine/__init__.py` says why);
  `entrypoints/`' doors are `http/__init__.py` and `bot/bot.py`, for `__main__` and two declared
  pieces of test support, and a new surface with no door fails the day it arrives. A door hands
  out what its `__all__` lists, so a port that adds a door writes one. A seam's own tests live at
  the mirrored path under `tests/` (`tests/engine/` for `engine/`), and only they may reach past it.

All three run in `make lint` (`check-py-backend`), which is part of `make check`; `make test` leaves
them out, so the check runs each once. Run them alone with `make check-py-backend`.

It is held to the TypeScript at the service's three doors (ADR 0021, Decision 4):
`tests/test_scenarios.py` replays every scenario in `testdata/scenarios/` through
`tests/scenarios/`, the Python's half of the replay. The one place the backend plugs in is
`tests/scenarios/backend.py`'s `build`. Until a scenario passes it stays on
`tests/scenarios/backlog.py`, skipped with its reason; the suite ends by counting the port —
"door scenarios: N of M ported" — and the list may only shrink. It has been empty since 2026-11-10.

## Porting a module

Every TypeScript backend module is ported to one Python module, bottom up (ADR 0021, Decision 4 and
phase 4). These are the rules each port follows. The first five — `ports`, `notify`, `telegram`,
`db/time` and `db/values` — were written to them and are the examples to read; the tracer bullet
(phase 3: `GET /positions`, end to end) added `env`, `db/open`, `db/migrate`, `db/rows`,
`db/queries/` and the first of `entrypoints/http/`, the examples for a table, a route and a partial
port.

**One module for one.** `backend/src/<path>.ts` becomes the file `pythonFor()` in
`tools/check-module-map.mjs` names: the same path, `snake_case`, and a directory's `index.ts` its
`__init__.py`. It lands in the same change as the TypeScript module (lockstep), and
`make check-module-map` fails until it does. A directory with no `index.ts` gets no `__init__.py`
(`db/`): Python 3 needs none, and the
TypeScript has no door there.

**The docstring** opens with what the module is, then says `Port of backend/src/<path>.ts.`, and
carries the TypeScript's WHY comments over wherever they still apply — translated, never invented,
and dropped where the reason is gone. Where the Python must differ, a paragraph headed **Where the
Python differs, and why** says how, so a reader of a TypeScript change can find what it means here.

**Behaviour is identical**, including what JavaScript does by being JavaScript:

- **Numbers.** `Math.round`, `toFixed`, `Number(x)`, `String(n)` and the truthiness of a value whose
  type is not known (a quote field, parsed JSON) go through `optionality.js` — `math_round`,
  `to_fixed`, `number`, `js_string`, `truthy` — never Python's own. Python's `str` and `repr` of a
  float are not JavaScript's (`8050.0`, `1e-05`); `js_string` is. The truthiness of something the
  TypeScript types as a `string` or a `boolean` is Python's: the two agree there.
- **Text.** A regex the TypeScript anchors with `^…$` is compiled with `re.ASCII` and used with
  `fullmatch`: JavaScript's `\d` is ASCII and its `$` is the end of the text, where Python's take any
  Unicode digit and a final newline. `JSON.stringify` of anything STORED is
  `db/values.to_sqlite_json`, byte for byte: both backends write one file, and the sweep tells a
  changed sample by comparing its JSON as text. Of something a person only reads — an error, a log
  line — `json.dumps(x, separators=(",", ":"), ensure_ascii=False)` will do, and differs from it only
  on floats, array-index keys and lone surrogates.
- **Instants.** A `Date` is an AWARE `datetime`, and a naive one is refused where an instant is
  taken. `new Date()` as a default is a `None` that means now. Storage keeps milliseconds, as a `Date`
  does (`db/time.py`).
- **Errors.** `throw new Error(m)` is `RuntimeError(m)`, and a refusal of bad input is
  `ValueError(m)`, with the TypeScript's message. `catch (err)` is `except Exception` and never wider,
  because `asyncio.CancelledError` is how the loop stops a task; `err.message` is `str(err)`.
- **Logs.** `console.info`/`warn`/`error` is the module's `logging.getLogger(__name__)` at the same
  level with the same words, and an error logged with its stack is `log.exception`. Only `__main__`
  configures where they go. The scenarios do not hold log lines, so their format may differ; what
  they say may not.

**A partial port.** A module may be ported in part when the rest of it needs modules still on the
backlog — a route module whose other routes need `holdings`, a door that re-exports four tables of
five. Its docstring says **Partly ported** and names what is missing; what is missing is ABSENT,
never stubbed, so a caller fails at import and a request gets the 404, and every scenario that needs
it fails rather than passing on a stand-in. `make check-module-map` counts the file as ported, so the
docstring is the only record. The test module says which of the TypeScript's tests wait for the
missing part. A ROUTE cannot be ported in part any more: `tests/entrypoints/http/test_app.py`
holds the app to the TypeScript's whole surface. Its `NOT_YET`, which allowed it during the first
port, emptied on 2026-11-10 and was deleted.

**Async.** `async` in the TypeScript is `async def`, and everything runs on ONE asyncio loop (ADR
0021, Decision 6), so there are no threads — except a vendor client that blocks, the moomoo SDK
and yfinance, which runs on a worker thread of its own (`vendors.Worker`), with the TypeScript's
deadlines where it has any (`vendors/opend/vendor.py`). A callback typed `Promise<T> | T` is
awaited only when it answers an awaitable. `AbortSignal.timeout(ms)` is `asyncio.timeout(s)`
around the whole exchange, with any client's own per-phase timeouts off: httpx2 defaults to five
seconds a phase, which would cut the bot's 25-second long poll (`telegram.py`). The service's
`QuoteFetcher` is `ports.QuoteFetcher`, which is awaited — never the library's
`optionality.quotes.QuoteFetcher`, which is synchronous because a notebook has no loop. JavaScript runs an async function to its first `await` the moment it
is called, so work the TypeScript starts without awaiting has BEGUN by the next line; an asyncio task
has not, until the loop turns, so such a task is created with `eager_start=True`
(`engine/scheduler.py`'s sweeps). A task nobody awaits is held in a set until it settles: the loop
holds tasks only weakly, and a JavaScript promise in the same state is never collected mid-flight.

**The database.** `sqlite3`, blocking on the loop's thread as `node:sqlite` blocks Node's, opened
by `db/open.open_database`: autocommit (`isolation_level=None`), so a statement is written when it
runs and the other backend's connection sees it, and `check_same_thread` left ON — a connection
refuses every thread but the loop's, which is what HOLDS the one-loop rule. `executescript` commits an
open transaction before it starts (Python 3.12, whatever the isolation level), so a transaction around
a script opens INSIDE it (`db/migrate.py`). A stored row is a `TypedDict` keyed by column, as a query
answers one (`db/queries/sql.rows`); `db/rows.ROW_TYPES` and `tests/db/test_rows.py` do what the
TypeScript's compiler does with `SchemaChecks`.

**Routes.** Every handler is `async def`: a plain `def` runs in FastAPI's threadpool, and its first
query fails on the same-thread check. An answer goes through the route's `response_model` — the
TypeScript's `documented(...).reply`, which parses every answer through its zod schema — and a model
on that path takes `ConfigDict(strict=True, allow_inf_nan=False)`, zod's refusals: pydantic's
defaults would serve a strike stored as `"8050"` or `true`, which zod refuses with a 500. A refusal is
RAISED from `entrypoints/http/errors.py`, and keeps `{"detail": "..."}`. FastAPI's own behaviour is
replaced wherever Hono's differs, in `app.py` and said there: the 404 for what nobody routes, the
catch-all, the docs. A route is declared on the module's `APIRouter`, closing over `Deps`, as the
TypeScript's closes over `deps`. A request body is validated by taking
`Annotated[PositionIn, Depends(valid("json", PositionIn))]` (`entrypoints/http/validate.py`), never by
declaring it as a FastAPI body parameter: its 422 is zod's text, which the dashboard prints.

**Names.** `snake_case` functions, methods, variables and fields; `PascalCase` classes; constants
spelled as the TypeScript spells them. An interface something IMPLEMENTS is a `typing.Protocol`,
`runtime_checkable` so a test can ask whether a fake answers it (`ports.py`); a plain record is a
frozen dataclass; an anonymous object type a function returns gets a name (`ports.AlarmState`). zod
schemas become pydantic models; a REQUEST schema is a `schemas/zod.Shape` whose every field carries
the zod schema it is (`Annotated[float, Number()]` for `z.number()`), so that a refusal is zod's, word
for word — `Shape` refuses a field without one. A global the TypeScript reaches, like `fetch`, is a keyword-only
parameter here that defaults to the real thing (`transport=`), because vitest can stub a global
and a Python test cannot.

**Tests.** The module's TypeScript tests are ported to `tests/` at the mirrored path —
`db/time.test.ts` is `tests/db/test_time.py` — one Python test for each TypeScript test, with the
same inputs and the same expectations. Its sentence is its name:
`it("truncates below the millisecond rather than rounding")` is
`test_truncates_below_the_millisecond_rather_than_rounding`, inside a `Test…` class for its
`describe`. What only Python can get wrong is tested beside them, in a class or a name that says
so, never folded into a ported test. A module with no TypeScript test of its own is tested for what
its CALLERS' tests rely on, and the test module's docstring names them.

- `async def test_…` runs as it is (pytest-asyncio's auto mode).
- An HTTP test drives the app with `tests/harness.py`, the TypeScript's `testing/harness.ts`:
  `httpx2.ASGITransport` on the test's own loop, through the `start` fixture. Never FastAPI's
  `TestClient`, which runs the app on a loop in another thread, where the database refuses the first
  query. A ported test whose setup needs a route not ported yet (POST /positions, to create what a
  GET lists) inserts the rows that route would have stored, and says so.
- `TZ=UTC`, as everywhere. A test that needs another zone sets `TZ` and calls `time.tzset()`, as
  `tests/db/test_time.py` does: Python, unlike Node, does not re-read the variable on its own.
- Fakes are injected where the TypeScript injects them, and nothing reaches Telegram, moomoo or IB
  Gateway — `telegram.py`'s suite runs on `httpx2.MockTransport`.
- Time in a test about the CLOCK is virtual, never slept: `tests/engine/` runs on
  `VirtualTimeLoop` (`tests/virtual_time.py`, put there by its `conftest.py` through pytest-asyncio's
  `pytest_asyncio_loop_factories` hook; a test elsewhere asks for it with `@on_virtual_time`), a real asyncio loop whose clock jumps to the next timer whenever it would wait. The
  TypeScript's real-timer intervals and deadlines are kept as written, and the module reads the
  LOOP's clock (`loop.time()`), never `time.monotonic()`, so the test moves both. That loop also
  raises, at close, whatever reached its exception handler — a timer callback that raised, a task
  destroyed unfinished — which a real loop only logs.
- Mirrored paths repeat basenames (`engine/` and `entrypoints/http/routes/` each have a
  `test_positions.py`), so the suite imports by path: `--import-mode=importlib`, in `pyproject.toml`.

**TDD, as everywhere.** Port the test, watch it fail on the missing module, then port the module;
`make format` and `make lint` clean, `make check` green.
