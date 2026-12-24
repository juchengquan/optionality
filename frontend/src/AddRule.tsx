/** "add rule" beside a detail's Rules heading, and the form it opens under them, on the desk's
 *  inspector and the phone's sheet alike (the owner, 2026-12-24). The fields are the rule editor's own;
 *  what they start on and send is `add-rule.ts`. */
import { useContext, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Plus } from "lucide-react";

import { addRuleBody, addRuleSpot, copyWords, heldTwiceWords, newRuleOn, shape, unaddable, type Structure } from "./add-rule";
import type { Draft, Spot } from "./edit";
import { EditForm, MonitorActionsContext, type MonitorActions } from "./MonitorEdit";
import type { Holding, Monitor } from "./shared/api";
import { rawError } from "./shared/errors";

/** @param on what a new rule would be on, or null where that cannot be read
 *  @param label what the page calls it
 *  @param holding the holding it is on, where it is on one
 *  @param listed the ids of the rules among `children`
 *  @param children the rules already there, between the heading's line and the form */
export function RulesWithAdd({ heading, on, label, holding, listed, children }: {
  heading: ReactNode; on: Structure | null; label: string; holding?: Holding; listed: readonly string[]; children: ReactNode;
}) {
  const actions = useContext(MonitorActionsContext);
  const add = actions?.addRule;
  const note = holding ? heldTwiceWords(holding, actions?.book?.holdings ?? null) : null;
  return add && on ? (
    <Adding heading={heading} on={on} label={label} note={note} listed={listed.join()} monitors={actions?.book?.monitors ?? []} add={add}>
      {children}
    </Adding>
  ) : <>{heading}{children}</>;
}

/** In place of the rules listed, once they have changed: no id is this. */
const SEEN = "seen";

function Adding({ heading, on, label, note, listed, monitors, add, children }: {
  heading: ReactNode; on: Structure; label: string; note: string | null; listed: string; monitors: readonly Monitor[];
  add: NonNullable<MonitorActions["addRule"]>; children: ReactNode;
}) {
  // what is typed, and the legs it was typed about: the rule is made on the structure as the page has
  // it when it is sent, so a rename meanwhile is followed, and a corrected quantity is said first
  const [form, setForm] = useState<{ legs: string; draft: Draft } | null>(null);
  const [error, setError] = useState<{ text: string; at: Spot } | null>(null);
  const [busy, setBusy] = useState(false);
  /** the rules listed as the last one was added: where the list is still that, the eye is told too */
  const [added, setAdded] = useState<string | null>(null);
  // a REF as well as `busy`: two submits in one tick both read `busy` from before either set it
  const sending = useRef(false);
  const button = useRef<HTMLButtonElement>(null);

  const open = () => {
    setForm({ legs: shape(on.legs), draft: newRuleOn(on, label).draft });
    // said before a threshold is typed for nothing
    const never = unaddable(on);
    setError(never === null ? null : { text: never, at: "form" });
    setAdded(null);
  };
  // while it is on its way nothing closes the form: it stays to say how the write went
  const close = () => { if (sending.current) return; setForm(null); setError(null); button.current?.focus(); };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (form === null || sending.current) return;
    if (form.legs !== shape(on.legs)) {
      setForm({ ...form, legs: shape(on.legs) });
      setError({ text: "its quantities changed while this was open: check the threshold, then add again", at: "threshold" });
      return;
    }
    const out = addRuleBody(on, form.draft);
    if ("error" in out) { setError({ text: out.error, at: out.at }); return; }
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      await add(out.body);
      // committed NOW: the button is disabled until `busy` is drawn false, and takes no focus till then
      flushSync(() => { setBusy(false); setForm(null); setAdded(listed); });
      button.current?.focus();
    } catch (err: unknown) {
      const text = rawError(err);
      setError({ text: copyWords(text, newRuleOn(on, label).rule, form.draft, monitors), at: addRuleSpot(text) });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  // its line has come: said once, and not again should the list go back to what it was
  if (added !== null && added !== SEEN && added !== listed) setAdded(SEEN);
  // no line of its own has come: it is linked to no holding, or the page could not be read again
  const unseen = added !== null && added === listed;

  return (
    <>
      <div className="nx-rules-head">
        {heading}
        <button ref={button} type="button" className="nx-mon-button nx-rules-add" aria-label={`add rule to ${label}`}
                aria-expanded={form !== null} disabled={busy} onClick={() => (form ? close() : open())}>
          <Plus aria-hidden="true" />add rule
        </button>
      </div>
      {/* mounted empty and filled, so a reader hears it; the eye sees the rule's own line arrive, and is
          told too where none does. Before the rules, so that their card still ends with what is drawn;
          and no `status`, which here is what a holding's own edit says */}
      <p className={unseen ? "nx-meta" : "sr-only"} aria-live="polite">
        {added === null ? "" : unseen ? `rule added: ${note ?? "it is listed here once the page is read again"}` : "rule added"}
      </p>
      {children}
      {form ? (
        <div className="nx-mon nx-rules-new">
          {note ? <p className="nx-meta">{note}</p> : null}
          <EditForm adding rule={newRuleOn(on, label).rule} label={label} draft={form.draft} busy={busy} error={error}
                    onDraft={(draft) => { setForm({ ...form, draft }); setError(null); }}
                    onSave={(e) => void save(e)} onCancel={close} />
        </div>
      ) : null}
    </>
  );
}
