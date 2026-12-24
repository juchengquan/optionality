/** A holding's or a rule's detail, section by section in the ONE order `sections.ts` gives, drawn by
 *  the desk's inspector and the phone's sheet alike (the owner's standard of 2026-11-16, part J; ADR
 *  0023). Each surface passes only what is its own — its chip, its strip, how it draws a rule line —
 *  and its class names; the sections, their order, their headings and their words are here, once.
 *
 *  Every section is drawn inside a `data-section` wrapper with its key, which is what
 *  `NextDetailOrder.test.tsx` reads on both surfaces.
 */
import type { ReactNode } from "react";

import type { Entry, Holding, Monitor } from "./shared/api";
import { DASH, heldLeg, signedLeg } from "./shared/format";
import { CardHead, HoldingHero, RuleHero } from "./CardFace";
import { levelWhen } from "./levels";
import { HoldingActions, type HoldingWrites } from "./HoldingActions";
import { HoldingPayoff, WatchedPayoff } from "./Payoff";
import { OnPaceNote, PaceExplained } from "./PaceExplained";
import { manageBy, paceOutcome, paceWords } from "./pace";
import { entryName } from "./needs";
import { RulesWithAdd } from "./AddRule";
import { structureOfEntry, structureOfHolding } from "./add-rule";
import { useWatchedActions } from "./WatchedActions";
import { RuleFigures } from "./RuleFigures";
import { HistoryOnDemand } from "./HistoryOnDemand";
import { ShortDeltaWords } from "./phone/Cards";
import { StrikeStrip } from "./StrikeStrip";
import { stripDraws, stripOfEntry, stripOfHolding } from "./strip";
import { figureOf, percent, points } from "./shared/numbers";
import { POSITION_GREEKS, SHORT_DELTA } from "./shared/words";
import { writtenDate } from "./shared/times";
import { AttentionChip } from "./AttentionChip";
import { attentionOf } from "./desk/columns";
import { ruleState } from "./phone/state";
import { RawDetails } from "./shared/ErrorWords";
import { rawReason } from "./shared/errors";
import { HOLDING_GROUPS, RULE_GROUPS, SECTION_HEADINGS, type HoldingSection, type RuleSection } from "./sections";

type Surface = "desk" | "phone";

/** The class names each surface draws its parts in, so each looks like the rest of it. */
const CLASSES: Record<Surface, { facts: string; meta: string; heading: string; rules: string }> = {
  desk: { facts: "nxd-kv", meta: "nx-meta", heading: "nxd-h", rules: "nxd-rules" },
  phone: { facts: "nxp-facts", meta: "nxp-meta", heading: "nxp-h", rules: "nxp-rules" },
};

/** The line under a holding's name: its expiry in prose, its DTE once, and the day it was opened in
 *  prose (part F) — never ISO. */
export function holdingMeta(h: Pick<Holding, "strike_date" | "dte" | "opened_at">): string {
  return `${writtenDate(h.strike_date)} · ${h.dte} DTE · ${h.opened_at ? `opened ${writtenDate(h.opened_at)}` : "Opened not recorded"}`;
}

/** The line under a rule's name: its expiry in prose and its DTE. */
export function ruleMeta(e: Pick<Entry, "strike_date" | "dte">): string {
  return `${writtenDate(e.strike_date)} · ${e.dte} DTE`;
}

/** The head of a detail, which is its card's in the book (the owner, 2026-12-24): the same title, tag
 *  and chip, the chip in its short words; when its Level was valued is under the P&L. */
type DetailHeading = (className: string, words: ReactNode) => ReactNode;

export function HoldingHead({ holding, rules, heading }: { holding: Holding; rules: Entry[]; heading: DetailHeading }) {
  const level = attentionOf({ kind: "holding", holding, rules });
  return <CardHead name={holding.name} legs={holding.legs.map(heldLeg)} held heading={heading}
                   chip={level ? <AttentionChip kind={level} /> : null} />;
}

export function RuleHead({ entry, heading }: { entry: Entry; heading: DetailHeading }) {
  const state = ruleState(entry);
  return <CardHead name={entryName(entry)} legs={entry.legs ? entry.legs.map(signedLeg) : null} heading={heading}
                   chip={state ? <AttentionChip kind={state} /> : null} />;
}

/** A figure: its label, what it says, the outcome its value is drawn in, if any, and what it means, behind
 *  an icon beside its label. */
type Fact = [string, ReactNode, ("loss" | "gain" | null)?, ReactNode?];

function Facts({ surface, items, label }: { surface: Surface; items: Fact[]; label?: string }) {
  return (
    <dl className={CLASSES[surface].facts} aria-label={label}>
      {items.map(([k, v, outcome, note]) => (
        <div key={k}>
          <dt className={note ? "nx-noted" : undefined}>{note ? <span>{k}</span> : k}{note}</dt>
          <dd data-outcome={outcome ?? undefined}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Heading({ surface, of }: { surface: Surface; of: HoldingSection | RuleSection }) {
  const words = SECTION_HEADINGS[of];
  return words ? <h4 className={CLASSES[surface].heading}>{words}</h4> : null;
}

/** The sections drawn, in the list's order, each in its marked wrapper and each group in its own, which
 *  the phone draws as a card and the desk parts by a hairline; one with nothing is left out. */
function inGroups<K extends string>(groups: readonly (readonly K[])[], drawn: Record<K, ReactNode>): ReactNode {
  return groups.map((group) => {
    const shown = group.filter((k) => drawn[k] !== null && drawn[k] !== undefined && drawn[k] !== false);
    return shown.length === 0 ? null : (
      <div key={group[0]} className="nx-group" data-group={group[0]}>
        {shown.map((k) => <div key={k} className="nx-section" data-section={k}>{drawn[k]}</div>)}
      </div>
    );
  });
}

export function HoldingSections({
  surface, holding, rules, quotes, monitors, privacy, session, strip, ruleLine, writes, extra,
}: {
  surface: Surface;
  holding: Holding;
  /** the enabled rules placed under it */
  rules: Entry[];
  quotes: Entry[];
  monitors: Monitor[];
  privacy: boolean;
  session: boolean;
  /** its strike strip, as the surface draws it (the desk's joins a bracketed partner's) */
  strip: ReactNode;
  /** a rule line with its controls, as the surface draws one, with how far it has come toward its
   *  threshold. `own` is the rule the detail is OF, whose chip and fault its level section says
   *  once (review of #420) */
  ruleLine: (e: Entry, own: boolean) => ReactNode;
  writes?: HoldingWrites;
  /** drawn at the end of the level section: the desk's link to a condor's other spread */
  extra?: ReactNode;
}) {
  const c = CLASSES[surface];
  const s = holding.schedule;
  const g = holding.greeks;
  const manage = manageBy(holding);
  // its Level or its Manage-by is the head's chip; which valuation that is from is said here (#354)
  const when = attentionOf({ kind: "holding", holding, rules }) ? levelWhen(holding, session) : null;
  const drawn: Record<HoldingSection, ReactNode> = {
    level: (
      <>
        <HoldingHero holding={holding} privacy={privacy} surface={surface} />
        {when ? <p className={c.meta} data-level-when="">{when}</p> : null}
        {extra}
      </>
    ),
    strip,
    payoff: <HoldingPayoff holding={holding} privacy={privacy} spxSaid={stripDraws(stripOfHolding(holding))}
                           folded={surface === "phone"} />,
    figures: (
      <Facts surface={surface} label="figures" items={[
        ["cost to close", points(holding.cost_to_close)],
        ["entry", points(holding.entry)],
        ["captured", percent(holding.captured)],
        // privacy hides the count too: contracts × points × the contract size is the money it hides
        ["contracts", privacy ? "×•••" : `×${holding.contracts}`],
        [SHORT_DELTA, <ShortDeltaWords holding={holding} quotes={quotes} monitors={monitors} />],
        ...POSITION_GREEKS.map(([k, label]): Fact => [label, figureOf(k, g[k])]),
      ]} />
    ),
    schedule: (
      <>
        <Heading surface={surface} of="schedule" />
        {s ? (
          <Facts surface={surface} label="exit schedule" items={[
            ["target", points(s.target)],
            ["stop", points(s.stop)],
            ["on pace", points(s.on_pace), null, <OnPaceNote holding={holding} />],
            ["pace gap", paceWords(s.pace_gap), paceOutcome(s.pace_gap)],
            ["manage-by", <>{manage.text}{manage.detail ? <span className="nx-detail">{` ${manage.detail}`}</span> : null}</>],
            ["target on decay alone", s.target_dte === null ? DASH : `${s.target_dte} DTE`],
          ]} />
        ) : <p className={c.meta}>no schedule — Opened not recorded</p>}
      </>
    ),
    pace: s ? <PaceExplained holding={holding} /> : null,
    rules: (
      <RulesWithAdd key={holding.id} heading={<Heading surface={surface} of="rules" />} on={structureOfHolding(holding, rules, monitors)}
                    label={holding.name} of={{ holding }} listed={rules.map((r) => r.id)}>
        {rules.length > 0
          ? <ul className={c.rules}>{rules.map((r) => ruleLine(r, false))}</ul>
          : <p className={c.meta}>no rule on it</p>}
      </RulesWithAdd>
    ),
    actions: writes ? (
      <HoldingActions key={holding.id} holding={holding} monitors={monitors} rules={rules} privacy={privacy} writes={writes} />
    ) : null,
    // open from the start outside the session and shut in it (#372, #374): read when the detail
    // opens, which is keyed by the holding, so the session decides how the NEXT one opens
    history: <HistoryOnDemand holding={holding} defaultOpen={!session} />,
  };
  return <>{inGroups(HOLDING_GROUPS, drawn)}</>;
}

export function RuleSections({
  surface, entry, quotes, overlap, session, ruleLine,
}: {
  surface: Surface;
  entry: Entry;
  /** every rule on, for the others on the same spread or contract */
  quotes: Entry[];
  /** what a watchlist spread shares with a holding it partly overlaps (#346) */
  overlap: string | null;
  session: boolean;
  ruleLine: (e: Entry, own: boolean) => ReactNode;
}) {
  const c = CLASSES[surface];
  const actions = useWatchedActions(entry);
  // every rule on what this row watches: the book draws each as a row of its own, and one added here must
  // be seen here. A combo name means one structure and a code one contract, so the code is enough. This
  // row's own is first: the palette's "Edit the selected rule" opens the first
  const rules = [entry, ...quotes.filter((q) => q.code === entry.code && q.id !== entry.id)];
  // a combo drawn in the watchlist because it names a contract its holding does not hold is a
  // watched spread here too (#346): its note says what it shares, in place of "on something held"
  const watched = !entry.held || Boolean(overlap);
  const drawn: Record<RuleSection, ReactNode> = {
    level: (
      <>
        <RuleHero entry={entry} overlap={overlap} surface={surface} />
        {overlap ? null : <p className={c.meta}>{entry.held ? "on something held" : "watch only"}</p>}
        {overlap ? <p className={`${c.meta} nx-overlap`} data-overlap="">{overlap}</p> : null}
        {/* the fault in plain words, what was served one tap away (part N) */}
        {entry.error ? <div className="nx-why">{entry.error}<RawDetails plain={entry.error} raw={rawReason(entry, "error")} /></div> : null}
      </>
    ),
    strip: entry.legs ? <StrikeStrip strip={stripOfEntry(entry)!} /> : null,
    payoff: entry.legs && watched ? (
      <WatchedPayoff entry={entry} session={session} spxSaid={stripDraws(stripOfEntry(entry))} folded={surface === "phone"} />
    ) : null,
    // every figure of its contract or combo, the reason beside each dash (#332), but a watched row's
    // value and Δ, which its main line says (2026-12-24). What it watches, and whether by its size,
    // is said by its rule below, `price ≥ 6.00`, and not here (2026-12-24)
    figures: <RuleFigures entry={entry} held={entry.held && !overlap} underMain={watched} className={c.facts} />,
    rules: (
      <RulesWithAdd key={entry.id} heading={<Heading surface={surface} of="rules" />} on={structureOfEntry(entry)}
                    label={entryName(entry)} of={{ entry }} listed={rules.map((r) => r.id)}>
        <ul className={c.rules}>{rules.map((r) => ruleLine(r, r.id === entry.id))}</ul>
      </RulesWithAdd>
    ),
    actions,
    // a watched row's daily closes (#402), opened as a holding's history is (#372)
    history: watched ? <HistoryOnDemand watched={entry} defaultOpen={!session} /> : null,
  };
  return <>{inGroups(RULE_GROUPS, drawn)}</>;
}
