/** The ONE order a holding's or a rule's detail is drawn in, on the desk's inspector and the phone's
 *  sheet alike (the owner's standard of 2026-11-16, part J; ADR 0023).
 *
 *  Both surfaces draw `DetailSections.tsx` from these lists, each section marked `data-section`
 *  with its key, and `NextDetailOrder.test.tsx` holds both drawings to the list and to each other:
 *  a section moved on one surface and not the other is a test failing, not a page that reads two
 *  ways. A surface may leave a section out where it has nothing to draw (a holding with no schedule
 *  has no pace explained), but never draws one out of this order.
 */

/** A holding's sections, in the groups they are drawn in: its P&L first, because that is
 *  what it is opened to see, with where its strikes stand against SPX — its title, its legs and its
 *  Level's chip are the head's, over all of these (`CardFace.tsx`, 2026-12-24); what it pays at
 *  expiry; its figures; its exit schedule with the pace explained; the rules that watch it; what may
 *  be done to it; and its history, longest and read least often, last. A group is a card in the
 *  phone's sheet and is parted from the next by a hairline in the desk's inspector. */
export const HOLDING_GROUPS = [
  ["level", "strip"], ["payoff"], ["figures"], ["schedule", "pace"], ["rules"], ["actions"], ["history"],
] as const;

/** A rule's: the same shape — its value where a holding has its P&L — with no schedule and no pace,
 *  since a rule has none. What it watches is said by the rule itself, not over its figures (2026-12-24). */
export const RULE_GROUPS = [
  ["level", "strip"], ["payoff"], ["figures"], ["rules"], ["actions"], ["history"],
] as const;

export type HoldingSection = typeof HOLDING_GROUPS[number][number];
export type RuleSection = typeof RULE_GROUPS[number][number];

/** The same, one section after another: the order both surfaces are held to. */
export const HOLDING_SECTIONS: readonly HoldingSection[] = HOLDING_GROUPS.flat();
export const RULE_SECTIONS: readonly RuleSection[] = RULE_GROUPS.flat();

/** The headings a section carries where it has one, sentence case (part H), the same on both. */
export const SECTION_HEADINGS: Partial<Record<HoldingSection | RuleSection, string>> = {
  schedule: "Exit schedule",
  rules: "Rules",
};
