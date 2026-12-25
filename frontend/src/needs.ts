import { UNREADABLE_STATE } from "./UnreadableHoldings";
import { trueMinus } from "./shared/numbers";
import { REASONS } from "./shared/groups";
import type { Entry, Health, Holding, Monitor } from "./shared/api";
import { contractName } from "./shared/format";
import { writtenDate } from "./shared/times";
import { overlapOf } from "./placement";
import { newYorkWeekdayWhen, newYorkWhen } from "./session";

/** What needs you, for the page (ADR 0012, amended by ADR 0023).
 *
 *  The rule is ADR 0012's and unchanged: built only from what the page already polls, it appears
 *  when something needs you and says nothing otherwise, and that silence is not an all-clear. Two
 *  inputs are new. A QUARANTINED rule is a fault, because the service switched it off itself and
 *  nothing now watches what it watched. And a fired rule on the WATCHLIST is an entry signal —
 *  a spread worth selling — which is good news and must not be filed as an alarm.
 *
 *  It was built as a second `needs()` beside the old page's `TopLine.tsx`, which the swap (#301)
 *  deleted; this is the only one.
 */
export type NeedKind = "fault" | "stop" | "alarm" | "entry" | "target" | "manage";

export interface Need {
  kind: NeedKind;
  /** what it is about — a row's name, the Provider's, "alarms" — drawn bold before its state (the
   *  owner, 2026-12-17); none where the state says it all */
  name?: string;
  /** what is the matter with it: "ringing", "at stop", "— unknown contract" */
  state: string;
  /** the item in words, name then state: what the saved picture, its text and Settings say */
  text: string;
  /** the row it is about — a watchlist entry's id or a holding's — so a banner can lead to it */
  ref?: string;
  /** it is about the service itself, which no row of the book shows: all the desk's line says, since a
   *  row that needs you is highlighted there (the owner, 2026-12-24) */
  service?: true;
}

/** Faults lead because they qualify everything after them; then what is bad about something held;
 *  then the good news, an entry signal before a Target because it is the one that will not wait. */
export const ORDER: readonly NeedKind[] = ["fault", "stop", "alarm", "entry", "target", "manage"];

/** The three quarantines (CONTEXT.md: Quarantine), each said as the fact about the data it is, in
 *  the page's one set of words for why a rule is off (`shared/groups.ts`, part I). The other
 *  reasons — muted by you, expired, its holding closed — are somebody's choice or the calendar, and
 *  are not news. */
export const QUARANTINED: Record<string, string> = Object.fromEntries(
  REASONS.filter((r) => r.quarantine).map((r) => [r.reason!, r.why]),
);

/** A rule on the watchlist, rather than one about something held: nothing it watches is held.
 *
 *  The service says so (`held`, `holdsAnyOf`), and this decides nothing about contracts itself.
 *  Not `positions`, the link to ONE holding, which is empty on a roll day — two holdings share a
 *  contract, so it names neither — and that read a held spread's stop as good news. A candidate
 *  sharing a strike with a holding is `held` too, so its signal reads as an alarm: the safe way to
 *  be wrong, and how the old page always read every rule. */
export function isEntrySignal(entry: Entry): boolean {
  return !entry.held;
}

export function entryName(entry: Entry): string {
  return entry.legs ? entry.code : contractName(entry.code, entry.quote?.name ?? entry.code);
}

/** A rule as `/monitors` gives it, which carries no quote: a combo by its name, a single leg as
 *  the contract names it everywhere else on the page (`20261211 P6800`). A damaged one's strike comes
 *  empty, and is a dash (#574). */
export function monitorName(monitor: Monitor): string {
  if (monitor.legs) return monitor.code;
  return `${writtenDate(monitor.strike_date)} ${monitor.option_type[0]}${monitor.strike ?? "—"}`;
}

/** @param holdings the holdings whose Levels the line says, or null where it says none: in
 *  session they are polled with the watchlist, so their Levels are already paid for; outside it
 *  nothing is.
 *  @param placedBy the holdings the book is DRAWN with, which decide which combos are drawn apart
 *  from their holding (#346) — outside the session, the ones valued once, whose Levels the line
 *  still does not say. The same as `holdings` unless given.
 *  @param levels whether the line says any holding's Levels at all. False outside the session
 *  (#354, the owner's decision (b), re-keyed to the session by #371): not from the holdings, and
 *  not from a rule linked to one either, whose `schedule` is the holding's, served on the
 *  `/quotes` that is still polled there. The holding's own chip says them, as of the valuation it
 *  was drawn from; a line saying them from the poll would contradict it, or say a Level the row
 *  does not show. A rule's own alarm and every fault are said at every hour. */
/** An item: its name and its state, and its words the two said together. */
function need(kind: NeedKind, name: string, state: string, ref?: string): Need {
  return { kind, name, state, text: `${name} ${state}`, ...(ref === undefined ? {} : { ref }) };
}

export function needsYou(
  quotes: Entry[], monitors: Monitor[], health: Health | null, holdings: Holding[] | null,
  placedBy: Holding[] | null = holdings, levels = true,
  /** the holdings the service could not read (#422): each a fault, in plain words — the service's
   *  own reason is in the list beside the book, behind "details" (`UnreadableHoldings`) */
  unreadable: Pick<Holding, "id" | "name" | "unreadable">[] = [],
): Need[] {
  const out: Need[] = [];
  for (const h of unreadable) {
    if (h.unreadable) out.push(need("fault", h.name, UNREADABLE_STATE, h.id));
  }
  if (health && !health.provider.ok) {
    out.push({ ...need("fault", health.provider.name, "down — the figures are stale"), service: true });
  }
  if (health?.monitor.alarms.bad) {
    out.push({ ...need("fault", "alarms", health.monitor.alarms.label), service: true });
  }
  // A combo the book draws in Spreads because it only partly overlaps a holding (#346) does
  // not speak for that holding's Levels: the holding is drawn on its own, and says them itself.
  // Without the holdings nothing is compared, and the rule speaks as before.
  const apart = new Set(placedBy === null ? []
    : quotes.filter((e) => overlapOf(e, placedBy) !== null).map((e) => e.id));
  for (const e of quotes) {
    const name = entryName(e);
    if (e.error) out.push(need("fault", name, `— ${e.error}`, e.id));
    // the Levels are the holding's to say when this rule is drawn apart from it
    const schedule = !levels || apart.has(e.id) ? null : e.schedule;
    if (schedule?.reached === "stop") out.push(need("stop", name, "at stop", e.id));
    if (e.triggered) {
      out.push(isEntrySignal(e)
        ? need("entry", name, "entry signal", e.id)
        : need("alarm", name, "ringing", e.id));
    }
    if (schedule?.reached === "target") out.push(need("target", name, "at target", e.id));
    if (schedule?.manage_by_due) {
      out.push(need("manage", name, "at its manage-by", e.id));
    }
  }
  for (const m of monitors) {
    const why = !m.enabled && m.disabled_reason ? QUARANTINED[m.disabled_reason] : undefined;
    // named with what it watches: a contract can carry a delta rule and a price rule, and two
    // identical lines would say one thing twice while hiding which rule it was
    const what = ruleField(m.field);
    if (why) out.push(need("fault", `${monitorName(m)} ${what}`, `quarantined — ${why}`));
  }
  const spokenFor = new Set(
    quotes.filter((e) => !apart.has(e.id)).map((e) => e.schedule?.position_id)
      .filter((id): id is string => Boolean(id)),
  );
  for (const h of levels ? holdings ?? [] : []) {
    if (spokenFor.has(h.id)) continue;
    if (h.schedule?.reached === "stop") out.push(need("stop", h.name, "at stop", h.id));
    if (h.schedule?.reached === "target") out.push(need("target", h.name, "at target", h.id));
    if (h.schedule?.manage_by_due) {
      out.push(need("manage", h.name, "at its manage-by", h.id));
    }
  }
  return out.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
}

/** The line's tone is its worst item's. Bad: a fault, a stop, an alarm — and an entry signal
 *  when the viewer asked for entries to look like risk. A warning: a manage-by, which is a
 *  deadline rather than good news. Good: an entry signal or a Target reached. */
type Tone = "bad" | "warn" | "good";

export function toneOf(items: Need[], entryLooksLikeRisk: boolean): Tone {
  const bad = items.some((n) => n.kind === "fault" || n.kind === "stop" || n.kind === "alarm"
    || (entryLooksLikeRisk && n.kind === "entry"));
  if (bad) return "bad";
  return items.some((n) => n.kind === "manage") ? "warn" : "good";
}

/** What a rule watches, in the one vocabulary every place a rule is worded uses (#404): a price is
 *  `value`, a spread's and a single contract's alike — the name beside it says which — and the
 *  Greeks are their letters, Δ Γ Θ ν. The full sentence and the short form both say it, and both are
 *  held to the domain's golden cases (`alarm.ts`'s `ruleShort`) by `NextRuleShort.test.ts`. Vega is
 *  `ν`, not `V`, which would read as a value. An unknown field is written as it is stored.
 *
 *  `_combo` changes nothing since #404. Every caller on this branch but one passes the field alone:
 *  the argument is kept for callers on open branches — `Payoff.tsx`, left untouched while #403
 *  rewrites it, and #406's `AddSpread.tsx` — and is to be dropped there and here once both land. */
export function fieldWords(field: string, _combo?: boolean): string {
  switch (field) {
    case "mid_price": return "value";
    case "option_delta": return "Δ";
    case "option_gamma": return "Γ";
    case "option_theta": return "Θ";
    case "option_vega": return "ν";
    case "option_implied_volatility": return "IV";
    default: return field;
  }
}

/** What a RULE watches, where the rule is named (the owner, 2026-12-24): a price is `price` — the word
 *  its line says — and a Greek is `fieldWords`' own. A figure drawn on its own is still `value`, with
 *  the sign a sold spread's carries. */
export const ruleField = (field: string): string => (field === "mid_price" ? "price" : fieldWords(field));

/** Fixed places per field (ADR 0023): a price to the cent, a delta to three places so a rule 0.004
 *  away does not read "0.00 away", and gamma to four rather than the six a table once showed. */
const PLACES: Record<string, number> = { option_delta: 3, option_gamma: 4 };

/** Whether a rule is a spread's cost to close at or above a figure: its signed mid at or below a
 *  negative one, since a combo's value is minus what closing it costs (ADR 0013). That is how the
 *  add form posts a held credit's stop (review of #343), and it is said that way rather than as a
 *  negative value. */
function isCostToClose(
  field: string, combo: boolean, compare: string, direction: string, threshold: number | null,
): threshold is number {
  return combo && field === "mid_price" && compare === "signed" && direction === "below"
    && threshold !== null && threshold < 0;
}

/** Whether a rule is said of a PRICE (the owner, 2026-12-24): a spread's size, a held credit's stop — the
 *  same price, what buying the spread back costs — and any contract's, which is never below zero. The
 *  one word is without a sign, so a spread's rule on its SIGNED value keeps `value`: "price ≥ 6.00"
 *  beside a spread at −6.25 would say it had rung. */
const saysPrice = (field: string, combo: boolean, compare: string, cost: boolean) =>
  field === "mid_price" && (!combo || compare === "abs" || cost);

/** What stands before a rule's sign: "price", "|Δ|", "Δ", or "value" for a spread's signed one. */
const subjectOf = (field: string, combo: boolean, compare: string, cost: boolean): string =>
  saysPrice(field, combo, compare, cost) ? "price" : compare === "abs" ? `|${fieldWords(field)}|` : fieldWords(field);

/** "price ≥ 6.01": a rule in words, with no figure — the sentence's first half, and the whole of
 *  what the editor's draft says as it is typed (#292), so the two cannot word it apart. A typed
 *  threshold is printed as typed; a stored number as the short form writes it (#404): two places at
 *  least, every place it carries, and a real minus. */
export function ruleWords(
  field: string, combo: boolean, compare: string, direction: string, threshold: number | string | null,
): string {
  const sign = direction === "below" ? "≤" : "≥";
  const t = typeof threshold === "string" ? threshold : thresholdText(threshold);
  return `${subjectOf(field, combo, compare, false)} ${sign} ${t}`;
}

/** A stored threshold as the short form writes it: to two places at least and every place it
 *  carries, with the real minus. A damaged rule's comes empty (#574), and is a dash. */
const thresholdText = (t: number | null) => (t === null ? "—" : minus(t.toFixed(typedPlaces(t))));

/** A stored rule in words, as `sentence` begins it: a held credit's signed stop said as the price it is
 *  bought back at (`isCostToClose`), anything else as `ruleWords` says it. What the page says to a
 *  pointer and a reader wherever it DRAWS the rule short, so the two never word a stop apart:
 *  "price ≥ 4.05", never "value ≤ −4.05". */
export function storedRuleWords(
  field: string, combo: boolean, compare: string, direction: string, threshold: number | null,
): string {
  return isCostToClose(field, combo, compare, direction, threshold) ? `price ≥ ${thresholdText(-threshold)}`
    : ruleWords(field, combo, compare, direction, threshold);
}

/** "price ≥ 6.01 — now 2.00, 4.01 away", a held credit's signed stop (`isCostToClose`) the same. The short form's words, places and minus (#404),
 *  said in full: the distance in words rather than an arrow.
 *
 *  Every figure in it is the service's: `watched` is the very figure the bell is
 *  drawn from, and `distance` is the domain's `thresholdDistance` (ADR 0005 — nothing is assembled
 *  here).
 *
 *  Under compare `abs` the rule compares the figure's SIZE. Of a Greek the bars say so, and the figure
 *  is shown as served: "now −0.087" reads true beside `|Δ| ≥ 0.20`. A price is said without bars
 *  (`saysPrice`), so its figure is written without the sign a sold spread's carries. */
export function sentence(entry: Entry): string {
  // a signed stop is said as the cost to close it watches, and its figure as that cost
  // (`shortFigure`): the distance is the same either way round
  const rule = storedRuleWords(entry.field, Boolean(entry.legs), entry.compare, entry.direction, entry.threshold);
  const r = shapeOf(entry);
  const places = shownPlaces(r);
  if (entry.watched === null) {
    // out of the session, the sweep's last reading in it, with its time, beside the dash (#380) — on
    // New York's clock, as the market-closed line names the close, so the page states one clock
    const last = entry.last_reading;
    if (!last) return `${rule} — no figure`;
    const when = newYorkWhen(last.at);
    return `${rule} — no figure out of session; last ${shortFigure(r, last.value)}${when ? ` at ${when}` : ""}`;
  }
  const now = `now ${shortFigure(r, entry.watched)}`;
  const d = entry.distance;
  if (d === null) return `${rule} — ${now}`;
  const where = d > 0 ? `${sizeText(d, places)} away`
    : d === 0 ? "at the threshold" : `past it by ${sizeText(-d, places)}`;
  return `${rule} — ${now}, ${where}`;
}

/** A rule as its short form needs it (#388) — the domain's `RuleShape` (`typescript/src/domain/
 *  alarm.ts`), which the page cannot import: the frontend reaches only the backend. The words below
 *  are the domain's, held to its golden cases (`testdata/golden/alarm.json`) case for case by
 *  `NextRuleShort.test.ts` — but for one, the owner's of 2026-12-24: the page says `price` where
 *  Telegram says `|value|`, or `close` of a held credit's stop. */
export interface RuleShape {
  field: string;
  combo: boolean;
  compare: string;
  direction: string;
  /** null on a rule whose stored threshold no reply can hold (#574): drawn as a dash */
  threshold: number | null;
}

/** A served rule's shape: a combo is one that carries legs, as the rest of the page reads it. */
export function shapeOf(r: { field: string; legs?: unknown[] | null; compare: string; direction: string; threshold: number | null }): RuleShape {
  return {
    field: r.field, combo: Boolean(r.legs), compare: r.compare, direction: r.direction, threshold: r.threshold,
  };
}

const shapeIsCost = (r: RuleShape) => isCostToClose(r.field, r.combo, r.compare, r.direction, r.threshold);
/** whether the rule as SAID is at-or-above, which the arrows follow: a cost to close is said `≥` */
const saysAbove = (r: RuleShape) => shapeIsCost(r) || r.direction !== "below";
/** the real minus, U+2212, as every figure is written (`shared/numbers.ts`) */
const minus = trueMinus;

/** "|Δ| ≥ 0.20", "price ≥ 9.44": a rule in symbols (#388). A threshold given as a number is written
 *  to two places at least and to every place it carries; one given as TEXT — a draft being typed —
 *  is written as typed, so the editor's draft is this with the owner's own keystrokes. */
export function shortRule(r: Omit<RuleShape, "threshold"> & { threshold: number | string | null }): string {
  const typed = typeof r.threshold === "string";
  const cost = !typed && shapeIsCost(r as RuleShape);
  const subject = subjectOf(r.field, r.combo, r.compare, cost);
  const sign = cost || r.direction !== "below" ? "≥" : "≤";
  if (typeof r.threshold === "string") return `${subject} ${sign} ${r.threshold}`;
  const t = cost && r.threshold !== null ? -r.threshold : r.threshold;
  return `${subject} ${sign} ${thresholdText(t)}`;
}

/** The places a threshold was typed with: two at least, and as many more as it carries. */
function typedPlaces(threshold: number): number {
  let places = 2;
  while (places < 10 && Number(threshold.toFixed(places)) !== threshold) places++;
  return places;
}

/** A figure's and its distance's places: the field's, or the threshold's where it was typed finer. */
const shownPlaces = (r: RuleShape) => Math.max(PLACES[r.field] ?? 2, r.threshold === null ? 2 : typedPlaces(r.threshold));

/** A distance never written as zero when it is not: "<0.001" where it rounds away at these places. */
const sizeText = (size: number, places: number) =>
  Number(size.toFixed(places)) === 0 ? `<${(10 ** -places).toFixed(places)}` : size.toFixed(places);

/** The figure as served, to its field's places, with a real minus; for a cost to close, that cost, and
 *  for a price compared by its size, the size (`saysPrice`). */
export function shortFigure(r: RuleShape, value: number): string {
  if (shapeIsCost(r)) return minus((-value).toFixed(shownPlaces(r)));
  const size = r.compare === "abs" && saysPrice(r.field, r.combo, r.compare, false);
  return minus((size ? Math.abs(value) : value).toFixed(shownPlaces(r)));
}

/** "↑0.113", "▲ at", "▲ past 0.050" (`↓`/`▼` for a rule said `≤`): the service's distance
 *  (`thresholdDistance`, ADR 0005), said with an arrow the way the figure — its size, under abs —
 *  must move to reach the threshold. */
export function shortDistance(r: RuleShape, distance: number): string {
  const up = saysAbove(r);
  const places = shownPlaces(r);
  if (distance > 0) return `${up ? "↑" : "↓"}${sizeText(distance, places)}`;
  if (distance === 0) return `${up ? "▲" : "▼"} at`;
  return `${up ? "▲" : "▼"} past ${sizeText(-distance, places)}`;
}

/** The rule's line in the short form (#388), what the page DRAWS — `sentence` stays its title and
 *  its accessible name:
 *
 *    price ≥ 4.51   2.10  ↑2.41
 *    |Δ| ≥ 0.20   −0.087  ▲ past 0.050
 *    price ≥ 5.51   —  last 3.05 Fri 16:14
 *
 *  Three spaces after the rule and two before the distance, drawn as they are (`white-space:
 *  pre-wrap` on the line). Every figure is the service's, as in `sentence`. */
export function shortSentence(entry: Entry): string {
  const r = shapeOf(entry);
  const rule = shortRule(r);
  if (entry.watched === null) {
    const last = entry.last_reading;
    if (!last) return `${rule}   —`;
    const when = newYorkWeekdayWhen(last.at);
    return `${rule}   —  last ${shortFigure(r, last.value)}${when ? ` ${when}` : ""}`;
  }
  const now = shortFigure(r, entry.watched);
  return entry.distance === null ? `${rule}   ${now}` : `${rule}   ${now}  ${shortDistance(r, entry.distance)}`;
}

/** A figure a card draws of its own beside its rule's line (2026-12-23): the rule `field` whose
 *  figure it is, and the text the card draws there — `points(holding.cost_to_close)`, a watched
 *  spread's value or Δ, in the same characters `shortFigure` writes (`fixed`, the true minus). */
export interface CardFigure { field: string; text: string }

/** A card's rule line (#388), where the card already DRAWS one of the rule's own figures (the owner,
 *  2026-12-23): when the rule watches a field the card draws a figure of, and its current figure is
 *  that very text, the line leaves the figure out —
 *
 *    price ≥ 4.51   ↑2.41
 *    price ≥ 4.11   ↑3.36
 *
 *  with three spaces between the rule and what follows, as `shortSentence` writes them; a card's value
 *  keeps the sign the price leaves off, and is the same figure. Any other
 *  rule, another field's figure, one that differs from the card's, and one with no figure at all
 *  (out of session, or never read) are `shortSentence` unchanged. The full sentence (`sentence`)
 *  stays the line's title and a reader's words, so nothing the line drops is lost. */
export function cardShortSentence(entry: Entry, drawn: readonly CardFigure[]): string {
  if (entry.watched === null) return shortSentence(entry);
  const card = drawn.find((f) => f.field === entry.field);
  const r = shapeOf(entry);
  const served = minus(entry.watched.toFixed(shownPlaces(r)));
  if (!card || ![shortFigure(r, entry.watched), served].includes(card.text)) return shortSentence(entry);
  const rule = shortRule(r);
  return entry.distance === null ? rule : `${rule}   ${shortDistance(r, entry.distance)}`;
}
