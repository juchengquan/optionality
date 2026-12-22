/** The places the pages draw words, opened and measured for being readable
 *  (`__browser__/weakText.ts`): what the walk of the whole page opens (`pageWalk.tsx`), and the
 *  states it does not — the switched-off rules' own buttons and questions, a holding's three forms,
 *  a closed trade's delete, a row in every state it is tinted for, a holding that cannot be read,
 *  each group of Settings, a Reference's removal, a write refused in each kind of form, a toast, and
 *  the account page. A state not in that list is not held: add it here when one is drawn.
 *
 *  ONE thing is let off by not being opened here: figures KEPT after a refresh failed, which are
 *  dimmed on purpose beside the error that says so (the account page's, the inspector's, the
 *  sheet's: `[data-stale]`). */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { commands } from "@vitest/browser/context";
import { expect, vi } from "vitest";

import { weakText } from "../__browser__/weakText";
import { Next } from "../Next";
import { COMBOS } from "./account";
import { openCombos, showAccount, STATES } from "./accountPage";
import { holdingService } from "./holdingService";
import { HOLDINGS } from "./ownerBook";
import { openPage, settle, walkDesk, walkPhone } from "./pageWalk";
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

/** each group of Settings: the desk keeps the unopened ones transparent, the phone undrawn */
async function settings(arrangement: Arrangement, read: Read): Promise<void> {
  await openPage(arrangement);
  await press(screen.getByRole("button", { name: "settings" }), "settings");
  const groups = () => buttons(arrangement === "desk" ? ".nx-settings-nav" : ".nx-settings-list");
  const names = groups().map((b) => b.textContent!);
  expect(names.length, "Settings' groups").toBeGreaterThan(3);
  for (const [i, name] of names.entries()) {
    await press(groups()[i], name);
    read(`Settings, ${name}`);
    if (arrangement === "phone") {
      await press(screen.getByRole("button", { name: "back to Settings" }), "the way back");
    }
  }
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
  await press(called(".nx-mon-actions", "delete…"), "a rule's delete…");
  await press(called(".nx-mon-ask", "delete it"), "a rule's delete it");
  await said("a rule's delete", ".nx-mon-error");

  await open();
  await press(firstHolding(arrangement), "a holding");
  await press(called(".nx-hold-actions", "delete…"), "a holding's delete…");
  await press(called(".nx-hold-ask", "delete it"), "a holding's delete it");
  await said("a holding's delete", ".nx-hold-error");

  await open();
  await press(screen.getByRole("button", { name: "add" }), "add");
  await press(screen.getByRole("button", { name: "one contract" }), "one contract");
  for (const [box, value] of [["expiry", "2026-12-18"], ["strike", "7150"], ["threshold", "0.15"]]) {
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
  await press(called(".nx-mon-actions", "delete…"), "a rule's delete…");
  look("a rule's delete…", called(".nx-mon-actions", "delete…"));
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

/** Every weak word found in `scheme`, each kind said once with where it was first seen. Less motion
 *  is asked for, so nothing is measured half way through fading in. */
export async function unreadableWords(
  arrangement: Arrangement, scheme: "light" | "dark",
): Promise<string[]> {
  await commands.colorScheme(scheme);
  await commands.reducedMotion("reduce");
  const found = new Map<string, string>();
  const read: Read = (where) => {
    for (const w of weakText()) {
      const kind = w.replace(/"[^"]*"/, "");
      if (!found.has(kind)) found.set(kind, `${where}: ${w}`);
    }
  };
  await (arrangement === "desk" ? walkDesk : walkPhone)(read);
  clearPage();
  for (const visit of [switchedOff, holdingForms, closedTrade, everyState, unreadable, settings,
    removal, refused]) {
    await visit(arrangement, read);
    clearPage();
  }
  await account(read);
  clearPage();
  return [...found.values()];
}
