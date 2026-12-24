/** Adding one contract (#331, ADR 0023): a Monitor on a single Contract — any of its six fields,
 *  either direction, either compare — and, if it is held, the lone-contract holding it warns about.
 *  Drawn where the spread form is, on the desk's panel and in the phone's Add sheet, chosen above
 *  it (`AddSpread.tsx`), so either arrangement can do what the other can.
 *
 *  What a save posts is `contract.ts`'s: a spread of ONE leg through `POST /spreads`, the spread
 *  form's own route, in one request — all of it or none, with that route's strict live probe, its
 *  linking and what it keeps beside its rule (#501). A refusal — the draft's own or the service's — is said beside the box
 *  it is about, or by the button that was pressed, inside the form as the spread form says one.
 */
import { useEffect, useId, useRef, useState } from "react";

import { addSpreads, type Added, type Monitor } from "./shared/api";
import { SideSign } from "./shared/Legs";
import { Button } from "@/components/ui/button";
import {
  CONTRACT_FIELDS, contractBody, contractName, contractNote, contractKeeps, contractPreview, contractTakesOver,
  contractSaveWords, refusalSpot, thresholdFault, type ContractDraft, type ContractSpot,
} from "./contract";
import { ruleField, ruleWords, shortRule } from "./needs";
import { ShortWords } from "./RuleWords";
import { DraftPreview } from "./Payoff";
import { DirectionButton } from "./DirectionButton";
import { offerTie, StrikeOffer, useStrikeOffers } from "./StrikeOffer";
import { strikeFault } from "./strikes";
import { ExpiryField } from "./ExpiryField";
import { HoldOrWatch } from "./HoldOrWatch";
import { InfoNote } from "./shared/InfoLabel";
import { TakeOver } from "./TakeOver";
import { ALL_OR_NONE, type HeldLegs } from "./add";
import { rawError } from "./shared/errors";
import { ErrorWords } from "./shared/ErrorWords";

export function AddContract({
  privacy, monitors, holdings, spx, spxReason, onSaved, onCancel, autoFocus, today, draft, setDraft, saving, setSaving, prefilled,
  footerId,
}: {
  /** the id the footer carries, which describes the sheet it is drawn in (2026-11-16) */
  footerId?: string;
  privacy: boolean;
  /** the open holdings, or null where they are not valued: what a held save takes over (#408) */
  holdings: HeldLegs[] | null;
  /** every rule, as `/monitors` gave them: what a held contract keeps beside its own or attaches is read from these */
  monitors: Monitor[];
  spx: number | null;
  spxReason: string | null;
  onSaved: (added: Added) => void;
  onCancel: () => void;
  autoFocus?: boolean;
  /** opened from a watch rule (#408): the focus goes to the Entry, the contract being there already */
  prefilled?: boolean;
  /** the New York trading day: an expiry before it has passed, and Opened may not be after it */
  today: string;
  /** kept by the caller, so switching to a spread and back loses nothing typed */
  draft: ContractDraft;
  setDraft: (d: ContractDraft) => void;
  /** a save in flight, held by the caller for both forms, so neither can send a second */
  saving: boolean;
  setSaving: (s: boolean) => void;
}) {
  const [error, setError] = useState<{ text: string; at: ContractSpot } | null>(null);
  const id = useId();
  const expiry = useRef<HTMLInputElement>(null);
  const entry = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus) (prefilled && draft.held ? entry : expiry).current?.focus();
    // on opening only
  }, [autoFocus]);
  // a refusal said beside its box is brought into sight: Save, at the sheet's foot, may be pressed with
  // the box scrolled away
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (error) form.current?.querySelector(".nx-add-error")?.scrollIntoView?.({ block: "nearest" });
  }, [error]);
  const offers = useStrikeOffers(form);
  const set = (change: Partial<ContractDraft>) => { setDraft({ ...draft, ...change }); setError(null); };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const out = contractBody(draft, today);
    if ("error" in out) {
      // one not a multiple of 25 is said with what to use instead, and only there
      if (strikeFault(draft.strike, draft.given) && out.at === "strike") { setError(null); offers.refuse(); }
      else setError({ text: out.error, at: out.at });
      return;
    }
    if (saving) return;
    setSaving(true);
    try {
      onSaved(await addSpreads(out.body));
    } catch (err: unknown) {
      const text = rawError(err);
      setError({ text, at: refusalSpot(text) });
    } finally {
      setSaving(false);
    }
  };

  // the threshold the route would refuse, said beside the box as it is typed (CLAUDE.md: Alarms)
  const fault = thresholdFault(draft.compare, draft.threshold);
  const errorId = (spot: ContractSpot) => `${id}-${spot}-error`;
  /** the props that tie a box to what is said about it */
  const tie = (spot: ContractSpot) => error?.at === spot
    ? { "aria-invalid": true, "aria-describedby": errorId(spot) } : {};
  const said = (spot: ContractSpot) => error?.at === spot
    ? <div id={errorId(spot)} className="nx-add-error" role="alert"><ErrorWords raw={error.text} /></div> : null;
  const thresholdTie = error?.at === "threshold" ? tie("threshold")
    : fault && (draft.rule || !draft.held) ? { "aria-invalid": true, "aria-describedby": `${id}-fault` } : {};

  const box = `${id}-strike`;
  const step = offers.typing === "strike" ? null : strikeFault(draft.strike, draft.given);

  const held = draft.held;
  // a watched contract always has its rule: with none it would record nothing
  const ruleOn = draft.rule || !held;
  const keeping = contractKeeps(draft, monitors);
  const type = draft.option_type.toLowerCase();
  const typed = draft.threshold.trim() || "…";
  // drawn short (#388), said in words
  const words = `${draft.strike.trim() || "…"} ${type} `
    + shortRule({ field: draft.field, combo: false, compare: draft.compare, direction: draft.direction, threshold: typed });
  const wordsFull = `${draft.strike.trim() || "…"} ${type} `
    + ruleWords(draft.field, false, draft.compare, draft.direction, typed);
  const preview = contractPreview(draft);
  return (
    <form ref={form} className="nx-add nx-add-contract" aria-label="add one contract" onSubmit={(e) => void save(e)}
          data-poll="hold" noValidate>
      <div className="nx-add-row">
        <HoldOrWatch held={held} onHeld={(h) => set({ held: h })} />
      </div>
      <div className="nx-add-card nx-add-dates">
        <ExpiryField value={draft.expiry} today={today} inputRef={expiry}
                     errorId={error?.at === "expiry" ? errorId("expiry") : undefined}
                     onChange={(day) => set({ expiry: day })} />
        {/* what is wrong with a date, under its own line */}
        {said("expiry")}
        {held ? (
          <div className="nx-add-field nx-add-date">
            <input type="date" aria-label="opened" value={draft.opened} {...tie("opened")}
                   onChange={(e) => set({ opened: e.target.value })} />
            <span className="nx-add-labelled">
              opened
              <InfoNote about="opened">the New York trading day</InfoNote>
            </span>
          </div>
        ) : null}
        {said("opened")}
      </div>

      <div className="nx-add-contract-group">
        <fieldset className="nx-add-card nx-add-spread">
          <legend>the contract</legend>
          <div className="nx-add-fields">
            <div className="nx-add-row">
              <div className="nx-seg" role="group" aria-label="type">
                {(["PUT", "CALL"] as const).map((t) => (
                  <button key={t} type="button" data-type={t} aria-pressed={draft.option_type === t}
                          onClick={() => set({ option_type: t })}>{t}</button>
                ))}
              </div>
              <label className="nx-add-field nx-add-strike">
                <span>strike</span>
                <input id={box} aria-label="strike" inputMode="decimal" value={draft.strike} autoComplete="off"
                       {...tie("strike")} {...offerTie(box, step !== null)} onBlur={() => offers.leave("strike")}
                       onChange={(e) => { offers.typed("strike"); set({ strike: e.target.value }); }} />
              </label>
            </div>
            {said("strike")}
            {step ? <StrikeOffer id={box} of="strike" fault={step} refused={offers.refused} onTake={(k) => set({ strike: k })} /> : null}
            {held ? (
              <>
                <div className="nx-add-row">
                  <div className="nx-seg" role="group" aria-label="side">
                    {/* − and +, the book's notation, named and titled by the word (2026-11-16) */}
                    {(["short", "long"] as const).map((s) => (
                      <button key={s} type="button" data-side={s} aria-pressed={draft.side === s} aria-label={s} title={s}
                              onClick={() => set({ side: s })}><SideSign side={s} /></button>
                    ))}
                  </div>
                  <label className="nx-add-field nx-add-entry">
                    <span>{`entry ${draft.side === "short" ? "received" : "paid"}, per contract`}</span>
                    <input ref={entry} aria-label="entry" inputMode="decimal" value={draft.entry} autoComplete="off"
                           placeholder={draft.side === "short" ? "received" : "paid"} {...tie("entry")}
                           onChange={(e) => set({ entry: e.target.value })} />
                  </label>
                  <label className="nx-add-field nx-add-count">
                    <span>contracts</span>
                    {/* the count is hidden under privacy, as the dollars it multiplies are (ADR 0023) */}
                    <input aria-label="contracts" inputMode="numeric" value={draft.contracts}
                           className={privacy ? "nx-private" : undefined} data-private={privacy ? "" : undefined}
                           autoComplete="off" {...tie("contracts")} onChange={(e) => set({ contracts: e.target.value })} />
                  </label>
                </div>
                {said("entry")}
                {said("contracts")}
                <label className="nx-add-field nx-add-name">
                  <span>name</span>
                  <input aria-label="name" value={draft.name} autoComplete="off" {...tie("name")}
                         placeholder={namePlaceholder(draft)}
                         onChange={(e) => set({ name: e.target.value })} />
                </label>
                {said("name")}
              </>
            ) : null}
          </div>
        </fieldset>

        <div className="nx-add-card nx-add-rules" role="group" aria-label="its rule" data-on={ruleOn ? "" : undefined}>
          <h4 className="nx-add-h">rule</h4>
          <div className="nx-add-monitor" data-kind={held ? "alarm" : "entry"}>
            {held ? (
              <button type="button" role="switch" aria-checked={draft.rule}
                      className="nx-add-switch" onClick={() => set({ rule: !draft.rule })}>
                <span className="nx-add-track" aria-hidden="true" />
                {/* its name, said to a reader: "on" alone said nothing of what was on (review of #415) */}
                <span className="sr-only">{draft.rule ? "rule on" : "rule off"}</span>
              </button>
            ) : null}
            <p className="nx-add-sentence" data-testid="contract-draft" aria-live="polite">{ruleOn ? <ShortWords short={words} full={wordsFull} /> : "no rule: the holding alone"}</p>
          </div>
          <div className="nx-add-rule-fields">
            <label className="nx-add-field">
              <span>what it watches</span>
              <select aria-label="what it watches" disabled={!ruleOn} value={draft.field} {...tie("field")}
                      onChange={(e) => set({ field: e.target.value })}>
                {CONTRACT_FIELDS.map((f) => <option key={f} value={f}>{ruleField(f)}</option>)}
              </select>
            </label>
            {/* one button, as the spread form's rules choose it */}
            <div className="nx-add-field">
              <span aria-hidden="true">direction</span>
              <DirectionButton of="direction" value={draft.direction} disabled={!ruleOn}
                               onChange={(d) => set({ direction: d })} />
            </div>
            <label className="nx-add-field">
              <span>compare</span>
              <select aria-label="compare" disabled={!ruleOn} value={draft.compare}
                      onChange={(e) => set({ compare: e.target.value as ContractDraft["compare"] })}>
                <option value="abs">its size, |x|</option>
                <option value="signed">signed</option>
              </select>
            </label>
            <label className="nx-add-field">
              <span>threshold</span>
              <input aria-label="threshold" disabled={!ruleOn} inputMode="decimal" value={draft.threshold} autoComplete="off"
                     {...thresholdTie} onChange={(e) => set({ threshold: e.target.value })} />
            </label>
          </div>
          {said("field")}
          {error?.at === "threshold" ? said("threshold")
            : fault && ruleOn ? <p id={`${id}-fault`} className="nx-add-warn" role="status">{fault}</p> : null}
          <TakeOver held={held} kept={keeping.kept} attached={keeping.attached} taking={contractTakesOver(draft, monitors, holdings)} />
        </div>

        {held ? (
          <div className="nx-add-card nx-add-payoff">
            <DraftPreview subject={`${id}-contract`} draft={preview} spx={spx} spxReason={spxReason}
                          blank="type the strike"
                          note={contractNote(draft)} />
          </div>
        ) : null}
      </div>

      {/* in sight however far the form is scrolled: Save, a refusal of it, and what the sheet is
          described by stay at the sheet's foot (the owner, 2026-12-23) */}
      <div className="nx-add-actions">
        {said("form")}
        {/* the one footer, held or watched: "Watch it" already says a watched one records no holding */}
        <p id={footerId} className="nx-meta nx-add-says">{ALL_OR_NONE}</p>
        <div className="nx-add-buttons">
          <Button type="submit" disabled={saving}>{saving ? "saving…" : contractSaveWords(draft)}</Button>
          <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
        </div>
      </div>
    </form>
  );
}

/** The name a blank box takes: the strike as the number it parses to, as the save will name it. */
function namePlaceholder(d: ContractDraft): string {
  const t = d.strike.trim();
  const n = /^[+-]?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN;
  return n > 0 ? contractName(d.expiry, d.option_type, n) : "name";
}
