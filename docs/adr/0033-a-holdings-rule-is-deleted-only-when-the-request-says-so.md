# 33. A holding's rule is deleted only when the request says it is one

Date: 2026-12-24

## Status

Accepted and built (#553), in both backends (ADR 0021). Decided by the owner on 2026-12-24.

**Amended 2026-12-25 (#565): the request says WHOSE rule it is**, by id, where it said only that it was a
holding's; the refusal ends "it was not deleted"; and a refused question closes, so that the next one is
about the rule as it is now (decisions 1, 4, 5 and 8).

**Amends** ADR 0032's consequence that a rule is deleted "by the owner's DELETE or `/unwatch`": both now
refuse a rule an open holding is using, and only the DELETE can be told to go ahead.

## Context

`DELETE /monitors/{id}` and the bot's `/unwatch` deleted whatever rule they were given. Neither looked
at whether an open holding was using it, so either could take a holding's stop. A page's own check
cannot close that: a watched spread can be recorded as held on another screen between the page's last
read of the rules and its delete, and the rule being deleted is the holding's by then.

## Decision

1. **A plain delete of a rule an open holding is using changes nothing.** `DELETE /monitors/{id}`
   answers 409 and names the holding: `this rule watches the holding 'dec-condor': it was not deleted`,
   or every one of them, in name order. 409 as for a holding already closed: the request is well formed,
   and what is stored refuses it. (Until #565 it ended "nothing was deleted", which was untrue of a watched
   spread's delete stopped after some of its rules had gone.)
2. **Using means linked**: a `monitor_positions` row to a position with no `closed_on`. The rule may be
   muted, quarantined or expired; it is the holding's all the same. A rule linked to nothing is deleted
   as before, even where a holding has the same contract (ADR 0032's kept watch rules).
3. **The check and the delete are one transaction.** The links are read inside the `atomic` body that
   clears them, and the refusal is thrown from inside it.
4. **The request names the holdings it means with `?held=<id>`**, several joined by commas, and the delete
   goes through only where every open holding the rule watches NOW is among them, the holdings kept.
   Otherwise it is decision 1's 409, naming every holding the rule watches now, the named ones too. An id
   that is not one of them, a holding closed since, refuses nothing by itself. An empty `held`, or one given
   twice, is a 422. (Until #565 it was `?held=true`, a holding's and not whose: a rule that had passed from
   the holding asked about to another went with the yes.)
5. **The page sends it only from a rule's own "delete…"**: the ids of the holdings the rule was linked to
   when the question was asked, which the question names. A rule drawn as watched is deleted without it, so
   a holding that took the rule meanwhile keeps it and the page shows the refusal.
6. **`/unwatch` has no way to insist.** It names the holding and points to the page, which asks first.
7. **The guard is in the two doors' shared `deleteRule`, not in the query under it.** The sweep's expiry
   clean-up uses `deleteMonitorRow` for linked rules too, and a refusal there would throw inside every
   sweep (#81).
8. **After a refusal the page is read again, the question closes, and a toast says the refusal** (the owner,
   2026-12-25, #565), so "delete…" pressed again names the holding the rule watches now: `/monitors`' word
   for it where that was read later than `/quotes`. Left open, the question named the holding it began with,
   and its yes was refused each time. The reading is waited for 8 seconds at most, and the refusal is said
   whether or not it came. It is said in that ONE place, never under the rule, whose detail may go with what
   is read, at once or later. The toast names the rule, is drawn in front of everything, the phone's open
   sheet included, and stays until it is dismissed, "delete…" is pressed on that rule again, wherever it is
   drawn by then, or the page deletes the rule. There is one a rule at most. An open sheet
   leaves it room at its foot, so it never keeps a finger from "delete…". Only for a refused DELETE, and
   only a 4xx: a delete that failed any other way may have been made, and a 404 says the rule has gone, so
   those leave the question as it was, and so does another write refused while it is open.

The holding is named from its row, its legs never read, so one that cannot be read (#422) still
protects its rules.

## Consequences

- A page loaded before #565 and still open after it sends `held=true`, which is the id of no holding: a
  holding's rule is refused, naming the holding, until the page is loaded again. A new page against the
  service before it is a 422. Neither deletes.
- A holding's rule cannot be removed from Telegram, and the bot has no mute command. The owner took
  that cost.
- Expiry clean-up, and closing or deleting a holding, do what they did.
- Editing or muting a holding's rule, by PATCH or `/threshold`, is not guarded by this decision.
