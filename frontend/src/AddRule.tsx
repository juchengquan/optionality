/** "add rule" beside a detail's Rules heading, and the form it opens under them, on the desk's
 *  inspector and the phone's sheet alike (the owner, 2026-12-24). The fields are the rule editor's own;
 *  what they start on and send is `add-rule.ts`. */
import { useContext, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Plus } from "lucide-react";

import { addRuleBody, addRuleSpot, heldTwiceWords, newRuleOn, type Structure } from "./add-rule";
import type { Draft, Spot } from "./edit";
import { EditForm, MonitorActionsContext, type MonitorActions } from "./MonitorEdit";
import type { Holding } from "./shared/api";
import { rawError } from "./shared/errors";

/** @param on what a new rule would be on, or null where that cannot be read
 *  @param label what the page calls it
 *  @param holding the holding it is on, where it is on one
 *  @param children the rules already there, between the heading's line and the form */
export function RulesWithAdd({ heading, on, label, holding, children }: {
  heading: ReactNode; on: Structure | null; label: string; holding?: Holding; children: ReactNode;
}) {
  const actions = useContext(MonitorActionsContext);
  const add = actions?.addRule;
  const note = holding ? heldTwiceWords(holding, actions?.book?.holdings ?? null) : null;
  return add && on ? <Adding heading={heading} on={on} label={label} note={note} add={add}>{children}</Adding> : <>{heading}{children}</>;
}

function Adding({ heading, on, label, note, add, children }: {
  heading: ReactNode; on: Structure; label: string; note: string | null; add: NonNullable<MonitorActions["addRule"]>; children: ReactNode;
}) {
  // what the form is on is fixed as it opens, as its draft is: a poll meanwhile changes neither
  const [form, setForm] = useState<{ on: Structure; start: ReturnType<typeof newRuleOn>; draft: Draft } | null>(null);
  const [error, setError] = useState<{ text: string; at: Spot } | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  // a REF as well as `busy`: two submits in one tick both read `busy` from before either set it
  const sending = useRef(false);
  const button = useRef<HTMLButtonElement>(null);

  const open = () => {
    const start = newRuleOn(on, label);
    setForm({ on, start, draft: start.draft });
    setError(null);
    setSaid("");
  };
  // while it is on its way nothing closes the form: it stays to say how the write went
  const close = () => { if (sending.current) return; setForm(null); setError(null); button.current?.focus(); };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (form === null || sending.current) return;
    const out = addRuleBody(form.on, form.draft);
    if ("error" in out) { setError({ text: out.error, at: out.at }); return; }
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      await add(out.body);
      // committed NOW: the button is disabled until `busy` is drawn false, and takes no focus till then
      flushSync(() => { setBusy(false); setForm(null); setSaid("rule added"); });
      button.current?.focus();
    } catch (err: unknown) {
      const text = rawError(err);
      setError({ text, at: addRuleSpot(text) });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <>
      <div className="nx-rules-head">
        {heading}
        <button ref={button} type="button" className="nx-mon-button nx-rules-add" aria-label={`add rule to ${label}`}
                aria-expanded={form !== null} disabled={busy} onClick={() => (form ? close() : open())}>
          <Plus aria-hidden="true" />add rule
        </button>
      </div>
      {/* mounted empty and filled, so a reader hears it; the eye sees the rule's own line arrive, but
          where it is linked to no holding none does, and the words are for the eye too. Before the
          rules, so that their card still ends with what is drawn; and no `status`, which here is what
          a holding's own edit says */}
      <p className={note && said ? "nx-meta" : "sr-only"} aria-live="polite">{note && said ? `${said}: ${note}` : said}</p>
      {children}
      {form ? (
        <div className="nx-mon nx-rules-new">
          {note ? <p className="nx-meta">{note}</p> : null}
          <EditForm adding rule={form.start.rule} label={label} draft={form.draft} busy={busy} error={error}
                    onDraft={(draft) => { setForm({ ...form, draft }); setError(null); }}
                    onSave={(e) => void save(e)} onCancel={close} />
        </div>
      ) : null}
    </>
  );
}
