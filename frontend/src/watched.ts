/** What deleting a watched spread or contract takes with it (the owner, 2026-12-24). The service stores no
 *  "watched spread": it is the rules on it, so deleting it is deleting those, each by its own
 *  `DELETE /monitors/{id}`, which refuses a rule an open holding is using (#553) and knows nothing of the
 *  others that go with it. So what goes is worked out here from `/monitors` as just read, never from the
 *  row drawn, which may be older. Pure: `WatchedActions.tsx` reads, draws the question and sends the answer. */
import { contractCode, type OptionType } from "./add";
import { shape, structureOfEntry } from "./add-rule";
import { ruleOfMonitor, stateOf, type Rule } from "./edit";
import { entryName, monitorName, storedRuleWords } from "./needs";
import type { Entry, Monitor } from "./shared/api";

/** A watched spread or contract as the service has it now. */
export interface WatchedNow {
  /** what it is called now: its own rule may have been renamed since the row was drawn */
  name: string;
  /** its expiry, legs and quantities, whatever their order */
  structure: string;
  /** every rule on it, the muted and the switched-off ones included, which are in no `/quotes`: left
   *  behind, they would be a spread the owner had deleted. Its own rule is LAST: the detail is drawn
   *  from it, and has to be there still to say that another could not be deleted. None once held. */
  going: Rule[];
  /** the rules on ONE of its contracts, which are rows of their own and stay, in words */
  kept: string[];
  /** the holdings one of its rules is linked to: any at all, and it is theirs, and nothing goes */
  holders: string[];
}

/** @param monitors `/monitors`, as just read */
export function watchedNow(entry: Entry, monitors: readonly Monitor[]): WatchedNow {
  const own = monitors.find((m) => m.id === entry.id);
  const on = own ?? entry;
  const legs = structureOfEntry(on)?.legs;
  // never one under the same name on other legs, quantities or another expiry
  const same = (m: Monitor) => {
    if (m.code !== on.code || m.strike_date !== on.strike_date || Boolean(m.legs) !== Boolean(on.legs)) return false;
    const its = structureOfEntry(m)?.legs;
    return !m.legs || (its !== undefined && legs !== undefined && shape(its) === shape(legs));
  };
  const rules = [...monitors.filter((m) => m.id !== entry.id && same(m)), ...(own ? [own] : [])];
  const holders = [...new Set(rules.flatMap((m) => m.positions.map((p) => p.name)))];
  const codes = new Set((on.legs ?? []).map((l) => contractCode(on.strike_date, l.option_type as OptionType, l.strike)));
  return {
    name: own ? monitorName(own) : entryName(entry),
    structure: `${on.strike_date} ${legs ? shape(legs) : on.code}`,
    going: holders.length > 0 ? [] : rules.map(ruleOfMonitor),
    kept: monitors.filter((m) => !m.legs && codes.has(m.code))
      .map((m) => `${monitorName(m)} ${storedRuleWords(m.field, false, m.compare, m.direction, m.threshold)}`),
    holders,
  };
}

/** Whether two are the same rules, set the same, on the same thing: what was read out is what would go. */
export function sameRules(a: WatchedNow, b: WatchedNow): boolean {
  const said = (now: WatchedNow) => now.structure + now.going.map((r) => JSON.stringify(
    [r.id, r.code, r.field, r.direction, r.compare, r.threshold, r.enabled, r.disabled_reason])).sort().join();
  return said(a) === said(b);
}

/** A rule that goes, in the words its own line has, with what it is where it is not on. */
export function goingWords(r: Rule, today: string): string {
  const state = stateOf(r, today);
  const words = storedRuleWords(r.field, r.combo, r.compare, r.direction, r.threshold);
  return state === "on" ? words : `${words} · ${state === "quarantined" ? "switched off by the service" : state}`;
}

/** A rule the service no longer has: deleted elsewhere meanwhile, which is what was asked for. */
export const alreadyGone = (message: string) => /^monitor not found$/i.test(message.trim());
