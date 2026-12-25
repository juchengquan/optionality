/** Editing a Monitor in place (#292): every field — what it watches, its direction, its compare and
 *  its threshold, and a combo's name (#336) — and mute, unmute and delete, from the desk's inspector
 *  and the phone's sheet alike, so either can do what the other can (ADR 0023's parity).
 *
 *  And two writes that are not the rule's own but start from it (#336), each through the route
 *  the old page used for it (#301) or the one #340 settled on:
 *  - a rule over several holdings takes a TOTAL entry, split by `POST /monitors/{id}/total-entry`,
 *    what each holding gets shown before it is saved (`edit.ts`'s `splitPreview`);
 *  - a WATCH rule, on a spread or one contract, can be recorded as HELD (#408): "Record as held"
 *    opens the add form as "I hold it", prefilled from the rule, and its save through `POST /spreads`
 *    keeps the watch rule beside the holding's own, or attaches it where it is set exactly so (#501).
 *    It replaced #336's "I hold this", a form of its own in these controls.
 *
 *  - The draft is said in words as it is typed. The figure and its distance stay the SERVED row's,
 *    on the rule's own line just above the form, because only the service measures a distance (ADR
 *    0005): the form no longer repeats that line under "as saved" (2026-11-17). Saved, the page
 *    reloads and the sentence beside the rule is the service's new one.
 *  - A refusal is said beside the field it is about, inside the form — so inside any sheet the form
 *    is in. The old dashboard's toast was drawn underneath its form, and a refused change looked
 *    like nothing had happened (ADR 0023).
 *  - Saved where the page could not be read again after it, the rule is still drawn as it was: a line
 *    under it says that it was saved, until the list the rule is drawn from has been read by a read asked
 *    after the write, whatever that shows (#558). The PAGE knows it (`undrawn`), not these controls, so it
 *    outlasts a form cancelled and a sheet closed; and until then the editor opens on the newest the page
 *    has, and its save sends what was typed, back to what is still drawn included, and nothing untouched.
 *  - A delete the service refused closes its question, the page read again first, so that "delete…" pressed
 *    again asks about the holding the rule watches now (#565, the owner, 2026-12-25). The PAGE says the
 *    refusal (`Next.tsx`'s `remove`), in a toast and never here: this rule, or its whole detail, may go with
 *    what was read, then or later. It stays until it is dismissed or "delete…" is pressed on that rule
 *    again, wherever it is drawn by then. A delete that failed otherwise may have been made: its question
 *    stays, with what failed under the rule, as any other write's refusal does.
 *  - Deleting asks first; switching a quarantined rule back on says its whole reason first; an
 *    expired one says the day the service will delete it, from the retention `/health` serves.
 *
 *  The actions come from the page (`MonitorActionsContext`), so a book drawn without them — a test,
 *  or a page that cannot write — draws no controls rather than controls that do nothing.
 */
import { fixed } from "./shared/numbers";
import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Bell, BellOff, Pencil, Trash2 } from "lucide-react";

import type { SpreadsBody } from "./add";
import type { Entry, Holding, Monitor, Recorded } from "./shared/api";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { DASH } from "./shared/format";
import {
  deletesOn, draftOf, draftSentence, draftWords, fieldsFor, patchOf, QUARANTINE_WHY, quarantineFound, renameNote,
  ruleLabelAmong, splitCounts, splitOffered, splitPreview, spotOf, stateOf, totalOf,
  type Draft, type PatchBody, type Rule, type Spot, type Undrawn,
} from "./edit";
import { ruleField, storedRuleWords } from "./needs";
import { ShortWords } from "./RuleWords";
import { DirectionButton } from "./DirectionButton";
import { writtenDate } from "./shared/times";
import "./monitor-edit.css";
import { rawError } from "./shared/errors";
import { ErrorWords } from "./shared/ErrorWords";
import { InfoNote } from "./shared/InfoLabel";

export interface MonitorActions {
  /** a change, then the page as the service now tells it, waited for 8 seconds at most, as after every
   *  write here (`shared/answered.ts`); throws the service's refusal */
  patch: (id: string, body: PatchBody) => Promise<void>;
  /** the rule deleted, then the page as the service now tells it. Refused as it stands, which is what a rule
   *  gets where an open holding it watches is not in `held`, the ids of those the question named (#553,
   *  #565), the page is read again and says so itself, the rule called `label`, and this resolves: the
   *  question is over. Throws what failed any other way */
  remove: (id: string, held: string[], label: string) => Promise<void>;
  /** the rule as the page has read it last (`edit.ts`'s `latestOf`), which a delete asks about */
  latest?: (rule: Rule) => Rule;
  /** what these two stored of a rule and the page has not read since, or null (`edit.ts`'s `undrawnOf`) */
  undrawn?: (rule: Rule) => Undrawn | null;
  /** every rule of a watched spread (`watched.ts`), in this order, then the page as the service now tells
   *  it; `gone` is told of each as it goes, and the first refusal stops it and is thrown, as is what
   *  `still` throws, which is asked before each */
  removeAll?: (ids: string[], gone: (id: string) => void, still: () => Promise<void>) => Promise<void>;
  /** `/monitors` read now, for a question about what is stored; throws where it cannot be read */
  readRules?: () => Promise<Monitor[]>;
  /** `/positions` read now, closed ones and all: the holdings as stored, which asks no vendor */
  readHoldings?: () => Promise<Recorded[]>;
  /** the page read again, where something it draws was found to have changed elsewhere */
  reread?: () => Promise<void>;
  /** a rule added to what a detail is of (`add-rule.ts`), then the page as the service now tells it;
   *  throws the service's refusal */
  addRule?: (body: SpreadsBody) => Promise<void>;
  /** a total entry split across a rule's holdings (#336); throws the service's refusal */
  totalEntry?: (id: string, entry: number) => Promise<void>;
  /** "Record as held" (#408): the add form opened as "I hold it", prefilled from this watch rule */
  recordAsHeld?: (rule: Rule, served: Entry | null, from: HTMLElement | null) => void;
  /** what the split reads: every rule as `/monitors` gave them, the valued holdings (null where the
   *  page has none), and whether the owner's privacy is on */
  book?: { monitors: Monitor[]; holdings: Holding[] | null; privacy: boolean };
  /** `/health`'s `expired_retention_days`, or null until it has answered */
  retentionDays: number | null;
  /** the clock, injected by tests; the page's is the real one */
  now?: () => Date;
}

export const MonitorActionsContext = createContext<MonitorActions | null>(null);

/** @param expiredSaid the row beside it already says "expired" (its reason's label): the note says
 *  the day and when the service deletes it, without the word again (2026-11-17) */
export function MonitorControls({ rule, expiredSaid = false }: { rule: Rule; expiredSaid?: boolean }) {
  const actions = useContext(MonitorActionsContext);
  return actions ? <Controls actions={actions} rule={rule} expiredSaid={expiredSaid} /> : null;
}

const SAVED = "saved: the change is shown here once the page is read again";
const DELETED = "deleted: it goes from here once the page is read again";

type Doing = "idle" | "editing" | "deleting" | "enabling" | "splitting";

function Controls({ actions, rule, expiredSaid }: { actions: MonitorActions; rule: Rule; expiredSaid: boolean }) {
  const [doing, setDoing] = useState<Doing>("idle");
  const [draft, setDraft] = useState<Draft>(() => draftOf(rule));
  // the rule as it was when the editor opened: the draft is a change to THAT, so a poll serving a
  // rename made elsewhere meanwhile is not sent back as the old name (#336)
  const [opened, setOpened] = useState<Rule>(rule);
  // the fields changed in this form, come back to what it opened on or not (`patchOf`)
  const [touched, setTouched] = useState<ReadonlySet<keyof Draft>>(new Set());
  // the holdings the rule was watching when "delete…" asked, which the question names and the delete sends:
  // one that takes the rule meanwhile was not named, and the service refuses it (#553, #565)
  const [askedOf, setAskedOf] = useState<Rule["holdings"]>([]);
  const [error, setError] = useState<{ text: string; at: Spot } | null>(null);
  const [busy, setBusy] = useState(false);
  const [saidSplit, setSaidSplit] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const splitButton = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const label = ruleLabelAmong(rule, actions.book?.monitors ?? []);
  const now = actions.now?.() ?? new Date();
  const state = stateOf(rule, now.toISOString().slice(0, 10));
  const book = actions.book;
  const splits = Boolean(actions.totalEntry && book) && splitOffered(rule);

  // stored, and this rule not read since: the eye is told, for what it sees may be from before the write.
  // Not while the next write is out, nor over its refusal, which "saved" beside it would seem to deny
  const undrawn = actions.undrawn?.(rule) ?? null;
  const saved = undrawn === null || busy || error !== null ? null : undrawn.deleted ? DELETED : SAVED;

  const to = (next: Doing) => { setError(null); setSaidSplit(false); setDoing(next); };
  const close = () => { to("idle"); editButton.current?.focus(); };
  /** back to the button that opened the form */
  const back = (button: React.RefObject<HTMLButtonElement | null>) => { to("idle"); button.current?.focus(); };

  /** One write, its refusal said where `at` says, or beside the buttons. While it is on its way
   *  every control that writes is disabled — a "keep it" pressed during a delete closed the
   *  question while the delete went through. */
  const run = async (
    write: () => Promise<void>, after: () => void, refocus = false,
    spot: (text: string) => Spot = (text) => (doing === "editing" ? spotOf(text) : "form"),
  ) => {
    setBusy(true);
    setError(null);
    // where the focus goes if this rule leaves: the surface it was drawn in, found BEFORE the page
    // reloads and takes the rule — and with it the focused button — somewhere else or nowhere
    const home = refocus ? homeOf(root.current) : null;
    try {
      await write();
      if (refocus) {
        // committed NOW, as `holdIt` does: the focus below goes to the edit button, which is
        // disabled until `busy` is drawn false. Left to a batch, the timer could run first (#350,
        // captured under load): the focus went nowhere and the render then took the rule.
        flushSync(() => { setBusy(false); after(); });
        setTimeout(() => settleFocus(root.current, editButton.current, home), 0);
      } else {
        after();
      }
    } catch (e: unknown) {
      const text = rawError(e);
      setError({ text, at: spot(text) });
    } finally {
      setBusy(false);
    }
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const out = patchOf(opened, draft, undrawn ? touched : undefined);
    if ("error" in out) { setError({ text: out.error, at: out.at }); return; }
    if (out.body === null) { close(); return; }
    const body = out.body;
    void run(() => actions.patch(rule.id, body), close, false, (text) => spotOf(text, body, opened));
  };

  // the whole reason, while the rule is still quarantined: a write lands and the page reloads before
  // this form's own state moves on, so the row can be back on while the question is still asked
  const why = state === "quarantined" ? QUARANTINE_WHY[rule.disabled_reason!]!(rule) : null;
  // unmuting a rule switched off with its holding watches contracts nobody holds: the button says so
  const toggle = state === "on" ? { words: "mute", icon: BellOff, label: `mute ${label}`, body: { enabled: false } }
    : state === "muted" ? (rule.disabled_reason === "holding-closed"
      ? { words: "unmute (no longer held)", icon: null, label: `unmute ${label}, no longer held`, body: { enabled: true } }
      : { words: "unmute", icon: Bell, label: `unmute ${label}`, body: { enabled: true } }) : null;

  return (
    <div className="nx-mon" ref={root}>
      {state === "expired" ? (
        <p className="nx-meta nx-mon-note">
          {`${expiredSaid ? "" : "expired "}${writtenDate(rule.strike_date)} — the service deletes it ${actions.retentionDays === null
            ? "after its retention window" : `on ${writtenDate(deletesOn(rule.strike_date, actions.retentionDays))}`}`}
        </p>
      ) : null}
      {/* what the service found, under the rule's own line, which already ends in the clause */}
      {why !== null && doing !== "enabling" ? <p className="nx-mon-note">{`${quarantineFound(rule)}.`}</p> : null}

      <div className="nx-mon-actions">
        <button ref={editButton} type="button" className="nx-mon-icon" aria-label={`edit ${label}`} title="edit"
                disabled={busy} aria-expanded={doing === "editing"}
                onClick={() => {
                  if (doing === "editing") { close(); return; }
                  const from = undrawn?.newest ?? rule;
                  setOpened(from);
                  setDraft(draftOf(from));
                  setTouched(new Set());
                  to("editing");
                }}>
          <Pencil aria-hidden="true" />
        </button>
        {toggle ? (
          <button type="button" className={toggle.icon ? "nx-mon-icon" : "nx-mon-button"} aria-label={toggle.label}
                  title={toggle.icon ? toggle.words : undefined} disabled={busy}
                  onClick={() => void run(() => actions.patch(rule.id, toggle.body), () => to("idle"), true)}>
            {toggle.icon ? <toggle.icon aria-hidden="true" /> : toggle.words}
          </button>
        ) : null}
        {splits ? (
          <button ref={splitButton} type="button" className="nx-mon-button"
                  aria-label={`split a total entry across ${label}`} disabled={busy}
                  aria-expanded={doing === "splitting"}
                  onClick={() => (doing === "splitting" ? back(splitButton) : to("splitting"))}>
            split entry
          </button>
        ) : null}
        {state === "quarantined" ? (
          <button type="button" className="nx-mon-button" aria-label={`switch ${label} back on`}
                  disabled={busy} aria-expanded={doing === "enabling"} onClick={() => to("enabling")}>
            switch back on
          </button>
        ) : null}
        <button type="button" className="nx-mon-icon" data-destructive="" aria-label={`delete ${label}`} title="delete…"
                disabled={busy} aria-expanded={doing === "deleting"}
                onClick={() => {
                  toast.close(refusedDelete(rule.id));
                  setAskedOf((actions.latest?.(rule) ?? rule).holdings);
                  to("deleting");
                }}>
          <Trash2 aria-hidden="true" />
        </button>
      </div>
      {error && !["editing", "splitting"].includes(doing) ? <Refusal text={error.text} /> : null}
      {/* mounted empty as a write leaves and filled after it, so a reader hears it. Not before: these are
          drawn in the page too, and a sheet opened over it hides it from a reader in pieces, not as one,
          where it has an `aria-live` anywhere in it */}
      {busy || undrawn ? <p className={saved ? "nx-meta" : "sr-only"} aria-live="polite">{saved}</p> : null}
      {/* mounted empty and filled, so a screen reader announces it; only where a split is offered */}
      {splits ? <p className="nx-meta" role="status">{saidSplit ? "total entry saved" : ""}</p> : null}

      {doing === "deleting" ? (
        <Ask label={`delete ${label}?`} yes="delete it" no="keep it" busy={busy} destructive
             onYes={() => void run(() => actions.remove(rule.id, askedOf.map((h) => h.id), label), () => to("idle"), true)} onNo={close}>
          {`Delete the rule ${storedRuleWords(rule.field, rule.combo, rule.compare, rule.direction, rule.threshold)} for good? `
            + (askedOf.length === 0 ? "The service forgets it."
              : `It is watching your holding${askedOf.length > 1 ? "s" : ""} ${askedOf.map((h) => h.name).join(" and ")}, `
                + `which ${askedOf.length > 1 ? "are" : "is"} kept.`)}
        </Ask>
      ) : null}
      {doing === "enabling" && why !== null ? (
        <Ask label={`switch ${label} back on?`} yes="switch it on" no="keep it" busy={busy}
             onYes={() => void run(() => actions.patch(rule.id, { enabled: true }), () => to("idle"), true)}
             onNo={close}>
          {`Switched off by the service: ${why}. Switch it back on once that is fixed: the next sweep `
            + "checks it again, and switches it off again if nothing has changed."}
        </Ask>
      ) : null}
      {doing === "editing" ? (
        <EditForm rule={rule} label={label} draft={draft} busy={busy} error={error}
                  onDraft={(d) => {
                    const keys = (Object.keys(d) as (keyof Draft)[]).filter((k) => d[k] !== draft[k]);
                    setTouched((was) => new Set([...was, ...keys]));
                    setDraft(d);
                    setError(null);
                  }} onSave={save} onCancel={close} />
      ) : null}
      {doing === "splitting" && book && actions.totalEntry ? (
        <SplitForm rule={rule} label={label} book={book} busy={busy} error={error}
                   onError={(text) => setError(text === null ? null : { text, at: "threshold" })}
                   onCancel={() => back(splitButton)}
                   onSave={(entry) => run(() => actions.totalEntry!(rule.id, entry),
                     () => { back(splitButton); setSaidSplit(true); }, false, () => "threshold")} />
      ) : null}
    </div>
  );
}

/** The surface a rule's controls are drawn in: the phone's sheet, the desk's inspector, a section. */
export function homeOf(el: HTMLElement | null): HTMLElement | null {
  return el?.closest<HTMLElement>('[role="dialog"], aside, details, section') ?? null;
}

/** The toast that says a rule's delete was refused, one a rule: by the rule's id, so that whichever controls
 *  draw the rule by then can close it, and a second refusal takes the first's place. */
export const refusedDelete = (id: string) => `refused-delete-${id}`;

/** Where the focus goes after a write that may have moved the rule: its own edit button while it is
 *  still drawn here, and enabled — a disabled one takes no focus, and the focus would stay on a dead
 *  button; else the heading of the surface it was in (or a folded list's summary); else the page's
 *  first heading. Never left on the body, where the next Tab starts from the top.
 *
 *  And never taken back: the focus somewhere live outside that surface, or in a box being typed in,
 *  means the owner went on during the write, and where they went is theirs (#565). Not anywhere else in
 *  it: a sheet that is still open may have moved the focus itself when the rule's button left. */
export function settleFocus(root: HTMLElement | null, edit: HTMLButtonElement | null, home: HTMLElement | null) {
  const active = document.activeElement;
  if (active && active !== document.body && !root?.contains(active)
    && (!home?.contains(active) || active.matches("input, select, textarea"))) return;
  if (root?.isConnected && edit && !edit.disabled) { edit.focus(); return; }
  const place = home?.isConnected ? home : document.querySelector<HTMLElement>(".nx-main");
  const target = place instanceof HTMLDetailsElement ? place.querySelector<HTMLElement>("summary")
    : place?.querySelector<HTMLElement>("h2, h3, h4") ?? null;
  if (!target) return;
  if (!target.matches("summary") && !target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
  target.focus();
}

function Refusal({ text, id, lead, again }: { text: string; id?: string; lead?: string; again?: string }) {
  // what was thrown kept one tap away, the words plain (part N)
  return <div id={id} className="nx-mon-error" role="alert">{lead}<ErrorWords raw={text} again={again} /></div>;
}

/** A question asked in place, its safe answer focused so an Enter pressed by habit keeps things as
 *  they are. In place rather than a dialog: inside the phone's sheet a second dialog would stack. */
function Ask({ label, yes, no, busy, destructive, onYes, onNo, children }: {
  label: string; yes: string; no: string; busy: boolean; destructive?: boolean;
  onYes: () => void; onNo: () => void; children: React.ReactNode;
}) {
  const safe = useRef<HTMLButtonElement>(null);
  useEffect(() => { safe.current?.focus(); }, []);
  return (
    <div className="nx-mon-ask" role="group" aria-label={label} data-poll="hold"
         onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onNo(); } }}>
      <p>{children}</p>
      <div className="nx-mon-actions">
        <Button type="button" size="sm" variant={destructive ? "destructive" : "default"} disabled={busy}
                onClick={onYes}>{yes}</Button>
        <Button ref={safe} type="button" size="sm" variant="ghost" disabled={busy} onClick={onNo}>{no}</Button>
      </div>
    </div>
  );
}

/** @param adding a rule not made yet (`AddRule.tsx`): no name box, since a spread's rules share its name,
 *  and "add" where an edit saves; while it is on its way it cannot be cancelled */
export function EditForm({ rule, label, draft, busy, error, adding = false, onDraft, onSave, onCancel }: {
  rule: Rule; label: string; draft: Draft; busy: boolean; adding?: boolean;
  /** `lead`: the page's own words before what was thrown; `again`: how a retry is said (`plainWords`) */
  error: { text: string; at: Spot; lead?: string; again?: string } | null;
  onDraft: (d: Draft) => void; onSave: (e: React.FormEvent) => void; onCancel: () => void;
}) {
  const id = useId();
  const threshold = useRef<HTMLInputElement>(null);
  useEffect(() => { threshold.current?.focus(); }, []);
  const set = (change: Partial<Draft>) => onDraft({ ...draft, ...change });
  /** the props that tie a control to its refusal, when it has one */
  const tie = (spot: Spot) => error?.at === spot
    ? { "aria-invalid": true, "aria-describedby": `${id}-${spot}-error` } : {};
  const said = (spot: Spot) => error?.at === spot ? <Refusal id={`${id}-${spot}-error`} text={error.text} lead={error.lead} again={error.again} /> : null;

  return (
    <form className="nx-mon-form" aria-label={adding ? `adding a rule to ${label}` : `editing ${label}`} data-poll="hold" noValidate onSubmit={onSave}
          onKeyDown={(e) => {
            // Escape is the form's: it cancels the edit and goes no further, so the desk's
            // inspector, which closes on an Escape nobody handled, stays open
            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onCancel(); }
          }}>
      <p className="nx-mon-draft" data-testid="draft" aria-live="polite">
        <ShortWords short={draftWords(rule, draft)} full={draftSentence(rule, draft)} />
      </p>
      <div className="nx-mon-fields">
        {rule.combo && !adding ? (
          <div className="nx-mon-field nx-mon-name">
            <label htmlFor={`${id}-name`}>name</label>
            <input id={`${id}-name`} autoComplete="off" value={draft.name}
                   onChange={(e) => set({ name: e.target.value })} {...tie("name")} />
            {said("name")}
            {renameNote(rule) ? <small className="nx-meta">{renameNote(rule)}</small> : null}
          </div>
        ) : null}
        <div className="nx-mon-field">
          <label htmlFor={`${id}-field`}>what it watches</label>
          <select id={`${id}-field`} value={draft.field} onChange={(e) => set({ field: e.target.value })} {...tie("field")}>
            {fieldsFor(rule).map((f) => <option key={f} value={f}>{ruleField(f)}</option>)}
          </select>
          {said("field")}
        </div>
        <div className="nx-mon-field">
          {/* one button, as the add form chooses a rule's direction. A span, not a label: a press on a
              button's label presses the button, and this one flips. Its own name says "direction" */}
          <span aria-hidden="true">direction</span>
          <DirectionButton of="direction" value={draft.direction} onChange={(d) => set({ direction: d })} />
        </div>
        <div className="nx-mon-field">
          <label htmlFor={`${id}-compare`}>compare</label>
          <select id={`${id}-compare`} value={draft.compare} onChange={(e) => set({ compare: e.target.value })}
                  {...tie("compare")}>
            <option value="abs">its size, |x|</option>
            <option value="signed">signed</option>
          </select>
          {said("compare")}
        </div>
        <div className="nx-mon-field">
          <label htmlFor={`${id}-threshold`}>threshold</label>
          <input ref={threshold} id={`${id}-threshold`} inputMode="decimal" autoComplete="off" value={draft.threshold}
                 onChange={(e) => set({ threshold: e.target.value })} {...tie("threshold")} />
          {said("threshold")}
        </div>
      </div>
      {said("form")}
      <div className="nx-mon-actions">
        <Button type="submit" size="sm" disabled={busy}>{adding ? (busy ? "adding…" : "add") : busy ? "saving…" : "save"}</Button>
        <Button type="button" size="sm" variant="ghost" disabled={adding && busy} onClick={onCancel}>cancel</Button>
      </div>
    </form>
  );
}

/** A points figure as the service stores one: two places, or as many as four where it has them —
 *  a derived Entry is rounded to four (`round4`), and showing two would hide what was written. */
function points(n: number | null | undefined): string {
  if (n === undefined) return "not read";
  if (n === null) return DASH;
  const places = String(Number(n.toFixed(4))).split(".")[1]?.length ?? 0;
  return fixed(n, Math.max(2, places));
}

/** Escape is the form's: it cancels and goes no further, so neither the desk's inspector nor the
 *  phone's sheet — whose dismissal does not ask whether the key was handled — closes under it. */
const escapeCancels = (onCancel: () => void, busy = false) => (e: React.KeyboardEvent) => {
  // and while a save is on its way it cancels nothing: the form stays to say how the save went,
  // a refusal included, rather than going and leaving a late refusal nowhere to be said
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (!busy) onCancel(); }
};

/** A total entry across the holdings a rule covers (#336), with what each gets before it is saved.
 *  The refusal — the draft's or the service's — is said beside the box, the one thing typed here. */
function SplitForm({ rule, label, book, busy, error, onError, onSave, onCancel }: {
  rule: Rule; label: string; book: NonNullable<MonitorActions["book"]>; busy: boolean;
  error: { text: string } | null; onError: (text: string | null) => void;
  onSave: (entry: number) => Promise<void>; onCancel: () => void;
}) {
  const id = useId();
  const [text, setText] = useState("");
  // a REF as well as `busy`: two submits in one tick both read `busy` from before either set it
  const sending = useRef(false);
  const counts = splitCounts(rule, book.holdings, book.privacy);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { box.current?.focus(); }, []);
  const total = totalOf(text);
  const preview = splitPreview(rule, "entry" in total ? total.entry : null, book.monitors, book.holdings);
  const anyDerived = preview.rows.some((r) => r.derived);
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if ("error" in total) { onError(total.error); return; }
    if (sending.current) return;
    sending.current = true;
    void onSave(total.entry).finally(() => { sending.current = false; });
  };
  return (
    <form className="nx-mon-form" aria-label={`split a total entry across ${label}`} data-poll="hold" noValidate
          onSubmit={save} onKeyDown={escapeCancels(onCancel, busy)}>
      <div className="nx-mon-fields">
        <div className="nx-mon-field">
          <div className="nx-noted">
            <label htmlFor={`${id}-total`}>total entry, per contract</label>
            <InfoNote about="total entry">
              <p>Signed as an Entry is: received positive, paid negative.</p>
              <p>
                The service writes one holding: the one no rule watches alone takes the total less the
                others&apos; Entries, so each holding&apos;s own Entry stays the one record of what it took in.
              </p>
            </InfoNote>
          </div>
          <input ref={box} id={`${id}-total`} inputMode="decimal" autoComplete="off" value={text}
                 placeholder="credit +, debit −" aria-invalid={error ? true : undefined}
                 aria-describedby={error ? `${id}-error` : undefined}
                 onChange={(e) => { setText(e.target.value); onError(null); }} />
          {error ? <Refusal id={`${id}-error`} text={error.text} /> : null}
        </div>
      </div>
      <table className="nx-mon-split">
        <thead><tr><th scope="col">holding</th><th scope="col">entry now</th><th scope="col">after</th></tr></thead>
        <tbody>
          {preview.rows.map((r) => (
            <tr key={r.id} data-derived={r.derived ? "" : undefined}>
              <th scope="row">{r.name}</th>
              <td>{points(r.now)}</td>
              <td>{r.derived
                ? (r.after === undefined ? "the rest" : `${points(r.after)} — the rest`)
                : `${points(r.after)} — ${anyDerived ? "kept: it has a rule of its own" : "unchanged"}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {counts ? <p className="nx-mon-note" data-testid="split-counts">{counts}</p> : null}
      {preview.why ? (
        <p className="nx-mon-note" data-testid="split-why">{`The service will refuse this: ${preview.why}.`}</p>
      ) : null}
      <div className="nx-mon-actions">
        <Button type="submit" size="sm" disabled={busy}>{busy ? "saving…" : "save the split"}</Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel}>cancel</Button>
      </div>
    </form>
  );
}

