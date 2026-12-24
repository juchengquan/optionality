# 32. A held save keeps watch rules beside the holding's own

Date: 2026-12-16

## Status

Accepted and built (#501), in both backends (ADR 0021). Decided by the owner on 2026-12-16.

**Supersedes** #322's replacement — a held `POST /spreads` deleting the watch rule on each (code,
field) it makes and making the holding's own in its place — and #336's carried bell, by which the
holding's new rule took over that watch rule's alarm state. ADR 0023's paragraphs saying "Replaces the
watch rules: …" and "the route replaces it and keeps its alarm (#336)" read with this ADR: what they
describe is gone.

## Context

`monitors` allowed one rule per (code, field) (`uq_monitor_code_field`), so recording a watched
spread as held could not leave its watch rules where they were: the held save deleted them and made
the holding's rules in their place, and the form said so in one line, "Replaces the watch rules: …".
On 2026-12-15, recording `20270122_P6350_P6300` as held deleted `|value| ≥ 3.51` and
`P6350 |Δ| ≥ 0.12`, both ringing, and left the holding's stop and its `|Δ| ≥ 0.30`. The line was easy
to miss, and the deletion was the only one in the service a save made.

## Decision

1. **A rule is identified by its id.** A contract or spread may carry several rules on one field — an
   entry signal and a stop. Migration 0017 rebuilds `monitors` without `uq_monitor_code_field` and
   with `uq_monitor_rule UNIQUE (code, field, direction, compare, threshold)`: the exact-duplicate
   backstop, so a double-tapped save is a clean 409 and never two identical rules (Q1).
2. **Only an exact copy is refused** — the same code, field, direction, compare and threshold — at
   every door: `POST /monitors` (and so MCP `add_rule`), its PATCH, the bot's `/watch`, `/watchcombo`,
   `/threshold` and `/rename`, and `POST /spreads`. The refusal names the rule already there
   (`monitor for (CODE, FIELD) already exists: |Δ| ≥ 0.30`; the bot's `Already watching …`). A rule
   that differs in any of the five is made (Q5, Q12, Q13).
3. **A held `POST /spreads` deletes nothing.** For each rule it plans: none on that (code, field), it
   is made and linked to the new holding; a different rule there — a watch rule or another open
   holding's — the holding's is made **beside** it and the other is left untouched; an exact match
   that is a WATCH rule (linked to no open holding) is **attached** — linked to the new holding as it
   is, its bell kept, no copy made (Q8); an exact match another open holding owns is refused with 409,
   asking for a different threshold, so a rule is never linked to two holdings that way (Q16). No
   bell is carried over: a new rule starts with its own (Q9). The answer drops `replaced` (Q10). An
   attached watch rule that was **muted by hand** (`disabled_reason` `manual`) is switched back on
   with the holding, as a PATCH switches one on (`editedMonitor`); one the **service** switched off —
   quarantine, expiry, a holding's close — stays off (owner, 2026-12-16, review of #502). The form says
   which: "… is already set: attached to this holding and switched back on".
4. **Adoption leaves a watch rule beside a holding's own alone.** `adoptOrphanMonitors` does not link
   an unlinked rule when a rule on the same (code, field) is linked to an open holding — worked out
   from the links as they stand before any is linked, each time, with no column. Once that holding
   closes (its rules unlinked, switched off `holding-closed`), the watch rule is adoptable like any
   other. Adoption is otherwise unchanged, and so is a quantity correction (Q3, Q4, Q7).
5. **A combo name means one structure** — one expiry and the same legs with their signs and
   quantities, in any order. A new combo, a spread's value rule, or a rename onto a name a combo of
   **other legs** already uses is refused (`'NAME' already names a combo with other legs`); the same
   legs under the name are a second rule on that spread. `PATCH /monitors/{id}` with `name` renames that
   rule alone; the bot's `/rename` moves every rule under the old name together (Q11, Q15).
6. **Ambiguity in the bot**: `/threshold` and `/unwatch`, finding several rules, refuse and list each
   as its id prefix and its short form (`b562aa49 close ≥ 3.81, c604b969 |value| ≥ 3.51`), and an id
   prefix names one (Q6).
7. **A holding's own rule is its oldest.** Every list is ordered by `created_at`, then `id`, after
   what it ordered by before, so where a holding has two rules on one field the oldest reads first:
   the page's `ownRule` takes it, and `/monitors/{id}/samples` draws the oldest price rule's
   threshold (Q14).
8. **A quantity correction keeps a name on one structure** (owner, 2026-12-16, review of #502).
   Correcting a holding's leg quantities (`PATCH /positions/{id}`, #359) also takes every WATCH combo
   rule under the holding's name — linked to nothing — that valued exactly its OLD structure (expiry,
   signs, quantities) to the new quantities, unrung, as the holding's own value rule is; it is named
   among the answer's `followed_monitors`. Without it, a watch rule kept beside the holding would go on
   valuing the mistyped structure under the name, and every later combo under that name would be
   refused.
9. **The page says "kept".** The add form's "Replaces the watch rules: …" becomes
   "Kept beside this holding's rules: … — still watch rules."; an exact match goes under
   "Also links to this holding: …" as "… is already set: attached to this holding"; the toast reads
   what was kept and linked back from `/monitors` after the save (Q10).

## Consequences

- Nothing a save makes is ever a deletion. CLAUDE.md's retention invariant loses its one exception:
  rules are deleted by the owner's DELETE or `/unwatch`, and by expiry retention, and by nothing else.
  (Amended 2026-12-24 by ADR 0033: those two refuse a rule an open holding is using, unless the DELETE
  says it is a holding's.)
- A watch rule kept beside a holding's own is drawn where a watch rule is drawn today, still listed
  with the watchlist and still on after the holding closes. Showing it on the holding's row is not
  part of this decision.
- The two watch rules deleted on 2026-12-15 are not restored by this change; re-adding them is a
  write to the live book, the owner's call after deploy.
- Every alarm of a contract that carries two rules on a field is sent per rule, as each is its own
  rule; only an exact copy, which would say the same thing twice, is refused.
- **Kept as built** (owner, 2026-12-16): closing a holding whose rule is on a (code, field) where
  another open holding already has its own rule switches that rule off (`holding-closed`) rather than
  handing it on — the other holding has its own; and a held save under ANOTHER name adopts a watch
  rule on the same legs, as before, the form saying so under "Also links to this holding".
