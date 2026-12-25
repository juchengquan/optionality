/** Editing a Monitor in place (#292): what a draft is, what it sends, and where a refusal is said.
 *  Pure, so the jsdom suite can hold it without drawing anything; `MonitorEdit.tsx` draws it.
 *
 *  The service judges every change. The only thing decided here is that a threshold is a number at
 *  all — a draft that is not one has nothing to send — and the refusals the service words (a signed
 *  0, a combo on IV, a duplicate) are its own, filed beside the field they are about.
 */
import { readNumber } from "./shared/numbers";
import type { Added, Entry, Holding, Monitor } from "./shared/api";
import { ruleWords as monitorWords } from "./add";
import { contractOfCode } from "./contract";
import { entryName, monitorName, ruleField, ruleWords, shortRule, storedRuleWords } from "./needs";
import { reasonWhy } from "./shared/groups";

/** A rule as the editor needs it, from either door: a row of `/quotes` (on, with figures) or of
 *  `/monitors` (any state, no figures). */
export interface Rule {
  id: string;
  /** what the page calls it: the combo's name, or the contract */
  name: string;
  code: string;
  field: string;
  direction: string;
  compare: string;
  /** null where the stored one cannot be read (#574): the editor then opens with it to be typed */
  threshold: number | null;
  combo: boolean;
  enabled: boolean;
  disabled_reason: string | null;
  strike_date: string;
  /** how it covers what it is linked to: "all" for whole holdings (CONTEXT.md: Scope) */
  scope: string | null;
  /** the holdings it is linked to, as the service links them */
  holdings: { id: string; name: string }[];
  /** whether an open holding holds any of its Contracts — `/quotes` says so, `/monitors` does not,
   *  so null there rather than a guess */
  held: boolean | null;
  /** the list it is drawn from, each read apart from the other; null for a rule not made yet */
  from: "quotes" | "monitors" | null;
}

/** `/quotes` serves only the rules that are on. */
export function ruleOfEntry(e: Entry): Rule {
  return {
    id: e.id, name: entryName(e), code: e.code, field: e.field, direction: e.direction,
    compare: e.compare, threshold: e.threshold, combo: Boolean(e.legs), enabled: true,
    disabled_reason: null, strike_date: e.strike_date, scope: e.scope, holdings: e.positions, held: e.held,
    from: "quotes",
  };
}

export function ruleOfMonitor(m: Monitor): Rule {
  return {
    id: m.id, name: monitorName(m), code: m.code, field: m.field, direction: m.direction,
    compare: m.compare, threshold: m.threshold, combo: Boolean(m.legs), enabled: m.enabled,
    disabled_reason: m.disabled_reason, strike_date: m.strike_date, scope: m.scope, holdings: m.positions,
    held: null, from: "monitors",
  };
}

/** How a rule is named on every control about it: two rules on one contract differ by their field. */
export const ruleLabel = (r: Rule) => `${r.name} ${ruleField(r.field)}`;

/** ...and two on one FIELD of it by the whole rule: "edit 1218_P7150 value" twice in one list told
 *  nobody, by ear, which of them it was about (review of #552). */
export function ruleLabelAmong(r: Rule, monitors: readonly Pick<Monitor, "id" | "code" | "field">[]): string {
  const twin = monitors.some((m) => m.id !== r.id && m.code === r.code && m.field === r.field);
  return twin ? `${r.name} ${storedRuleWords(r.field, r.combo, r.compare, r.direction, r.threshold)}` : ruleLabel(r);
}

/** A write to a rule that the service took: what it changed, and the last read of the page asked before it
 *  was known to be stored. A read past that one was asked after the write, so it has the write in it (#558) */
export interface Stored { id: string; asked: number; change: PatchBody | "deleted" }

/** A rule with something stored that its own list has not been read since: whether that was a delete, and
 *  the newest of the rule the page has, which its editor opens on. Opened on what is drawn, saving a change
 *  to one figure would leave another stored under a form that said the old one. */
export interface Undrawn { deleted: boolean; newest: Rule }

/** The rule as the page has read it last: `/monitors`' row where that was read after `/quotes`, which it is
 *  drawn from, and otherwise the rule as drawn. Its holdings are what a delete asks about (#565). */
export function latestOf(rule: Rule, read: { quotes: number; monitors: number }, monitors: readonly Monitor[]): Rule {
  const row = rule.from !== null && read.monitors > read[rule.from] ? monitors.find((m) => m.id === rule.id) : undefined;
  return row ? ruleOfMonitor(row) : rule;
}

/** @param read the read that last brought each list, numbered in the order they were asked: either can fail
 *  alone, so a rule is judged by the one it is drawn from. Never by what is drawn: a read asked after a
 *  write may well draw the same (a rule quarantined again by the next sweep), and one asked before it
 *  something else.
 *  @param monitors `/monitors`' rows: read later than `/quotes`, the rule is newer there, and what was
 *  stored before that read is in it, or was changed elsewhere since
 *  @returns null where the rule is drawn as the service last told it */
export function undrawnOf(
  stored: readonly Stored[], rule: Rule, read: { quotes: number; monitors: number }, monitors: readonly Monitor[],
): Undrawn | null {
  const { id, from } = rule;
  if (from === null) return null;
  const since = (list: "quotes" | "monitors") => stored.filter((s) => s.id === id && read[list] <= s.asked);
  const unread = since(from);
  if (unread.length === 0) return null;
  const latest = latestOf(rule, read, monitors);
  const newest = (latest === rule ? unread : since("monitors"))
    .reduce((r, s) => (s.change === "deleted" ? r : changed(r, s.change)), latest);
  return { deleted: unread.some((s) => s.change === "deleted"), newest };
}

/** The rule with a change to what its editor edits made to it; a mute is none. */
function changed(r: Rule, { name, field, direction, compare, threshold }: PatchBody): Rule {
  return {
    ...r, name: name ?? r.name, code: name ?? r.code, field: field ?? r.field, direction: direction ?? r.direction,
    compare: compare ?? r.compare, threshold: threshold ?? r.threshold,
  };
}

/** The draft holds the threshold as TYPED, so "0." and "-" survive between keystrokes. */
export interface Draft {
  /** a combo's name as typed (#336); a single contract's code is its contract's, and never sent */
  name: string;
  field: string;
  direction: string;
  compare: string;
  threshold: string;
}

export const draftOf = (r: Rule): Draft =>
  ({ name: r.code, field: r.field, direction: r.direction, compare: r.compare, threshold: String(r.threshold ?? "") });

/** The figures a rule may watch, as the old page's add forms offered them. A combo is a signed sum of its
 *  legs, and IV is intensive — two 20% legs are not a 40% spread — so a combo is never offered it
 *  (CLAUDE.md: Combos; the route refuses it too). A field this list does not know, on a row made
 *  some other way, is kept so the select can still say what the rule watches. */
const FIELDS = [
  "option_delta", "mid_price", "option_implied_volatility", "option_theta", "option_vega", "option_gamma",
];

export function fieldsFor(r: Rule): string[] {
  const offered = r.combo ? FIELDS.filter((f) => f !== "option_implied_volatility") : FIELDS;
  return offered.includes(r.field) ? offered : [r.field, ...offered];
}

/** What `PATCH /monitors/{id}` takes, as `MonitorPatch` in `backend/schemas` declares it. */
export interface PatchBody {
  /** a combo's only: its name IS its code (#336) */
  name?: string;
  field?: string;
  direction?: "above" | "below";
  compare?: "abs" | "signed";
  threshold?: number;
  enabled?: boolean;
}

/** Where a refusal is said: beside the field it is about, or by the save button. */
export type Spot = "name" | "field" | "compare" | "threshold" | "form";


/** The change a draft makes — only the keys that changed, or null for none — or why it cannot be
 *  sent. An absent key is "leave it" to the route, so an unchanged field is never re-sent:
 *  it may have been changed elsewhere since.
 *  @param r the rule as the form opened on it
 *  @param touched the fields changed in this form while the rule is stored otherwise than it is drawn: each is
 *  sent, come back to what the form opened on or not, since the page cannot tell that it is no change (#558) */
export function patchOf(r: Rule, d: Draft, touched: ReadonlySet<keyof Draft> = new Set()): { body: PatchBody | null } | { error: string; at: Spot } {
  // the route takes ANY string as a name, a blank one included, and a combo named "" is a row
  // nobody can find again: refused here, before asking
  const name = d.name.trim();
  if (r.combo && name === "") return { error: "type a name", at: "name" };
  const typed = d.threshold.trim();
  if (typed === "") return { error: "type a threshold", at: "threshold" };
  // a plain decimal only, a pasted true minus included (`readNumber`)
  const threshold = readNumber(typed);
  if (threshold === null) return { error: "the threshold is not a number", at: "threshold" };
  const body: PatchBody = {};
  if (r.combo && (name !== r.code || touched.has("name"))) body.name = name;
  if (d.field !== r.field || touched.has("field")) body.field = d.field;
  if (d.direction !== r.direction || touched.has("direction")) body.direction = d.direction as PatchBody["direction"];
  if (d.compare !== r.compare || touched.has("compare")) body.compare = d.compare as PatchBody["compare"];
  if (threshold !== r.threshold || touched.has("threshold")) body.threshold = threshold;
  return { body: Object.keys(body).length === 0 ? null : body };
}

/** The field a refusal from the service is about, read from its words (`monitors.ts`'s PATCH):
 *  the threshold's two faults, the refusals of a name, and the two of what the rule watches.
 *  Anything else — a rule gone, a service down — is said by the save button.
 *
 *  A name is refused when it already means a combo of other legs ("already names a combo", #501).
 *  An exact copy of another rule is `monitor for (CODE, FIELD) already exists: <rule>`: about the
 *  name where a name was sent and the sentence names it with the rule's own field; about what the
 *  rule watches where the field was moved, or nothing says what was sent; and otherwise — the copy
 *  made by the threshold, the direction or the compare alone — about the threshold, beside its box. */
export function spotOf(message: string, sent?: PatchBody, r?: Rule): Spot {
  if (/can be renamed|already names a combo/.test(message)) return "name";
  if (sent?.name !== undefined && r && message.startsWith(`monitor for (${sent.name}, ${r.field}) already exists`)) {
    return "name";
  }
  if (/threshold/i.test(message)) return "threshold";
  if (/already exists/.test(message) && sent !== undefined && sent.field === undefined) return "threshold";
  if (/cannot watch|already exists/i.test(message)) return "field";
  return "form";
}

/** The draft in the short form, as the line beside a rule draws it (`needs.ts`'s `shortRule`, #388),
 *  the threshold as typed: "|Δ| ≥ 0.2". */
export const draftWords = (r: Rule, d: Draft) =>
  shortRule({ field: d.field, combo: r.combo, compare: d.compare, direction: d.direction, threshold: d.threshold.trim() || "…" });

/** The draft in words, as the sentence beside a rule words it (`needs.ts`'s `ruleWords`): the
 *  short draft's title, and what a reader hears. */
export const draftSentence = (r: Rule, d: Draft) =>
  ruleWords(d.field, r.combo, d.compare, d.direction, d.threshold.trim() || "…");

/** The day the sweep deletes an expired rule: it removes one whose expiry is before today less the
 *  retention window (`expiryVerdict`), so the first day it is gone is the expiry plus the window
 *  plus one. Market dates, counted as dates. */
export function deletesOn(strikeDate: string, retentionDays: number): string {
  const d = new Date(`${strikeDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + retentionDays + 1);
  return d.toISOString().slice(0, 10);
}

/** Which of the four a rule is in, for what may be done to it. */
type RuleState = "on" | "muted" | "quarantined" | "expired";

/** @param today the sweep's day, the UTC date (`sweeper.ts`'s `utcDate`): a rule is past its
 *  expiry from the day after it, and the sweep deletes ANY rule past it once the retention window
 *  is behind it, on or off and whatever switched it off (`expiryVerdict`). So a rule past its expiry
 *  is expired here whatever its reason says — a quarantine or a closed holding included — and is
 *  offered nothing that would switch it back on. */
export function stateOf(r: Rule, today: string): RuleState {
  if (r.strike_date < today || r.disabled_reason === "expired") return "expired";
  if (r.enabled) return "on";
  return r.disabled_reason !== null && r.disabled_reason in QUARANTINE_WHY ? "quarantined" : "muted";
}

/** A quarantine in full: the page's one clause for it (`shared/groups.ts`, part I), then what the
 *  service found and what would fix it. Said before switching one back on. */
/** What the service found and what would fix it, WITHOUT the clause, per quarantine reason: said
 *  under a quarantined rule whose own line, beside it, already ends in the clause (2026-11-17) — the
 *  clause and "switched off by the service" were said twice on one screen. */
const QUARANTINE_FOUND: Record<string, (r: Rule) => string> = {
  "unknown-contract": (r) => `${r.code}: its strike or its expiry is not one it lists`,
  "no-figure": (r) =>
    `its ${ruleField(r.field)}, sweep after sweep: what a provider serves depends on the account, so watch a figure it does serve`,
  unreadable: () => "a leg or an expiry the service cannot make sense of",
};

export const QUARANTINE_WHY: Record<string, (r: Rule) => string> = Object.fromEntries(
  Object.entries(QUARANTINE_FOUND).map(([reason, found]) => [reason, (r: Rule) => `${reasonWhy(reason)} — ${found(r)}`]));

export const quarantineFound = (r: Rule): string => QUARANTINE_FOUND[r.disabled_reason!]!(r);

/** What a rename does NOT do, said where the name is typed: the service renames the Monitor and
 *  nothing else (`PATCH /monitors/{id}`), and `PATCH /positions/{id}` takes no name at all, so a
 *  holding recorded under the same name — as #293 records a held spread's — keeps it. Null for a
 *  combo no holding is linked to. */
export function renameNote(r: Rule): string | null {
  const sharing = r.combo ? r.holdings.find((h) => h.name === r.code) : undefined;
  return sharing
    ? `the holding ${sharing.name} keeps its name`
    : null;
}

// ---- splitting a total entry (#336), through `POST /monitors/{id}/total-entry`

/** Offered on a rule covering more than one WHOLE holding, as the old page offered the total: a
 *  rule over one holding has that holding's own Entry, edited on the holding (#294), and a rule over
 *  part of one has none — its figure would be a fraction of someone else's credit. */
export const splitOffered = (r: Rule) => r.scope === "all" && r.holdings.length > 1;

/** A total as typed: a plain decimal, signed as an Entry is — received positive, paid negative. */
export function totalOf(text: string): { entry: number } | { error: string } {
  if (text.trim() === "") return { error: "type the total entry" };
  const entry = readNumber(text);
  return entry === null ? { error: "the total entry is not a number" } : { entry };
}

interface SplitRow {
  id: string;
  name: string;
  /** its Entry as the page last read it; undefined where the page has not read it */
  now: number | null | undefined;
  /** what the split leaves it: the same, or for the one the split derives, the rest */
  after: number | null | undefined;
  /** the one holding the split writes */
  derived: boolean;
}

/** What each holding gets, worked out as the service works it (`applyTotalEntry`), and why the
 *  service would refuse, in its words. The route writes ONE holding: the only one that no rule
 *  watches alone (a rule of scope "all" linked to it and nothing else), which takes the total less
 *  the others' Entries. The preview says what the service will do; the service still decides.
 *
 *  @param total null while nothing is typed
 *  @param holdings the page's valued holdings, or null where it has none */
export function splitPreview(
  r: Rule, total: number | null, monitors: Monitor[], holdings: Holding[] | null,
): { rows: SplitRow[]; why: string | null } {
  const solely = new Set(monitors.filter((m) => m.scope === "all" && m.positions.length === 1)
    .map((m) => m.positions[0]!.id));
  const targets = r.holdings.filter((h) => !solely.has(h.id));
  const entryOf = (id: string): number | null | undefined => holdings?.find((h) => h.id === id)?.entry;
  const target = targets.length === 1 ? targets[0]! : null;
  const others = r.holdings.filter((h) => h.id !== target?.id).map((h) => entryOf(h.id));
  const why = targets.length === 0 ? "every wing here has a rule of its own — set them individually"
    : targets.length > 1 ? `cannot split a total across ${targets.length} wings that have no rule of their own`
      : others.some((e) => e === null) ? "set the other wings' credits first" : null;
  const known = others.every((e) => typeof e === "number");
  const rest = known ? (others as number[]).reduce((a, b) => a + b, 0) : null;
  return {
    why,
    rows: r.holdings.map((h) => {
      const now = entryOf(h.id);
      const derived = h.id === target?.id;
      if (!derived) return { id: h.id, name: h.name, now, after: now, derived };
      // `round4`: to four places, as the service stores a derived figure
      const after = why === null && total !== null && rest !== null && now !== undefined
        ? Number((total - rest).toFixed(4)) : undefined;
      return { id: h.id, name: h.name, now, after, derived };
    }),
  };
}

/** Whether the holdings a split spans are held in different numbers of contracts, said in words —
 *  the counts named only where privacy is off, since a count times points is the money it hides.
 *  The service adds their per-contract Entries as they are (`applyTotalEntry`), whatever the count. */
export function splitCounts(r: Rule, holdings: Holding[] | null, privacy: boolean): string | null {
  const held = r.holdings.map((h) => holdings?.find((x) => x.id === h.id)).filter((h) => h !== undefined);
  if (new Set(held.map((h) => h.contracts)).size < 2) return null;
  const counts = privacy ? "" : ` (${held.map((h) => `${h.name} ×${h.contracts}`).join(", ")})`;
  return `These holdings are held in different numbers${counts}: the total is per contract, `
    + "and the service adds their Entries as they are, whatever the count.";
}

// ---- "Record as held" (#408): the add form, prefilled from a watched rule

/** Offered on a WATCH rule — on, linked to no holding, and on nothing an open holding holds — of a
 *  spread or of one contract: the owner has now sold or bought what it watched. It opens the add
 *  form as "I hold it", prefilled (`add.ts`'s `heldFromWatch`, `contract.ts`'s `contractFromWatch`),
 *  and saving goes through `POST /spreads`, which attaches the watch rule to the holding where the
 *  form keeps it as saved, and keeps it beside the holding's own otherwise (#501). It replaces #336's
 *  "I hold this", which recorded a contract inside the rule's controls (owner, 2026-11-15).
 *  A rule read from `/monitors` alone does not say whether anything holds its contracts, so it is
 *  not offered there rather than guessed at. */
export const recordOffered = (r: Rule) =>
  r.enabled && r.holdings.length === 0 && r.held === false && (r.combo || contractOfCode(r.code) !== null);

/** The rules a save's holdings took over besides their own (#408), in words, read from `/monitors`
 *  AFTER the save — the service's word for what it adopted, never the form's preview: every rule
 *  linked to a holding just made that the save did not make itself. */
export function takenOverBy(added: Added, after: Monitor[]): string[] {
  const made = new Set(added.monitors.map((m) => m.id));
  const ids = new Set(added.positions.map((p) => p.id));
  return after.filter((m) => !made.has(m.id) && m.positions.some((p) => ids.has(p.id))).map(monitorWords);
}

/** The WATCH rules a save's holdings keep beside their own (#501), in words, read from `/monitors`
 *  AFTER the save: every rule linked to no holding on a (code, field) a rule linked to a holding just
 *  made watches. */
export function keptBesideBy(added: Added, after: Monitor[]): string[] {
  const ids = new Set(added.positions.map((p) => p.id));
  const theirs = new Set(after.filter((m) => m.positions.some((p) => ids.has(p.id))).map((m) => `${m.code}\u0000${m.field}`));
  return after.filter((m) => m.positions.length === 0 && theirs.has(`${m.code}\u0000${m.field}`)).map(monitorWords);
}
