/** Adding a spread in one step, with its Monitors and a payoff preview (#293, ADR 0023): a panel
 *  on the desk, and the phone's Add tab opening it as a bottom sheet. The same form in both, so
 *  either can do what the other can (ADR 0023's parity).
 *
 *  What a save posts is `add.ts`'s; this draws the draft and says what went wrong. A refusal — the
 *  draft's own, or the service's — is said INSIDE the form, by the button that was pressed: the old
 *  form's toast was drawn underneath it, and a refused form looked like nothing had happened.
 *
 *  What to add is one row above the form (the owner, 2026-12-24): a put spread, a call spread, a
 *  condor as one holding, or ONE contract (#331), whose form, `AddContract.tsx`, stands in this one's
 *  stead. The first three are the first spread's shape, pressed as its legs are (`shapeOf`), and each
 *  spread added below it has the same three in its own card. Switching loses nothing typed: each
 *  shape's legs are remembered, each form's draft is kept here, and the expiry, Opened and hold or
 *  watch are one between them.
 *
 *  "Record as held" (#408) opens it with a draft already made from a watch rule (`initial`): the
 *  spread or the contract as "I hold it", where the owner types Opened, the Entry and the count —
 *  so the focus goes to the Entry rather than the expiry, which is already there.
 */
import { useEffect, useId, useRef, useState } from "react";
import { Plus, X } from "lucide-react";

import { addSpreads, type Added, type Monitor, type Payoff } from "./shared/api";
import { Button } from "@/components/ui/button";
import { marketDay } from "./shared/format";
import { SideSign } from "./shared/Legs";
import {
  ALL_OR_NONE, addLeg, addSpread, deltaEnabled, isCreditStop, derivedName, deltaShown, flipSide, MAX_LEGS, MIN_LEGS, newDraft, previewOf,
  removeLeg, removeSpread, keeps, saveWords, setLeg, setShape, setSpread, shapeOf, spreadsBody, stopWarning, takenOver, valueChange,
  valueChoosable, valueDirectionChange, valueDirectionShown, valueEnabled, valueHint, valueShown,
  type AddDraft, type HeldLegs, type Preset, type SpreadDraft,
} from "./add";
import { TakeOver } from "./TakeOver";
import { AddContract } from "./AddContract";
import { offerTie, StrikeOffer, useStrikeOffers, type StrikeOffers } from "./StrikeOffer";
import { strikeFault } from "./strikes";
import { ExpiryField } from "./ExpiryField";
import { HoldOrWatch } from "./HoldOrWatch";
import { newContract, type ContractDraft } from "./contract";
import type { DraftKeeper } from "./addKeep";

/** A draft the form opens with instead of a fresh one: "Record as held" from a watch rule (#408). */
export type AddInitial =
  /** `taken`: every holding's name on record, closed ones too, which this spread's may not be */
  | { kind: "spread"; draft: AddDraft; taken: string[] }
  | { kind: "contract"; draft: ContractDraft };
import { DraftPreview } from "./Payoff";
import { DirectionButton, type Direction } from "./DirectionButton";
import { InfoNote } from "./shared/InfoLabel";
import { ruleField } from "./needs";
import "./add.css";
import { rawError } from "./shared/errors";
import { ErrorWords } from "./shared/ErrorWords";

type Props = {
  privacy: boolean;
  /** every rule, as `/monitors` gave them: what a held spread keeps beside its own or attaches is read from these */
  monitors: Monitor[];
  /** the open holdings, as valued, or null where they are not: what a held save takes over besides
   *  what it keeps and attaches is read against them (#408, #501) */
  holdings: HeldLegs[] | null;
  /** SPX's derived price from the book's last batch, for the preview's marker, or null */
  spx: number | null;
  spxReason: string | null;
  onSaved: (added: Added) => void;
  onCancel: () => void;
  /** take the focus on opening: the desk's panel does; the phone's sheet moves it itself */
  autoFocus?: boolean;
  /** injected only by tests: Opened starts as the New York trading day on this clock, and the expiry's
   *  DTE is counted from it */
  now?: Date;
  /** a draft to open with, prefilled from a watch rule (#408) */
  initial?: AddInitial;
  /** the id the footer carries, which describes the sheet it is drawn in (2026-11-16) */
  footerId?: string;
  /** where the page keeps the drafts, so a switch of arrangement, which draws the form anew in the
   *  other sheet, carries them over (`addKeep.ts`); absent, they are the form's alone */
  keeper?: DraftKeeper;
  /** whether a save is out, when the page holds it: a switch of arrangement mid-save draws the form
   *  anew in the other sheet, whose Save was otherwise enabled and sent the same spread twice */
  savingState?: [boolean, (saving: boolean) => void];
};

/** What a spread and a contract have in common, which switching between them carries over. */
const shared = ({ held, expiry, opened }: AddDraft | ContractDraft) => ({ held, expiry, opened });

/** What to add — a spread of one of three shapes, or one contract — and the form for it. */
export function AddSpread(props: Props) {
  // what the page kept from this form drawn in the other arrangement's sheet, if anything
  const [kept] = useState(() => props.keeper?.read() ?? null);
  const [kind, setKind] = useState<"spread" | "contract">(kept?.kind ?? props.initial?.kind ?? "spread");
  // the focus goes into the form when it opens, and stays on the choice when the choice is changed
  const [chosen, setChosen] = useState(false);
  const { initial } = props;
  const [spread, setSpreadAlone] = useState<AddDraft>(() => kept?.spread ?? (initial?.kind === "spread" ? initial.draft
    : { ...newDraft(marketDay(props.now)), ...(initial ? shared(initial.draft) : {}) }));
  const [contract, setContractAlone] = useState<ContractDraft>(() => kept?.contract ?? (initial?.kind === "contract" ? initial.draft
    : { ...newContract(marketDay(props.now)), ...(initial ? shared(initial.draft) : {}) }));
  const setSpreadDraft = (d: AddDraft) => { setSpreadAlone(d); setContractAlone((c) => ({ ...c, ...shared(d) })); };
  const setContract = (d: ContractDraft) => { setContractAlone(d); setSpreadAlone((s) => ({ ...s, ...shared(d) })); };
  const first = spread.spreads[0]!;
  const choose = (to: Preset | "contract") => {
    setChosen(true);
    setKind(to === "contract" ? "contract" : "spread");
    // back from the contract to the shape left there is only that: its legs are as they were
    if (to === "contract" || (kind === "contract" && first.shape === to)) return;
    setSpreadDraft(setShape(spread, first.key, to));
  };
  const { keeper } = props;
  useEffect(() => { keeper?.keep({ kind, spread, contract }); }, [keeper, kind, spread, contract]);
  const prefilled = props.initial !== undefined;
  // one save in flight for the whole place, not per form: switching form mid-save would otherwise
  // mount a fresh save button that sends the same thing again (review of #340)
  const ownSaving = useState(false);
  const [saving, setSaving] = props.savingState ?? ownSaving;
  return (
    <div className="nx-add-what">
      <div className="nx-seg" role="group" aria-label="what to add">
        {SHAPES.map((p) => (
          <button key={p} type="button" aria-label={SHAPE_WORDS[p]} title={SHAPE_TITLES[p]} disabled={saving}
                  aria-pressed={kind === "spread" && shapeOf(first.legs) === p} onClick={() => choose(p)}>
            {/* "put" alone on the phone, where the four words do not fit beside the ✕ */}
            {p}{p === "condor" ? null : <span className="nx-shape-more"> spread</span>}
          </button>
        ))}
        <button type="button" aria-label="contract" aria-pressed={kind === "contract"} disabled={saving}
                onClick={() => choose("contract")}>contract</button>
      </div>
      {kind === "spread"
        ? <SpreadForm {...props} autoFocus={props.autoFocus && !chosen} draft={spread} setDraft={setSpreadDraft}
                      saving={saving} setSaving={setSaving} prefilled={prefilled} />
        : <AddContract privacy={props.privacy} monitors={props.monitors} holdings={props.holdings} spx={props.spx} spxReason={props.spxReason}
                       onSaved={props.onSaved} onCancel={props.onCancel} today={marketDay(props.now)} footerId={props.footerId}
                       autoFocus={props.autoFocus && !chosen} prefilled={prefilled}
                       draft={contract} setDraft={setContract} saving={saving} setSaving={setSaving} />}
    </div>
  );
}

function SpreadForm({
  privacy, monitors, holdings, spx, spxReason, onSaved, onCancel, autoFocus, draft, setDraft, saving, setSaving, prefilled,
  initial, footerId, now,
}: Props & {
  draft: AddDraft; setDraft: (d: AddDraft) => void; saving: boolean; setSaving: (s: boolean) => void;
  /** opened from a watch rule: the focus goes to the Entry, the expiry being there already */
  prefilled: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  // a refusal goes with the draft it was about, changed here or by the row of shapes above
  useEffect(() => setError(null), [draft]);
  const change = setDraft;
  const expiry = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const offers = useStrikeOffers(form);
  useEffect(() => {
    if (!autoFocus) return;
    if (prefilled) form.current?.querySelector<HTMLInputElement>('input[aria-label="spread 1 entry"]')?.focus();
    else expiry.current?.focus();
    // on opening only
  }, [autoFocus]);
  const keeping = keeps(draft, monitors);
  const taking = takenOver(draft, monitors, holdings);
  const taken = initial?.kind === "spread" ? initial.taken : [];

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const out = spreadsBody(draft);
    if ("error" in out) {
      if (out.at === "strike") { setError(null); offers.refuse(); } else setError(out.error);
      return;
    }
    if (saving) return;
    setSaving(true);
    try {
      onSaved(await addSpreads(out.body));
    } catch (err: unknown) {
      setError(rawError(err));
    } finally {
      setSaving(false);
    }
  };

  const held = draft.held;
  return (
    <form ref={form} className="nx-add" aria-label="add a spread" onSubmit={(e) => void save(e)} data-poll="hold" noValidate>
      <div className="nx-add-row">
        <HoldOrWatch held={held} onHeld={(h) => change({ ...draft, held: h })} />
      </div>

      <div className="nx-add-card nx-add-dates">
        <ExpiryField value={draft.expiry} today={marketDay(now)} inputRef={expiry}
                     onChange={(day) => change({ ...draft, expiry: day })} />
        {held ? (
          <div className="nx-add-field nx-add-date">
            <input type="date" aria-label="opened" value={draft.opened}
                   onChange={(e) => change({ ...draft, opened: e.target.value })} />
            <span className="nx-add-labelled">
              opened
              {/* what it means behind its icon, as Settings says a note (2026-12-23) */}
              <InfoNote about="opened">the New York trading day</InfoNote>
            </span>
          </div>
        ) : null}
      </div>

      {draft.spreads.map((s, i) => (
        <SpreadFields key={s.key} index={i} spread={s} draft={draft} privacy={privacy} id={id} offers={offers}
                      keeping={keeping[i] ?? { kept: [], attached: [] }} taking={taking === null ? null : taking[i] ?? []} taken={taken}
                      spx={spx} spxReason={spxReason} onChange={change}
                      onRemove={draft.spreads.length > 1 ? () => change(removeSpread(draft, s.key)) : null} />
      ))}

      {/* of the last one's shape, which its own card then changes */}
      <button type="button" className="nx-add-ghost" aria-label="add another spread"
              onClick={() => change(addSpread(draft, draft.spreads.at(-1)!.shape))}>
        <Plus aria-hidden="true" />another spread
      </button>

      {/* in sight however far the form is scrolled: Save, a refusal of it, and what the sheet is
          described by stay at the sheet's foot (the owner, 2026-12-23) */}
      <div className="nx-add-actions">
        {error ? <div className="nx-add-error" role="alert"><ErrorWords raw={error} /></div> : null}
        <p id={footerId} className="nx-meta nx-add-says">{ALL_OR_NONE}</p>
        <div className="nx-add-buttons">
          <Button type="submit" disabled={saving}>{saving ? "saving…" : saveWords(draft)}</Button>
          <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
        </div>
      </div>
    </form>
  );
}

const SHAPES: Preset[] = ["put", "call", "condor"];
const SHAPE_WORDS: Record<Preset, string> = { put: "put spread", call: "call spread", condor: "condor" };
/** What a pointer is told besides: a condor may also be entered as two spreads. */
const SHAPE_TITLES: Record<Preset, string> = { ...SHAPE_WORDS, condor: "condor as one holding" };

function SpreadFields({ index, spread: s, draft, privacy, id, offers, keeping, taking, taken, spx, spxReason, onChange, onRemove }: {
  index: number; spread: SpreadDraft; draft: AddDraft; privacy: boolean; id: string;
  /** which strike is being typed, and what to say of one that is not a multiple of 25 */
  offers: StrikeOffers;
  /** the watch rules saving this spread keeps beside its holding's own, and the ones it attaches, in
   *  words (#501) */
  keeping: { kept: string[]; attached: string[] };
  /** the rules its holding will take over besides, or null where the holdings are not read (#408) */
  taking: Monitor[] | null;
  /** the holdings' names on record, closed ones too, where the page read them for this draft */
  taken: string[];
  spx: number | null; spxReason: string | null;
  onChange: (d: AddDraft) => void; onRemove: (() => void) | null;
}) {
  const n = index + 1;
  const held = draft.held;
  const name = s.name.trim() || derivedName(draft.expiry, s.legs);
  const set = (change: Partial<SpreadDraft>) => onChange(setSpread(draft, s.key, change));
  const preview = previewOf(draft, s);
  const credit = preview?.entry ?? 0;
  // the payoff the preview was served, which the stop's warning reads its ceiling from
  const [drawn, setDrawn] = useState<{ key: string; payoff: Payoff } | null>(null);
  const warning = stopWarning(draft, s, drawn);
  const valueOn = valueEnabled(held, s);
  const deltaOn = deltaEnabled(s);
  const shorts = s.legs.filter((l) => l.side === "short").length;
  const addLegButton = useRef<HTMLButtonElement>(null);
  const [focusAdd, setFocusAdd] = useState(false);
  useEffect(() => {
    if (!focusAdd) return;
    addLegButton.current?.focus();
    setFocusAdd(false);
  }, [focusAdd]);
  return (
    <div className="nx-add-spread-group" data-spread={n}>
      <fieldset className="nx-add-card nx-add-spread">
        <legend>{`spread ${n}`}</legend>
        <div className="nx-add-fields">
          {/* the first spread's shape is the row above the form */}
          {index > 0 ? (
            <div className="nx-seg" role="group" aria-label={`spread ${n}'s shape`}>
              {SHAPES.map((p) => (
                <button key={p} type="button" aria-label={`spread ${n}: ${SHAPE_WORDS[p]}`} title={SHAPE_TITLES[p]}
                        aria-pressed={shapeOf(s.legs) === p} onClick={() => onChange(setShape(draft, s.key, p))}>{p}</button>
              ))}
            </div>
          ) : null}
          <ol className="nx-add-legs">
            {s.legs.map((l, j) => {
              const strike = `spread ${n}, leg ${j + 1} strike`, box = `${id}-${l.key}`;
              const fault = offers.typing === l.key ? null : strikeFault(l.strike, l.given);
              const setStrike = (k: string) => onChange(setLeg(draft, s.key, j, { strike: k }));
              return (
              <li key={l.key} className="nx-add-leg" data-side={l.side}>
                {/* − and +, the book's own notation for a leg (−P6800 +P6750), the word to a pointer and a
                    reader (2026-11-16) */}
                <button type="button" className="nx-add-toggle nx-add-side" data-side={l.side} title={l.side}
                        aria-label={`spread ${n}, leg ${j + 1} side: ${l.side} — flip`}
                        onClick={() => onChange(flipSide(draft, s.key, j))}><SideSign side={l.side} /></button>
                {/* how many of the contract, "1" until changed: a butterfly's middle, a ratio's 2 (#351) */}
                <input aria-label={`spread ${n}, leg ${j + 1} quantity`} className="nx-add-qty" inputMode="numeric"
                       value={l.qty} autoComplete="off"
                       onChange={(e) => onChange(setLeg(draft, s.key, j, { qty: e.target.value }))} />
                <button type="button" className="nx-add-toggle" data-type={l.option_type}
                        aria-label={`spread ${n}, leg ${j + 1} type: ${l.option_type} — change`}
                        onClick={() => onChange(setLeg(draft, s.key, j, { option_type: l.option_type === "PUT" ? "CALL" : "PUT" }))}>
                  {l.option_type}
                </button>
                <input id={box} aria-label={strike} inputMode="decimal" value={l.strike} placeholder="strike"
                       {...offerTie(box, fault !== null)} onBlur={() => offers.leave(l.key)}
                       onChange={(e) => { offers.typed(l.key); setStrike(e.target.value); }} />
                {fault ? <StrikeOffer id={box} of={strike} fault={fault} refused={offers.refused} onTake={setStrike} /> : null}
                {s.legs.length > MIN_LEGS ? (
                  <button type="button" className="nx-add-toggle nx-add-unleg" aria-label={`remove spread ${n}, leg ${j + 1}`}
                          onClick={(e) => {
                            // the button that had the focus goes with its leg: + leg takes it
                            if (e.currentTarget === document.activeElement) setFocusAdd(true);
                            onChange(removeLeg(draft, s.key, j));
                          }}>
                    <X aria-hidden="true" />
                  </button>
                ) : null}
              </li>
              );
            })}
          </ol>
          {s.legs.length < MAX_LEGS ? (
            <button ref={addLegButton} type="button" className="nx-add-ghost" aria-label={`spread ${n}: add a leg`}
                    onClick={() => onChange(addLeg(draft, s.key))}>
              <Plus aria-hidden="true" />leg
            </button>
          ) : null}
          {held ? (
            <div className="nx-add-row">
              <label className="nx-add-field">
                <span>entry, per contract</span>
                <input aria-label={`spread ${n} entry`} inputMode="decimal" value={s.entry} placeholder="credit +, debit −"
                       onChange={(e) => set({ entry: e.target.value })} />
              </label>
              <label className="nx-add-field nx-add-count">
                <span>contracts</span>
                {/* the count is hidden under privacy, as the dollars it multiplies are (ADR 0023) */}
                <input aria-label={`spread ${n} contracts`} inputMode="numeric" value={s.contracts}
                       className={privacy ? "nx-private" : undefined} data-private={privacy ? "" : undefined}
                       autoComplete="off" onChange={(e) => set({ contracts: e.target.value })} />
              </label>
            </div>
          ) : null}
          <label className="nx-add-field nx-add-name">
            <span>name</span>
            <input aria-label={`spread ${n} name`} value={s.name} placeholder={derivedName(draft.expiry, s.legs)}
                   onChange={(e) => set({ name: e.target.value })} />
          </label>
          {held && taken.includes(name) ? (
            <p className="nx-add-warn" role="status" aria-label={`spread ${n}'s name`}>
              {`A holding named ${name} is already on record, closed ones included, so saving under this name is refused. `
                + "Rename it in the name box"
                + ([...keeping.kept, ...keeping.attached].some((w) => w.startsWith(`${name} `))
                  ? `: the watch rule ${name} is then kept, linked to the new holding.` : ".")}
            </p>
          ) : null}
        </div>
      </fieldset>

      <div className="nx-add-card nx-add-rules" role="group" aria-label={`spread ${n}'s rules`}>
        <h4 className="nx-add-h">rules</h4>
        {/* a held credit's stop is the cost to close at or above its figure, and offers no
            choice; anything else is its value's size, at or above or at or below (#405) */}
        <MonitorLine on={valueOn} onToggle={() => set({ valueOn: !valueOn })} label={`spread ${n} value rule`}
                     held={held}
                     // a held debit's value RISING is no stop
                     kind={!held ? "entry" : isCreditStop(held, s) || valueDirectionShown(held, s) === "below" ? "stop" : "signal"}
                     words={isCreditStop(held, s) ? `${ruleField("mid_price")} ≥` : ruleField("mid_price")}
                     direction={valueChoosable(held, s)
                       ? { value: valueDirectionShown(held, s), onChange: (d) => set(valueDirectionChange(held, d)), label: `spread ${n} value direction` }
                       : null}
                     hint={valueHint(held, s)}
                     value={valueShown(held, s)} onValue={(v) => set(valueChange(held, v))}
                     inputLabel={`spread ${n} value threshold`} />
        <MonitorLine on={deltaOn} onToggle={() => set({ deltaOn: !deltaOn })} label={`spread ${n} delta rule`}
                     words={shorts > 1 ? "each short |Δ|" : "short |Δ|"}
                     direction={{ value: s.deltaDirection, onChange: (d) => set({ deltaDirection: d }), label: `spread ${n} delta direction` }}
                     // a held short leg's delta falling is the spread gone cheap to close, not a risk
                     held={held} kind={!held ? "entry" : s.deltaDirection === "below" ? "close-cheap signal" : "risk"}
                     // in sight, since it is why the rule does nothing
                     state={shorts === 0 ? "no short leg to watch" : null}
                     value={deltaShown(held, s)} onValue={(v) => set({ deltaAt: v })}
                     inputLabel={`spread ${n} delta threshold`} />
        {warning ? <p className="nx-add-warn" role="status" aria-label={`spread ${n}'s stop`}>{warning}</p> : null}
        <TakeOver held={held} kept={keeping.kept} attached={keeping.attached} taking={taking} />
      </div>

      <div className="nx-add-card nx-add-payoff">
        <DraftPreview subject={`${id}-${s.key}`} draft={preview} spx={spx} spxReason={spxReason} onDrawn={setDrawn}
                      blank="type the strikes"
                      note={`at ${Math.abs(credit).toFixed(2)} ${credit < 0 ? "debit" : "credit"}${held ? "" : ": the value it watches for"}`} />
      </div>

      {onRemove ? (
        <button type="button" className="nx-add-ghost" aria-label={`remove spread ${n}`} onClick={onRemove}>
          <X aria-hidden="true" />remove spread {n}
        </button>
      ) : null}
    </div>
  );
}

function MonitorLine({ on, onToggle, label, held, kind, words, direction, hint, state, value, onValue, inputLabel }: {
  on: boolean; onToggle: () => void; label: string;
  /** whose rule it is, which is the colour it is named in: the one the book gives it when it fires,
   *  ringing on something held and an entry signal on something watched (needs.ts) */
  held: boolean;
  /** what the rule is, in a word */
  kind: string;
  words: string;
  /** the ≥ / ≤ button beside the threshold, or null where the direction is fixed and in `words` */
  direction: { value: Direction; onChange: (d: Direction) => void; label: string } | null;
  /** what the rule means, behind its icon */
  hint?: string;
  /** something that will not work now, in sight */
  state?: string | null;
  value: string; onValue: (v: string) => void; inputLabel: string;
}) {
  return (
    <div className="nx-add-monitor" data-on={on ? "" : undefined} data-kind={held ? "alarm" : "entry"}>
      {/* a switch, drawn: the track is the picture and the words stay for a reader, where "on" alone
          said nothing of what was on (review of #415) */}
      <button type="button" role="switch" aria-checked={on} aria-label={label} className="nx-add-switch" onClick={onToggle}>
        <span className="nx-add-track" aria-hidden="true" />
        <span className="sr-only">{on ? "on" : "off"}</span>
      </button>
      <small className="nx-add-kind">{kind}</small>
      {hint ? <InfoNote about={label}>{hint}</InfoNote> : null}
      <span>{words}</span>
      {/* together, at the line's end: where a line has no room for them they go under it as one */}
      <span className="nx-add-figure">
        {direction ? <DirectionButton of={direction.label} value={direction.value} disabled={!on}
                                      onChange={direction.onChange} /> : null}
        <input aria-label={inputLabel} inputMode="decimal" value={value} disabled={!on}
               onChange={(e) => onValue(e.target.value)} />
      </span>
      {state ? <small className="nx-meta">{state}</small> : null}
    </div>
  );
}
