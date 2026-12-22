---
paths:
  - "python/**"
---

# The Python library

- `python/` — the `optionality` package (ADR 0014): `src/optionality/` mirrors `typescript/src/domain/` module
  for module (snake_case the only translation), `js.py` holds the JavaScript number rules the port
  must reproduce (cased since ADR 0017, and named `js.py` not `_js.py` for that reason),
  `opend.py` needs the `opend` extra AND owns the containment loop that drops a code moomoo names as
  unknown — inside the provider, where `opend/client.ts` has it (ADR 0015, #168), not above the port;
  its record keeps only `RECORD_FIELDS`, held to `testdata/vendors/opend-fields.json` (the SDK's
  frame has 143 columns, and `/quotes` served them all until a side-by-side run on 2026-11-17);
  `OpenD.us_option_grade()` reads the account's US option grade from the SDK's `get_user_info`
  (#464), and `grade_name` and `is_realtime`, ports of `opend/fields.ts`, are held to the same file;
  `quotes.py` is the port's contract plus the one fetch-and-catch that cannot be pure, and `api.py`
  loads Positions, Monitors and References from the live service (`OPTIONALITY_API` for its
  URL) — `positions()` only what is still HELD, `closed_positions()` the closed ones as
  `ClosedPosition` (ADR 0022) — but NOT quotes: `GET /quotes` takes no parameters, so it cannot price a contract the
  service does not already watch, and a notebook wanting an arbitrary code wants a Provider.
  `ibkr.py` is the third PORT: IB Gateway's field mapping (held to `testdata/vendors/ibkr-fields.json`),
  `contract_for` (a code as the contract the gateway wants, `contract.ts`) and `IbkrClient`
  (`client.ts`'s bounded ask, async, on `ib_async`; `quotes()` is the one-shot for a script, as
  `opend` and `yahoo` have). It needs the `ibkr` extra to CONNECT, not to import. `ib_async` owns
  the wire — socket, handshake, encodings, every message's layout — and the module owns what a
  field means and every decision `client.ts` makes; the two figure messages (ticks 1 and 21) are
  read field by field by its own decoder subclass, because `ib_async`'s drops an empty price
  before any callback and an empty greek with a traceback, and the TypeScript reads an empty price
  as no figure but still an ANSWER. It connects `ib_async`'s `Client`, never `IB.connectAsync`,
  which asks for the account's positions on every connect whatever its flags say and whose
  `readonly=True` refuses nothing: the Python sends exactly `messages.ts`'s messages, and
  `tests/test_ibkr_gateway.py` holds it to that as well as to every batch. Its `account()` (ADR
  0030) reads the account's four messages field by field in the same decoder subclass, since
  `ib_async`'s PORTFOLIO_VALUE reader drops a whole row over one empty figure, and its mapping
  (`managed_accounts`, `mask_account`, `is_paper`, `choose_account`, `per_share_cost`,
  `holding_from`, `account_answer`) is held to `ibkr-fields.json`. Its `watch_account()` (ADR 0031)
  is `watchAccount`'s port, its handle the same four (`picture()`, `lost`, `on_lost`, `async
  stop()`), and the P&L streams' two messages (94, 95) are read field by field in the same subclass
  because `ib_async`'s readers turn an empty figure into 0; `pnl_from`, `pnl_single_from` and
  `live_holding` are held to `ibkr-fields.json` too. One module rather than a
  subpackage, like its two siblings: the TypeScript splits `ibkr/` by layer because it owns the
  wire, which `ib_async` owns here. The stub answers `managedAccounts` because `ib_async` will not
  report a connection until the accounts list is populated — recorded in SHAPE (one
  nine-character "DU" paper account) with the identifier replaced, since the recordings are
  committed. **`no_trading.py`** is the no-trading lint's whole content (ADR 0021, Decision 8):
  every call and class in `ib_async` that places, modifies, cancels or exercises an order, the
  string reader, and `breaches_in`. In the LIBRARY because the library's client is what holds an
  `ib_async` connection and its `ibkr` extra is what installs it; ONE list, which
  `tests/test_no_trading.py` re-derives from the installed `ib_async` and refuses anywhere under
  `python/src` (no door — only `no_trading.py`'s own strings are exempt, since they are the list),
  and which `python-backend/`'s lint imports by name. `yahoo.py` is the
  second PORT beside `opend.py`, answering the same `QuoteFetcher` through yfinance — library for
  library with `yahoo/client.ts`, which uses `yahoo-finance2` because a bare fetch is refused with
  429, and both surface Yahoo's own field names so the mapping is the same mapping. Only `quotes.py`
  and `api.py` are cased by nothing: they mirror no domain module and no vendor one. `yahoo.py` IS
  cased — against `testdata/vendors/`, not `testdata/golden/`, so it is outside the `GOLDEN_CASES`
  fingerprint on purpose (`cases/vendors.ts` says why). Everything else is, decisions included.
  The cased functions are exactly the TypeScript domain's exported ones that have cases, which is
  all of them but the `*Policy` readers in `cases.test.ts`'s `NOT_PORTED`: they take the service's
  Settings, so the package takes their knobs directly instead. Every other public function a public
  module of the package defines is named in `tests/test_cases.py`'s `UNCASED`, with what holds it,
  and that test fails on one in neither — so the list is the table, not a count here (this
  paragraph's counts were moved by hand in five PRs running and checked by nothing, #366). They
  fall into these kinds:
  - held by their own tests and no corpus, because they mirror no domain function: `api.py`'s
    readers, `quotes.verify_contracts`, and `opend.quotes`, the one-shot for a script;
  - held to `testdata/vendors/` instead: the Yahoo port, and `ibkr`'s field readers against
    `ibkr-fields.json`;
  - held by the recorded IB Gateway conversations and their own tests: `ibkr.contract_for` and
    `ibkr.quotes`;
  - `no_trading`'s, a lint held by fixture sources;
  - `research/`'s, cased by nothing by design (ADR 0020);
  - and `js.js_string`, which mirrors no TypeScript function — the TypeScript interpolates a number
    where the Python must spell the conversion out.
  **`src/optionality/research/`** is the package's other half, and the only subdirectory: chains,
  historical bars, anything the service never fetches, so it mirrors no TypeScript, no golden case
  holds it and NOTHING CHECKS WHETHER IT IS RIGHT — its own `__init__.py` says so plainly rather
  than dressing it up. `research/yahoo.py` needs the `yahoo` extra (yfinance, SHARED with the Yahoo port — one
  library, one extra; the port/research line is an import rule and not an install one), reached inside the
  function as `opend.py` reaches the SDK), separate from `opend` because the two buy different
  things and one extra would hide which a notebook asked for. The line is held structurally, not
  remembered: `test_standalone.py` refuses an import of `optionality.research` from any pure module
  AND from any port — a port is held to its TypeScript vendor by recorded fixtures, and an answer
  routed through unheld code is not held at all. The ports are DERIVED there (`IMPURE - NOT_A_PORT`)
  so `yahoo` and `ibkr` ports are picked up when they land, and that exemption list cannot be
  widened from the inside without a test failing. The other direction is free: research reads the
  maths and drives the ports, which is what it is for.
  `tests/test_cases.py` runs every golden case, and `tests/test_standalone.py` holds the promise
  three documents make and nothing checked: the maths imports and computes with NO `opend` extra
  and NO service. Two checks, because they fail differently — a static pass over every pure
  module, derived there as every module not `IMPURE` (it reads the AST, so a lazy import inside a
  function is seen too), and a subprocess that imports them all with `moomoo` and `ib_async`
  unimportable and `OPTIONALITY_API` unset. The second is the only one that can catch an
  import-time dependency no pattern lists, like zone data. Worth having because `moomoo` IS
  installed in the venv the suite runs in, so a violation was invisible here.
  Writing it also corrected a belief: `optionality.opend` imports perfectly well without the SDK —
  it reaches `moomoo` inside the function that connects, so the extra is needed to CONNECT.
  `optionality.ibkr` is held the same way, for `ib_async`.
  **Installed by a pinned git ref** (ADR 0016), never from a path that tracks the working tree —
  an editable install serves a notebook whatever half-ported state the tree is in:
  `uv add "optionality @ git+https://github.com/juchengquan/optionality.git@py-<version>#subdirectory=python"`.
  Versions are CalVer (`2026.11.1`, unpadded — PEP 440 normalises `09` to `9`), cut with
  `make py-cut` on a branch and tagged with `make py-tag` on main after the bump merges.
  `optionality.api.agrees()` asks a running service whether the port is still current; it never
  runs on import, and answers "no service" rather than raising.
