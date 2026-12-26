---
paths:
  - "backend/src/entrypoints/mcp/**"
  - "python-backend/src/optionality_backend/entrypoints/mcp/**"
  - "schema/mcp/**"
  - "testdata/mcp/**"
  - "docs/mcp-tools.md"
---

# The MCP door

- **`entrypoints/mcp/`** (ADR 0026, #447) is the MCP server agents read the book through, behind
  `mcp/index.ts`: MCP's Streamable HTTP, STATELESS, one JSON-RPC message per POST, written by hand
  in both languages (`server.ts`: `initialize`, `ping`, `tools/list`, `tools/call`; no session, no
  stream — `GET /mcp` is 405; an `Origin` is refused 403) rather than with either official SDK,
  because the door scenarios compare the two backends' words exactly. Mounted at `/mcp` on the
  HTTP server by `main.ts`, which hands `createApp(deps, { mcp })` the factory and gets back a
  `Read` — a GET of the app's OWN, the caller's Authorization passed on — and a `Write` of the
  app's own (ADR 0028), which `writes.ts` wraps at once in `allowedWrite`: only the method and path
  pairs `server.json` lists for a write tool get through, `POST /monitors`, `PATCH
  /monitors/{id}`, `POST /positions` and `PATCH /positions/{id}` (an id one of the service's own), and
  anything else — a close, a delete — is refused before the app is asked. That is the door's whole reach: no service, query or engine is imported (`server.test.ts`
  holds its imports), so a read tool cannot write, no tool can compute a figure, and a read's
  answer's `data` IS the GET's body — its figures
  ROUNDED by key, the one change the door makes (#454: prices, P&L and SPX levels to 2 decimals,
  Δ Θ ν and IV to 4, Γ to 6, by each tool's `round` in `server.json`; `byKey`, held to
  `testdata/mcp/rounding.json` in both languages; the HTTP API keeps them raw). Nine read tools
  (`tools.ts`), each one GET: `holdings` (`/positions/values`), `quotes` (`/quotes`),
  `positions` (`/positions`, closed trades included), `position_history`, `monitor_history`,
  `monitor_closes`, `references`, `spread_quote` (`/spreads/quote`, ADR 0027: any SPX structure,
  its structured arguments written as the route's query by `QUERIES`, checking only the shape — every
  other refusal is the route's 422), `health` — the two histories take an id OR a name, resolved
  first through `/positions` or `/monitors` (`LOOKUPS`), and only the resolved id reaches a path
  (ADR 0026, amended 2026-11-18); an answer is `{source, read_at, data}` written with
  sorted keys and JavaScript's numbers, so both backends write the same TEXT. Three live ones
  share one read per path for `LIVE_FOR_MS` (5s) across every caller, a read in flight joined, a
  refusal shared too — the page and the sweep never pass through it. The fourth, `spread_quote`,
  is `"cached_by": "route"`: its route already shares its batch and caps its calls, so the door
  reads it afresh rather than holding a second window. **Two WRITE tools** (`writes.ts`, ADR 0028,
  #456), OFF unless `.env` says `MCP_WRITES=1` — off, `tools/list` omits them and a call to either is
  a tool error before anything is read or counted, and `initialize`'s instructions say which:
  `add_monitor` (`POST /monitors`; `spread_quote`' structure, one leg the single-contract body and
  several a combo's, each side its sign; the door refuses a `qty` but 1, a combo with no name and a
  name on one contract) and `edit_monitor` (`PATCH /monitors/{id}`: threshold, direction, compare,
  name, enabled — never `field`; the rule found as `monitor_history` finds it; a WATCH rule only,
  a holding's rule refused as the page's to change; and `enabled` either way refused on a rule the
  SERVICE switched off, anything but `manual`; and any edit of a rule whose stored threshold cannot be
  read, which leaves its notice no figure to change from, #574). Every write reaching the
  route counts against `MCP_WRITES_PER_10_MIN` (10 in any ten minutes, the route's refusals
  included, the door's not; the page and the bot uncounted), each success sends ONE Telegram line
  worded by the domain's `agentNotice` (`🤖 agent added 1218-6750 |value| ≥ 3.00`) through the
  service's one `Outbox` — Telegram unconfigured or refusing is logged and the write stands; Telegram
  out of reach, and the notice waits its turn like any other message and arrives late (#576), the
  agent's answer the same either way — and every write attempted is one log line, which says when its
  notice failed and is being retried. **Three writes to the BOOK** (ADR 0029, #458; #523), each
  with `"tier": "positions"` in the table, OFF unless `MCP_WRITES_POSITIONS=1` AND `MCP_WRITES=1`
  (the first alone is said once in the log at boot and treated as off; off, they are unlisted and
  refused as the rule writes are, naming the switch): `record_holding` (`POST /positions`;
  `spread_quote`' structure, quantities included, with `entry`, `contracts` and `opened_at`
  REQUIRED, the last no later than New York's market day by the injected clock and no more than
  `OPENED_WITHIN_DAYS` (5) before it; its notice, the domain's `agentHoldingNotice`, names the rules
  the route linked to it, read back from `GET /monitors`), `correct_close` (`PATCH
  /positions/{id}`: a closed holding's `exit` and `closed_on` and nothing else — the body is built
  from those two keys alone; found as `position_history` finds it; a change to nothing refused; an
  open holding is the route's own 422, counted) and `correct_quantity` (the same `PATCH`, the same
  lookup: a HELD holding's `contracts` and/or its `legs` with corrected quantities, each leg the
  same contract on the same side, the range and the structure the route's; a CLOSED holding
  refused by the door, the route taking a count on one; a change to nothing refused; the notice
  says which changed, `contracts 20 → 21`, `−P6800 qty 2 → 1`). All three share the one cap. No
  tool closes or deletes a holding, and none changes its structure. Every tool carries its MCP `annotations` from the
  table. The table — names, descriptions, input schemas, which are live, how each rounds, which
  write which route — is shared ground, `schema/mcp/server.json`, rendered for a person as
  `docs/mcp-tools.md` (by `make scenarios`, see Door scenarios in `recorded-cases.md`). Behind
  the token like every route; not in `/openapi.json` (one JSON-RPC endpoint), so `hc.types.ts`
  is untouched. **Connect**: the tailnet already maps `/opt/api` to the API with the prefix
  stripped, so it is `https://<tailnet-host>/opt/api/mcp` with NO change
  to the Tailscale serve table or reveille's route list:
  `claude mcp add --transport http optionality https://<tailnet-host>/opt/api/mcp`
  (add `--header "Authorization: Bearer <API_TOKEN>"` once a token is set).
