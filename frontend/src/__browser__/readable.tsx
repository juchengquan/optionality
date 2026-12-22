/** Every place the pages draw words, opened and measured for being readable (`weakText.ts`): what the
 *  walk of the whole page opens (`testing/pageWalk.tsx`), and the states it does not — the
 *  switched-off rules' own buttons and questions, a holding's three forms, a row in every state it is
 *  tinted for, a holding that cannot be read, a Reference's removal, a toast, and the account page.
 *
 *  ONE thing is let off by not being opened here: figures KEPT after a refresh failed, which are
 *  dimmed on purpose beside the error that says so (the account page's, the inspector's, the
 *  sheet's: `[data-stale]`). */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { commands } from "@vitest/browser/context";
import { expect, vi } from "vitest";

import { Next } from "../Next";
import { COMBOS } from "../testing/account";
import { openCombos, showAccount, STATES } from "../testing/accountPage";
import { holdingService } from "../testing/holdingService";
import { HOLDINGS } from "../testing/ownerBook";
import { openPage, settle, walkDesk, walkPhone } from "../testing/pageWalk";
import { TINTED_STATES, tintedBookService } from "../testing/tintedBook";
import { weakText } from "./weakText";

export type Arrangement = "desk" | "phone";
type Read = (where: string) => void;

export function clearPage(): void {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const n of ["ui_arrangement", "ui_price_map", "ui_privacy", "ui_account_folded"]) document.cookie = `${n}=;path=/;max-age=0`;
}

const buttons = (within: string) => [...document.querySelectorAll<HTMLButtonElement>(`${within} button`)];

async function press(b: HTMLElement | null | undefined, what: string): Promise<void> {
  expect(b, what).toBeTruthy();
  fireEvent.click(b!);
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
  for (const d of document.querySelectorAll("details")) d.open = true;
  await settle();
  read("switched off");
  const opens = () => buttons(".nx-mon-actions").filter((b) => b.hasAttribute("aria-expanded"));
  const names = opens().map((b) => b.getAttribute("aria-label")!);
  expect(names.filter((n) => n.startsWith("delete ")).length, "switched-off rules").toBeGreaterThan(1);
  for (const name of names) {
    await press(opens().find((b) => b.getAttribute("aria-label") === name), name);
    read(`switched off: ${name}`);
    await press(buttons(".nx-mon").find((b) => ["cancel", "keep it"].includes(b.textContent!)), `${name}: its way back`);
  }
}

const firstHolding = (arrangement: Arrangement) => document.querySelector<HTMLElement>(
  arrangement === "desk" ? '.nxd-row[data-kind="holding"] .nxd-name' : ".nxp-holding .nxp-open");

/** a holding's forms, its button drawn open, then the deletion done and what the toast says of it */
async function holdingForms(arrangement: Arrangement, read: Read): Promise<void> {
  await openPage(arrangement);
  await press(firstHolding(arrangement), "a holding");
  for (const words of ["edit", "close…", "delete…"]) {
    await press(buttons(".nx-hold-actions").find((b) => b.textContent === words), words);
    read(`a holding: ${words}`);
  }
  await press(buttons(".nx-hold-ask").find((b) => b.textContent === "delete it"), "delete it");
  await waitFor(() => expect(document.querySelector('[data-slot="toast-title"], [data-slot="toast"]'), "a toast").toBeTruthy());
  await settle();
  read("a toast");
}

/** a row, and its inspector or sheet, in every state one is tinted for */
async function everyState(arrangement: Arrangement, read: Read): Promise<void> {
  await book(arrangement, tintedBookService().fetch);
  read("every state");
  for (const ref of Object.keys(TINTED_STATES)) {
    const row = document.querySelector(`[data-ref="${ref}"]`);
    await press(row?.querySelector<HTMLElement>(arrangement === "desk" ? ".nxd-name" : ".nxp-open"), ref);
    read(`${ref}, opened`);
    if (arrangement === "phone") { window.history.back(); await settle(); }
  }
}

async function unreadable(arrangement: Arrangement, read: Read): Promise<void> {
  await book(arrangement, holdingService({
    holdings: HOLDINGS.map((h, i) => (i === 0 ? { ...h, unreadable: "legs are not legs" } : h)),
  }).fetch);
  await press(buttons("[data-unreadable]").find((b) => b.textContent === "delete…"), "an unreadable holding's delete");
  read("a holding that cannot be read, its delete asked");
}

/** the one question asked in a dialog: a Reference taken off the page */
async function removal(arrangement: Arrangement, read: Read): Promise<void> {
  await openPage(arrangement);
  await press(screen.getByRole("button", { name: "settings" }), "settings");
  // the phone lists the groups first, and a group is opened to see what is in it
  if (arrangement === "phone") await press(screen.getByRole("button", { name: /^Service/ }), "Settings' Service group");
  await press([...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "remove"), "a Reference's remove");
  expect(screen.getByRole("alertdialog")).toBeTruthy();
  read("a Reference's removal");
}

async function account(read: Read): Promise<void> {
  await showAccount(COMBOS);
  await openCombos();
  read("the account");
  clearPage();
  await showAccount(STATES["not answering"]);
  read("the account, not answering");
}

/** What a delete's two buttons are drawn in, wherever the page offers one, as `[words, ground]`: the
 *  one that asks, open, and the one that does it. */
export async function deleteColours(arrangement: Arrangement): Promise<Record<string, [string, string]>> {
  const out: Record<string, [string, string]> = {};
  const look = (what: string, b: HTMLElement | undefined) => {
    expect(b, what).toBeTruthy();
    const s = getComputedStyle(b!);
    out[what] = [s.color, s.backgroundColor];
  };
  const called = (within: string, words: string) => buttons(within).find((b) => b.textContent === words);

  await openPage(arrangement);
  for (const d of document.querySelectorAll("details")) d.open = true;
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

  await removal(arrangement, () => look("a Reference's delete it", called("[role=alertdialog]", "delete it")));
  clearPage();
  return out;
}

/** Every weak word of the page in `scheme`, each said once with where it was first seen. Less motion
 *  is asked for, so nothing is measured half way through fading in. */
export async function unreadableWords(arrangement: Arrangement, scheme: "light" | "dark"): Promise<string[]> {
  await commands.colorScheme(scheme);
  await commands.reducedMotion("reduce");
  const found = new Map<string, string>();
  const read: Read = (where) => {
    for (const w of weakText()) {
      const kind = w.replace(/"[^"]*"/, "");
      if (!found.has(kind)) found.set(kind, `${where}: ${w}`);
    }
  };
  for (const visit of [
    () => (arrangement === "desk" ? walkDesk : walkPhone)(read), () => switchedOff(arrangement, read),
    () => holdingForms(arrangement, read), () => everyState(arrangement, read),
    () => unreadable(arrangement, read), () => removal(arrangement, read), () => account(read),
  ]) {
    await visit();
    clearPage();
  }
  return [...found.values()];
}
