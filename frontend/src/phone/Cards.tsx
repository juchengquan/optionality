/** The phone's cards (ADR 0023, arrangement B): one per held spread, one per watched spread, and
 *  the rules that are switched off. Each card is ONE target — a tap anywhere opens its detail
 *  sheet — and carries `data-ref`, as each rule inside it does, so a needs-you banner can lead to
 *  it (NeedsLine.tsx: `reveal`). */
import { Fragment } from "react";
import { OctagonAlert } from "lucide-react";

import type { Entry, Holding, Monitor } from "../shared/api";
import { heldLeg, namesItsLegs, signedLeg } from "../shared/format";
import { Leg, Legs } from "../shared/Legs";
import { Chip, Money } from "../Book";
import { LEVEL_WORDS, levelWords } from "../levels";
import { Glyph } from "../NeedsLine";
import { entryName, fieldWords, monitorName, type CardFigure } from "../needs";
import { reasonWhy } from "../shared/groups";
import { RuleWords } from "../RuleWords";
import { alsoWords, drawnUnder, ownRule, type Elsewhere, type PlacedHolding } from "../placement";
import { mutedWords, shortDeltas, shortDeltaWords } from "./figures";
import { percent, points } from "../shared/numbers";
import { ruleState } from "./state";
import { HoldingStrip, StrikeStrip } from "../StrikeStrip";
import { MonitorControls } from "../MonitorEdit";
import { ruleOfMonitor } from "../edit";
import { stripOfEntry } from "../strip";
import { HELD, moreSerious, ruleCells, rowState } from "../desk/columns";

/** Whether a card's value is a held spread's cost to close, as its desk row reads it (`heldSpread`). */
const heldSpreadValue = (e: Entry, overlap: string | null) => Boolean(e.legs) && e.held && !overlap;

/** The button that makes a whole card one target. It is drawn over the card, so the card's text
 *  stays text to a screen reader and the button says what a tap does. */
function OpenCard({ name, onOpen }: { name: string; onOpen: () => void }) {
  return <button type="button" className="nxp-open" aria-label={`details of ${name}`} onClick={onOpen} />;
}

/** A Level reached is attention, drawn as attention is: a filled chip with a glyph — outside the
 *  session saying which valuation it is from (`levelWords`, #354, #371). */
export function LevelChip({ holding, session, short = false }: {
  holding: Holding; session: boolean;
  /** the Level alone, on a card's head (the owner, 2026-11-17): when it was valued is the sheet's to say */
  short?: boolean;
}) {
  const level = holding.schedule?.reached ?? null;
  if (!level) return null;
  const kind = level === "stop" ? "stop" : "target";
  return (
    <span className="nx-chip" data-kind={kind}>
      <Glyph kind={kind} />{short ? LEVEL_WORDS[kind] : levelWords(kind, holding, session)}
    </span>
  );
}

/** One rule as a line: what it watches in its own sentence, and its state's chip when it has one. */
export function RuleLine({ entry, marked = true, own = false, within, children, drawn }: {
  entry: Entry;
  /** the name of the card or sheet the line sits in: a rule's name is not drawn where it is that
   *  name — "1231_8050" under 1231_8050's own heading (2026-11-17) — and stays where it is a leg's */
  within?: string;
  /** the rule a sheet is OF: its chip and its fault are the sheet's level section's, said once
   *  (review of #420) */
  own?: boolean;
  /** drawn under the rule: the sheet's controls for it (#292) */
  children?: React.ReactNode;
  /** whether a banner may lead here: on the page yes, in the sheet no, or a banner tapped while
   *  the sheet is open would find the copy in the sheet rather than the card */
  marked?: boolean;
  /** the figures the card itself draws of this rule's field: the line leaves one of them out when
   *  it is the rule's own current figure (`cardShortSentence`, 2026-12-23). The sheet passes none. */
  drawn?: readonly CardFigure[];
}) {
  const state = ruleState(entry);
  return (
    <li className="nxp-rule" data-ref={marked ? entry.id : undefined} data-state={state ?? "calm"}>
      {entryName(entry) === within ? null : <span className="nxp-rule-name">{entryName(entry)}</span>}
      <span className="nxp-sentence"><RuleWords entry={entry} drawn={drawn} /></span>
      {state && !own ? <Chip state={state} /> : null}
      {entry.error && !own ? <span className="nxp-error">{entry.error}</span> : null}
      {children}
    </li>
  );
}

export function HoldingCard({ placed, privacy, session, onOpen, spxSaid = false }: {
  placed: PlacedHolding; privacy: boolean; session: boolean;
  onOpen: () => void;
  /** the page says why SPX is not current, once (the SPX pill's asterisk, `ReferencePills`): the strip marks it rather than says it */
  spxSaid?: boolean;
}) {
  const { holding, rules } = placed;
  // its own rule first, then the rest drawn here: one drawn under an earlier holding is a note
  const own = ownRule(holding, rules);
  const lines = [...(own ? [own] : []), ...drawnUnder(rules, placed.elsewhere, own)];
  // a name that only spells out its expiry and strikes draws the legs themselves as its title
  // (the owner, 2026-12-23)
  const legsTitle = namesItsLegs(holding.name, holding.legs);
  // the most serious of its Level, its own rule and every other rule drawn on the card (the owner,
  // 2026-11-17): the card is all of them at once, where the desk gives each other rule its own row
  const state = lines.reduce((worst, r) => moreSerious(worst, ruleState(r) ?? "calm"),
    rowState({ kind: "holding", holding, rules }));
  return (
    <article className="nxp-card nxp-holding" data-ref={holding.id} data-state={state}>
      {/* "held" in its name, to a reader as on screen: the one book draws watches beside it (2026-11-17) */}
      <OpenCard name={`${holding.name} ${HELD}`} onOpen={onOpen} />
      <header className="nxp-head">
        {legsTitle
          ? <><span className="nxp-name nxp-title-legs"><Legs legs={holding.legs.map(heldLeg)} /></span>{" "}
              <span className="nx-held" data-held="">{HELD}</span></>
          : <span className="nxp-name">{holding.name}{" "}<span className="nx-held" data-held="">{HELD}</span></span>}
        {/* no DTE here: its expiry's heading says it, once (part K) */}
        {/* its Level in its head, as a watched card's state (the owner, 2026-11-17) */}
        <LevelChip holding={holding} session={session} short />
        {legsTitle ? null : <span className="nxp-legs nxp-legs-line"><Legs legs={holding.legs.map(heldLeg)} /></span>}
      </header>
      {/* the P&L as the hero, its captured share beside it and the cost to close smaller at its right
          (the owner, 2026-12-23): the short Δ lives on the strip's labels and the pace gap in the sheet */}
      <div className="nxp-hero">
        <Money value={holding.pnl} privacy={privacy} />
        <span className="nxp-hero-sub">{`· ${percent(holding.captured)}`}</span>
        <HeroCost holding={holding} />
      </div>
      <HoldingStrip holding={holding} reasonSaid={spxSaid} />
      {lines.length > 0 ? <ul className="nxp-rules">{lines.map((r) => (
        <RuleLine key={r.id} entry={r} within={holding.name}
                  drawn={r === own ? [{ field: "mid_price", text: points(holding.cost_to_close) }] : undefined} />
      ))}</ul> : null}
      <AlsoNotes elsewhere={placed.elsewhere} />
    </article>
  );
}

/** The cost to close, smaller at the hero's right: against the entry as `4.40 / 2.00`, the cost
 *  tinted gain or loss against it and the entry muted — no "close / entry" words on screen — or
 *  `4.40 to close` where no entry was recorded; a dash where the service could not price it
 *  (the owner, 2026-12-23). Said in words to a reader either way. */
function HeroCost({ holding }: { holding: Holding }) {
  const cost = points(holding.cost_to_close);
  if (holding.entry === null) {
    const words = `cost to close ${cost}`;
    return (
      <span className="nxp-hero-cost" title={words}>
        <span className="sr-only">{words}</span>
        <span aria-hidden="true">{cost}{" "}<span className="nxp-cost-words">to close</span></span>
      </span>
    );
  }
  const entry = points(holding.entry);
  const words = `cost to close ${cost}, entry ${entry}`;
  const diff = holding.cost_to_close === null ? null : holding.entry - holding.cost_to_close;
  const outcome = diff === null || diff === 0 ? undefined : diff > 0 ? "gain" : "loss";
  return (
    <span className="nxp-hero-cost" title={words}>
      <span className="sr-only">{words}</span>
      <span aria-hidden="true">
        <span data-outcome={outcome}>{cost}</span><span className="nxp-entry">{` / ${entry}`}</span>
      </span>
    </span>
  );
}

/** A watched spread — or a single contract, or a rule on something held that no drawn holding
 *  owns — with its value and Δ as its desk row writes them (part K; out of the session a watchlist
 *  row's value is its last in-session price and when, #400), its rule's sentence with its arrowed
 *  distance and the rules that sit under it. What a spread that partly overlaps a holding shares (#346)
 *  is said in its sheet, not on its card (the owner, 2026-11-17). */
export function RuleCard({ entry, overlap = null, onOpen, spxSaid = false }: {
  entry: Entry; overlap?: string | null; onOpen: () => void;
  /** as `HoldingCard`'s */
  spxSaid?: boolean;
}) {
  const state = ruleState(entry);
  const cells = ruleCells(entry, overlap);
  const name = entryName(entry);
  const legsTitle = entry.legs ? namesItsLegs(name, entry.legs) : false;
  return (
    <article className="nxp-card nxp-watch" data-ref={entry.id} data-state={state ?? "calm"}>
      <OpenCard name={name} onOpen={onOpen} />
      <header className="nxp-head">
        {legsTitle
          ? <span className="nxp-name nxp-title-legs"><Legs legs={entry.legs!.map(signedLeg)} /></span>
          : <span className="nxp-name">{name}</span>}
        {state ? <Chip state={state} /> : null}
        {entry.legs && !legsTitle
          ? <span className="nxp-legs nxp-legs-line"><Legs legs={entry.legs.map(signedLeg)} /></span> : null}
      </header>
      <dl className="nxp-facts nxp-watch-figs">
        <div data-value=""><dt>{heldSpreadValue(entry, overlap) ? "cost to close" : "value"}</dt><dd>{cells.value}</dd></div>
        <div data-delta=""><dt>Δ</dt><dd>{cells.delta}</dd></div>
      </dl>
      {entry.legs ? <StrikeStrip strip={stripOfEntry(entry)!} reasonSaid={spxSaid} /> : null}
      {/* its rule last, under the strip, in the list a holding's card draws its rules in (the owner,
          2026-11-17): its own, so the chip stays in the head, and unmarked, so a banner still leads
          to the card, the rule's one place */}
      <ul className="nxp-rules">
        <RuleLine entry={entry} own marked={false} within={name}
                  drawn={[{ field: "mid_price", text: cells.value }, { field: "option_delta", text: cells.delta }]}>
          {entry.error ? <span className="nxp-error">{entry.error}</span> : null}
        </RuleLine>
      </ul>
    </article>
  );
}

/** A rule met again on a second card (the owner, 2026-11-17): a quiet note naming where its line
 *  is, never a second line — no `data-ref`, so a banner leads to the one place it is drawn. */
function AlsoNotes({ elsewhere }: { elsewhere: Elsewhere[] | undefined }) {
  if (!elsewhere?.length) return null;
  return <>{elsewhere.map((e) => <p key={e.entry.id} className="nxp-meta nxp-also" data-also="">{alsoWords(e)}</p>)}</>;
}

/** The rules that are off: a quarantine is a fault the service declared, so it carries the fault
 *  chip; a muted rule is somebody's choice or the calendar, so it is drawn quietly. */
export function OffList({ quarantined, muted }: { quarantined: Monitor[]; muted: Monitor[] }) {
  return (
    <ul className="nxp-off">
      {quarantined.map((m) => (
        <li key={m.id} className="nxp-card" data-monitor={m.id} data-state="quarantined">
          <span className="nxp-name">{monitorName(m)}</span>
          <span className="nxp-sentence">{fieldWords(m.field)}</span>
          <span className="nx-chip" data-attention="fault"><OctagonAlert aria-hidden="true" />quarantined</span>
          <span className="nxp-meta">{reasonWhy(m.disabled_reason)}</span>
          <MonitorControls rule={ruleOfMonitor(m)} served={null} />
        </li>
      ))}
      {muted.map((m) => (
        <li key={m.id} className="nxp-card" data-monitor={m.id} data-state="muted">
          <span className="nxp-name">{monitorName(m)}</span>
          <span className="nxp-sentence">{fieldWords(m.field)}</span>
          <span className="nxp-meta">{mutedWords(m.disabled_reason)}</span>
          <MonitorControls rule={ruleOfMonitor(m)} served={null} expiredSaid={m.disabled_reason === "expired"} />
        </li>
      ))}
    </ul>
  );
}

/** Each short leg's delta, the leg named in its type's colour and bold as a short leg is (#391),
 *  where a holding has more than one; the one figure alone where it has one. */
export function ShortDeltaWords({ holding, quotes, monitors }: { holding: Holding; quotes: Entry[]; monitors: Monitor[] }) {
  const said = shortDeltaWords(shortDeltas(holding, quotes, monitors));
  if (typeof said === "string") return <>{said}</>;
  return (
    <>
      {said.map((d, i) => (
        <Fragment key={`${d.leg.option_type}${d.leg.strike}`}>
          {i > 0 ? " · " : null}<Leg leg={{ ...d.leg, short: true }} form="name" />{d.words}
        </Fragment>
      ))}
    </>
  );
}
