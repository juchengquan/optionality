---
paths:
  - "frontend/**"
  - "deploy/Caddyfile"
  - "tools/{first-load,app-icon,page-changed,reports-link,header-bounce}*.mjs"
  - "tools/{touch-icon,page-changed}.mjs"
---

# The dashboard

- `make build-ui` / `check-ui` / `test-ui` for the frontend;
  the bundle in `frontend/dist` is COMMITTED so node never sits on the deploy path. Two frontend branches
  therefore collide in `dist` every time: **`make resolve-ui`** settles it by rebuilding from the merged
  source — never hand-merge a bundle, and never configure a merge driver for it (`.gitattributes` says why).
  **The bundle is split for the first load (#483)**, which on a slow phone link is bytes and round
  trips: `libraries-<hash>.js` holds everything from `node_modules` (and the bundler's `\0` helpers), so
  its name moves when a dependency changes, or when the pages change how they import library code
  (an export used or dropped — a new lucide-react icon — or imports reordered so the libraries are
  reached in another order), or when page code first needs another of Rolldown's runtime helpers (an
  `import * as` used as a value); an edit that does none of these moves nothing. Each page is a
  chunk of its own (`Next-`, `Account-`), loaded by `src/Page.tsx` only when the path names it; `shell-<hash>.js` is what the entry needs
  before either page, kept out of `main-` because the entry names both pages' chunks and a page
  importing it would be renamed with the other; shared page code and the CSS are the bundler's
  to name (Rolldown, since Vite 8), and its runtime is a half-kilobyte file of its own,
  `rolldown-runtime-`.
  A chunk a page asks for only arrives after the libraries under it, so the build writes
  `src/preload.ts`' script into `index.html` (`vite.config.ts`' `preloadEachPage`): it asks for the
  page's own files beside the libraries, by `pageAt` itself written in as text — without it the
  split was SLOWER cold than one bundle (1.12 s to 1.48 s at 5 Mbps, 330 ms latency). The pages are
  loaded by hand, not by `React.lazy`, whose Suspense reveal waits at least 300 ms. Caddy encodes
  `zstd best` then `gzip` (zstd at its default saved nothing over gzip). `tools/first-load.test.mjs`
  (in `test-tools`) holds all of it against the committed `dist` served by the real Caddyfile on a
  port of its own: the files each page asks for, the encodings, which names a one-page change
  moves (two builds), and that the account page's files carry none of the book's modules (the book's
  being everything under `src/` outside `account/`, `shared/`, `components/`, `lib/` and a short list
  of neutral modules — `next.css` among them, whose colour tokens the account page draws over).
  The browser suite runs as TWO vitest instances of Chromium: the desktop one runs every
  `src/__browser__/*.test.tsx`, and `iphone` — Playwright's iPhone 13 profile, `isMobile` and
  touch — runs only `*.iphone.test.tsx`. Each instance names its own files and the suite-wide
  `include` is EMPTY on purpose: vitest merges an instance's list into that one rather than
  replacing it, so anything there runs in both. And because Vite finds the files to pre-bundle
  dependencies from through that same list, `optimizeDeps.entries` names the test files instead —
  without it nothing was pre-bundled, and the mid-run reload failed ten files on every cold cache.
  A test waits for the page with `settle()` (`src/__browser__/settle.ts`, instrumented by
  `settle.setup.ts`): until it is QUIET — no fake fetch unanswered, no timer due within 250 ms, no
  finite animation, no scroll and no DOM change for two frames — not for a fixed time; it was a
  250 ms pause, and the suite took 233 s where it now takes 114 s. A page still busy after 5 s
  FAILS the test, naming what was busy; a read a test holds on purpose is named with `except`.
  A tab runs several files, in an order that follows how the last run went, and the mouse stays where
  the last click left it: `pointer.setup.ts` takes it off the page before every test, or whatever is
  drawn there wears its `:hover` colours, on the iPhone too (#567). A screenshot taller than the
  screen turns the iPhone's touch emulation off for every file after it, so that instance takes no
  picture of a failed test, and the same setup fails a test that starts without touch, saying so.
- `frontend/` — Vite + React + TS, the dashboard at `/opt`. `frontend/dist` is committed.
  **One page, the redesign (ADR 0023)**, since the swap of 2026-11-13 (#301) deleted the old one:
  `index.html` loads `src/main.tsx`. ONE page at every hour, with no Live/Review switch (ADR
  0023 as amended 2026-11-13, "one page, by the session"; #371–#375): the desk draws one column
  set and the phone its cards, with Add and Settings as buttons in a header held at the top of the
  screen on both arrangements and each a bottom sheet on the phone (#410, which retired the phone's
  tab bar and the market-closed line's own refresh), the closed trades fold at the bottom of the
  book. Settings is drawn in groups after Flock's Settings (2026-12-21): on the desk a tablist of four
  (Needs you, Service, Look, Refresh) down the left beside one pane that keeps every group
  mounted, the unopened ones inert, moved by the arrow keys, Home and End; on the phone Flock's
  list, one row a group with a chevron, opening that group under a back arrow, one group at a time —
  and, after the four, a row that is a link and no group: "Reports" (#554), the SPX reports' own site
  at `/spx/` (`REPORTS_HREF`, from the root and never under the base), which on the desk is the
  header's "reports" beside the account's link instead. A link inside a sheet leaves by
  `leaveFromPanel` (`shared/useDismissOnBack.ts`), which gives the sheet's history entry back before it
  goes: a plain one leaves a Back that does nothing (`tools/reports-link.test.mjs`).
  A choice of a few values is a native drop-down (the refresh one also offering the cadence in
  force when it is none of its presets), its label beside an info icon that opens what it means in
  a popover (a refusal, or a value the service would not use, stays in sight under the box), and a
  sample of the choice in force at the row's end; the sheet ends with what is saved where and Done. New York's session (`src/session.ts`) decides only: what is FETCHED; the
  market-closed line; whether a figure (a Level chip, a Reference) says when it was read; whether a
  holding's Level is among what needs you (only in session); whether a holding's history starts
  open (outside the session) in the desk's inspector and the phone's sheet; and the saved
  picture's session line ("in session", or the market-closed line's words). The saved picture is
  ONE plain table from either arrangement, and "Copy as text" the same view as Markdown, both from
  `snapshot/plain.ts` (ADR 0023, amended 2026-11-15, #394). It was built at `/opt/next` beside the old page, slice
  by slice (#287 onward); the page that sent bookmarks of `/opt/next` on to `/opt/` after the swap
  was removed by #364, so `/opt/next` now falls through to the dashboard like any unknown path.
  `index.html` is the build's one entry, and `src/__tests__/Entries.test.ts` holds that. The page's source is
  `src/` itself (moved up from `src/next/`, the rollout's name, in #363): its modules at the top,
  with `desk/`, `phone/` and `snapshot/` for what only one arrangement, or the saved picture and its text, draws.
  Beside them, `src/shared/` (`api.ts`, `format.ts`, `prefs.ts`, the References panel and
  its pills (`ReferencePills`, a pill per name on the status line, 2026-12-17; the strip and
  `Freshness` before — the top's status line is `src/StatusLine.tsx`), the column picker, `groups.ts`, `app.css`, and `Legs.tsx`, which every place that writes a leg draws it through — its type in `--call`/`--put`, a short leg bold, #391), `src/components/` (shadcn's),
  `src/testing/` (the suites' services and books) and `vite-env.d.ts`, which `shared/api.ts` needs
  for `import.meta.env`. The page's component and most of its test files are still named `Next*`
  (`Next.tsx`, `NextDesk.test.tsx`, …) — the rollout's name again, left
  for a rename of its own. The cookies kept their
  names through the swap, so a viewer's choices carried over; the old page's signal, band and
  grouping cookies are simply never read.
  **What the fast-track round changed (#552, ADR 0023's last section).** Which arrangement is the
  measured width's alone, 900px or more being the desk's (`arrangement.ts`), so a large iPhone on its
  side draws the terminal; the per-device setting wins. The needs-you line (`NeedsLine.tsx`) on the desk
  says only what no row shows, the provider down or the alarms not running; on the phone it is one line
  high, the most serious item and a count whose tap lists the rest.
  **A detail** opens with the book's own card: `CardFace.tsx` draws the title, held tag, chip and main
  line once, for the phone's cards and sheet and the desk's inspector, and a change to one is a change
  to all three. A name that only spells out its legs (`namesItsLegs`), a condor's too, draws the legs as
  the title. The sections and their order are `sections.ts`. The phone's sheet folds the payoff's chart
  away under its figures on one line (`folded`); the desk and the add form keep it open. A rule's edit,
  mute and delete are icons on its own line, a holding's actions one bar (`HoldingActions.tsx`), and a
  watched row's another (`WatchedActions.tsx`: "record as held", "delete…"), which reads the rules
  again before each delete, stops where a holding has one or no answer comes in 8 seconds
  (`shared/answered.ts`, for a READ only), and after a stop reads them once more before "delete it" can
  be pressed. "add rule" in the Rules heading (`AddRule.tsx`, `add-rule.ts`) saves through `POST /spreads`
  as watched, so it records no holding; it reads `/monitors` and `/positions` again before it sends, for a
  watched row too, and sends nothing where what it is about changed or could not be read. Its notes say
  what the service links a rule to (`positionsHolding`): `heldTwiceWords` on a holding, `linkedWords` on a
  watched row, whose own rule may be linked to nothing (#501). What changed is judged by the links
  (`linksOf`, the holdings' ids), never by the notes' texts: a note that stopped being true is a change
  too. A refusal over them goes once the page has read the holdings again and draws other links, and the
  next "add" is judged by those (#558). The add has no limit, as a delete has none (`answered` is for a
  READ only), since a write given up on may have been made. "Nothing was added" is said where nothing was
  sent, or of a 4xx: any other failed write may have been made (`shared/errors.ts`'s
  `mayHaveBeenMade`). After any write to a rule that was stored, the page's own reading again is waited
  for 8 seconds at most (`Next.tsx`'s `readAfter`). Where that brought nothing after an edit, a mute, an
  unmute, a switch back on or the delete of one rule, a line under the rule says it was saved or deleted
  (`MonitorEdit.tsx`), until a read asked after the write has brought the list the rule is drawn from,
  `/quotes` or `/monitors`, whatever it shows (`edit.ts`'s `undrawnOf`; never judged by what is drawn). The
  page keeps it (`Next.tsx`), so it outlasts a form cancelled and a detail closed; a refusal is said in its
  place. Until then the rule's editor opens on the newest the page has, not on what is drawn: what was
  stored here, or `/monitors`' row where that was read since. A save sends each field typed in that form,
  come back to where it opened or not, and never one untouched, which may have been changed elsewhere
  (`patchOf`). A rule's delete the service refused, a 4xx other than a 404 (`refusedAsItStands`), stored
  nothing: the page is read again and the question closes, so "delete…" pressed again asks about the holding
  the rule watches now, `/monitors`' where that was read last (`edit.ts`'s `latestOf`). The page says the
  refusal (`Next.tsx`'s `remove`) in a toast and nowhere else, one a rule by its id (`refusedDelete`), until
  it is dismissed, "delete…" is pressed on that rule again or the page deletes the rule (#565). Toasts are
  drawn over the sheets and dialogs (z-60 to their z-50), and an Escape on one goes no further. While there is
  one, an open sheet ends with as much room as it takes (`--nx-toast-h`, next.css), so that no button stays
  under it, and the add form's foot stands above it. A toast is a
  `role="dialog"` too: what asks whether a dialog is open leaves it out (`desk/keys.ts`'s `dialogOpen`).
  What scrolls under a phone sheet's title or over the add form's foot stops clear of its measured height
  (`shared/keepHeight.ts`).
  A rule linked to a holding that cannot be read has no cost to close, and its figures say that is why
  (#566): `/quotes` does not say which holding that is, so `UnreadableHoldings` hands the ids it lists to
  `unreadable.ts`, which `RuleFigures` reads, and keeps them through a valuation that fails. Where every
  holding a rule is linked to is one of those, the book lists it under a line of its own, which leads to
  the notice and not to a refresh (`placeBook`'s `unreadable`, #572); every surface passes the same ids.
  An explanation goes behind an icon (`shared/InfoLabel.tsx`); a refusal, a warning, a state and a
  delete's question stay in sight.
  **The strike strip** draws the spread's band and its strikes' marks in its type's colour
  (`--call`/`--put`), everything else in ink, and slides a distance or SPX's label clear rather than add
  a line. A strike's own label stays centred on its mark, but moves in from the strip's edge where large
  text on a narrow phone would take it past (#560, in the CSS alone); a holding's three buttons draw each
  icon over its word there. Why SPX is not current is behind an icon beside "SPX" in a detail, not a line under the strip;
  in the book the asterisk alone, its words the SPX pill's.
  **The add form** draws no title (a reader hears "Add a spread or contract"). One row of shapes chooses
  a put spread, a call spread, a condor or one contract, and one "another spread" button adds more; a
  spread starts as "Watch it". Save stays in sight at the foot. One contract's form is the spread's with
  one leg; switched between sold and bought, the price typed for its rule and its ≥ or ≤ are cleared and the
  rule stays on (`flipContract`), but not a price "Record as held" brought in. The 0.30 a held |Δ| starts
  with is there at or above alone, in both forms (`heldDelta`). ≥ and ≤ are ONE button that flips
  (`DirectionButton.tsx`), in the rule editor too, and a flip moves nothing. A strike that is no multiple
  of 25 is refused with the nearest two offered (`strikes.ts`): the page's rule only, the service takes
  any strike. A date's label says how far it is ("expiry · 38 DTE", from New York's day), and the box gives
  up the system's look, or iOS draws it wider than its field.
  **A rule on a price reads `price ≥ 4.11` on the page** (`needs.ts`), where Telegram and the service say
  `|value|` or `close`: `rules-and-holdings.md`.
  **The page does not bounce past its end** (`overscroll-behavior-y` in `next.css`; under a finger only
  while scrolled, by `useScrolled`, so pull-to-refresh stays), since a bounce lifts the held header.
  `tools/header-bounce.test.mjs` makes a real one over the committed `dist`, so it is red after a change
  to that rule until `make build-ui`. A picture taken WHILE the page scrolls shows any held header a few
  pixels off, a bare page's too: that is the picture's timing, and the screencast's frames are right.
  **A second page, the IBKR account (#471)**, at `/opt/account`: `main.tsx` mounts `src/Page.tsx`,
  which draws `src/account/` when the path after `UI_BASE` is `account` (`src/pages.ts`) and the
  book otherwise — no router, still the one entry, since Caddy sends every unknown path to
  `index.html`. Each page's code is its own chunk, loaded only on that page (#483; see
  `make build-ui` above); while it arrives nothing is drawn, and one that cannot be fetched is
  `PageBoundary`'s failure words. The book's header links to it ("account") and it links back, both PLAIN links, so
  moving between them loads the other page afresh and neither polls while the other is shown. It
  reads `GET /account/ibkr` (#470) and nothing else: on opening, on its refresh button, and at its own
  cadence while `document.visibilityState` is not hidden — 1 s (the default), 5 s, 15 s, 30 s,
  1 min or off (#478; a cookie naming a cadence no longer offered, 3 min's `180`, reads as the
  default), the cookie `ui_account_refresh`, chosen on the page and not in the book's Settings;
  never by New York's session. A read a second asks IB Gateway nothing: the service answers from
  the account it holds while it is asked (#477). Read-only: totals in the base currency, daily
  P&L the fifth (#478), the masked account as served, one "IBKR marked at" time (net liquidation's
  and cash's), and the live line, `live · updated hh:mm:ss <zone>` from `live.updated_at`, dated
  where it is not today's — "read at" in its place before the P&L stream has spoken — then options by underlying then expiry, stocks by the SIZE of their value IN THE BASE
  CURRENCY, largest first whatever its sign (IBKR's `exchange_rates`; a currency with no rate has
  no weight and is listed after every one that converts) and folded until opened (the owner,
  2026-11-25), and the rest — each a table on the desk and a card
  on the phone, every figure shown in its own currency with its code beside it where that is not
  the base, each stock and option with its daily P&L (a combined row's its legs' summed, none where
  one is missing; none in a folded heading). The book's privacy setting (`ui_privacy`) hides its money and counts as the book's, and the eye
  in the page's header switches that same cookie, so the book follows it. The book's header has
  the same eye on the desk and on a phone with room for it — 375px at the usual text (an iPhone 13
  is 390), and 19.5rem of the reader's text when that is wider, since larger text widens the
  buttons (`eyeFitsPhone`); without room its six controls already fill 320px, and the setting is in
  Settings only. A
  first read that fails says the service's words and no figure; a refresh that fails after a good
  read keeps that read's figures, greyed, under the error and "as of" its time. On the phone the
  BOOK's header drops its title "optionality" (kept for a screen reader) so its six controls fit
  at 320px; the account page keeps its own.
  **The icon and the manifest**: `frontend/public/` holds `favicon.svg` (the tab's, lucide's
  `trending-up` in white on #1f6b43, its licence inside), `apple-touch-icon.png` (the home screen's,
  180px) and `manifest.webmanifest` (standalone, start_url and scope the base, so both pages open in
  it), copied by the build to the base unhashed and linked from `index.html` by absolute paths Vite
  prefixes with `UI_BASE`. Outside `/assets/`, so Caddy serves them `no-store`, as the page. The PNG
  is made from `frontend/icon/touch.svg` by `node tools/touch-icon.mjs` (Playwright's Chromium),
  and `tools/app-icon.test.mjs` holds it to a fresh render, the links, and the manifest.
