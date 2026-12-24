/** The places the pages draw words, opened and measured for being readable
 *  (`__browser__/weakText.ts`): what the walk of the whole page opens (`pageWalk.tsx`), and the
 *  states it does not — the switched-off rules' own buttons and questions, a holding's three forms,
 *  a closed trade's delete, a row in every state it is tinted for, a holding that cannot be read,
 *  each group of Settings and the note behind each icon, a Reference's removal, a write refused in
 *  each kind of form, a toast, figures kept after a refresh failed (a holding's and the account's), the
 *  add form held and watched with each switch on and off and a strike it offers others for, an SPX price
 *  that is not current, and the account page. A state not in that list is not held: add it here when one
 *  is drawn. */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { commands } from "vitest/browser";
import { expect, vi } from "vitest";

import { weakMarks, weakText } from "../__browser__/weakText";
import { Next } from "../Next";
import type { Holding } from "../shared/api";
import { COMBOS, REFUSALS } from "./account";
import { openCombos, showAccount, STATES } from "./accountPage";
import { holdingService } from "./holdingService";
import { HOLDINGS } from "./ownerBook";
import { openPage, settle, stale, walkDesk, walkPhone } from "./pageWalk";
import { icons, NOTES } from "./settingsNotes";
import { TINTED_STATES, tintedBookService } from "./tintedBook";

export type Arrangement = "desk" | "phone";
type Read = (where: string) => void;

export function clearPage(): void {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const n of ["ui_arrangement", "ui_price_map", "ui_privacy", "ui_account_folded"]) {
    document.cookie = `${n}=;path=/;max-age=0`;
  }
}

const buttons = (within: string) =>
  [...document.querySelectorAll<HTMLButtonElement>(`${within} button`)];
const called = (within: string, words: string) =>
  buttons(within).find((b) => b.textContent === words);

/** a rule's own delete, an icon on its line since 2026-12-23, by what it is called: its words are gone */
const ruleDelete = () => buttons(".nx-mon-actions")
  .find((b) => b.getAttribute("aria-label")?.startsWith("delete "));

async function press(b: HTMLElement | null | undefined, what: string): Promise<void> {
  expect(b, what).toBeTruthy();
  fireEvent.click(b!);
  await settle();
}

async function unfold(): Promise<void> {
  for (const d of document.querySelectorAll("details")) d.open = true;
  await settle();
}

async function book(arrangement: Arrangement, fetch: typeof window.fetch): Promise<void> {
  document.cookie = `ui_arrangement=${arrangement};path=/`;
  vi.stubGlobal("fetch", fetch);
  render(<Next />);
  await waitFor(() => expect(document.querySelectorAll("[data-ref]").length).toBeGreaterThan(0));
  await settle();
}

/** every rule switched off, its buttons at rest and each question or form it opens */
async function switchedOff(arrangement: Arrangement, read: Read): Promise<void> {
  await openPage(arrangement);
  await unfold();
  read("switched off");
  const opens = () => buttons(".nx-mon-actions").filter((b) => b.hasAttribute("aria-expanded"));
  const names = opens().map((b) => b.getAttribute("aria-label")!);
  expect(names.filter((n) => n.startsWith("delete ")).length, "switched-off rules").toBeGreaterThan(1);
  for (const name of names) {
    await press(opens().find((b) => b.getAttribute("aria-label") === name), name);
    read(`switched off: ${name}`);
    await press(called(".nx-mon", "cancel") ?? called(".nx-mon", "keep it"), `${name}: its way back`);
  }
}

const firstHolding = (arrangement: Arrangement) => document.querySelector<HTMLElement>(
  arrangement === "desk" ? '.nxd-row[data-kind="holding"] .nxd-name' : ".nxp-holding .nxp-open");

/** a holding's forms, its button drawn open, then the deletion done and what the toast says of it */
async function holdingForms(arrangement: Arrangement, read: Read): Promise<void> {
  await openPage(arrangement);
  await press(firstHolding(arrangement), "a holding");
  for (const words of ["edit", "close…", "delete…"]) {
    await press(called(".nx-hold-actions", words), words);
    read(`a holding: ${words}`);
  }
  await press(called(".nx-hold-ask", "delete it"), "delete it");
  await waitFor(() =>
    expect(document.querySelector('[data-slot="toast-title"], [data-slot="toast"]')).toBeTruthy());
  await settle();
  read("a toast");
}

/** a closed trade, opened, and the question its delete asks */
async function closedTrade(arrangement: Arrangement, read: Read): Promise<void> {
  await openPage(arrangement);
  await press(screen.getByRole("button", { name: "Closed trades" }), "the closed trades");
  const row = () => document.querySelector<HTMLElement>(
    `[data-closed] ${arrangement === "desk" ? "button[aria-expanded]" : ".nxp-open"}`);
  await waitFor(() => expect(row()).toBeTruthy());
  await press(row(), "a closed trade");
  await press(called(".nx-trade .nx-hold-actions", "delete…"), "a closed trade's delete…");
  read("a closed trade, its delete asked");
}

/** a row, and its inspector or sheet, in every state one is tinted for */
async function everyState(arrangement: Arrangement, read: Read): Promise<void> {
  await book(arrangement, tintedBookService().fetch);
  read("every state");
  const opener = arrangement === "desk" ? ".nxd-name" : ".nxp-open";
  for (const ref of Object.keys(TINTED_STATES)) {
    await press(document.querySelector<HTMLElement>(`[data-ref="${ref}"] ${opener}`), ref);
    read(`${ref}, opened`);
    if (arrangement === "phone") { window.history.back(); await settle(); }
  }
}

/** a holding that cannot be read, its delete at rest on the banner's tint and then asked */
async function unreadable(arrangement: Arrangement, read: Read): Promise<void> {
  await book(arrangement, holdingService({
    holdings: HOLDINGS.map((h, i) => (i === 0 ? { ...h, unreadable: "legs are not legs" } : h)),
  }).fetch);
  await unfold();
  read("a holding that cannot be read");
  await press(called("[data-unreadable]", "delete…"), "an unreadable holding's delete…");
  read("a holding that cannot be read, its delete asked");
}

/** each group of Settings, and the note behind each of its icons: the desk keeps the unopened groups
 *  transparent, the phone undrawn */
async function settings(arrangement: Arrangement, read: Read): Promise<void> {
  await openPage(arrangement);
  await press(screen.getByRole("button", { name: "settings" }), "settings");
  const groups = () => buttons(arrangement === "desk" ? ".nx-settings-nav" : ".nx-settings-list");
  const names = groups().map((b) => b.textContent!);
  expect(names.length, "Settings' groups").toBeGreaterThan(3);
  const notes: string[] = [];
  for (const [i, name] of names.entries()) {
    await press(groups()[i], name);
    read(`Settings, ${name}`);
    for (const at of icons().keys()) {
      const icon = icons()[at]!;
      const about = icon.getAttribute("aria-label")!;
      await press(icon, about);
      expect(screen.getByRole("dialog", { name: about })).toBeTruthy();
      read(`Settings, ${about}`);
      notes.push(about);
      await press(icon, `${about}: shut again`);
      await waitFor(() => expect(screen.queryByRole("dialog", { name: about })).toBeNull());
    }
    if (arrangement === "phone") {
      await press(screen.getByRole("button", { name: "back to Settings" }), "the way back");
    }
  }
  expect(notes, "the notes read").toEqual(Object.values(NOTES).flat());
}

/** the one question asked in a dialog: a Reference taken off the page */
async function removal(
  arrangement: Arrangement, asked: Read, atRest: Read = () => {},
): Promise<void> {
  await openPage(arrangement);
  await press(screen.getByRole("button", { name: "settings" }), "settings");
  // the phone lists the groups first, and a group is opened to see what is in it
  if (arrangement === "phone") {
    await press(screen.getByRole("button", { name: /^Service/ }), "Settings' Service group");
  }
  atRest("a Reference's remove");
  await press(called("body", "remove"), "a Reference's remove");
  expect(screen.getByRole("alertdialog")).toBeTruthy();
  asked("a Reference's removal");
}

/** the add form's two kinds, each held and watched: every rule's switch on and then off, its ≥ / ≤ both
 *  ways, and a strike that is not a multiple of 25 with the ones offered instead */
async function addForms(arrangement: Arrangement, read: Read): Promise<void> {
  await openPage(arrangement);
  await press(screen.getByRole("button", { name: "add" }), "add");
  for (const [shape, strike] of [["put spread", "spread 1, leg 1 strike"], ["contract", "strike"]] as const) {
    await press(screen.getByRole("button", { name: shape }), shape);
    for (const as of ["I hold it", "Watch it"]) {
      await press(called(".nx-add", as), as);
      const switches = () => buttons(".nx-add").filter((b) => b.getAttribute("role") === "switch");
      expect(switches().length, `${shape}, ${as}: switches`).toBeGreaterThan(1);
      for (const on of ["true", "false"]) {
        for (const i of switches().keys()) {
          if (switches()[i]!.getAttribute("aria-checked") !== on) await press(switches()[i], "a rule's switch");
        }
        expect(switches().every((b) => b.getAttribute("aria-checked") === on)).toBe(true);
        read(`${shape}, ${as}: rules ${on === "true" ? "on" : "off"}`);
      }
      for (const i of switches().keys()) await press(switches()[i], "a rule's switch");
      for (const flip of buttons(".nx-add").filter((b) => b.matches(".nx-dir"))) await press(flip, "a ≥ / ≤ button");
      read(`${shape}, ${as}: ≥ / ≤ turned`);
    }
    const box = screen.getByLabelText(strike);
    fireEvent.change(box, { target: { value: "6810" } });
    fireEvent.blur(box);
    await settle();
    expect(document.querySelectorAll(".nx-add-nearest button").length, `${shape}: strikes offered`).toBe(2);
    read(`${shape}: a strike it offers others for`);
  }
}

/** SPX's price not current: the icon beside it on a strike strip, and the note it opens */
async function staleSpx(arrangement: Arrangement, read: Read): Promise<void> {
  await openPage(arrangement, undefined, stale);
  await press(firstHolding(arrangement), "a holding");
  read("SPX's price not current");
  const icon = buttons(".nxs-note-at").at(-1);
  await press(icon, "about SPX's price");
  expect(screen.getByRole("dialog", { name: "about SPX's price" })).toBeTruthy();
  read("SPX's price not current, its note open");
}

/** a write the service could not make, said in each kind of form with its raw text disclosed */
async function refused(arrangement: Arrangement, read: Read): Promise<void> {
  const detail = "moomoo call failed: connect ECONNREFUSED 127.0.0.1:33333";
  const open = async () => {
    clearPage();
    await openPage(arrangement);
    const served = window.fetch;
    vi.stubGlobal("fetch", ((url: string, init?: RequestInit) =>
      (init?.method ?? "GET") === "GET" || String(url).endsWith("/positions/payoff")
        ? served(url, init)
        : Promise.resolve({ ok: false, status: 502, json: () => Promise.resolve({ detail }) })
    ) as typeof window.fetch);
  };
  const said = async (form: string, error: string) => {
    await waitFor(() => expect(document.querySelector(`${error} .nx-raw`), form).toBeTruthy());
    await unfold();
    read(`${form}, refused`);
  };

  await open();
  await unfold();
  await press(ruleDelete(), "a rule's delete…");
  await press(called(".nx-mon-ask", "delete it"), "a rule's delete it");
  await said("a rule's delete", ".nx-mon-error");

  await open();
  await press(firstHolding(arrangement), "a holding");
  await press(called(".nx-hold-actions", "delete…"), "a holding's delete…");
  await press(called(".nx-hold-ask", "delete it"), "a holding's delete it");
  await said("a holding's delete", ".nx-hold-error");

  await open();
  await press(screen.getByRole("button", { name: "add" }), "add");
  await press(screen.getByRole("button", { name: "contract" }), "one contract");
  for (const [box, value] of [["expiry", "2026-12-18"], ["strike", "7150"], ["price threshold", "1.80"], ["delta threshold", "0.15"]]) {
    fireEvent.change(screen.getByLabelText(box!), { target: { value } });
  }
  await press(document.querySelector<HTMLElement>(".nx-add-contract [type=submit]"), "its save");
  await said("the add form", ".nx-add-error");
}

async function account(read: Read): Promise<void> {
  await showAccount(COMBOS);
  await openCombos();
  read("the account");
  clearPage();
  await showAccount(STATES["not answering"]);
  read("the account, not answering");
  clearPage();
  await keptAccount(read);
}

/** a holding left open while its valuation fails: its last figures, no longer current */
async function keptHolding(arrangement: Arrangement, read: Read): Promise<void> {
  const service = holdingService({ holdings: HOLDINGS.map((h) => ({ ...h, schedule: REACHED })) });
  await book(arrangement, service.fetch);
  await press(firstHolding(arrangement), "a holding");
  read("a holding at its target");
  service.refuse.set("GET /positions/values", { status: 502, detail: "moomoo call failed" });
  // pressed by its label: the phone's open sheet hides the header from a query by role
  await press(document.querySelector<HTMLElement>('[aria-label="refresh now"]'), "refresh");
  await waitFor(() => expect(document.querySelector(KEPT[arrangement])).toBeTruthy());
  await settle();
  read("a holding, its last figures kept");
}
const REACHED: Holding["schedule"] = {
  on_pace: 1.5, pace_gap: 0.3, target: 1, stop: 4, target_dte: 10, manage_by_dte: 21,
  reached: "target", manage_by_due: false, dte_at_open: 45,
};

/** the account's last read, kept under a refresh that failed, its rows opened */
async function keptAccount(read: Read): Promise<void> {
  await showAccount(COMBOS, { thenFails: REFUSALS.notAnswering });
  await openCombos();
  expect(document.querySelector(KEPT.account)).toBeTruthy();
  read("the account, its last figures kept");
}

/** where figures kept after a failed refresh are drawn: a holding's chip in its head, over the rest
 *  (2026-12-24), whose title stays in ink */
const KEPT = {
  desk: ".nxd-inspector[data-stale] :is(.nxd-hero, .nxd-kv, .nxs, .nxp-head .nx-chip)",
  phone: ".nxp-sheet[data-stale] :is(.nxp-hero, .nxp-facts, .nxs, .nxp-head .nx-chip)",
  account: ".nx-acct-view[data-stale]",
};

interface KeptInks { inks: string[]; chips: string[]; marks: string[] }

/** The inks the words of kept figures are drawn in, the grounds of the chips among them, and the fill
 *  of SPX's dot and the short strikes' ticks on a holding's strike strip: one grey each, whatever a
 *  figure's own colour is while it is current. */
export async function keptInks(
  arrangement: Arrangement,
): Promise<Record<string, KeptInks>> {
  const out: Record<string, KeptInks> = {};
  const look = (what: string, place: string) => {
    const words = [...document.querySelectorAll(`${place}, ${place} *`)].filter((el) =>
      el.checkVisibility() && [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim()));
    expect(words.length, what).toBeGreaterThan(5);
    out[what] = {
      inks: [...new Set(words.map((el) => getComputedStyle(el).color))],
      chips: [...new Set([...document.querySelectorAll(`${place}, ${place} *`)].filter((el) => el.matches(".nx-chip"))
        .map((el) => getComputedStyle(el).backgroundColor))],
      marks: [...new Set([
        ...[...document.querySelectorAll(`${place} .nxs-spx`)].map((el) => getComputedStyle(el)),
        ...[...document.querySelectorAll(`${place} .nxs-k[data-side="short"]`)]
          .map((el) => getComputedStyle(el, "::before")),
      ].map((style) => style.backgroundColor))],
    };
  };
  await keptHolding(arrangement, (where) => {
    if (where.endsWith("kept")) look("a holding", KEPT[arrangement]);
  });
  clearPage();
  await keptAccount(() => look("the account", KEPT.account));
  clearPage();
  return out;
}

/** What a delete's two buttons are drawn in, at each of the five places the pages offer one, as
 *  `[words, ground]`: the one that asks (open, but a Reference's, whose dialog covers it) and the
 *  one that does it. */
export async function deleteColours(
  arrangement: Arrangement,
): Promise<Record<string, [string, string]>> {
  const out: Record<string, [string, string]> = {};
  const look = (what: string, b: HTMLElement | undefined) => {
    expect(b, what).toBeTruthy();
    const s = getComputedStyle(b!);
    out[what] = [s.color, s.backgroundColor];
  };

  await openPage(arrangement);
  await unfold();
  await press(ruleDelete(), "a rule's delete…");
  look("a rule's delete…", ruleDelete());
  look("a rule's delete it", called(".nx-mon-ask", "delete it"));
  clearPage();

  await openPage(arrangement);
  await press(firstHolding(arrangement), "a holding");
  await press(called(".nx-hold-actions", "delete…"), "a holding's delete…");
  look("a holding's delete…", called(".nx-hold-actions", "delete…"));
  look("a holding's delete it", called(".nx-hold-ask", "delete it"));
  clearPage();

  await closedTrade(arrangement, () => {
    look("a closed trade's delete…", called(".nx-trade .nx-hold-actions", "delete…"));
    look("a closed trade's delete it", called(".nx-trade .nx-hold-ask", "delete it"));
  });
  clearPage();

  await unreadable(arrangement, () => {});
  look("an unreadable holding's delete…", called("[data-unreadable] .nx-hold-actions", "delete…"));
  look("an unreadable holding's delete it", called("[data-unreadable] .nx-hold-ask", "delete it"));
  clearPage();

  await removal(arrangement,
    () => look("a Reference's delete it", called("[role=alertdialog]", "delete it")),
    () => look("a Reference's remove", called("body", "remove")));
  clearPage();
  return out;
}

/** The marks a page is read by, each to be among those measured: what a note, a rule's own buttons, a
 *  holding's and a watched row's are drawn as, a rule's switch either way, and why SPX is not current. */
const MARKS = [/^about on pace$/, /^about SPX's price$/, /^edit \S/, /^mute \S/, /^unmute \S/, /^delete \S/, /^edit$/,
  /^close…$/, /^delete…$/, /^record as held$|^record .* as held$/, /^add rule to /, /^about spread 1/,
  /, on: its knob on its track$/, /, off: its knob on its track$/, /, on: on its card$/, /, off: on its card$/];

/** Every weak word and mark found in `scheme`, each kind said once with where it was first seen. Less
 *  motion is asked for, so nothing is measured half way through fading in. */
export async function tooFaint(
  arrangement: Arrangement, scheme: "light" | "dark",
): Promise<string[]> {
  await commands.colorScheme(scheme);
  await commands.reducedMotion("reduce");
  const found = new Map<string, string>();
  const marks = new Set<string>();
  const read: Read = (where) => {
    for (const w of [...weakText(), ...weakMarks(document.body, (what) => marks.add(what))]) {
      const kind = w.replace(/"[^"]*"/, "");
      if (!found.has(kind)) found.set(kind, `${where}: ${w}`);
    }
  };
  await (arrangement === "desk" ? walkDesk : walkPhone)(read);
  clearPage();
  for (const visit of [switchedOff, holdingForms, closedTrade, everyState, unreadable, keptHolding,
    settings, removal, refused, addForms, staleSpx]) {
    await visit(arrangement, read);
    clearPage();
  }
  await account(read);
  clearPage();
  // worth nothing unless each kind of mark was drawn and measured
  for (const mark of MARKS) expect([...marks].filter((m) => mark.test(m)), `${mark} measured`).not.toEqual([]);
  return [...found.values()];
}
