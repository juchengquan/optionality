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

/** Settings' groups (as Flock's are), chosen as tabs: the desk's down the left beside one pane, the
 *  phone's across the top of the sheet over one group's card. What a viewer prefers, then what the
 *  service says of itself, each under the switch or reading it belongs to. */
const GROUPS = [
  { id: "needs", label: "Needs you" },
  { id: "service", label: "Service" },
  { id: "look", label: "Look" },
  { id: "device", label: "This device" },
] as const;
type GroupId = (typeof GROUPS)[number]["id"];

const UP_OPTIONS = [
  { value: "green", label: "green" },
  { value: "red", label: "red" },
] as const;
const ENTRY_OPTIONS = [
  { value: "opportunity", label: "opportunity" },
  { value: "risk", label: "alarm" },
] as const;
const MONEY_OPTIONS = [
  { value: "shown", label: "shown" },
  { value: "hidden", label: "hidden" },
] as const;
const ARRANGEMENT_OPTIONS = [
  { value: "auto", label: "by width" },
  { value: "desk", label: "desk" },
  { value: "phone", label: "phone" },
] as const;

interface SettingsProps {
  /** the phone draws the tabs across the top over one card; the desk puts them down the left (#410) */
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
 *  Drawn in groups after Flock's Settings, chosen as tabs: the desk shows a tablist down the left
 *  beside one pane, the phone a row of tabs across the top over one group's card. Every group stays
 *  mounted (the desk's unopened ones inert and transparent, so its pane keeps one height; the
 *  phone's hidden), so a control is in the document whichever tab is showing.
 *
 *  Every preference is a cookie, as viewer preferences are (CLAUDE.md: Config), and every one is
 *  applied the moment it is chosen — there is no Save, so nothing chosen can be lost by closing.
 */
export function Settings(p: SettingsProps) {
  const [chosen, setChosen] = useState<GroupId>(GROUPS[0].id);
  return (
    <div className="nx-settings">
      {p.phone
        ? <PhoneGroups p={p} chosen={chosen} onChoose={setChosen} />
        : <DeskGroups p={p} chosen={chosen} onChoose={setChosen} />}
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
          <Segments legend="prices go up in" name="nx-up" value={p.up} options={UP_OPTIONS}
                    onChange={(v) => p.onUp(v)} />
          <Note>
            Prices and P&L follow this. Alarms, faults and entry signals never do: they keep their own
            colour and a glyph, so a ringing row cannot be read as the market moving.
          </Note>

          <Segments legend="a fired entry signal" name="nx-entry" value={p.entryStyle}
                    options={ENTRY_OPTIONS} onChange={(v) => p.onEntryStyle(v)} />
          <Note>
            A watchlist rule that fires says a spread is worth selling — good news, not a risk on
            something held.
          </Note>

          <Segments legend="money" name="nx-privacy" value={p.privacy ? "hidden" : "shown"}
                    options={MONEY_OPTIONS} onChange={(v) => p.onPrivacy(v === "hidden")} />
          <Note>
            For a screen somebody else can see. Dollars and the count of contracts are hidden; %, Δ, DTE
            and figures in points per contract — cost to close, entry, the pace gap, the payoff — stay,
            since none says how big a trade is.
          </Note>

          <Segments legend="arrangement" name="nx-arrangement" value={p.choice}
                    options={ARRANGEMENT_OPTIONS} onChange={(v) => p.onChoice(v)} />
          <Note>For this device only.</Note>
        </>
      );
    case "device":
      return (
        <>
          <Segments legend="refresh every" name="nx-refresh" value={String(p.refresh)}
                    options={REFRESH_PRESETS.map((n) => ({ value: String(n), label: `${n}s` }))}
                    onChange={(v) => p.onRefresh(Number(v))} />
          <Note>
            How often this page asks, on this device. Each poll is a live call, so faster is not free
            (ADR 0010).
          </Note>
        </>
      );
  }
}

/** A row of pill choices, Flock's segmented control: one native radio per choice, the row a
 *  fieldset named by its legend, so a label, a keyboard and a screen reader all still find it. */
function Segments<T extends string>({ legend, name, value, options, onChange }: {
  legend: string; name: string; value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="nx-choice">
      <legend className="nx-choice-legend">{legend}</legend>
      <div className="nx-choice-row">
        {options.map((o) => (
          <label key={o.value} className="nx-choice-item">
            <input type="radio" name={name} value={o.value} checked={o.value === value}
                   onChange={() => onChange(o.value)} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** What a choice means, under its row, in the muted small ink Flock's descriptions use. */
function Note({ children }: { children: React.ReactNode }) {
  return <p className="nx-choice-note">{children}</p>;
}

/** One group's settings, one under another, a rule between them. */
function Body({ id, p }: { id: GroupId; p: SettingsProps }) {
  return (
    <div className="nx-settings-body">
      <GroupContent id={id} p={p} />
    </div>
  );
}

/** The four groups as tabs, WAI-ARIA's tab pattern: one tab stop, the arrow keys moving along the
 *  row (wrapping at the ends) and Home and End to either end, the chosen tab naming its panel.
 *  The desk draws them down the left, the phone across the top of the sheet. */
function TabList({ chosen, onChoose, orientation }: {
  chosen: GroupId; onChoose: (id: GroupId) => void; orientation: "vertical" | "horizontal";
}) {
  const pick = (at: number) => {
    const { id } = GROUPS[((at % GROUPS.length) + GROUPS.length) % GROUPS.length]!;
    onChoose(id);
    document.getElementById(`settings-tab-${id}`)?.focus();
  };
  return (
    <div role="tablist" aria-label="Settings groups" aria-orientation={orientation}
         className={orientation === "vertical" ? "nx-settings-nav" : "nx-settings-tabs"}>
      {GROUPS.map(({ id, label }, at) => (
        <button key={id} type="button" role="tab" id={`settings-tab-${id}`}
                aria-selected={chosen === id} aria-controls={`settings-panel-${id}`}
                tabIndex={chosen === id ? 0 : -1}
                onClick={() => onChoose(id)}
                onKeyDown={(e) => {
                  const step = orientation === "vertical"
                    ? e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0
                    : e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                  if (step !== 0) { e.preventDefault(); pick(at + step); }
                  else if (e.key === "Home") { e.preventDefault(); pick(0); }
                  else if (e.key === "End") { e.preventDefault(); pick(GROUPS.length - 1); }
                }}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** The desk: the tabs down the left, the chosen one's pane at the right (Flock's Settings, as this
 *  page's own look). Every group is drawn, the others `inert` and transparent, so the pane keeps
 *  its height as one is chosen and nothing hidden can be typed into. */
function DeskGroups({ p, chosen, onChoose }: {
  p: SettingsProps; chosen: GroupId; onChoose: (id: GroupId) => void;
}) {
  return (
    <div className="nx-settings-desk">
      <TabList chosen={chosen} onChoose={onChoose} orientation="vertical" />
      <div className="nx-settings-pane">
        {GROUPS.map(({ id, label }) => (
          <section key={id} role="tabpanel" id={`settings-panel-${id}`} aria-labelledby={`settings-tab-${id}`}
                   inert={chosen !== id} className={chosen === id ? undefined : "nx-settings-unseen"}>
            <h3>{label}</h3>
            <Body id={id} p={p} />
          </section>
        ))}
      </div>
    </div>
  );
}

/** The phone: the tabs across the top of the sheet, and below them the chosen group's card —
 *  one group at a time, as one screen has room for; the others stay mounted and hidden. */
function PhoneGroups({ p, chosen, onChoose }: {
  p: SettingsProps; chosen: GroupId; onChoose: (id: GroupId) => void;
}) {
  return (
    <div className="nx-settings-phone">
      <TabList chosen={chosen} onChoose={onChoose} orientation="horizontal" />
      <div className="nx-settings-stack">
        {GROUPS.map(({ id }) => (
          <section key={id} role="tabpanel" id={`settings-panel-${id}`} aria-labelledby={`settings-tab-${id}`}
                   hidden={chosen !== id} inert={chosen !== id} className="nx-settings-card">
            <Body id={id} p={p} />
          </section>
        ))}
      </div>
    </div>
  );
}

/** The foot of the sheet (Flock's): what is kept where, and Done. */
function Footer({ onDone }: { onDone: () => void }) {
  return (
    <div className="nx-settings-footer">
      <span className="nx-meta">Kept in this browser, except the service's sweep.</span>
      <Button size="sm" onClick={onDone}>Done</Button>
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
