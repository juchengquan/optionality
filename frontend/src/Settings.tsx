import { useState } from "react";

import type { Health, Reference } from "./shared/api";
import { ErrorWords } from "./shared/ErrorWords";
import type { Source } from "backend/schemas";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import { Button } from "@/components/ui/button";
import type { ArrangementChoice, EntryStyle, UpColour } from "./shared/prefs";
import { References } from "./shared/References";
import { Glyph } from "./NeedsLine";
import { fetchedWords } from "./shared/format";
import type { Need } from "./needs";

/** The cadences offered, as the old page's Service panel offered them. */
const REFRESH_PRESETS = [5, 10, 15, 30, 60, 120];

/** Settings' groups (as Flock's are): a nav beside one pane on the desk, every group stacked on the
 *  phone. What a viewer prefers, then what the service says of itself, each under the switch or
 *  reading it belongs to. */
const GROUPS = [
  { id: "needs", label: "Needs you" },
  { id: "service", label: "Service" },
  { id: "look", label: "Look" },
  { id: "device", label: "This device" },
] as const;
type GroupId = (typeof GROUPS)[number]["id"];

interface SettingsProps {
  /** the phone stacks the groups under headings; the desk puts a nav beside one pane (#410) */
  phone: boolean;
  /** Done, and the sheet's own close: both end it */
  onClose: () => void;
  up: UpColour; onUp: (up: UpColour) => void;
  entryStyle: EntryStyle; onEntryStyle: (style: EntryStyle) => void;
  privacy: boolean; onPrivacy: (on: boolean) => void;
  choice: ArrangementChoice; onChoice: (choice: ArrangementChoice) => void;
  refresh: number; onRefresh: (seconds: number) => void;
  /** the service's sweep (#442): a preset, or null for `.env`'s; answers the refusal's raw words, or
   *  null once `/health` has been read back */
  onSweep: (seconds: number | null) => Promise<string | null>;
  health: Health | null;
  /** the whole list, holdings included where the page has them valued */
  needs: Need[];
  /** whether the list can claim to be whole: only with every holding valued (ADR 0012) */
  complete: boolean;
  /** when the holdings it read were valued — polled in session, asked for again on opening outside it */
  holdingsAt: string | null;
  references: Reference[];
  onAddReference: (body: { code: string; label?: string; source: Source }) => Promise<boolean>;
  onRemoveReference: (id: string) => void;
  /** a keep or drop not yet seen in `references` (useBook's `referencesPending`) */
  referencesPending: boolean;
}

/** Settings and the Service panel's content in one place (ADR 0023): what this viewer prefers, and
 *  where the service stands in full. On the desk it is a side sheet; on the phone, a bottom sheet over
 *  the book, like the Add form's (#410).
 *
 *  Drawn in groups after Flock's Settings: the desk shows a nav of them beside one pane, the phone
 *  every group stacked under its heading. Every group stays mounted on the desk (the unopened ones
 *  inert and transparent) so a control is found whether or not its group is showing.
 *
 *  Every preference is a cookie, as viewer preferences are (CLAUDE.md: Config), and every one is
 *  applied the moment it is chosen — there is no Save, so nothing chosen can be lost by closing.
 */
export function Settings(p: SettingsProps) {
  return (
    <div className="nx-settings">
      {p.phone ? <PhoneGroups p={p} /> : <DeskGroups p={p} />}
      <Footer onDone={p.onClose} />
    </div>
  );
}

/** What a group holds, in its own words: the sections keep the headings they had. */
function GroupContent({ id, p }: { id: GroupId; p: SettingsProps }) {
  switch (id) {
    case "needs":
      return (
        <section data-testid="needs">
          {/* the claim of a whole list is withdrawn whenever the holdings are not valued, items
              or none: a holding at its Level that no rule watches is the one need only they show */}
          {p.complete ? null
            : <p className="nx-meta">the holdings are not valued, so this may be short</p>}
          {p.needs.length === 0
            ? (p.complete ? <p className="nx-meta">nothing needs you</p> : null)
            : <ul className="nx-meta">{p.needs.map((n, i) => (
              <li key={`${i}:${n.text}`} data-kind={n.kind}><Glyph kind={n.kind} />{n.text}</li>
            ))}</ul>}
          {p.holdingsAt ? <p className="nx-meta">{`holdings valued at ${p.holdingsAt}`}</p> : null}
        </section>
      );
    case "service":
      return (
        <>
          <section data-testid="service">
            <p className="nx-meta">
              {p.health ? `${p.health.provider.name} ${p.health.provider.ok ? "up" : "down"}` : "provider unknown"}
              {p.health ? ` · alarms ${p.health.monitor.alarms.label}` : ""}
              {p.health?.monitor.last_sweep_at ? ` · last sweep ${fetchedWords(p.health.monitor.last_sweep_at)}` : ""}
            </p>
          </section>
          <ServiceSweep health={p.health} onSweep={p.onSweep} />
          <References references={p.references} onAdd={p.onAddReference} onRemove={p.onRemoveReference}
                      pending={p.referencesPending} />
        </>
      );
    case "look":
      return (
        <>
          <Field>
            <FieldLabel htmlFor="nx-up">up is</FieldLabel>
            <NativeSelect id="nx-up" value={p.up}
                          onChange={(e) => p.onUp(e.target.value === "red" ? "red" : "green")}>
              <option value="green">green — red is down</option>
              <option value="red">red — green is down</option>
            </NativeSelect>
            <FieldDescription>
              Prices and P&L follow this. Alarms, faults and entry signals never do: they keep their own
              colour and a glyph, so a ringing row cannot be read as the market moving.
            </FieldDescription>
          </Field>

          <Field>
            <FieldLabel htmlFor="nx-entry">a fired entry signal looks</FieldLabel>
            <NativeSelect id="nx-entry" value={p.entryStyle}
                          onChange={(e) => p.onEntryStyle(e.target.value === "risk" ? "risk" : "opportunity")}>
              <option value="opportunity">like an opportunity</option>
              <option value="risk">like an alarm</option>
            </NativeSelect>
            <FieldDescription>
              A watchlist rule that fires says a spread is worth selling — good news, not a risk on
              something held.
            </FieldDescription>
          </Field>

          <Field>
            <FieldLabel htmlFor="nx-privacy">money</FieldLabel>
            <NativeSelect id="nx-privacy" value={p.privacy ? "hidden" : "shown"}
                          onChange={(e) => p.onPrivacy(e.target.value === "hidden")}>
              <option value="shown">shown</option>
              {/* what stays is the note's to say, once (2026-11-17) */}
              <option value="hidden">hidden</option>
            </NativeSelect>
            <FieldDescription>
              For a screen somebody else can see. Dollars and the count of contracts are hidden; %, Δ, DTE
              and figures in points per contract — cost to close, entry, the pace gap, the payoff — stay,
              since none says how big a trade is.
            </FieldDescription>
          </Field>

          <Field>
            <FieldLabel htmlFor="nx-arrangement">arrangement</FieldLabel>
            <NativeSelect id="nx-arrangement" value={p.choice}
                          onChange={(e) => p.onChoice(
                            e.target.value === "desk" || e.target.value === "phone" ? e.target.value : "auto")}>
              <option value="auto">by the screen's width</option>
              <option value="desk">always the desk</option>
              <option value="phone">always the phone</option>
            </NativeSelect>
            <FieldDescription>For this device only.</FieldDescription>
          </Field>
        </>
      );
    case "device":
      return (
        <Field>
          <FieldLabel htmlFor="nx-refresh">refresh every</FieldLabel>
          <NativeSelect id="nx-refresh" value={p.refresh}
                        onChange={(e) => p.onRefresh(Number(e.target.value))}>
            {REFRESH_PRESETS.map((n) => <option key={n} value={n}>{n}s</option>)}
          </NativeSelect>
          <FieldDescription>
            How often this page asks, on this device. Each poll is a live call, so faster is not free
            (ADR 0010).
          </FieldDescription>
        </Field>
      );
  }
}

/** One group's settings, one under another, a rule between them. */
function Body({ id, p }: { id: GroupId; p: SettingsProps }) {
  return (
    <div className="nx-settings-body">
      <GroupContent id={id} p={p} />
    </div>
  );
}

/** The desk: a nav of groups at the left, the chosen one's pane at the right (Flock's Settings, as
 *  this page's own look). Every group is drawn, the others `inert` and transparent, so the pane
 * keeps its height as one is chosen and nothing hidden can be typed into. */
function DeskGroups({ p }: { p: SettingsProps }) {
  const [chosen, setChosen] = useState<GroupId>(GROUPS[0].id);
  return (
    <div className="nx-settings-desk">
      <nav aria-label="Settings groups" className="nx-settings-nav">
        <ul>
          {GROUPS.map(({ id, label }) => (
            <li key={id}>
              <button type="button" aria-current={chosen === id ? "true" : undefined}
                      onClick={() => setChosen(id)}>
                {label}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className="nx-settings-pane">
        {GROUPS.map(({ id, label }) => (
          <section key={id} aria-labelledby={`settings-group-${id}`} inert={chosen !== id}
                   className={chosen === id ? undefined : "nx-settings-unseen"}>
            <h3 id={`settings-group-${id}`}>{label}</h3>
            <Body id={id} p={p} />
          </section>
        ))}
      </div>
    </div>
  );
}

/** The phone: every group stacked under its heading, a rule between them, scrolling in the sheet
 *  (the desk's nav has room for a pane; a phone does not, and four short groups are no list to
 *  drill into). */
function PhoneGroups({ p }: { p: SettingsProps }) {
  return (
    <div className="nx-settings-stack">
      {GROUPS.map(({ id, label }) => (
        <section key={id} aria-labelledby={`settings-group-${id}`}>
          <h3 id={`settings-group-${id}`}>{label}</h3>
          <Body id={id} p={p} />
        </section>
      ))}
    </div>
  );
}

/** The foot of the sheet (Flock's): what is kept where, and Done. */
function Footer({ onDone }: { onDone: () => void }) {
  return (
    <div className="nx-settings-footer">
      <span className="nx-meta">Kept in this browser, except the service's sweep.</span>
      <Button variant="outline" size="sm" onClick={onDone}>Done</Button>
    </div>
  );
}

/** The service's own sweep (#442, ADR 0025): the one knob the service keeps in its database rather
 *  than `.env`. Not a viewer preference — every page and the alarms share it — so it is written to
 *  the service, and what the box shows is what `/health` read back says is in force, never the
 *  choice itself: a refused choice must not look applied. */
function ServiceSweep({ health, onSweep }: {
  health: Health | null; onSweep: (seconds: number | null) => Promise<string | null>;
}) {
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const sweep = health?.settings;
  // an older service, or a test's, says nothing of presets: the line above still names the sweep
  if (!sweep?.sweep_presets) return null;
  const inForce = sweep.sweep_source === "settings" ? String(sweep.sweep_seconds) : "default";
  const choose = async (value: string) => {
    setSaving(true);
    try {
      setRefused(await onSweep(value === "default" ? null : Number(value)));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Field>
      <FieldLabel htmlFor="nx-sweep">service sweeps every</FieldLabel>
      <NativeSelect id="nx-sweep" value={inForce} disabled={saving}
                    onChange={(e) => void choose(e.target.value)}>
        <option value="default">{`default (.env, ${sweep.sweep_default_seconds}s)`}</option>
        {sweep.sweep_presets.map((n) => <option key={n} value={String(n)}>{n}s</option>)}
      </NativeSelect>
      <FieldDescription>
        How often the service itself reads the market and checks every rule, for every page and the
        alarms alike, from its next sweep. Each sweep is one Provider call, shared with every page's
        polls, so nothing under 5s. A limit counted in sweeps keeps its time: a faster sweep checks
        more often and never judges sooner.
      </FieldDescription>
      {refused !== null
        ? <p className="nx-meta" role="alert"><ErrorWords raw={refused} /></p>
        : null}
      {/* a value in the database the service would not use — a hand edit, or a database it could
          not read (#442's review): the box says "default", and this says why */}
      {sweep.sweep_refused
        ? <p className="nx-meta">{`the stored choice (${sweep.sweep_refused}) is not one of these, so the `
            + `service sweeps at .env's ${sweep.sweep_default_seconds}s`}</p>
        : null}
    </Field>
  );
}
