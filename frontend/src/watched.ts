/** What deleting a watched spread or contract takes with it (the owner, 2026-12-24). The service stores no
 *  "watched spread": it is the rules on it, so deleting it is deleting those, each by its own
 *  `DELETE /monitors/{id}`. Pure: `WatchedActions.tsx` draws the question and the page sends it. */
import { contractCode, type OptionType } from "./add";
import { shape, structureOfEntry } from "./add-rule";
import { ruleOfEntry, ruleOfMonitor, stateOf, type Rule } from "./edit";
import { monitorName, ruleWords } from "./needs";
import type { Entry, Monitor } from "./shared/api";

/** Every WATCH rule on what `entry` watches, the muted and the switched-off ones included, which are in no
 *  `/quotes`: left behind, they would be a spread the owner had deleted. Never one linked to a holding,
 *  and never one under the same name on other legs. The entry's own rule is LAST: the detail is drawn
 *  from it, and has to be there still to say that another could not be deleted. */
export function rulesOnWatched(entry: Entry, monitors: readonly Monitor[]): Rule[] {
  const on = structureOfEntry(entry);
  const same = (m: Monitor) => {
    if (m.code !== entry.code || m.strike_date !== entry.strike_date || Boolean(m.legs) !== Boolean(entry.legs)) return false;
    const its = structureOfEntry(m);
    return !m.legs || (its !== null && on !== null && shape(its.legs) === shape(on.legs));
  };
  return [...monitors.filter((m) => m.id !== entry.id && m.positions.length === 0 && same(m)).map(ruleOfMonitor), ruleOfEntry(entry)];
}

/** The rules on ONE of a watched spread's contracts, which are rows of their own and stay, in words. */
export function keptOnLegs(entry: Entry, monitors: readonly Monitor[]): string[] {
  const codes = new Set((entry.legs ?? []).map((l) => contractCode(entry.strike_date, l.option_type as OptionType, l.strike)));
  return monitors.filter((m) => !m.legs && codes.has(m.code))
    .map((m) => `${monitorName(m)} ${ruleWords(m.field, false, m.compare, m.direction, m.threshold)}`);
}

/** A rule that goes, in words, with what it is where it is not on. */
export function goingWords(r: Rule, today: string): string {
  const state = stateOf(r, today);
  const words = ruleWords(r.field, r.combo, r.compare, r.direction, r.threshold);
  return state === "on" ? words : `${words} · ${state === "quarantined" ? "switched off by the service" : state}`;
}

/** A rule the service no longer has: deleted elsewhere meanwhile, which is what was asked for. */
export const alreadyGone = (message: string) => /^monitor not found$/i.test(message.trim());
