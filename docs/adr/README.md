# Architecture decisions

One file per decision: what was decided, why, and what it binds. They are kept after they are
implemented — that is when they start to matter, by stopping a decision being undone by someone
who does not know the reason — and condensed once the work is done, so what remains is what is
still in force. Git holds the full history of each.

| # | Decision | Status |
|---|---|---|
| [1](0001-positions-own-legs.md) | Positions own legs; Monitors only warn | amended by 3, 13 |
| [3](0003-monitors-may-watch-part-of-a-position.md) | Monitors may watch part of a Position | premise corrected by 4 |
| [4](0004-a-monitor-may-span-positions.md) | A Monitor may span several Positions | in force |
| [5](0005-react-frontend-at-app.md) | A React frontend | in force; serving changed by 6 |
| [6](0006-frontend-and-api-as-two-services.md) | The frontend and the API are two services | in force |
| [7](0007-shadcn-on-base-ui-for-the-controls.md) | shadcn/ui on Base UI for the controls | in force |
| [8](0008-one-adaptive-layout-measured-not-guessed.md) | One adaptive layout, measured rather than guessed | in force, amended after use and by 23 (two designs; its tables deleted by #301) |
| [9](0009-the-backend-moves-to-typescript.md) | The backend moves to TypeScript | complete; its phases are cited in code |
| [10](0010-the-dashboard-polls-live-quotes.md) | The dashboard polls live quotes | in force |
| [11](0011-exit-schedules-from-a-decay-shape.md) | Exit schedules come from a decay shape | in force |
| [12](0012-what-needs-you-is-polled-the-rest-is-asked-for.md) | What needs you is polled; the rest is asked for | in force |
| [13](0013-side-is-long-or-short.md) | A Leg's Side is long or short | in force |
| [14](0014-the-python-returns-as-a-library.md) | The Python returns as a library, checked against the TypeScript | in force; amended by 16, 17; its refusal of a second backend reversed by 21 |
| [15](0015-market-data-comes-from-one-provider.md) | Market data comes from one Provider, chosen before the service starts | in force; bounded-call invariant widened by 19 |
| [16](0016-the-package-is-released-not-split.md) | The Python package is released from this repository, not split out of it | in force |
| [17](0017-the-cases-cover-the-decisions.md) | The golden cases cover the decisions, not only the maths | built (#193); the constants and the parity tier followed in #195, #198; its refusal of a second service reversed by 21 |
| [18](0018-references-stay-on-the-page.md) | References stay on the page, and SPX is reached by a scaled proxy | built (#202); the proxy half superseded by 19 |
| [19](0019-a-reference-names-its-source.md) | A Reference names its source, and the proxy goes | built, all five tracks (#210–#212); one seam for every vendor in #218; "no order message" scoped to the TypeScript by 21; "nothing account-shaped" superseded by 30; "every call bounded" amended by 31 for the account alone |
| [20](0020-delivery-is-an-entrypoint.md) | Delivery is an entrypoint, and the library never depends on it | built; follows the three seams of #235, #239, #240 |
| [21](0021-the-python-can-run-the-service.md) | The Python can run the service, one backend at a time | accepted, not built; six phases |
| [22](0022-a-closed-holding-is-kept.md) | A closed holding is kept | built, in both backends |
| [23](0023-a-terminal-on-the-desk-cards-on-the-phone.md) | A terminal on the desk, cards on the phone | built 2026-11-13 (#301); amends 3, 7, 8 and 12; amended 2026-11-13: one page by the session, Live and Review merged (not yet built) |
| [24](0024-spx-is-derived-from-the-premiums.md) | SPX's price is derived from the options' premiums | built, in both backends; amends 11 |
| [25](0025-the-sweep-interval-is-set-from-the-page.md) | The sweep interval is set from the page | built, in both backends (#442); amends the "no DB config layer" invariant for that one knob, and 11's citing it |
| [26](0026-agents-read-the-book-over-mcp.md) | Agents read the book over MCP | built, in both backends (#447): `/mcp`, read-only, each tool a GET of the API's own behind a 5s shared cache; its decision 5 superseded by 27; "every tool is a GET" amended by 28; five tools renamed 2026-12-20 |
| [27](0027-agents-price-any-spx-spread.md) | Agents price any SPX spread | built, in both backends (#452): `GET /spreads/quote` and the `spread_quote` tool (renamed 2026-12-20), one bounded call capped by `SPREAD_QUOTE_CALLS_PER_30S`; supersedes 26's "no tool prices an unwatched contract" |
| [28](0028-agents-add-and-edit-alarm-rules.md) | Agents add and edit alarm rules, behind a switch | built, in both backends (#456): `add_monitor` and `edit_monitor` (renamed 2026-12-20) over MCP, off unless `MCP_WRITES`, held to `POST /monitors` and `PATCH /monitors/{id}`, each told on Telegram and capped by `MCP_WRITES_PER_10_MIN`; amends 26's "every tool is a GET"; its allow-list widened by 29 |
| [29](0029-agents-record-a-holding-and-correct-a-close.md) | Agents record a holding and correct a close, behind a second switch | built, in both backends (#458): `record_holding` and `correct_close` over MCP, off unless `MCP_WRITES_POSITIONS` beside `MCP_WRITES`, held to `POST /positions` and `PATCH /positions/{id}` (exit and close day only), sharing 28's cap; amends 28's allow-list; amended 2026-12-20 (#523) with a third book write, `correct_quantity` |
| [30](0030-the-service-reads-the-ibkr-account.md) | The service reads the IBKR account | accepted 2026-11-23; the library read built in both IB Gateway clients (#469), the endpoint (#470) and the page to follow; supersedes 19's "nothing account-shaped"; its one bounded read amended by 31 |
| [31](0031-the-service-holds-the-ibkr-account-while-it-is-asked.md) | The service holds the IBKR account while it is asked | accepted 2026-11-24; the library watch built in both IB Gateway clients (#476), holding it behind `GET /account/ibkr` (#477); the path moved from `/account` 2026-12-20 (#521) and the page to follow; amends 19's bounded-call rule and 30's bounded read, for the account alone |
| [32](0032-a-held-save-keeps-watch-rules-beside-the-holdings-own.md) | A held save keeps watch rules beside the holding's own | built, in both backends (#501): several rules on one (code, field), only an exact copy refused (migration 0017's `uq_monitor_rule`); a held `POST /spreads` deletes nothing, attaching an exact watch rule; a combo name means one structure; supersedes 23's #322 replacement and #336 carried bell; its "deleted by the owner's DELETE or `/unwatch`" amended by 33 |
| [33](0033-a-holdings-rule-is-deleted-only-when-the-request-says-so.md) | A holding's rule is deleted only when the request says it is one | built, in both backends (#553): `DELETE /monitors/{id}` answers 409 naming the holding unless told whose rule it is, by id (`?held=<id>`, #565), checked inside the delete's transaction; `/unwatch` refuses and points to the page; amends 32's "deleted by the owner's DELETE or `/unwatch`" |

2 (server-rendered HTML over a SPA) was deleted once 5 replaced it entirely; nothing of it remained
in force. A new decision takes the next number, and numbers are never reused.
