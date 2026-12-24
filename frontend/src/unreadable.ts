/** Which of the open holdings the service could not read (#422), for whatever explains a figure by it:
 *  a rule linked to one has no cost to close, and `quotefigures.ts` says that is why (#566).
 *
 *  `/quotes` names the holdings a rule is linked to and not which of them will not read; only
 *  `/positions/values` says that. The list the page draws of them (`UnreadableHoldings`) puts it here,
 *  so a rule's reason and that list are drawn from one answer.
 */
import { useSyncExternalStore } from "react";

let ids: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

export function setUnreadable(now: readonly string[]): void {
  // the same holdings as before are no change: every poll says them again
  if (now.length === ids.size && now.every((id) => ids.has(id))) return;
  ids = new Set(now);
  for (const heard of listeners) heard();
}

function subscribe(heard: () => void): () => void {
  listeners.add(heard);
  return () => { listeners.delete(heard); };
}

export const useUnreadable = (): ReadonlySet<string> => useSyncExternalStore(subscribe, () => ids);
