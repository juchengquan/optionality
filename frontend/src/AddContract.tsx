/** Adding one contract (#331, ADR 0023): the Monitors on a single Contract — any of its six fields,
 *  either direction, either compare — and, if it is held, the lone-contract holding they warn about.
 *  Drawn where the spread form is, on the desk's panel and in the phone's Add sheet, chosen above
 *  it (`AddSpread.tsx`), so either arrangement can do what the other can.
 *
 *  It reads as a spread of one leg (the owner, 2026-12-24), out of the spread form's own parts: its leg
 *  row (`LegRow.tsx`) and its rule lines (`MonitorLine.tsx`), a price and a |Δ|, with "+ rule" for
 *  anything else one contract's rule may watch.
 *
 *  What a save posts is `contract.ts`'s: a spread of ONE leg through `POST /spreads`, the spread
 *  form's own route, in one request — all of it or none, with that route's strict live probe, its
 *  linking and what it keeps beside its rules (#501). A refusal — the draft's own or the service's — is
 *  said beside the box or under the rule it is about, or by the button that was pressed, inside the form
 *  as the spread form says one.
 */
import { Fragment, useEffect, useId, useRef, useState } from "react";
import { Plus } from "lucide-react";

import { addSpreads, type Added, type Monitor } from "./shared/api";
import { Button } from "@/components/ui/button";
import {
  addRule, CONTRACT_FIELDS, contractBody, contractName, contractNote, contractKeeps, contractPreview, contractTakesOver,
  contractSaveWords, deltaOn, deltaShown, priceChange, priceDirection, priceDirectionChange, priceHint, priceOn, priceShown,
  refusalSpot, removeRule, rulesOf, setRule, spotNow, thresholdFault, type AddedRule, type ContractDraft, type ContractSpot, type RuleSpot,
} from "./contract";
import { ruleField, ruleWords } from "./needs";
import { DraftPreview } from "./Payoff";
import { DateBox } from "./DateBox";
import type { Direction } from "./DirectionButton";
import { LegRow } from "./LegRow";
import { MonitorLine } from "./MonitorLine";
import { useStrikeOffers } from "./StrikeOffer";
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
      setError({ text, at: refusalSpot(text, draft) });
    } finally {
      setSaving(false);
    }
  };

  // the draft may have moved on while the save was in flight, so where it is said is decided as it is drawn
  const errorAt = error === null ? null : spotNow(error.at, draft);
  const errorId = (spot: ContractSpot) => `${id}-${spot}-error`;
  /** the props that tie a box to what is said about it */
  const tie = (spot: ContractSpot) => errorAt === spot
    ? { "aria-invalid": true, "aria-describedby": errorId(spot) } : {};
  const said = (spot: ContractSpot) => error !== null && errorAt === spot
    ? <div id={errorId(spot)} className="nx-add-error" role="alert"><ErrorWords raw={error.text} /></div> : null;

  const held = draft.held;
  const rules = rulesOf(draft);
  const keeping = contractKeeps(draft, monitors);
  /** a rule's threshold the route would refuse, said under its line as it is typed (CLAUDE.md: Alarms) */
  const faultAt = (at: RuleSpot) => {
    const r = rules.find((x) => x.at === at);
    return r ? thresholdFault(r.compare, r.threshold) : null;
  };
  const tieRule = (at: RuleSpot) => errorAt === at ? tie(at)
    : faultAt(at) ? { "aria-invalid": true, "aria-describedby": `${id}-${at}-fault` } : {};
  const saidRule = (at: RuleSpot) => {
    if (errorAt === at) return said(at);
    const fault = faultAt(at);
    return fault ? <p id={`${id}-${at}-fault`} className="nx-add-warn" role="status">{fault}</p> : null;
  };

  // the focus goes to "+ rule" when a keyboard takes a rule out, as a leg's goes to "+ leg"
  const addRuleButton = useRef<HTMLButtonElement>(null);
  const [focusAdd, setFocusAdd] = useState(false);
  useEffect(() => {
    if (!focusAdd) return;
    addRuleButton.current?.focus();
    setFocusAdd(false);
  }, [focusAdd]);

  const contract = `${draft.strike.trim() || "…"} ${draft.option_type.toLowerCase()}`;
  const preview = contractPreview(draft);
  return (
    <form ref={form} className="nx-add nx-add-contract" aria-label="add one contract" onSubmit={(e) => void save(e)}
          data-poll="hold" noValidate>
      <div className="nx-add-row">
        <HoldOrWatch held={held} onHeld={(h) => set({ held: h })} />
      </div>
      <div className="nx-add-card nx-add-dates">
        <ExpiryField value={draft.expiry} today={today} inputRef={expiry}
                     errorId={errorAt === "expiry" ? errorId("expiry") : undefined}
                     onChange={(day) => set({ expiry: day })} />
        {/* what is wrong with a date, under its own line */}
        {said("expiry")}
        {held ? (
          <div className="nx-add-field nx-add-date">
            <DateBox aria-label="opened" value={draft.opened} {...tie("opened")}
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
            <ol className="nx-add-legs">
              <LegRow id={`${id}-strike`} legKey="strike" of="" offers={offers}
                      side={draft.side} onFlip={held ? () => set({ side: draft.side === "short" ? "long" : "short" }) : undefined}
                      type={draft.option_type} onType={(t) => set({ option_type: t })}
                      strike={draft.strike} given={draft.given} onStrike={(strike) => set({ strike })} tied={tie("strike")} />
            </ol>
            {said("strike")}
            {held ? (
              <>
                <div className="nx-add-row">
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

        <div className="nx-add-card nx-add-rules" role="group" aria-label="its rules">
          <h4 className="nx-add-h">rules</h4>
          {/* each rule whole, as a sentence, to a reader: the lines draw it in pieces */}
          <div className="sr-only" aria-live="polite" data-testid="contract-draft">
            {rules.map((r) => (
              <p key={r.at}>{`${contract} ${ruleWords(r.field, false, r.compare, r.direction, r.threshold.trim() || "…")}`}</p>
            ))}
            {rules.length === 0 ? <p>{held ? "no rule: the holding alone" : "no rule"}</p> : null}
          </div>
          <MonitorLine on={priceOn(draft)} onToggle={() => set({ valueOn: !priceOn(draft) })} label="price rule"
                       held={held} kind={kindOf(draft, "mid_price", priceDirection(draft))} words={ruleField("mid_price")}
                       direction={{ value: priceDirection(draft), onChange: (d) => set(priceDirectionChange(draft, d)), label: "price direction" }}
                       hint={priceHint(draft)}
                       value={priceShown(draft)} onValue={(v) => set(priceChange(draft, v))}
                       inputLabel="price threshold" tied={tieRule("rule:price")} />
          {saidRule("rule:price")}
          <MonitorLine on={deltaOn(draft)} onToggle={() => set({ deltaOn: !deltaOn(draft) })} label="delta rule"
                       held={held} kind={kindOf(draft, "option_delta", draft.deltaDirection)} words="|Δ|"
                       direction={{ value: draft.deltaDirection, onChange: (d) => set({ deltaDirection: d }), label: "delta direction" }}
                       value={deltaShown(draft)} onValue={(v) => set({ deltaAt: v })}
                       inputLabel="delta threshold" tied={tieRule("rule:delta")} />
          {saidRule("rule:delta")}
          {draft.rules.map((r, i) => {
            const named = `added rule ${i + 1}`, at: RuleSpot = `rule:${r.key}`;
            const change = (c: Partial<AddedRule>) => { setDraft(setRule(draft, r.key, c)); setError(null); };
            return (
              <Fragment key={r.key}>
                <MonitorLine on label={named} held={held} kind={kindOf(draft, r.field, r.direction, r.compare)}
                             words={(
                               <span className="nx-add-choices">
                                 <select aria-label={`${named} what it watches`} value={r.field} onChange={(e) => change({ field: e.target.value })}>
                                   {CONTRACT_FIELDS.map((f) => <option key={f} value={f}>{ruleField(f)}</option>)}
                                 </select>
                                 <select aria-label={`${named} compare`} value={r.compare}
                                         onChange={(e) => change({ compare: e.target.value as AddedRule["compare"] })}>
                                   <option value="abs">size</option>
                                   <option value="signed">signed</option>
                                 </select>
                               </span>
                             )}
                             direction={{ value: r.direction, onChange: (direction) => change({ direction }), label: `${named} direction` }}
                             value={r.threshold} onValue={(threshold) => change({ threshold })}
                             inputLabel={`${named} threshold`} tied={tieRule(at)}
                             onRemove={(byKeyboard) => {
                               if (byKeyboard) setFocusAdd(true);
                               setDraft(removeRule(draft, r.key));
                               setError(null);
                             }} />
                {saidRule(at)}
              </Fragment>
            );
          })}
          <button ref={addRuleButton} type="button" className="nx-add-ghost" aria-label="add a rule"
                  onClick={() => { setDraft(addRule(draft)); setError(null); }}>
            <Plus aria-hidden="true" />rule
          </button>
          {said("rules")}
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

/** What a rule on this contract is, in the spread form's words: an entry signal on one watched; a short's
 *  price rising its stop and its |Δ| rising its risk, and a long's price falling its stop. */
function kindOf(d: ContractDraft, field: string, direction: Direction, compare = "abs"): string {
  if (!d.held) return "entry";
  const short = d.side === "short";
  if (field === "mid_price") return (direction === "above") === short ? "stop" : "signal";
  if (field === "option_delta" && short && compare === "abs") return direction === "above" ? "risk" : "close-cheap signal";
  return "signal";
}

/** The name a blank box takes: the strike as the number it parses to, as the save will name it. */
function namePlaceholder(d: ContractDraft): string {
  const t = d.strike.trim();
  const n = /^[+-]?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN;
  return n > 0 ? contractName(d.expiry, d.option_type, n) : "name";
}
