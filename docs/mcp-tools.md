# MCP tools

Generated from `schema/mcp/server.json` by `make scenarios` — never edit by hand. That JSON is
what both backends read and what `tools/list` serves; each tool's full description, input
schema and MCP annotations are there.

The door is Streamable HTTP with stateless JSON-RPC at `/mcp` (ADR 0026), behind the API token
like every route. Every tool answers `{source, read_at, data}`: the API route it served (for a
write, the write it made), when it was read in the display zone, and that route's body with its
keys sorted and its figures rounded by key (ADR 0026, amended #454). Every live read shares
what it asks the Provider for 5 seconds across callers. Writes are off unless the switch their
section names is set; off, the tool is not listed and a call to it is a tool error.

## Reads (9)

| tool | API route | description | notes |
| :- | :- | :- | :- |
| `holdings` | `GET /positions/values` | The book: every open holding, valued | live, shared 5 s |
| `quotes` | `GET /quotes` | Every rule, with its figure and distance now | live, shared 5 s |
| `positions` | `GET /positions` | Every position recorded, open and closed |  |
| `position_history` | `GET /positions/{id}/samples` | A holding's daily history |  |
| `monitor_history` | `GET /monitors/{id}/samples` | A rule's daily history |  |
| `monitor_closes` | `GET /monitors/closes` | Each rule's last close |  |
| `references` | `GET /references` | The Reference securities on the page | live, shared 5 s |
| `spread_quote` | `GET /spreads/quote` | Price any SPX spread or combo, live | live, shared 5 s by the route, capped per 30 s |
| `health` | `GET /health` | The service's health |  |

## Writes to rules (2) — on when `MCP_WRITES=1`

| tool | API route | description | notes |
| :- | :- | :- | :- |
| `add_monitor` | `POST /monitors` | Add an alarm rule |  |
| `edit_monitor` | `PATCH /monitors/{id}` | Edit, mute or unmute an alarm rule |  |

## Writes to the book (3) — on only when `MCP_WRITES_POSITIONS=1` and `MCP_WRITES=1`

| tool | API route | description | notes |
| :- | :- | :- | :- |
| `record_holding` | `POST /positions` | Record a holding just opened |  |
| `correct_close` | `PATCH /positions/{id}` | Correct a closed holding's exit or close day |  |
| `correct_quantity` | `PATCH /positions/{id}` | Correct a holding's count or a leg's quantity |  |

Every write reaches the route behind the cap of `MCP_WRITES_PER_10_MIN` (10 by default, in any
ten minutes, the route's refusals counted, the door's not) and each success sends one Telegram
line. `spread_quote`'s calls are capped too: `SPREAD_QUOTE_CALLS_PER_30S` (12 by default) in any
30 seconds, shared with every caller. No tool deletes, closes or places an order.
