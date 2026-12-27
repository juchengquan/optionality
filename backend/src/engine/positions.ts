/** What a sweep does to HOLDINGS: the daily sample, and the target and manage-by notices (ADR 0020).
 *
 *  Inside the engine's door because `engine/sweeper.ts` is the only caller — measured, and the
 *  reason it matters is the sample. `recordSamples` writes one observation per Position per market
 *  DAY, stamped with the sweep's single instant, which is what makes the √T decay shape checkable
 *  against this book rather than defended on arithmetic (ADR 0011). While it sat at `src/` root any
 *  route could have written a second observation for the same day, mid-request, outside that
 *  guarantee; `check-seams` now refuses the import.
 *
 *  None of these is an alarm. They live here because the batch they read is the sweep's batch
 *  and the instant they stamp is the sweep's instant — the figures come from one fetch, so a
 *  Position cannot be in the batch and missing from the record.
 */
import type { DatabaseSync } from "node:sqlite";

import {
  daysToExpiry, marketDate, marketPhase, sampledPrice, sessionClosedSince, takesSample, valuedTiming, valuesFromClose,
} from "optionality/domain/expiry";
import { targetNotice } from "optionality/domain/alarm";
import { normalizeStrikeDate } from "optionality/domain/contract";
import { dteAtOpen, exitLevels, exitPolicy, onPace } from "optionality/domain/exit";
import { contractSize, costToClose, legReadings } from "optionality/domain/position";
import { derivedSpx } from "optionality/domain/quote";
import { displayDate } from "optionality/domain/timefmt";
import {
  findPosition, findPositionSample, recordPositionSample, stampManageNotified, stampTargetNotified,
} from "../db/queries/index.ts";
import type { PositionRow } from "../db/rows.ts";
import { fromSqlDatetime, toSqlDatetime } from "../db/time.ts";
import { sameStored, toSqliteJson } from "../db/values.ts";
import type { Settings } from "../env.ts";
import type { QuoteRecord } from "optionality/quotes";
import { toPosition } from "../hydrate.ts";
import { closeCandidates } from "../holdings.ts";

/** What the sweep hands these: the database, the policy, and a way to send that reports whether it
 *  got through: the outbox's `once` (notify.ts), which is one attempt and no retry, because an unsent
 *  notice stays owed and the next sweep says it again. A failed send is the answer false, never a
 *  throw, since the sweep's job is the alarm.
 */
export interface PositionSweepDeps {
  db: DatabaseSync;
  settings: Settings;
  notify: (text: string) => Promise<boolean>;
}

/** What a target notice is worked out from, beside the batch: the target, the cost and the DTE. */
const TARGET_FROM = ["entry", "legs", "strike_date", "opened_at"] as const;

/** The holding as it is NOW, where the target notice worked out from `before` is still its to have; null
 *  where it is gone, closed or already told, or no longer says what the notice was worked out from.
 *
 *  Read before EACH send: the fetch and every earlier send were awaited, so a request may have corrected
 *  or closed the holding since, and another sweep may have told it — the scheduler abandons a slow sweep
 *  without cancelling it, so two can be out at once. */
function stillOwedTarget(db: DatabaseSync, before: PositionRow): PositionRow | null {
  const now = findPosition(db, before.id);
  if (now === undefined || now.closed_on !== null || now.target_notified_at !== null) return null;
  return TARGET_FROM.every((k) => sameStored(before[k], now[k])) ? now : null;
}

/** One notice per Position when its Cost to close reaches its Target (#578, ADR 0011).
 *
 *  A notice about a POSITION, as the manage-by's below is, and not an Alarm. `target_notified_at` makes it
 *  once in the holding's life: slipping back above the Target and reaching it again says nothing more,
 *  nor does an Entry or a take fraction changed since.
 *
 *  Whether it is there is `exitLevels`' `reached`, under the policy the page reads: a debit, a holding
 *  with no Entry and one never declared Opened have no Target and never get one. In the REGULAR session
 *  only, and only from a Cost to close this sweep's own batch gives, never a stored close: the quotes of
 *  the Curb and overnight are thin, and one odd price would use up the only message. Anything else is
 *  neither sent nor stamped, and the next sweep asks again. */
export async function noticeTarget(
  deps: PositionSweepDeps,
  rows: PositionRow[], byCode: Record<string, QuoteRecord>, at: Date,
): Promise<void> {
  if (marketPhase(at) !== "regular") return;
  const policy = exitPolicy(deps.settings);
  for (const row of rows) {
    try {
      if (row.opened_at === null || row.entry === null || row.target_notified_at !== null) continue;
      const dte = daysToExpiry(row.strike_date, at);
      if (dte < 0) continue;
      const cost = costToClose(toPosition(row), byCode);
      if (cost === null) continue;
      const levels = exitLevels(row.entry, dteAtOpen(row.strike_date, row.opened_at), dte, policy, cost);
      if (levels === null || levels.target === null || levels.reached !== "target") continue;
      const current = stillOwedTarget(deps.db, row);
      if (current === null) continue;

      // stamped only once delivered, as the manage-by notice is: an unsent one is worked out again by
      // the next sweep, with that sweep's figures, or not at all if the holding has left its Target
      if (await deps.notify(targetNotice({ name: current.name, target: levels.target, entry: row.entry, cost, dte }))) {
        stampTargetNotified(deps.db, row.id, toSqlDatetime(at));
      }
    } catch (err) {
      console.error(`target notice for ${row.name} failed:`, err);
    }
  }
}

/** One notice per Position when it reaches the manage-by DTE (ADR 0011).
 *
 *  A notice about a POSITION, not an Alarm about a Monitor: no threshold is involved, the
 *  cooldowns do not apply, and `manage_notified_at` is what makes it once rather than once a
 *  minute. Pace deliberately does not notify — being behind fires on every IV spike.
 *
 *  `opened_at` is the gate, and that is the whole reason it is: three of the five Positions in
 *  the live book were already inside 21 DTE when this shipped, so without it the first sweep
 *  after the deploy would have fired three retroactive notices and looked like a fault.
 *
 *  **Held until there is a Cost to close to say** (#380). The notice goes once, so one sent without
 *  its "now" line is without it for good — and the manage-by DTE is first crossed just after New
 *  York's midnight, when moomoo quotes every option bid 0 / ask 0 and the batch prices nothing. So
 *  it is valued as `/holdings` and the page value the holding (#387, #416): in the session from the
 *  sweep's own batch; in the Curb and overnight (GTH) from the batch where it quotes every leg, and
 *  from the latest close where it does not; and while nothing trades from the latest close
 *  (`valuesFromClose`) even where the batch prices it, with that close's day said beside the figure
 *  and its pace at that close's own DTE — so the three never quote two costs for one holding. Out of the session with
 *  no row that has a cost, the batch's, as the page's live valuation would be. Where neither gives a
 *  cost the notice is not sent and not stamped, and the next sweep asks again — in the session at
 *  the latest, where the batch prices it. The wait is BOUNDED: once a whole session has closed since
 *  the holding entered the window (`sessionClosedSince`) — one that opened after the holding was
 *  recorded, so one put on in the evening is not owed its notice at once — with still no cost, the notice goes without
 *  its "now" line, stamped as usual, rather than never.
 */
export async function noticeManageBy(
  deps: PositionSweepDeps,
  rows: PositionRow[], byCode: Record<string, QuoteRecord>, at: Date,
): Promise<void> {
  const { settings } = deps;
  for (const row of rows) {
    try {
      if (row.opened_at === null || row.manage_notified_at !== null) continue;
      const dte = daysToExpiry(row.strike_date, at);
      if (dte < 0 || dte > settings.exitManageByDte) continue;

      // valued as `/holdings` and the page value it (#387, #416): live in the session, and in the
      // Curb and GTH where the batch quotes every leg; from the latest close otherwise — a quote
      // must not make the notice say "now X" while they say "as of the close, Y" — or live where no
      // row has a cost
      const live = costToClose(toPosition(row), byCode);
      const close = valuesFromClose(at, live !== null, closeCandidates(deps.db, row));
      const cost = close === null ? live : close.cost_to_close;
      // no cost yet: HELD, unsent and unstamped, until a sweep has one to say — but not for ever: once
      // a whole session has closed since the holding entered the window with still no price, a wait
      // will not bring one, and it goes without its "now" line, as it did before #380
      // counted only from a session that opened after the holding was RECORDED: one put on in the
      // evening of the day it entered the window has had no session yet, whatever its Opened says
      const entered = windowEntered(row.strike_date, row.opened_at, settings.exitManageByDte);
      if (cost === null && !sessionClosedSince(entered, at, fromSqlDatetime(row.created_at))) continue;
      const pace = onPace(row.entry, dteAtOpen(row.strike_date, row.opened_at), close?.dte ?? dte);

      let line = `⏰ ${row.name} is at ${dte} DTE — manage by ${settings.exitManageByDte}`;
      if (row.entry !== null) line += `\nentry ${row.entry}`;
      if (cost !== null) {
        line += close === null ? ` · now ${cost.toFixed(2)}${thinWords(at)}` : ` · ${cost.toFixed(2)} ${closeWords(close)}`;
      }
      if (pace !== null) {
        line += `\non-pace ${pace.toFixed(2)}`;
        if (cost !== null) {
          const gap = cost - pace;
          line += ` — ${gap > 0 ? "behind" : "ahead"} by ${Math.abs(gap).toFixed(2)}`;
        }
      }
      // stamped only once the notice has actually been delivered, so an undelivered one is
      // retried next sweep while a delivered one is never repeated. `notify` never throws on a
      // failed send — it reports instead.
      if (await deps.notify(line)) {
        stampManageNotified(deps.db, row.id, toSqlDatetime(at));
      }
    } catch (err) {
      console.error(`manage-by notice for ${row.name} failed:`, err);
    }
  }
}

/** The New York market day a holding entered its manage-by window: the day its DTE reached the
 *  manage-by DTE, or the day it was Opened where that was later (a trade put on inside the window). */
function windowEntered(strikeDate: string, openedAt: string, manageByDte: number): string {
  const reached = new Date(Date.parse(`${normalizeStrikeDate(strikeDate)}T00:00:00Z`) - manageByDte * 86_400_000)
    .toISOString().slice(0, 10);
  return openedAt > reached ? openedAt : reached;
}

/** What a live figure is, after it, where the quotes are thin (#416): " (overnight, thin)" in GTH, "
 *  (Curb, thin)" in the Curb, as the page's and the bot's line say it — the notice goes once, and is
 *  usually first due just after New York's midnight, in GTH — and nothing in the session. */
function thinWords(at: Date): string {
  switch (marketPhase(at)) {
    case "overnight": return " (overnight, thin)";
    case "curb": return " (Curb, thin)";
    default: return "";
  }
}

/** Which stored row a figure is from, after the figure: "at the 20261113 close", or the reading's
 *  own timing where no close had a cost (`closeSample`'s fallback) — never passed off as a close,
 *  a weekend's reading included (`valuedTiming`, #387). */
function closeWords(close: { observed_on: string; observed_at: string | null }): string {
  switch (valuedTiming(close.observed_at)) {
    case "close": return `at the ${displayDate(close.observed_on)} close`;
    case "after-close": return `on ${displayDate(close.observed_on)}, after the close`;
    case "before-open": return `on ${displayDate(close.observed_on)}, before the open`;
    default: return `on ${displayDate(close.observed_on)}`;
  }
}

  /** One observation per Position per market day, so the decay shape can be checked against this
 *  book rather than defended on arithmetic (ADR 0011).
 *
 *  Written freely only in the sample hours, 09:30 to 16:15 in New York, so the day's row is the last
 *  sweep at or before the options' close. Until then it was rewritten up to New York's midnight,
 *  and SPXW trades again from about 20:15 — so the row that survived could be an overnight mark
 *  under a chart that calls it the close. Outside the hours a row is only ever FILLED (a day with
 *  none: a trade recorded in the evening, a session missed whole) or COMPLETED (a row the feed left
 *  without its IV or vega), never changed — `takesSample` decides, and every write carries the
 *  sweep's instant in `observed_at`, so a filled point is never mistaken for a close. Every calendar
 *  day, weekends included, because the vol chain needs a row for each (vol.ts).
 *
 *  Guarded per Position, like the telegram send is: the sweep exists to raise alarms, and a
 *  sample is a nice-to-have that must never be the reason a breach went unmessaged.
 *
 *  The day is the MARKET day, matching the `dte` stored beside it and the dashboard's column.
 *  Deliberately not `utcDate` above — that is the expiry reckoning, and the two differ for the
 *  hours New York is behind UTC, which would pair a New York Wednesday with Thursday's DTE. */
export function recordSamples(
  db: DatabaseSync, rows: PositionRow[], byCode: Record<string, QuoteRecord>, at: Date,
): void {
  const observedOn = marketDate(at);
  // SPX's price as this sweep's batch implies it, once for every row: each was valued against the
  // same index. Never a Reference's figure (ADR 0018, 0024); null where the batch cannot give it,
  // which costs the sample nothing else.
  const spx = derivedSpx(Object.values(byCode)).price;
  // ...and the batch's contract size, so a holding valued from this row outside the session has a
  // P&L without asking the Provider (#380, migration 0013). Never assumed to be 100.
  const size = contractSize(byCode);
  for (const row of rows) {
    try {
      const dte = daysToExpiry(row.strike_date, at);
      if (dte < 0) continue;
      const position = toPosition(row);
      // unknown, not zero: one leg without a mid and there is no cost to record. The vol may still
      // be there to read — moomoo quotes every option 0/0 out of hours and serves the greeks — and
      // the chain needs the day, so the row is written with the cost left empty (#380, below).
      // ...and a REGULAR session's only (#416): in the Curb and overnight (GTH) moomoo quotes the
      // legs live and thin, and at the weekend nothing trades, so none of that is the day's close.
      // The reading keeps its vol with the cost left empty, and never replaces a stored one.
      const cost = sampledPrice(at, costToClose(position, byCode));

      // Per LEG, because a structure has no IV — "IV is never summed" (CLAUDE.md), and these
      // legs run 10.5% to 22.1%, so one number for them would be a fiction. The vegas go with
      // them as the weight those IVs have to be combined with, and are recorded rather than
      // derived later because a vega is only knowable when it was observed.
      //
      // Null rather than a partial map, per map: a vol adjustment needs every leg, and half a
      // structure's vol invites an answer computed from half a structure. Gated SEPARATELY,
      // though — a withheld vega does not make the IV reading untrue, and the IV is the half no
      // later sweep can recover.
      const ivs = legReadings(position, byCode, "option_implied_volatility");
      const vegas = legReadings(position, byCode, "option_vega");
      const legsIv = ivs === null ? null : toSqliteJson(ivs);
      const legsVega = vegas === null ? null : toSqliteJson(vegas);
      // The delta the same way and for the same reason as the vega: the risk the owner manages
      // by, only knowable when observed, all or nothing, and gated on its own so a withheld delta
      // never costs the IV or the vega reading beside it.
      const deltas = legReadings(position, byCode, "option_delta");
      const legsDelta = deltas === null ? null : toSqliteJson(deltas);
      // nothing observed at all — a leg the Provider did not return — is no row: there is neither a
      // price nor a reading to keep, and skipping it is quiet, as it always was
      if (cost === null && ivs === null && vegas === null && deltas === null) continue;

      // The day's row as it stands decides what this sweep may do with it: fill it, write it if
      // its figures moved, restamp or replace a provisional one, complete one without its vol
      // readings — or nothing, which is how a settled close stays the close (takesSample).
      const stored = findPositionSample(db, row.id, observedOn);
      // ...and an EMPTY cost never replaces a stored one, whatever the hour (#380)
      const write = takesSample(
        at, stored ?? null, { legs_iv: legsIv, legs_vega: legsVega, cost_to_close: cost },
      );
      if (write === "no") continue;

      // Only when something actually differs. The sweep runs every 15 seconds and the day's row
      // is meant to settle on the close, not to be rewritten 5,760 times — overnight and at
      // weekends nearly every one of those writes stored what was already there, and the IV map
      // triples what each one carries. `observed_at` is NOT compared: it stamps a write, so it
      // says when the figures were last seen to change, which is when they were observed.
      if (write === "if-changed" && stored && stored.dte === dte && stored.cost_to_close === cost
        && stored.legs_iv === legsIv && stored.legs_vega === legsVega
        && stored.legs_delta === legsDelta && stored.spx === spx
        && stored.contract_size === size) continue;

      recordPositionSample(db, {
        position_id: row.id, observed_on: observedOn, dte, cost_to_close: cost,
        legs_iv: legsIv, legs_vega: legsVega, legs_delta: legsDelta, observed_at: toSqlDatetime(at),
        spx, contract_size: size,
      });
    } catch (err) {
      console.error(`recording a sample for ${row.name} failed:`, err);
    }
  }
}
