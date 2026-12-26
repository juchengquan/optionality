/** Changing or removing a rule, by whatever the owner typed to name it.
 *
 *  `/threshold` and `/unwatch` go through `matches`, which returns EVERY match rather than the
 *  first: "Ambiguous" is an answer the owner can act on, and silently picking one is how the wrong
 *  alarm gets deleted. Since one contract or spread may carry several rules on a field (#501), the
 *  answer lists each as its id prefix and its short form, and the id prefix is what names one.
 *  `/rename` takes a combo's name, and moves every rule under it together: a name means one
 *  structure.
 */
import { type Command, requireNumber } from "./context.ts";
import { expandSpxShort } from "optionality/domain/contract";
import { atomic } from "../../../db/open.ts";
import {
  combosNamed, findMonitorsByIdentifier, findSameRule, updateMonitorFields,
} from "../../../db/queries/index.ts";
import type { MonitorRow } from "../../../db/rows.ts";
import type { DatabaseSync } from "node:sqlite";
import { deleteRule, otherStructureNamed, rowShort, RuleInUse } from "../../../monitors.ts";
import { limitError, ruleText, thresholdError } from "../format.ts";
import { alreadyWatching, nameTaken } from "./create.ts";

/** Every monitor the words might mean: the exact code, the joined-and-upcased form, an id prefix,
 *  or a short contract like `20260918 C8100`. */
function matches(db: DatabaseSync, args: string[]): MonitorRow[] {
  const token = args[0] ?? "";
  const joined = args.join("").toUpperCase();
  return findMonitorsByIdentifier(db, token, joined, expandSpxShort(joined));
}

/** Several rules matched (#501): each as its id prefix and its short form, `b562aa49 close ≥ 3.81`,
 *  so the owner can name one by its id. */
const ambiguous = (found: MonitorRow[]) =>
  "Ambiguous — matches: " + found.map((m) => `${m.id.slice(0, 8)} ${rowShort(m)}`).join(", ");

export const threshold: Command = (ctx, args) => {
  const usage = "Usage: /threshold <name, code, id prefix, or contract> <value>";
  if (args.length < 2) return usage;
  let value: number;
  try {
    value = requireNumber(args.at(-1)!);
  } catch {
    return usage;
  }
  const identifier = args.slice(0, -1);
  const found = matches(ctx.db, identifier);
  if (found.length === 0) return `No monitor matches '${identifier.join(" ")}'.`;
  if (found.length > 1) return ambiguous(found);
  const monitor = found[0]!;
  const bad = limitError("Threshold", value) ?? thresholdError(monitor.compare, value);
  if (bad) return bad;
  const there = findSameRule(ctx.db, { ...monitor, threshold: value }, monitor.id);
  if (there) return alreadyWatching(there);
  updateMonitorFields(ctx.db, monitor.id, { threshold: value });
  return ruleText(monitor.code, {
    field: monitor.field, combo: monitor.legs !== null, compare: monitor.compare,
    direction: monitor.direction, threshold: value,
  });
};

export const rename: Command = async (ctx, args) => {
  if (args.length !== 2) return "Usage: /rename <old combo name> <new name>";
  const [old, next] = args as [string, string];
  // every rule of the combo, together: a name means one structure (#501)
  const found = combosNamed(ctx.db, old);
  if (found.length === 0) return `No combo named '${old}'.`;
  const ids = found.map((m) => m.id);
  if (otherStructureNamed(ctx.db, next, found[0]!, ids)) return nameTaken(next);
  for (const m of found) {
    const there = findSameRule(ctx.db, { ...m, code: next }, m.id);
    if (there && !ids.includes(there.id)) return alreadyWatching(there);
  }
  await atomic(ctx.db, () => {
    for (const m of found) updateMonitorFields(ctx.db, m.id, { code: next });
  });
  return `Renamed ${old} → ${next} (alarm state and history kept).`;
};

export const unwatch: Command = (ctx, args) => {
  if (args.length === 0) {
    return "Usage: /unwatch <name, code, id prefix, or contract like 20260918 C8100>";
  }
  const found = matches(ctx.db, args);
  if (found.length === 0) return `No monitor matches '${args.join(" ")}'.`;
  if (found.length > 1) return ambiguous(found);
  const monitor = found[0]!;
  // a holding's rule is refused, and pointed to the page, which asks before it deletes one (#553):
  // here a mistyped name would take a stop with no question asked
  try {
    deleteRule(ctx.db, monitor.id);
  } catch (err) {
    if (!(err instanceof RuleInUse)) throw err;
    return `${err.message[0]!.toUpperCase()}${err.message.slice(1)}. A holding's rule is deleted on the page.`;
  }
  return `Removed monitor for ${monitor.code}.`;
};
