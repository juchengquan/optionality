import { useEffect, useRef, useState } from "react";
import {
  Bell, ChevronLeft, ChevronRight, Eye, EyeOff, Monitor, Newspaper, Palette, RefreshCw, Server, Smartphone,
  TrendingDown, TrendingUp,
} from "lucide-react";

import type { Health, Reference } from "./shared/api";
import { ErrorWords } from "./shared/ErrorWords";
import type { Source } from "backend/schemas";
import { Field } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import { Button } from "@/components/ui/button";
import type { ArrangementChoice, EntryStyle, UpColour } from "./shared/prefs";
import { InfoLabel } from "./shared/InfoLabel";
import { References } from "./shared/References";
import { leaveFromPanel } from "./shared/useDismissOnBack";
import { Chip } from "./Book";
import { Glyph } from "./NeedsLine";
import { fetchedWords } from "./shared/format";
import type { Need } from "./needs";
import { REPORTS_HREF } from "./pages";

/** The cadences offered, as the old page's Service panel offered them. */
const REFRESH_PRESETS = [5, 10, 15, 30, 60, 120];

/** The presets, and the cadence in force where it is none of them (the service's own sweep, until a
 *  viewer chooses): a drop-down whose value it does not offer shows its first option instead. */
function refreshOptions(inForce: number) {
  return [...new Set([...REFRESH_PRESETS, inForce])].sort((a, b) => a - b)
    .map((n) => ({ value: String(n), label: `${n}s` }));
}

/** Settings' groups (as Flock's are), chosen as tabs: the desk's down the left beside one pane, the
 *  phone's across the top of the sheet over one group's card. What a viewer prefers, then what the
 *  service says of itself, each under the switch or reading it belongs to. */
const GROUPS = [
  { id: "needs", label: "Needs you", Icon: Bell },
  { id: "service", label: "Service", Icon: Server },
  { id: "look", label: "Look", Icon: Palette },
  { id: "device", label: "Refresh", Icon: RefreshCw },
] as const;
type GroupId = (typeof GROUPS)[number]["id"];

const UP_OPTIONS = [
  { value: "green", label: "green up / red down" },
  { value: "red", label: "red up / green down" },
] as const;
const ENTRY_OPTIONS = [
  { value: "opportunity", label: "blue (its own)" },
  { value: "risk", label: "same as alarms" },
] as const;
const MONEY_OPTIONS = [
  { value: "shown", label: "shown" },
  { value: "hidden", label: "hidden" },
] as const;
const ARRANGEMENT_OPTIONS = [
  { value: "auto", label: "automatic" },
  { value: "desk", label: "desktop" },
  { value: "phone", label: "phone" },
] as const;

interface SettingsProps {
  /** the phone draws the list that drills into a group; the desk puts the tabs down the left (#410) */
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
 *  Drawn in groups after Flock's Settings: the desk shows a tablist down the left beside one pane
 *  (every group mounted, the unopened ones inert and transparent, so the pane keeps one height),
 *  the phone Flock's list, a row a group, that drills into one group at a time.
 *
 *  Every preference is a cookie, as viewer preferences are (CLAUDE.md: Config), and every one is
 *  applied the moment it is chosen — there is no Save, so nothing chosen can be lost by closing.
 */
export function Settings(p: SettingsProps) {
  // one chosen group for both arrangements: switching one for the other keeps what was open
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
              <Dot good={p.health ? p.health.provider.ok : null} />
              {p.health ? `${p.health.provider.name} ${p.health.provider.ok ? "up" : "down"}` : "provider unknown"}
              {p.health ? (
                <>{" · "}<Dot good={p.health.monitor.last_sweep_at === null ? null : !p.health.monitor.alarms.bad} />{`alarms ${p.health.monitor.alarms.label}`}</>
              ) : null}
              {p.health?.monitor.last_sweep_at ? ` · last checked ${fetchedWords(p.health.monitor.last_sweep_at)}` : ""}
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
          <Choice label="up / down colours" id="nx-up" value={p.up} options={UP_OPTIONS}
                  sample={<><TrendingUp data-direction="up" /><TrendingDown data-direction="down" /></>}
                  onChange={(v) => p.onUp(v)}>
            Used for price moves and P&L. Alarms, faults and entry signals keep their own colours.
          </Choice>

          <Choice label="entry signal colour" id="nx-entry" value={p.entryStyle} options={ENTRY_OPTIONS}
                  sample={<Chip state="entry" />} onChange={(v) => p.onEntryStyle(v)}>
            An entry signal is a watchlist rule that has fired: a spread may be worth selling. It isn't
            a risk to something you hold.
          </Choice>

          <Choice label="dollar amounts" id="nx-privacy" value={p.privacy ? "hidden" : "shown"}
                  options={MONEY_OPTIONS} sample={p.privacy ? <EyeOff /> : <Eye />}
                  onChange={(v) => p.onPrivacy(v === "hidden")}>
            Hide these when others can see your screen. Contract counts are hidden too. Percentages, Δ,
            DTE and prices in points stay.
          </Choice>

          <Choice label="layout" id="nx-arrangement" value={p.choice} options={ARRANGEMENT_OPTIONS}
                  sample={p.phone ? <Smartphone /> : <Monitor />} onChange={(v) => p.onChoice(v)}>
            Automatic uses the phone layout on narrow screens, and the desktop layout on wide ones, a
            large phone turned on its side included.
          </Choice>
        </>
      );
    case "device":
      return (
        <Choice label="this page refreshes every" id="nx-refresh" value={String(p.refresh)}
                options={refreshOptions(p.refresh)}
                onChange={(v) => p.onRefresh(Number(v))}>
          How often this page asks for new figures. It doesn't affect alarms. Faster uses more of the
          market-data limit.
        </Choice>
      );
  }
}

/** Whether what follows is well, as the status line's dot colours it. The words say it too, so it is
 *  drawn for the eye alone. */
function Dot({ good }: { good: boolean | null }) {
  const dot = good === null ? "waiting" : good ? "ok" : "failed";
  return <span className="nx-dot" data-dot={dot} aria-hidden="true" />;
}

/** One choice of a few values, and what it means behind the icon beside its label: a drop-down, the
 *  service's sweep's own (the owner, 2026-12-23, for the rows of pills these were). Native, so a
 *  phone opens its own picker. */
function Choice<T extends string>({ label, id, value, options, sample, onChange, children }: {
  label: string; id: string; value: T;
  options: readonly { value: T; label: string }[];
  /** the choice in force as the page draws it: a drop-down's own options can carry no colour or icon
   *  on a phone, whose picker is the system's */
  sample?: React.ReactNode;
  onChange: (value: T) => void;
  children: React.ReactNode;
}) {
  return (
    <Field>
      <InfoLabel htmlFor={id} label={label} sample={sample}>{children}</InfoLabel>
      <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </NativeSelect>
    </Field>
  );
}

/** One group's settings, one under another, a rule between them. */
function Body({ id, p }: { id: GroupId; p: SettingsProps }) {
  return (
    <div className="nx-settings-body">
      <GroupContent id={id} p={p} />
    </div>
  );
}

/** The desk's four groups as tabs, WAI-ARIA's tab pattern: one tab stop, the arrow keys moving
 *  down the list (wrapping at the ends) and Home and End to either end, the chosen tab naming its
 *  panel. */
function TabList({ chosen, onChoose }: {
  chosen: GroupId; onChoose: (id: GroupId) => void;
}) {
  const pick = (at: number) => {
    const { id } = GROUPS[((at % GROUPS.length) + GROUPS.length) % GROUPS.length]!;
    onChoose(id);
    document.getElementById(`settings-tab-${id}`)?.focus();
  };
  return (
    <div role="tablist" aria-label="Settings groups" aria-orientation="vertical" className="nx-settings-nav">
      {GROUPS.map(({ id, label, Icon }, at) => (
        <button key={id} type="button" role="tab" id={`settings-tab-${id}`}
                aria-selected={chosen === id} aria-controls={`settings-panel-${id}`}
                tabIndex={chosen === id ? 0 : -1}
                onClick={() => onChoose(id)}
                onKeyDown={(e) => {
                  const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
                  if (step !== 0) { e.preventDefault(); pick(at + step); }
                  else if (e.key === "Home") { e.preventDefault(); pick(0); }
                  else if (e.key === "End") { e.preventDefault(); pick(GROUPS.length - 1); }
                }}>
          <Icon aria-hidden className="nx-settings-icon" />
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
      <TabList chosen={chosen} onChoose={onChoose} />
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

/** The phone: Flock's list, one row a group with a chevron, and a group opened under a back arrow
 *  with its name as the title. One group at a time, as one screen has room for. Focus follows the
 *  swap: the back arrow when a group opens, its row when it closes, since the button that had it
 *  is unmounted either way. */
function PhoneGroups({ p, chosen, onChoose }: {
  p: SettingsProps; chosen: GroupId; onChoose: (id: GroupId) => void;
}) {
  const [open, setOpen] = useState(false);
  const back = useRef<HTMLButtonElement>(null);
  const rows = useRef(new Map<GroupId, HTMLButtonElement>());
  const hadFocus = useRef(false);
  useEffect(() => {
    if (open) {
      back.current?.focus();
      hadFocus.current = true;
    } else if (hadFocus.current) {
      hadFocus.current = false;
      rows.current.get(chosen)?.focus();
    }
  }, [open, chosen]);
  const group = GROUPS.find((g) => g.id === chosen)!;
  const heading = `settings-open-${group.id}`;
  if (!open) {
    return (
      <nav aria-label="Settings groups" className="nx-settings-list">
        <ul>
          {GROUPS.map(({ id, label, Icon }) => (
            <li key={id}>
              <button type="button"
                      ref={(el) => { if (el) rows.current.set(id, el); else rows.current.delete(id); }}
                      onClick={() => { onChoose(id); setOpen(true); }}>
                <Icon aria-hidden className="nx-settings-icon" />
                {label}
                <ChevronRight aria-hidden className="nx-settings-chevron" />
              </button>
            </li>
          ))}
          {/* no group: a page of its own (#554), here because the phone's header has no room for it */}
          <li>
            <a href={REPORTS_HREF} onClick={openReports}>
              <Newspaper aria-hidden className="nx-settings-icon" />
              Reports
              <ChevronRight aria-hidden className="nx-settings-chevron" />
            </a>
          </li>
        </ul>
      </nav>
    );
  }
  return (
    <div className="nx-settings-phone">
      <div className="nx-settings-open">
        <button type="button" ref={back} aria-label="back to Settings" onClick={() => setOpen(false)}>
          <ChevronLeft aria-hidden />
        </button>
        <h3 id={heading}>{group.label}</h3>
      </div>
      <section aria-labelledby={heading} className="nx-settings-card">
        <Body id={group.id} p={p} />
      </section>
    </div>
  );
}

/** An ordinary press of the reports' row: Settings closed and its history entry given back first, so
 *  one Back from the reports is the book. A press that opens a tab or a window of its own is left to
 *  the browser, and Settings stays as it was. */
function openReports(e: React.MouseEvent) {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  leaveFromPanel(() => window.location.assign(REPORTS_HREF));
}

/** The foot of the sheet (Flock's): what is kept where, and Done. */
function Footer({ onDone }: { onDone: () => void }) {
  return (
    <div className="nx-settings-footer">
      <span className="nx-meta">Saved in this browser, except what's under Service.</span>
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
      <InfoLabel htmlFor="nx-sweep" label="alarms are checked every">
        How often the service reads the market and checks every rule, whether or not this page is open.
        Faster uses more of the market-data limit. It doesn't shorten the wait before a failing rule is
        switched off.
      </InfoLabel>
      <NativeSelect id="nx-sweep" value={inForce} disabled={saving}
                    onChange={(e) => void choose(e.target.value)}>
        <option value="default">{`default (${sweep.sweep_default_seconds}s)`}</option>
        {sweep.sweep_presets.map((n) => <option key={n} value={String(n)}>{n}s</option>)}
      </NativeSelect>
      {refused !== null
        ? <p className="nx-meta" role="alert"><ErrorWords raw={refused} /></p>
        : null}
      {/* a value in the database the service would not use — a hand edit, or a database it could
          not read (#442's review): the box says "default", and this says why */}
      {sweep.sweep_refused
        ? <p className="nx-meta">{`the stored choice (${sweep.sweep_refused}) is not one of these, so the `
            + `default, ${sweep.sweep_default_seconds}s, is in force`}</p>
        : null}
    </Field>
  );
}
