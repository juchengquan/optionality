---
paths:
  - "typescript/**"
---

# The TypeScript library

- `typescript/src/` — the LIBRARY, npm package `optionality` (ADR 0021): callable with no service
  running, and importing nothing from the backend. `domain/` (everything pure
  and canonical, importing nothing outside itself — the maths, and since ADR 0017 the DECISIONS too:
  `alarm.ts` and its Telegram wording, `lifecycle.ts`'s expiry verdict and all THREE
  quarantine faults — an unknown contract, a figure that never arrives, and a row that cannot be hydrated;
  the first and the last were written beside the `updateMonitorFields` they caused until the second was
  already cased, so a notebook could ask what the next sweep would do about one fault and not the others, and `js.ts`,
  the four JavaScript behaviours a port must reproduce. See golden cases, `recorded-cases.md`), `quotes.ts` (the
  market-data port, `QuoteFetcher`, and what the service does with a batch — logic rather than
  transport), **`vendors/`** (the CLIENTS. `opend/` is the moomoo websocket client; `ibkr/` is IB Gateway's own socket protocol:
  framing, the handshake with its protocol floor of 156, the five messages a read-only quote fetch
  sends, and since ADR 0019 the bounded ask itself — there is no order message and none is
  importable, so the service cannot trade by absence rather than by discipline. Since ADR 0030 it
  also READS THE ACCOUNT, read-only: `IbkrClient.account(wanted?)` sends reqAccountUpdates (6) to
  subscribe, collects ACCT_VALUE (6), PORTFOLIO_VALUE (7), ACCT_UPDATE_TIME (8) until
  ACCT_DOWNLOAD_END (54), and unsubscribes — at a deadline too — the account chosen from
  MANAGED_ACCTS (15, with the handshake), a second caller joining a read that runs, an account of
  several only by name (`IbkrAccountRefused` otherwise), a gateway it cannot reach
  `IbkrUnreachable`, the id leaving the client only masked — its letter prefix, five bullets, at
  most its last three (`U•••••567`) — nothing stored, never asked by the sweep; a read of another
  account waits for the running one, and the 2100 answering each unsubscribe is ignored. The P&L
  is read from `$LEDGER-…` BASE rows and the exchange rates from `$LEDGER-ExchangeRate`, as the
  live gateway sends them (measured 2026-11-23); the answer's mapping is `fields.ts`', cased.
  Since ADR 0031 it also HOLDS the account while asked: `IbkrClient.watchAccount(wanted?)`, the
  one standing subscription the client makes, keeps the account updates subscribed, subscribes
  to the account's P&L (reqPnL 92) and, once the first download ends, to each holding's by its
  conId (reqPnLSingle 94), following holdings as portfolio updates add them or take one to zero;
  it starts under the read's deadline, refusals and words, and resolves with an `IbkrAccountWatch`
  — `picture()` (an `IbkrLiveAccount`: the read's answer, its holdings' value, unrealised P&L and
  mark the streams' where they have a figure, each holding's `daily_pnl`, and the account's `pnl`
  and `pnl_at` apart from the totals), `lost` and `onLost` (told at once when the connection goes —
  the gateway, a failed price read, a close — the picture kept, nothing re-subscribed), and
  `stop()` (each holding's cancel 95, cancelPnL 93, then the unsubscribe). IB's unset figure,
  `Double.MAX_VALUE`, is none (`UNSET_DOUBLE`, `pnlFrom`, `pnlSingleFrom`, `liveHolding`, cased).
  While one is held a bounded read of that account is answered from it, sending nothing, and
  another account's read, or a second watch, is refused; the client's optional `now` stamps
  `pnl_at`;
  `yahoo/` wraps
  `yahoo-finance2`. Each vendor's pure `fields.ts` is re-exported by `vendors/fields.ts`, a door
  of its own so `testdata/vendors/` can record one truth for two languages: it imports nothing but
  the vendors' `fields.ts` modules (`opend/fields.ts` is a list, `RECORD_FIELDS`: what
  `snapshot.ts`'s record carries, since the Python reads the SDK's frame rather than the protobuf
  and can be held only to the record's keys — and, since #464, the quote grade's mapping:
  `QOT_RIGHTS`, `gradeName`, `isRealtime` and `USER_INFO_QOT_RIGHT`, GetUserInfo's flag), because a door that reached a client would typecheck the moomoo
  SDK's declarations into the case generator, which calls neither. `ibkr/fake.ts` is the fake
  gateway (`make ibkr-fake-gateway`), replaying `ibkr/recordings.ts`'s files, and `ibkr/replay.ts`
  turns each into its expected batch for `make cases` — a door that takes no host and no port.
  The interior is a seam: only the backend's `vendors/` may import a client — `check-seams`
  names it the one `insider`, and resolves the backend's imports BY NAME through `exports` to the
  file they land on), `cases/` (the golden cases' inputs and
  builder) and `golden.ts` (the stamp `/health` carries). `package.json`'s `exports` name what is
  public — `./domain/*`, `./quotes`, `./golden`, `./vendors/fields`, each vendor's client, OpenD's
  probe and the fake gateway — and Node refuses the rest, so `wire.ts`, `socket.ts` and their
  siblings are the library's own.
