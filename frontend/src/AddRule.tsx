/** "add rule" beside a detail's Rules heading, and the form it opens under them, on the desk's
 *  inspector and the phone's sheet alike (the owner, 2026-12-24). The fields are the rule editor's own;
 *  what they start on and send is `add-rule.ts`.
 *
 *  An open form holds the page's poll, so what it is on can be as old as the owner leaves it: the book is
 *  read again before the rule is sent, and where that has been renamed, corrected, recorded as held,
 *  closed or deleted elsewhere, or a rule on it would be linked to other holdings than the page has it,
 *  nothing goes, what changed is said, and the page is read again. */
import { useContext, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Plus } from "lucide-react";

import {
  addRuleBody, addRuleSpot, changedWords, copyWords, heldTwiceWords, linkedWords, linksOf, newRuleOn, shape, structureNow, unaddable,
  type About, type BookNow, type Structure,
} from "./add-rule";
import { toast } from "@/components/ui/toast";
import type { Draft, Spot } from "./edit";
import { EditForm, MonitorActionsContext, type MonitorActions } from "./MonitorEdit";
import { answered } from "./shared/answered";
import type { Entry, Holding } from "./shared/api";
import { mayHaveBeenMade, plainWords, rawError } from "./shared/errors";

/** One of the two reads before a rule is sent, refused or not answered: which, and what was thrown. */
class Unread extends Error {
  readonly lead: string;
  constructor(what: "rules" | "holdings", why: unknown) {
    super(rawError(why));
    this.lead = `the ${what} could not be read, so what changed elsewhere could not be checked: `;
  }
}
const got = <T,>(what: "rules" | "holdings", asked: Promise<T>) =>
  answered(asked).catch((why: unknown) => { throw new Unread(what, why); });

/** @param on what a new rule would be on, or null where that cannot be read
 *  @param label what the page calls it
 *  @param of the holding or the watched row the detail is of
 *  @param listed the ids of the rules among `children`
 *  @param children the rules already there, between the heading's line and the form */
export function RulesWithAdd({ heading, on, label, of, listed, children }: {
  heading: ReactNode; on: Structure | null; label: string; of: { holding: Holding } | { entry: Entry };
  listed: readonly string[]; children: ReactNode;
}) {
  const actions = useContext(MonitorActionsContext);
  const { addRule: add, readRules, readHoldings, reread } = actions ?? {};
  const holdings = actions?.book?.holdings ?? null;
  const note = "holding" in of ? heldTwiceWords(of.holding, holdings) : on && linkedWords(on, of.entry.positions, holdings);
  // what the page has a rule here linked to; the holding itself is open, whatever list it came from
  const links = holdings === null || on === null ? null
    : linksOf(on, "holding" in of && !holdings.some((h) => h.id === of.holding.id) ? [...holdings, of.holding] : holdings);
  const about: About = "holding" in of ? { holding: of.holding, rules: listed } : of;
  // the holdings for a watched row too: its own rule may be linked to nothing where a new one would be (#501)
  const read = async (): Promise<BookNow> => {
    const [monitors, stored] = await Promise.all([got("rules", readRules!()), got("holdings", readHoldings!())]);
    return { monitors, holdings: stored };
  };
  return add && readRules && readHoldings && reread && on ? (
    <Adding heading={heading} on={on} label={label} note={note} links={links} holdings={holdings}
            listed={listed.join()} about={about} read={read} reread={reread} add={add}>
      {children}
    </Adding>
  ) : <>{heading}{children}</>;
}

/** In place of the rules listed, once they have changed: no id is this. */
const SEEN = "seen";

/** @param links what the page has a rule here linked to, or null where the holdings are not read
 *  @param holdings what that is read from: another list each time the page has read them */
function Adding({ heading, on, label, note, links, holdings, listed, about, read, reread, add, children }: {
  heading: ReactNode; on: Structure; label: string; note: string | null; links: string | null;
  holdings: readonly Holding[] | null; listed: string; about: About;
  read: () => Promise<BookNow>; reread: () => Promise<void>; add: NonNullable<MonitorActions["addRule"]>; children: ReactNode;
}) {
  // what is typed, and the legs it was typed about: the rule is made on the structure as the page has
  // it when it is sent, so a rename meanwhile is followed, and a corrected quantity is said first
  const [form, setForm] = useState<{ legs: string; draft: Draft } | null>(null);
  // `links`: what a refusal over a change in them said a rule here is linked to
  const [error, setError] = useState<{ text: string; at: Spot; lead?: string; again?: string; links?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  /** the rules listed as the last one was added: where the list is still that, the eye is told too, with
   *  what was said of its contracts then */
  const [added, setAdded] = useState<string | null>(null);
  const [addedNote, setAddedNote] = useState<string | null>(null);
  /** what a refused "add" has said a rule here is linked to: the next one is judged by that, so that a
   *  change the page never comes to draw is said once and another is said too */
  const [told, setTold] = useState<string | null>(null);
  // ...until the page reads the holdings again and has other links: the form then says what those are, so
  // the refusal goes and the next "add" is judged by them. By the list and not by `links`, which are the
  // same where the change was undone before the page came to draw it
  const [drawn, setDrawn] = useState(holdings);
  if (holdings !== drawn) {
    setDrawn(holdings);
    if (links !== null && told !== null && links !== told) setTold(null);
    if (links !== null && error?.links !== undefined && links !== error.links) setError(null);
  }
  /** what this form last knew a rule here to be linked to, kept while the holdings' values are not read */
  const seen = useRef(links);
  if (links !== null) seen.current = links;
  // a REF as well as `busy`: two submits in one tick both read `busy` from before either set it
  const sending = useRef(false);
  const button = useRef<HTMLButtonElement>(null);

  const open = () => {
    setForm({ legs: shape(on.legs), draft: newRuleOn(on, label).draft });
    // said before a threshold is typed for nothing
    const never = unaddable(on);
    setError(never === null ? null : { text: never, at: "form" });
    setAdded(null);
    // this form's own: nothing an earlier one knew or said
    setTold(null);
    seen.current = links;
  };
  // while it is on its way nothing closes the form: it stays to say how the write went
  const close = () => { if (sending.current) return; setForm(null); setError(null); button.current?.focus(); };

  /** Why nothing was added, beside what would change it; by the page where the detail has gone meanwhile.
   *  Drawn first: the page read again may have taken this form, and what it would have said, with it. */
  const refuse = (text: string, at: Spot, lead?: string, linked?: string) => {
    flushSync(() => { setBusy(false); });
    if (button.current === null) toast.add({ title: `nothing was added to ${label}: ${lead ?? ""}${plainWords(text)}`, type: "error" });
    else setError({ text, at, lead: lead === undefined ? undefined : `Nothing was added: ${lead}`, links: linked });
  };
  /** A write whose outcome is not known: the rule may be there, so nothing says it is not, and it is never
   *  sent again by itself. The page is read again first, for the list to be checked against. */
  const unsure = async (why: string) => {
    const again = "add it again only if it is not there";
    await answered(reread()).catch(() => undefined);
    flushSync(() => { setBusy(false); });
    if (button.current === null) {
      toast.add({ title: `a rule may have been added to ${label}, so check its rules: ${plainWords(why, again)}`, type: "error" });
    } else setError({ text: why, at: "form", lead: "The rule may have been added, so check the rules: ", again });
  };
  /** What has changed since the form opened, said, the page read again and nothing sent; else the book as
   *  just read, which is what the form is about still. */
  const unchanged = async (): Promise<(BookNow & { note: string | null }) | null> => {
    const now = await read();
    const found = structureNow(about, now);
    const lost = "lost" in found;
    // the links themselves and not the words for them: one gone changes the rule as much as one come
    const known = told ?? links ?? seen.current;
    // never known, the holdings unread since the form opened: only what it would have said is news
    const relinked = !lost && (known === null ? found.note !== null : found.links !== known);
    const changed = lost ? found.lost
      : [changedWords(on, found.on), relinked ? found.linkWords : null].filter((w) => w !== null).join(" ");
    if (changed === "") return { ...now, note: lost ? null : found.note };
    if (!lost) {
      setTold(found.links);
      // what it is checked against at the next "add": the page draws this once it is read again
      setForm((f) => f && { ...f, legs: shape(found.on.legs) });
    }
    await answered(reread()).catch(() => undefined);
    refuse(lost ? changed : `${changed} Check the rule, then add again.`, "form", "", relinked ? found.links : undefined);
    return null;
  };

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
      const now = await unchanged();
      if (now === null) return;
      try {
        await add(out.body);
      } catch (err: unknown) {
        const text = rawError(err);
        if (mayHaveBeenMade(err)) { await unsure(text); return; }
        refuse(copyWords(text, newRuleOn(on, label).rule, form.draft, now.monitors), addRuleSpot(text));
        return;
      }
      // committed NOW: the button is disabled until `busy` is drawn false, and takes no focus till then
      flushSync(() => { setBusy(false); setForm(null); setAdded(listed); setAddedNote(now.note); });
      button.current?.focus();
    } catch (err: unknown) {
      // the book could not be read again, so nothing was sent
      refuse(rawError(err), "form", err instanceof Unread ? err.lead : "");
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
        {added === null ? "" : unseen ? `rule added: ${addedNote ?? "it is listed here once the page is read again"}` : "rule added"}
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
