/** The add form's draft (#293, ADR 0023): spreads on one expiry, each held or watched, each with
 *  the two Monitors it usually starts with — and the one request that saves all of it.
 *
 *  Pure, so what a save posts is decided here and tested here; `AddSpread.tsx` only draws it.
 *
 *  - The expiry is typed ONCE for the whole draft: a condor entered as two spreads shares it, and
 *    typing it again per spread and per rule was most of what the old form's 34 clicks were.
 *  - Held: the spread's cost to close at 2x its Entry (the stop) and the short leg's delta at 0.30.
 *    The stop is posted SIGNED — the value at or below minus 2x the Entry, the value being minus
 *    the cost to close — because compared by size it also rang at max profit, where the value of a
 *    condor past its far wing is positive and large (review of #343).
 *    Watched: the same two, at the thresholds typed — an entry signal, not a risk (ADR 0023).
 *    Either can be switched off, and a switched-off one is simply not sent. A structure with no
 *    short leg starts with no delta Monitor: there is no sold leg to watch (#334).
 *  - A spread has two legs to six, each its own side, type and strike (#334): the old dashboard's
 *    combo builder took six, and `POST /spreads` takes six.
 *  - Each leg has a quantity, 1 to 10 (#351): a butterfly is three legs, its middle sold twice over,
 *    and a 1×2 ratio two. One leg per contract, never the contract repeated — the route refuses that.
 *    A short leg's |Δ| Monitor is still one, on the contract: a delta of 0.30 is the contract's
 *    whatever the quantity, the figure the owner reads off a chain.
 *  - Opened starts as the New York trading day, never the local one: through the Singapore morning
 *    the two differ, and a holding whose Opened is not its first sample's day loses its vol figure
 *    without a word (ADR 0011).
 */
import { readNumber } from "./shared/numbers";
import { strikeFault } from "./strikes";
import type { DraftPayoff, Monitor, Payoff } from "./shared/api";
import { storedRuleWords } from "./needs";

export type Side = "short" | "long";
export type OptionType = "CALL" | "PUT";

interface LegDraft {
  /** the leg's own, kept while legs around it come and go: what the form keys its row by, so a
   *  box the owner is typing in stays theirs when a leg above it is removed */
  key: string;
  side: Side;
  option_type: OptionType;
  /** as typed */
  strike: string;
  /** the strike "Record as held" brought in: as it came, it need be no multiple of 25 (`strikes.ts`) */
  given?: string;
  /** how many of the contract one of the spread holds, as typed; "1" until changed (#351) */
  qty: string;
}

export interface SpreadDraft {
  key: string;
  legs: LegDraft[];
  /** the shape its legs are, or were last: what they are remembered under once another is chosen */
  shape: Preset;
  /** the legs typed under the other shapes, so switching and back loses none (`setShape`); never sent */
  others: Partial<Record<Preset, LegDraft[]>>;
  /** as typed; blank takes `derivedName` */
  name: string;
  /** a holding's, per contract, signed as a Position's: a credit received is positive */
  entry: string;
  contracts: string;
  /** null follows the default: on, except for a HELD DEBIT spread, whose stop is a fall in value
   *  that a "2x the Entry, above" rule would get backwards (`valueEnabled`) */
  valueOn: boolean | null;
  /** HELD, as typed; null follows the default, 2x a credit's Entry or nothing for a debit */
  valueAt: string | null;
  /** WATCHED, as typed — an entry signal, kept apart from the held figure (owner, #408): switching to
   *  "I hold it" shows the holding's default instead, and switching back shows this again */
  watchAt: string | null;
  /** null follows the default: on when the spread has a short leg to watch, off when it has none */
  deltaOn: boolean | null;
  /** null follows the default: 0.30 when held and at or above (`heldDelta`), nothing otherwise */
  deltaAt: string | null;
  /** null follows the default (`valueDirectionShown`): at or below for a held DEBIT spread, whose
   *  stop is a fall in value, and at or above otherwise, as #293 set it (#405). A held credit's stop
   *  takes no choice (`valueChoosable`), and this is not read for it */
  valueDirection: "above" | "below" | null;
  /** WATCHED, as pressed; null is at or above. Kept apart from the held one, as `watchAt` is */
  watchDirection: "above" | "below" | null;
  /** each short leg's |Δ|: at or above unless ≤ is chosen (#405) */
  deltaDirection: "above" | "below";
  /** prefilled from a WATCHED spread by "Record as held" (#408): held as a debit, its value rule
   *  then starts ON, at or below, its threshold empty for the owner to type the stop — so the watch
   *  rule on that name is REPLACED by it rather than adopted by the new holding with its entry
   *  signal's threshold (owner's decision, 2026-11-15). A fresh debit keeps #405's "off, ≤ when
   *  switched on". */
  fromWatch?: boolean;
}

export interface AddDraft {
  held: boolean;
  /** YYYY-MM-DD, typed once */
  expiry: string;
  /** a held spread's Opened, the New York trading day unless changed */
  opened: string;
  spreads: SpreadDraft[];
}

/** A leg as `POST /spreads` and the payoff take it: its quantity only where it is not 1 (#351). */
interface LegBody {
  side: Side;
  option_type: OptionType;
  strike: number;
  qty?: number;
}

/** One spread as `POST /spreads` takes it. */
interface SpreadBody {
  name: string;
  legs: LegBody[];
  held: boolean;
  entry?: number | null;
  contracts?: number;
  opened_at?: string | null;
  /** a leg named watches that contract — on `field`, `option_delta` when not given (the one-contract
   *  form names all three, #331); none named watches the spread's value */
  monitors: {
    option_type?: OptionType; strike?: number; field?: string; threshold: number;
    direction?: "above" | "below"; compare?: "abs" | "signed";
  }[];
}

export interface SpreadsBody {
  strike_date: string;
  spreads: SpreadBody[];
}

export type Preset = "put" | "call" | "condor";

/** A spread's legs, fewest and most: a single contract is the contract's form's (#331), and six
 *  is what `POST /spreads` takes (#334). */
export const MIN_LEGS = 2;
export const MAX_LEGS = 6;

/** The most of one contract a leg may hold: `MAX_LEG_QTY`, the route's (#351). */
const MAX_QTY = 10;

/** A held spread's short-leg delta Monitor, unless another is typed (ADR 0023). */
const HELD_DELTA = "0.30";

/** What a sold leg's |Δ| starts at, held: its risk, which is a delta RISEN to 0.30. At or below, that figure
 *  would ring at once, so there is none and it is typed (the owner, 2026-12-24). The contract form's too. */
export const heldDelta = (direction: "above" | "below") => (direction === "above" ? HELD_DELTA : "");

let keys = 0;
const nextKey = () => `s${++keys}`;

const leg = (side: Side, option_type: OptionType): LegDraft => ({ key: `l${++keys}`, side, option_type, strike: "", qty: "1" });

const LEGS: Record<Preset, () => LegDraft[]> = {
  put: () => [leg("short", "PUT"), leg("long", "PUT")],
  call: () => [leg("short", "CALL"), leg("long", "CALL")],
  // a condor as ONE holding, the owner's other way of entering one (ADR 0022's consequences)
  condor: () => [leg("short", "PUT"), leg("long", "PUT"), leg("short", "CALL"), leg("long", "CALL")],
};

function spread(preset: Preset): SpreadDraft {
  return {
    key: nextKey(), legs: LEGS[preset](), shape: preset, others: {}, name: "", entry: "", contracts: "1",
    valueOn: null, valueAt: null, watchAt: null, deltaOn: null, deltaAt: null, valueDirection: null, watchDirection: null,
    deltaDirection: "above",
  };
}

/** The shape these legs ARE, by their sides, their types and one quantity between them, whatever their
 *  order and strikes — or null: a ratio, a butterfly, two legs bought. It is what the row of shapes
 *  presses (the owner, 2026-12-24). A quantity not yet readable is taken as 1, as the preview takes it. */
export function shapeOf(legs: readonly Pick<LegDraft, "side" | "option_type" | "qty">[]): Preset | null {
  if (new Set(legs.map((l) => quantity(l.qty) ?? 1)).size !== 1) return null;
  const said = (ls: readonly Pick<LegDraft, "side" | "option_type">[]) => ls.map((l) => `${l.side} ${l.option_type}`).sort().join();
  return (Object.keys(LEGS) as Preset[]).find((p) => said(LEGS[p]()) === said(legs)) ?? null;
}

/** The spread with these legs, and the shape they are — or the one they were, where they are none now. */
const withLegs = (s: SpreadDraft, legs: LegDraft[]): SpreadDraft => ({ ...s, legs, shape: shapeOf(legs) ?? s.shape });

/** Another shape chosen for one spread: its legs as they were left, or empty ones, those it had being
 *  remembered. Its name, its Entry and its rules stay. Pressed on legs that are no longer the shape
 *  they started as, that shape's own button makes them it again. */
export function setShape(d: AddDraft, key: string, shape: Preset): AddDraft {
  const s = d.spreads.find((x) => x.key === key);
  if (!s || shapeOf(s.legs) === shape) return d;
  if (s.shape === shape) return setSpread(d, key, { legs: straightened(shape, s.legs) });
  return setSpread(d, key, { shape, legs: s.others[shape] ?? LEGS[shape](), others: { ...s.others, [s.shape]: s.legs } });
}

/** These legs made the plain shape, keeping the strikes that fit it: each in its place where none was
 *  added or taken out, so a side or a type flipped by mistake is flipped back; else by side and type. */
function straightened(shape: Preset, from: LegDraft[]): LegDraft[] {
  const plain = LEGS[shape](), left = [...from];
  return plain.map((l, i) => {
    const at = from.length === plain.length ? i : left.findIndex((x) => x.side === l.side && x.option_type === l.option_type);
    const was = from.length === plain.length ? from[at] : at < 0 ? undefined : left.splice(at, 1)[0];
    return was ? { ...l, key: was.key, strike: was.strike, given: was.given } : l;
  });
}

/** A put spread, watched until "I hold it" is pressed (the owner, 2026-12-24; held until then), as a
 *  new contract is — and opened, once held, `today`: a New York trading day, which the caller supplies. */
export function newDraft(today: string): AddDraft {
  return { held: false, expiry: "", opened: today, spreads: [spread("put")] };
}

/** A watched spread's rule as `/monitors` serves it: its name, its expiry and its legs, each SIGNED —
 *  minus is short (ADR 0013) — with its quantity where it is not 1 (#351). */
interface WatchedCombo {
  code: string;
  strike_date: string;
  legs: readonly { sign: number; option_type: string; strike: number; qty?: number }[];
}

/** "Record as held" from a watched spread (#408): the add form as "I hold it", with that spread's
 *  expiry, its legs — each sign a side, each quantity kept — and its name, which is the watch rule's
 *  CODE: the held spread's value rule is made under it, BESIDE the watch rule, which the route keeps
 *  as a watch rule — or attaches, where the stop typed is it exactly (#501). Opened is today's New
 *  York trading day; the owner types the Entry and the count,
 *  and the rules are a holding's defaults — a credit's stop at 2× the Entry and its short legs'
 *  |Δ| ≥ 0.30, a debit's value rule on at ≤ with no figure (`fromWatch`). */
export function heldFromWatch(w: WatchedCombo, today: string): AddDraft {
  const legs: LegDraft[] = w.legs.map((l) => ({
    key: `l${++keys}`, side: l.sign < 0 ? "short" : "long", option_type: l.option_type === "CALL" ? "CALL" : "PUT",
    strike: String(l.strike), given: String(l.strike), qty: String(l.qty ?? 1),
  }));
  // legs that are no shape of the row's are remembered under the nearest to them
  const types = new Set(legs.map((l) => l.option_type));
  const near: Preset = types.size > 1 ? "condor" : types.has("CALL") ? "call" : "put";
  return { held: true, expiry: w.strike_date, opened: today, spreads: [{ ...withLegs(spread(near), legs), name: w.code, fromWatch: true }] };
}

export function addSpread(d: AddDraft, preset: Preset): AddDraft {
  return { ...d, spreads: [...d.spreads, spread(preset)] };
}

export function removeSpread(d: AddDraft, key: string): AddDraft {
  return { ...d, spreads: d.spreads.filter((s) => s.key !== key) };
}

export function setSpread(d: AddDraft, key: string, change: Partial<SpreadDraft>): AddDraft {
  return { ...d, spreads: d.spreads.map((s) => (s.key === key ? { ...s, ...change } : s)) };
}

export function setLeg(d: AddDraft, key: string, index: number, change: Partial<LegDraft>): AddDraft {
  return {
    ...d,
    spreads: d.spreads.map((s) => (s.key !== key ? s
      : withLegs(s, s.legs.map((l, i) => (i === index ? { ...l, ...change } : l))))),
  };
}

/** One more leg, long and of the last leg's type until changed — a wing bought further out is the
 *  commonest leg added — or the draft as it was at six. */
export function addLeg(d: AddDraft, key: string): AddDraft {
  const s = d.spreads.find((x) => x.key === key);
  if (!s || s.legs.length >= MAX_LEGS) return d;
  return setSpread(d, key, withLegs(s, [...s.legs, leg("long", s.legs.at(-1)?.option_type ?? "PUT")]));
}

/** The leg at `index` taken out, the others kept in their order — or the draft as it was at two. */
export function removeLeg(d: AddDraft, key: string, index: number): AddDraft {
  const s = d.spreads.find((x) => x.key === key);
  if (!s || s.legs.length <= MIN_LEGS) return d;
  return setSpread(d, key, withLegs(s, s.legs.filter((_, i) => i !== index)));
}

/** Short becomes long and long short: the mistake the preview exists to show (ADR 0023). */
export function flipSide(d: AddDraft, key: string, index: number): AddDraft {
  const s = d.spreads.find((x) => x.key === key);
  const l = s?.legs[index];
  return l ? setLeg(d, key, index, { side: l.side === "short" ? "long" : "short" }) : d;
}

/** `20261218_+P7100_-P7150`: the expiry as YYYYMMDD (the page's one date format, #424 — it was the
 *  month and day, `1218_`, until 2026-11-17), then EVERY leg in strike order — a put before
 *  a call on one strike — each with its side as a sign and its quantity where it is not 1:
 *  `20261218_+C7300_-2C7350_+C7400` for a call butterfly. One contract is named as it always was
 *  but for the date, `20261218_P7150`, its side being the holding's; and a two-leg spread of one
 *  each in #293's shape, `20261218_P7150_P7100` — type and strike in the order typed, no sign — so
 *  a watch rule saved under its derived name is the one a held spread finds there (#501). A rule saved under
 *  the OLD date (`1218_P7150_P7100`) no longer matches; the live book held none when the date
 *  changed (checked 2026-11-17: its three combos all carry names the owner typed). The old format never carries a
 *  sign and the new one carries one on every leg, so the two cannot collide.
 *
 *  UNIQUE per structure, whatever order its legs were typed in (#351). The name is the value rule's
 *  CODE, and a combo name means one structure (#501): the service refuses a name already used by a
 *  combo of other legs — the compact `1218_C7300-7400` this was, which dropped a butterfly's middle
 *  strike and every side, would have been refused for the second structure it named. Uniqueness beats shortness: six legs with quantities run to some 50 characters, and the
 *  bot's tables shorten a name they cannot fit (`fitCell`) rather than this shortening it here.
 *  Strikes and quantities are written as the numbers they parse to, so "07150" is 7150. */
export function derivedName(
  expiry: string,
  legs: (Pick<LegDraft, "option_type" | "strike"> & { side?: Side; qty?: string })[],
): string {
  const day = expiry.length >= 10 ? `${expiry.slice(0, 4)}${expiry.slice(5, 7)}${expiry.slice(8, 10)}` : "spread";
  const number = (text: string) => {
    const n = typed(text);
    return n === null ? text.trim() : String(n);
  };
  const qty = (l: { qty?: string }) => {
    const n = l.qty === undefined ? 1 : quantity(l.qty);
    return n === 1 ? "" : String(n ?? l.qty!.trim());
  };
  // a two-leg spread of one each is named EXACTLY as #293 named it — each leg's type and strike as
  // typed, in the order typed — so a watch rule saved under that name since is still the one a held
  // spread finds there (#322, #501). It carries no sign, and every name below carries one per leg, so the
  // two formats can never name one rule twice
  if (legs.length === 2 && legs.every((l) => qty(l) === "")) {
    return [day, ...legs.map((l) => `${l.option_type[0]}${l.strike.trim()}`)].join("_");
  }
  const word = (l: (typeof legs)[number]) =>
    `${legs.length === 1 || l.side === undefined ? "" : l.side === "short" ? "-" : "+"}${qty(l)}${l.option_type[0]}${number(l.strike)}`;
  // typed strikes in order, a put before a call on one; a strike not yet typed after them, as typed
  const at = (l: (typeof legs)[number]) => typed(l.strike) ?? Infinity;
  const sorted = legs.map((l, i) => ({ l, i })).sort((a, b) =>
    at(a.l) - at(b.l) || (a.l.option_type === b.l.option_type ? 0 : a.l.option_type === "PUT" ? -1 : 1) || a.i - b.i);
  return [day, ...sorted.map(({ l }) => word(l))].join("_");
}

/** A number as typed, or null for blank or not a number. */
const typed = readNumber;

const cents = (n: number) => Math.round(n * 100) / 100;

/** A leg's quantity as typed, or null where it is not a whole number from 1 to `MAX_QTY`. */
function quantity(text: string): number | null {
  const n = typed(text);
  return n !== null && Number.isInteger(n) && n >= 1 && n <= MAX_QTY ? n : null;
}

/** A leg as posted: its quantity only where it is not 1, as the service stores it (#351). An
 *  unreadable quantity is posted as 1 here, for the preview's sake; `spreadsBody` refuses it. */
function legBody(l: LegDraft, strike: number): LegBody {
  const qty = quantity(l.qty) ?? 1;
  return { side: l.side, option_type: l.option_type, strike, ...(qty === 1 ? {} : { qty }) };
}

/** A held spread whose Entry was a DEBIT: paid, typed negative as a Position's Entry is. */
const isDebit = (held: boolean, s: SpreadDraft) => held && (typed(s.entry) ?? 0) < 0;

/** Whether the value Monitor is a held credit spread's stop — its cost to close at or above the
 *  figure, posted signed — rather than a watched spread's value, or a debit's set by hand. */
export const isCreditStop = (held: boolean, s: SpreadDraft) => held && !isDebit(held, s);

/** Whether the value Monitor's direction is the owner's to choose (#405): everywhere but a held
 *  credit's stop, which is the cost to close at or above its figure — posted signed and below, and
 *  read back as a stop by `isCostToClose` — and stays that whatever is pressed. */
export const valueChoosable = (held: boolean, s: SpreadDraft) => !isCreditStop(held, s);

/** The value Monitor's direction: as pressed, or by default at or below for a held DEBIT spread —
 *  its stop is a fall in its value, so ≤ is the rule it wants (owner's decision on #405) — and at or
 *  above for anything else. ≥ stays pressable for a debit. */
export function valueDirectionShown(held: boolean, s: SpreadDraft): "above" | "below" {
  if (!held) return s.watchDirection ?? "above";
  return s.valueDirection ?? (isDebit(held, s) ? "below" : "above");
}

/** What pressing ≥ or ≤ on the value rule changes: the held direction, or the watched one (#408). */
export const valueDirectionChange = (held: boolean, d: "above" | "below"): Partial<SpreadDraft> =>
  (held ? { valueDirection: d } : { watchDirection: d });

/** What typing in the value rule's box changes: the held figure, or the watched one (#408). */
export const valueChange = (held: boolean, v: string): Partial<SpreadDraft> => (held ? { valueAt: v } : { watchAt: v });

/** `direction` as posted: only where it is below, at or above being the route's default — so a rule
 *  at or above posts exactly what it did before #405. */
const directed = (d: "above" | "below") => (d === "below" ? { direction: "below" as const } : {});

/** The value Monitor's default: 2x a credit's Entry when held — the stop — and none when watched,
 *  where the threshold is the owner's entry signal. None for a debit either: its value FALLS as it
 *  loses, and "value ≥ 2x" would ring on a gain. */
export function valueDefault(held: boolean, s: SpreadDraft): string {
  return held ? twiceEntry(s.entry) : "";
}

/** 2x an Entry received, as the stop's box says it, or nothing for one paid or not typed: a short
 *  contract's stop too (`contract.ts`). */
export function twiceEntry(typedEntry: string): string {
  const entry = typed(typedEntry);
  return entry !== null && entry > 0 ? cents(entry * 2).toFixed(2) : "";
}

/** Whether the value Monitor is on: as switched, or by default on — except for a held debit
 *  spread, where it starts OFF rather than as a rule that rings on a gain (review of #322). The
 *  stop of a debit is a fall in value: switched on, it starts at or below (`valueDirectionShown`,
 *  #405), with no figure — this form does not invent one.
 *
 *  A rule the owner had ON stays on (#408): a figure typed while watching, then "I hold it" with a
 *  debit's Entry, was silently dropped from the save. Held, the watched figure gives way to the
 *  holding's default — an empty ≤ for a debit, for the stop to be typed (owner, 2026-11-15) — and so
 *  does a spread prefilled from a watch rule (`fromWatch`). A box is disabled while its rule is off,
 *  so a figure is only ever typed into a rule that was on; and a box emptied to be typed again stays
 *  on, rather than switching off under the owner's finger. Switched off by hand, it is off. */
export function valueEnabled(held: boolean, s: SpreadDraft): boolean {
  return s.valueOn ?? (!isDebit(held, s) || s.valueAt !== null || s.watchAt !== null || s.fromWatch === true);
}

/** What the value Monitor means, behind its icon: only where it is the stop. A debit's turned to at or
 *  above is a signal, which its line already says: null, for no note but its place kept, so that pressing
 *  ≥ or ≤ moves nothing (`contract.ts`'s `priceHint`). */
export function valueHint(held: boolean, s: SpreadDraft): string | null | undefined {
  // none for a watched spread: "Watch it" says its rules are entry signals (2026-11-16)
  if (!held) return undefined;
  if (!isDebit(held, s)) return "2× the Entry: the stop";
  return valueDirectionShown(held, s) === "below" ? "a debit spread's stop is a fall in its value: at or below" : null;
}

/** What closing the legs would cost at expiry with SPX at `x`: the short legs' worth less the
 *  long ones', per contract. Used only to SIGN a watched spread's preview, which must be decided
 *  before the payoff can be asked for; the warning below reads the served payoff instead. */
function costAt(legs: LegBody[], x: number): number {
  return legs.reduce((sum, l) => {
    const worth = (l.option_type === "CALL" ? Math.max(0, x - l.strike) : Math.max(0, l.strike - x)) * (l.qty ?? 1);
    return sum + (l.side === "short" ? worth : -worth);
  }, 0);
}

/** The most the legs can cost to close at expiry, and the least; null where it has no ceiling. The
 *  cost bends only at the strikes, so those, zero and one point past the top are all of it. */
function costRange(legs: LegBody[]): { most: number | null; least: number } {
  const ks = legs.map((l) => l.strike);
  const top = Math.max(...ks);
  const xs = [0, ...ks, top + 1];
  const costs = xs.map((x) => costAt(legs, x));
  const rising = costAt(legs, top + 1) > costAt(legs, top);
  return { most: rising ? null : Math.max(...costs), least: Math.min(...costs) };
}

const legsOf = (s: SpreadDraft) => {
  const ks = strikes(s);
  return ks.some((k) => k === null || k <= 0)
    ? null : s.legs.map((l, j) => legBody(l, ks[j]!));
};

/** A held credit spread's stop that can never fire: 2x a rich credit is past what the spread can
 *  ever cost to close. Said, and left on — the owner may mean it.
 *
 *  What it can cost to close is read from the payoff the preview was SERVED (`drawn`, from
 *  `POST /positions/payoff`, `payoffAtExpiry`): its Entry less its max loss, for any number of legs,
 *  rather than worked out again here. Nothing is said until that payoff is this draft's own — a
 *  curve still drawn for the legs before a change warns of nothing — and nothing where it has no
 *  floor (#334). */
export function stopWarning(
  d: AddDraft, s: SpreadDraft, drawn: { key: string; payoff: Payoff } | null,
): string | null {
  if (!d.held || !valueEnabled(d.held, s) || isDebit(d.held, s)) return null;
  const preview = previewOf(d, s);
  const at = typed(valueShown(d.held, s));
  if (preview === null || at === null || drawn === null || drawn.key !== JSON.stringify(preview)) return null;
  if (drawn.payoff.max_loss === null) return null;
  const most = cents(preview.entry - drawn.payoff.max_loss);
  if (at < most) return null;
  return `the stop at ${at.toFixed(2)} can never fire: this spread costs at most ${most.toFixed(2)} to close`;
}

/** Whether a structure is put on for a credit, by its legs alone: one that can only cost to close
 *  was sold, one that can only pay was bought. A structure that can do either (a ratio) is taken
 *  as a credit, the book's usual case (review of #322). */
function soldForCredit(legs: LegBody[]): boolean {
  const { most, least } = costRange(legs);
  return !(least < 0 && most !== null && most <= 0);
}

/** Whether the delta Monitor is on: as switched, or by default on when there is a short leg to
 *  watch. A structure with no short leg starts with it off rather than refused (#334). */
export function deltaEnabled(s: SpreadDraft): boolean {
  return s.deltaOn ?? s.legs.some((l) => l.side === "short");
}

function deltaDefault(held: boolean, s: SpreadDraft): string {
  return held ? heldDelta(s.deltaDirection) : "";
}

/** What the value and delta boxes show: what was typed, or the default. The value's figure is kept
 *  per choice (#408): a watched spread's is an entry signal, a held one's its stop, so neither stands
 *  in for the other — switching to "I hold it" shows the holding's default, and back shows what was
 *  typed. The |Δ| figure means the same either way, and is one. */
export const valueShown = (held: boolean, s: SpreadDraft) => (held ? s.valueAt : s.watchAt) ?? valueDefault(held, s);
export const deltaShown = (held: boolean, s: SpreadDraft) => s.deltaAt ?? deltaDefault(held, s);

const strikes = (s: SpreadDraft) => s.legs.map((l) => typed(l.strike));

/** The draft as the request that saves it, or the first thing wrong with it: `at` a strike where that is
 *  said under its own box (`StrikeOffer`). */
export function spreadsBody(d: AddDraft): { body: SpreadsBody } | { error: string; at?: "strike" } {
  if (d.expiry.trim() === "") return { error: "type the expiry" };
  const spreads: SpreadBody[] = [];
  for (const [i, s] of d.spreads.entries()) {
    const which = `spread ${i + 1}`;
    const ks = strikes(s);
    if (ks.some((k) => k === null || k <= 0)) return { error: `${which}: type every strike` };
    for (const [j, l] of s.legs.entries()) {
      const fault = strikeFault(l.strike, l.given);
      if (fault) return { error: `${which}, leg ${j + 1}: ${fault.words}`, at: "strike" };
    }
    const unread = s.legs.findIndex((l) => quantity(l.qty) === null);
    if (unread >= 0) return { error: `${which}, leg ${unread + 1}: the quantity is a whole number from 1 to ${MAX_QTY}` };
    const legs = s.legs.map((l, j) => legBody(l, ks[j]!));

    const monitors: SpreadBody["monitors"] = [];
    if (valueEnabled(d.held, s)) {
      const at = typed(valueShown(d.held, s));
      if (at === null || at <= 0) {
        return { error: d.held && typed(s.entry) === null
          ? `${which}: type the Entry, or the value its rule watches for`
          : `${which}: type the value its rule watches for` };
      }
      // a held credit's stop is its cost to close at `at` or more: the signed value at or below
      // minus `at`, whatever the pair says. A watched spread's is the size typed, and a debit's,
      // set by hand, as typed — each at or above, or at or below, as chosen (#405)
      monitors.push(isCreditStop(d.held, s)
        ? { threshold: -at, direction: "below", compare: "signed" } : { threshold: at, ...directed(valueDirectionShown(d.held, s)) });
    }
    if (deltaEnabled(s)) {
      const shorts = legs.filter((l) => l.side === "short");
      if (shorts.length === 0) return { error: `${which} has no short leg to watch the delta of: switch that rule off` };
      const at = typed(deltaShown(d.held, s));
      if (at === null || at <= 0) return { error: `${which}: type the delta its rule watches for` };
      for (const l of shorts) {
        monitors.push({ option_type: l.option_type, strike: l.strike, threshold: at, ...directed(s.deltaDirection) });
      }
    }
    if (!d.held && monitors.length === 0) {
      return { error: `${which} is watched and has no rule: switch one on` };
    }

    const name = s.name.trim() || derivedName(d.expiry, s.legs);
    if (!d.held) {
      spreads.push({ name, legs, held: false, monitors });
      continue;
    }
    const entry = typed(s.entry);
    if (s.entry.trim() !== "" && entry === null) return { error: `${which}: the Entry is not a number` };
    const contracts = typed(s.contracts);
    if (contracts === null || !Number.isInteger(contracts) || contracts < 1) {
      return { error: `${which}: contracts is a whole number, 1 or more` };
    }
    spreads.push({
      name, legs, held: true, entry, contracts, opened_at: d.opened.trim() === "" ? null : d.opened, monitors,
    });
  }
  return { body: { strike_date: d.expiry, spreads } };
}

/** The payoff at expiry to preview for one spread, or null until its strikes are typed. PER
 *  CONTRACT, whatever the count: the curve's shape is the same, and a figure multiplied by the
 *  count would say the count, which privacy hides. A held spread is drawn at its Entry, a watched
 *  one at the value it watches for — what it would be sold at when the signal fires. */
export function previewOf(d: AddDraft, s: SpreadDraft): DraftPayoff | null {
  const ks = strikes(s);
  if (ks.some((k) => k === null || k <= 0)) return null;
  const legs = s.legs.map((l, j) => legBody(l, ks[j]!));
  // a held spread's Entry is typed signed; a watched one's threshold is a size (compared `abs`),
  // signed here by what the legs are: a debit spread is bought, at the value it watches for
  const typedAt = typed(d.held ? s.entry : valueShown(false, s)) ?? 0;
  const credit = d.held || soldForCredit(legs) ? typedAt : -typedAt;
  return { legs, entry: cents(credit) || 0, contracts: 1 };
}

/** What a save will make, said on its button: holdings and rules (part G), never contracts. */
export function saveWords(d: AddDraft): string {
  const out = spreadsBody(d);
  const monitors = "error" in out
    ? d.spreads.reduce((n, s) => n + (valueEnabled(d.held, s) ? 1 : 0)
      + (deltaEnabled(s) ? s.legs.filter((l) => l.side === "short").length : 0), 0)
    : out.body.spreads.reduce((n, s) => n + s.monitors.length, 0);
  const m = `${monitors} rule${monitors === 1 ? "" : "s"}`;
  if (!d.held) return `Watch ${d.spreads.length === 1 ? "it" : `${d.spreads.length} spreads`} + ${m}`;
  const h = d.spreads.length === 1 ? "holding" : `${d.spreads.length} holdings`;
  return `Record ${h} + ${m}`;
}

/** A Contract's code, as the service builds it (`buildSpxCode`): what a delta Monitor is keyed by. */
export function contractCode(expiry: string, type: OptionType, strike: number): string {
  return `US.SPXW${expiry.slice(2, 4)}${expiry.slice(5, 7)}${expiry.slice(8, 10)}${type[0]}${Math.trunc(strike)}000`;
}

/** A rule as the service tells two apart (#501): what `uq_monitor_rule` compares. Only an exact copy
 *  clashes; anything else on a (code, field) is a rule beside it. */
export interface RuleKey {
  code: string;
  field: string;
  direction: string;
  compare: string;
  threshold: number;
}

/** A planned rule, whole where the form can say all of it, or only its (code, field) while a figure
 *  is not yet typed. */
export type PlannedRule = RuleKey | { code: string; field: string };

/** The rules each spread of a draft will make, as `POST /spreads` makes them: read from the body the
 *  save would send, so the two cannot differ, and only their (code, field) while it cannot be sent. */
function plannedRules(d: AddDraft): PlannedRule[][] {
  const sent = spreadsBody(d);
  if (!("body" in sent)) return d.spreads.map((s) => planned(d, s));
  return sent.body.spreads.map((sp) => sp.monitors.map((m) => ({
    code: m.option_type !== undefined && m.strike !== undefined
      ? contractCode(sent.body.strike_date, m.option_type, m.strike) : sp.name,
    field: m.field ?? (m.option_type !== undefined ? "option_delta" : "mid_price"),
    direction: m.direction ?? "above", compare: m.compare ?? "abs", threshold: m.threshold,
  })));
}

/** The (code, field) of each Monitor a spread will make, as `POST /spreads` keys them. */
function planned(d: AddDraft, s: SpreadDraft): { code: string; field: string }[] {
  const legs = legsOf(s);
  if (legs === null || d.expiry.length < 10) return [];
  const out: { code: string; field: string }[] = [];
  if (valueEnabled(d.held, s)) out.push({ code: s.name.trim() || derivedName(d.expiry, s.legs), field: "mid_price" });
  if (deltaEnabled(s)) {
    for (const l of legs.filter((x) => x.side === "short")) {
      out.push({ code: contractCode(d.expiry, l.option_type, l.strike), field: "option_delta" });
    }
  }
  return out;
}

/** A rule in words, the way the form names one already there: its name, then the rule as every
 *  sentence words it (`needs.ts`'s `storedRuleWords`, one vocabulary since #404). */
export function ruleWords(m: Monitor): string {
  const rule = storedRuleWords(m.field, Boolean(m.legs), m.compare, m.direction, m.threshold);
  return m.legs ? `${m.code} ${rule}` : `${m.strike ?? "—"} ${m.option_type.toLowerCase()} ${rule}`;
}

/** What a HELD save does to the WATCH rules already on what it makes (#501, ADR 0032): it deletes
 *  none. One set exactly as a rule the holding makes is `attached` — linked to the new holding as it
 *  is, its bell kept, and no copy made; every other on a (code, field) it makes is `kept` beside the
 *  holding's own, a watch rule still, unadopted and surviving the close. */
export interface Beside {
  kept: Monitor[];
  attached: Monitor[];
}

/** `Beside`, for these planned rules against the `/monitors` the page has. A rule only partly
 *  planned (a figure not typed) attaches nothing, since what it copies cannot be said yet. */
export function besideOf(rules: readonly PlannedRule[], monitors: readonly Monitor[]): Beside {
  const watch = monitors.filter((m) => m.positions.length === 0);
  const on = (r: PlannedRule, m: Monitor) => r.code === m.code && r.field === m.field;
  const exact = (r: PlannedRule, m: Monitor) => "threshold" in r && on(r, m)
    && r.direction === m.direction && r.compare === m.compare && r.threshold === m.threshold;
  // in the order the rules are planned — the value's first, as the form draws them
  const attached = [...new Set(rules.flatMap((r) => watch.filter((m) => exact(r, m))))];
  const kept = [...new Set(rules.flatMap((r) => watch.filter((m) => on(r, m) && !attached.includes(m))))];
  return { kept, attached };
}

/** Per spread, `besideOf` for a HELD draft; nothing for a watched one, which links nothing it finds. */
function besideRules(d: AddDraft, monitors: Monitor[]): Beside[] {
  const rules = plannedRules(d);
  return d.spreads.map((_, i) => (d.held ? besideOf(rules[i] ?? [], monitors) : { kept: [], attached: [] }));
}

/** An attached rule in words: "… is already set: attached to this holding", and "and switched back
 *  on" where it was muted by hand — the service switches such a rule on with the holding, and leaves
 *  one IT switched off as it is (#501, the owner's decision). */
export function attachedWords(m: Monitor): string {
  const on = !m.enabled && m.disabled_reason === "manual" ? " and switched back on" : "";
  return `${ruleWords(m)} is already set: attached to this holding${on}`;
}

/** Per spread, the watch rules a held save keeps beside the holding's own (`ruleWords`) and the ones it
 *  attaches (`attachedWords`), in words. Read from the `/monitors` the page already has. */
export function keeps(d: AddDraft, monitors: Monitor[]): { kept: string[]; attached: string[] }[] {
  return besideRules(d, monitors).map((b) => ({ kept: b.kept.map(ruleWords), attached: b.attached.map(attachedWords) }));
}

/** A holding as the take-over reads one: its expiry and its legs, each with its quantity. */
export interface HeldLegs {
  id: string;
  strike_date: string;
  legs: readonly { option_type: string; strike: number; qty?: number }[];
}

/** The rules every new holding TAKES OVER, worked out as the service works it (#408), or null where
 *  the holdings have not been read: which rules it takes depends on all of them.
 *
 *  After it writes the holdings and their own Monitors, `POST /spreads` ADOPTS every rule linked to
 *  no holding (`adoptOrphanMonitors`) — on or off, a watched spread's value or its Θ, a long leg's
 *  Δ — by `positionsHolding` against every OPEN holding, the new ones included: a rule naming a
 *  contract two holdings hold is linked to nothing (a roll day); otherwise to every holding holding
 *  one of its contracts, as covering the whole (`all`) where what they hold is exactly what it
 *  watches, each leg as many times as its quantity, and as one leg of it (`leg`) otherwise. A rule
 *  BESIDE a holding's own is not among them (#501): one on a (code, field) the save makes a rule on
 *  (`planned`, kept or attached by the save itself), or that a rule linked to an open holding already
 *  watches. Held to the backend by the door scenarios (`NextAddModel.test.ts`). A rule taken over is
 *  kept as it is: its threshold, its direction and its bell. */
export function takesOver(
  expiry: string, news: (readonly { option_type: string; strike: number; qty?: number }[] | null)[],
  planned: readonly { code: string; field: string }[], monitors: Monitor[], holdings: HeldLegs[] | null,
): { monitor: Monitor; scope: "all" | "leg" }[][] | null {
  if (holdings === null) return null;
  const NEW = (i: number) => `\u0000new${i}`;
  const all: HeldLegs[] = [
    ...holdings,
    ...news.flatMap((legs, i) => (legs === null ? [] : [{ id: NEW(i), strike_date: expiry, legs }])),
  ];
  const codeOf = (date: string, l: { option_type: string; strike: number }) =>
    contractCode(date, l.option_type as OptionType, l.strike);
  const owners = new Map<string, string[]>();
  for (const h of all) {
    for (const l of h.legs) owners.set(codeOf(h.strike_date, l), [...(owners.get(codeOf(h.strike_date, l)) ?? []), h.id]);
  }
  const beside = new Set([
    ...planned, ...monitors.filter((m) => m.positions.length > 0),
  ].map((r) => `${r.code}\u0000${r.field}`));
  const out: { monitor: Monitor; scope: "all" | "leg" }[][] = news.map(() => []);
  for (const m of monitors) {
    if (m.positions.length > 0 || beside.has(`${m.code}\u0000${m.field}`)) continue;
    // `monitorContracts`: a combo's legs, each as many times as its quantity, or its one contract
    const contracts = m.legs && m.legs.length > 0
      ? m.legs.flatMap((l) => Array<string>(l.qty ?? 1).fill(codeOf(m.strike_date, l))) : [m.code];
    if (contracts.some((c) => (owners.get(c)?.length ?? 0) > 1)) continue;
    const found = new Set(contracts.flatMap((c) => owners.get(c) ?? []));
    const mine = news.map((_, i) => found.has(NEW(i)));
    if (!mine.some(Boolean)) continue;
    const watched = new Map<string, number>();
    for (const c of contracts) watched.set(c, (watched.get(c) ?? 0) + 1);
    const held = new Map<string, number>();
    for (const h of all.filter((x) => found.has(x.id))) {
      for (const l of h.legs) held.set(codeOf(h.strike_date, l), (held.get(codeOf(h.strike_date, l)) ?? 0) + (l.qty ?? 1));
    }
    const scope = [...held].every(([c, n]) => watched.get(c) === n) ? "all" : "leg";
    mine.forEach((yes, i) => { if (yes) out[i]!.push({ monitor: m, scope }); });
  }
  return out;
}

/** Per spread, the rules a HELD draft's holdings will take over (`takesOver`); null where the
 *  holdings are not read. A watched draft takes nothing: it records no holding. */
export function takenOver(d: AddDraft, monitors: Monitor[], holdings: HeldLegs[] | null): Monitor[][] | null {
  if (!d.held) return d.spreads.map(() => []);
  const news = d.spreads.map((s) => (d.expiry.length < 10 ? null : legsOf(s)));
  const out = takesOver(d.expiry, news, plannedRules(d).flat(), monitors, holdings);
  return out === null ? null : out.map((rs) => rs.map((r) => r.monitor));
}


/** The add form's footer, in both forms, held and watched alike: what one save does. It also
 *  describes the sheet the form is drawn in, which draws no subtitle (2026-11-16). */
export const ALL_OR_NONE = "One save makes all of it, or none of it if anything is refused.";
