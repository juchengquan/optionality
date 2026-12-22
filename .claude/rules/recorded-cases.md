---
paths:
  - "testdata/**"
  - "typescript/src/cases/**"
  - "typescript/src/domain/**"
  - "typescript/src/vendors/**"
  - "typescript/src/golden.ts"
  - "backend/testing/scenarios/**"
  - "backend/tools/ibkr-fake-gateway.ts"
  - "python/tests/**"
  - "python/src/optionality/*.py"
  - "python-backend/tests/scenarios/**"
  - "tools/cases*"
  - "schema/api/**"
  - "docs/mcp-tools.md"
---

# Golden cases, the vendor corpora and the door scenarios

- **Golden cases:** a change to anything `typescript/src/domain/` exports changes what
  `testdata/golden/*.json` should say. `make cases` regenerates them, and WHICH gate stops you depends on
  the kind of change: a CHANGED function or constant renders different bytes, so `make check-cases` and
  `make test-lib` both fail until you regenerate. An ADDITION renders no bytes — a new exported
  function with no case, or a whole new `domain/` module, produces nothing to compare — so
  `make check-cases` stays green and only `make test-lib` catches it, through `cases.test.ts`'s
  coverage guards. Never edit them by hand; add inputs to `typescript/src/cases/inputs.ts`.
  **A SECOND corpus**, `testdata/vendors/`, records what each vendor's `fields.ts` computes — pure,
  canonical logic that the guard above cannot reach, because it holds its module list to the
  `domain/` DIRECTORY and these are not in it. Same shape, same `make cases`, same staleness check,
  its own coverage guard (`cases/vendors.test.ts`), inputs in `cases/vendors.ts`. It records each
  module's exported CONSTANTS as well as its cases, which is why `MARKET_DATA_DELAYED_FROZEN` — the
  grade `ibkr/client.ts` asks the gateway for — lives in `ibkr/fields.ts` beside the `grade` that
  reads the answer, rather than beside the message that carries it: nothing else could hold it. The
  fake gateway answers `reqMarketDataType` with nothing, as the real one does, so no replay can see
  which grade was asked, and changing the Python port's copy of that number left all 688 of its
  tests passing (#317, 2026-11-11). Recorded here, `test_ibkr.py` compares it like any other shared
  number, in both directions — a constant the corpus states and the port lacks fails too.
  Deliberately NOT part of the `GOLDEN_CASES` fingerprint: that answers "does this port reproduce
  the DOMAIN", and the Python package had no vendor ports when this was decided (it has three
  now) — folding these in would have made `py-2026.11.9`, tagged and answering "agrees", report
  disagreement over code it does not contain. Every
  exported domain function must have a case (ADR 0014), decisions included (ADR 0017) — `cases.test.ts`
  holds the module list to the DIRECTORY, so a new `domain/` file demands its cases and its Python port.
  The harness refuses a case passing MORE arguments than the port takes — `zip(strict=False)` dropped
  the extra in silence, so a parameter lost in the port left every case passing on a default.
  Exported CONSTANTS are stated in the same files and compared too; they were mirrored on trust until
  the coverage guard was found to filter on `typeof v === "function"`. **Generated under `TZ=UTC`**,
  as the suites read them: a default zone is the running machine's, so an unpinned corpus would say
  `+08:00` here and `+01:00` in Berlin. The generator is `tools/cases.ts`, not
  the library's: it also writes the two FINGERPRINT stamps (`typescript/src/golden.ts`, which the
  backend's `/health` reads as `optionality/golden`, and
  `python/src/optionality/_ported.py`, ADR 0016), and writing into another package's source is a
  repo-wide codegen step rather than something the library may do. Both stamps are generated and
  committed; `make check-cases` fails when either is stale.
  **A THIRD corpus**, `testdata/vendors/ibkr-gateway/`, holds the two IB Gateway clients of ADR
  0021 (Decision 7) — this one, hand-written, and the Python library's, on `ib_async`
  (`python/src/optionality/ibkr.py`) — to "the same recording in, the same quote batch out". Its `*.json` are RECORDINGS: what the gateway
  sends, message by message, every field the exact text the wire carried, each file saying in
  `provenance` whether it was captured (when, which gateway, how, and every byte altered since)
  or constructed (why, and from what). They are inputs; `make cases` never writes them, and
  `recordings.test.ts` refuses one that says neither, or that carries an account number other than
  the placeholders (`PLACEHOLDER_ACCOUNTS`), in any message that names one. The account
  conversations (ADR 0030) are CONSTRUCTED and only ever will be (a recorded one is refused) —
  the repository is public; a capture of the live account stays on the owner's machine and is
  deleted once read — and replay
  `accountReads` beside the asks, and since ADR 0031 `watches`: a watch is replayed STEP BY STEP, an
  exchange's `later` replies sent at a numbered step (`fake.ts`' `step`), a picture recorded after
  each, and each step ending with the account's P&L (or, for a watch's `before` steps sent while its
  start waits, the last with the download end, the start resolving), so the replay knows the client
  has read it once the client's clock — a counter, read once per P&L message — has been read once
  for every P&L the stub wrote: a condition, not a timer, and `pnl_at` in `expected/` a count, never
  a wall time. `expected/*.json` is generated: what `ibkr/client.ts` returns or throws for each,
  replayed through the fake by `ibkr/replay.ts`, every reply at once. `make check-cases` and
  `cases/gateway.test.ts` fail when one is stale, missing, or has no recording; outside the
  fingerprint for the vendor corpus' reason. Its README is written for the Python stub's author,
  and that stub is `python/tests/fake_gateway.py`: `tests/test_ibkr_gateway.py` replays EVERY
  recording through it to the Python client and compares the batch, or the exact words raised, to
  `expected/` with `test_cases.same` — and each account read's answer, refusal or words raised, and
  the account subscriptions it sent, message for message; and each watch's every picture, how it
  ended, and the subscriptions, P&L requests and cancels it sent. Parametrized from the directory,
  so a new recording is replayed there too and fails until the Python answers what the TypeScript
  did.
- **Door scenarios** (ADR 0021, phase 1c): `testdata/scenarios/{http,bot,sweep}/` — a stated world
  (rows, `.env` lines, what each vendor answers, the clock), ONE request, Telegram update or sweep
  tick, and exactly what the service did: the response or reply, the rows it changed, the messages
  it sent, the codes it asked each vendor for. The shared ground a second backend is held to. An
  HTTP scenario may state `earlier` requests, run before the event through the same service and
  held to changing no row, for a memory no table holds — `GET /spreads/quote`'s cache and cap
  (ADR 0027), as `sweeps` give the engine its run of failures.
  **`make scenarios`** regenerates them from `backend/testing/scenarios/inputs/` (and `make cases`
  runs it too, because `/health` carries the golden fingerprint); **`make check-scenarios`** fails
  on a stale, missing or orphaned file. Never edit them by hand. `test-api` replays every file
  (`replay.test.ts`) and holds each door's coverage (`coverage.test.ts`): every status of every
  endpoint in `/openapi.json`, every tool the MCP door lists (its scenarios are HTTP ones,
  `POST /mcp`, exempt from the description they are not in), every command in the bot's published
  "/" menu, and every outcome in
  `outcomes.ts` — whose own list is held to the decisions the engine imports and the
  `disabled_reason`s it writes. Ids and the clock are INJECTED (`Deps.newId`, `BotDeps.newId`), not
  scrubbed. `testdata/scenarios/README.md` is the format, for a runner in another language.
  **`make scenarios` also writes `schema/api/`** — `openapi.json` and `docs.html`, what the
  TypeScript answers to `/openapi.json` and `/docs` with `ROOT_PATH` blank — and `check-scenarios`
  fails when either is stale. The Python SERVES them (`entrypoints/http/openapi.py`) with its own
  root path put in, because the owner decided on 2026-11-10 that its description is the
  TypeScript's word for word, where FastAPI would write one of its own. Four HTTP scenarios hold
  both pages, with the root path blank and set.
  **`make scenarios` writes `docs/mcp-tools.md` too** — the MCP door's tool table rendered from
  `schema/mcp/server.json` for a person (`mcp-doc.ts`: each tool's `title` its description, its
  `tier` its section, `live` and `cached_by` its notes), checked stale like the rest, so a tool
  renamed or moved to another tier in the table fails `check-scenarios` until the doc is
  regenerated.
  **The Python's runner** (phase 2) is `python-backend/tests/scenarios/`, module for module with
  `backend/testing/scenarios/`, and `make test` replays every file through it. While the first port
  lasts, a scenario on its BACKLOG (`scenarios/backlog.py`) is skipped with its reason, and the
  suite's last line counts the port: "door scenarios: N of M ported". The backlog was frozen on
  2026-11-09 with all 120, may only shrink, and has been empty since 2026-11-10.
- **`make ibkr-fake-gateway`** — a stub IB Gateway speaking the SOCKET protocol, for driving the
  `ibkr/` client by hand (`ARGS="--conversation link-down"` picks what it replays). It says nothing
  of its own: it replays one conversation from `testdata/vendors/ibkr-gateway/` (above), the same
  files `python/tests/fake_gateway.py` replays to `ib_async`. `normal-with-greeks`, the default, is what the real
  gateway on this machine sent for `SPXW 20261218 C 8100` on 2026-11-09, byte for byte. The stub's
  inline replies of 2026-11-08 were retired with that move, because three things in them no
  capture shows: a contract reply cut to the fifteen fields this client reads (`ib_async` reads
  all thirty-nine and ran off the end), nextValidId sent before managedAccounts, and a gateway
  clock in a format the gateway does not use. Their figures survive in
  `testdata/vendors/ibkr-fields.json`.
  One definition, in the library's `typescript/src/vendors/ibkr/fake.ts` (`optionality/vendors/ibkr/fake`
  to the backend's `tools/ibkr-fake-gateway.ts`), shared with the library's suite so the two cannot
  drift — and, with `vendors/fields.ts` and `ibkr/replay.ts`, one of the three doors of the
  library's vendor seam that `check-seams` lets anything import: it is the fake GATEWAY and not a
  client, and `replay.ts` runs a client only against a stub it starts itself. A run
  against it proves the CLIENT and is never evidence about a provider, an account's entitlements,
  a dead session or an open market.
  This name is REUSED rather than new: `ibkr-fake-gateway` served the Client Portal stub until
  #205 deleted that transport and the whole of the old `ibkr/` with it, and the socket stub then
  took both the directory name and the target name (named for the gateway it speaks to, as
  `opend/` is). The retired `ibkr-first-contact` has no replacement — the first-contact harness
  needs a socket-shaped runner nobody has written. The ideas worth lifting are in #205's history:
  `hasFigures`'s distinction between a figure that has not arrived and a Contract that does not
  exist, and the five questions only a real gateway can answer.
- `testdata/golden/` — the golden cases; `testdata/vendors/` — the vendor field corpus (both
  generated test data, both written by `make cases`), and inside it `ibkr-gateway/`, recorded IB
  Gateway conversations (inputs) beside the batches `make cases` generates from them.
