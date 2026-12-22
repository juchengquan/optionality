/** P&L's red and green on every ground they are drawn on at the desk (owner's decision (a) on #505,
 *  2026-12-17): the rows at rest, hovered and selected, the inspector, an opened closed trade, and
 *  the account page. The phone's half is `NextOutcomeGrounds.iphone.test.tsx`. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { commands, page, userEvent } from "@vitest/browser/context";
import { afterEach, describe, expect, it } from "vitest";

import { Next } from "../Next";
import { COMBOS } from "../testing/account";
import { openCombos, showAccount } from "../testing/accountPage";
import { closedBookService } from "../testing/closedBook";
import { holdingService } from "../testing/holdingService";
import { HOLDINGS } from "../testing/ownerBook";
import { TINTED_STATES, tintedBookService } from "../testing/tintedBook";
import { settle } from "./nextBook";
import { computedGround, weakOutcomes } from "./outcomes";

afterEach(async () => {
  cleanup();
  await commands.colorScheme("light");
  document.cookie = "ui_arrangement=;path=/;max-age=0";
  await page.viewport(1280, 900);
});

async function desk(serve: () => void) {
  await page.viewport(1440, 900);
  serve();
  document.cookie = "ui_arrangement=desk;path=/";
  render(<Next />);
  await settle();
}

describe("P&L's red and green on the desk, on every ground they are drawn on", () => {
  it("in the rows at rest, each hovered, and each selected with its inspector", async () => {
    await desk(() => { window.fetch = closedBookService().fetch; });
    const weak = weakOutcomes("at rest");
    const rows = [...document.querySelectorAll<HTMLElement>(".nxd-row")].filter((r) => r.querySelector("[data-outcome]"));
    expect(rows.length, "rows with a P&L").toBeGreaterThan(1);
    for (const row of rows) {
      await userEvent.hover(row);
      weak.push(...weakOutcomes(`hovering ${row.dataset.ref}`));
      fireEvent.click(row.querySelector(".nxd-name")!);
      await settle();
      weak.push(...weakOutcomes(`${row.dataset.ref} selected`));
    }
    expect(weak).toEqual([]);
  });

  /** Every state a row is tinted for, each holding's row drawing a red and a green figure
   *  (2026-12-17): at rest, hovered, and selected with its inspector beside the table. The entry
   *  signal's row is a watched rule's, which has no P&L in any book (`tintedBook.ts`). */
  for (const scheme of ["light", "dark"] as const) it(`on every tinted row, at rest, each hovered and each selected, in the ${scheme} scheme`, async () => {
    await commands.colorScheme(scheme);
    await desk(() => { window.fetch = tintedBookService().fetch; });
    const rows = [...document.querySelectorAll<HTMLElement>(".nxd-row")];
    expect(Object.fromEntries(rows.map((r) => [r.dataset.ref, r.dataset.state]))).toEqual(TINTED_STATES);
    for (const row of rows.filter((r) => r.dataset.kind === "holding")) {
      expect(row.querySelector('[data-outcome="gain"]'), `${row.dataset.ref}'s green`).not.toBeNull();
      expect(row.querySelector('[data-outcome="loss"]'), `${row.dataset.ref}'s red`).not.toBeNull();
    }
    const weak = weakOutcomes("at rest");
    for (const ref of rows.map((r) => r.dataset.ref!)) {
      const row = () => document.querySelector<HTMLElement>(`.nxd-row[data-ref="${ref}"]`)!;
      await userEvent.hover(row());
      expect(row().matches(":hover"), `${ref} hovered`).toBe(true);
      weak.push(...weakOutcomes(`hovering ${ref}`));
      fireEvent.click(row().querySelector(".nxd-name")!);
      await settle();
      expect(row().hasAttribute("data-selected"), `${ref} selected`).toBe(true);
      if (row().dataset.kind === "holding") {
        expect(document.querySelector(".nxd-inspector [data-outcome]"), `${ref}'s inspector draws a P&L`).not.toBeNull();
      }
      weak.push(...weakOutcomes(`${ref} selected`));
    }
    expect(weak).toEqual([]);
  });

  /** Red on a hovered row must read (the owner, Q26 on #505): every holding at a loss, so each calm
   *  row hovered carries a red P&L, and only green is let off the hover's shade. */
  it("in red on each calm row hovered", async () => {
    await desk(() => {
      window.fetch = holdingService({ holdings: HOLDINGS.map((h) => ({ ...h, pnl: h.pnl === null ? null : -Math.abs(h.pnl) || -1 })) }).fetch;
    });
    const calm = [...document.querySelectorAll<HTMLElement>('.nxd-row[data-state="calm"]')]
      .filter((r) => r.querySelector('[data-outcome="loss"]'));
    expect(calm.length, "calm rows with a red P&L").toBeGreaterThan(0);
    const weak: string[] = [];
    for (const row of calm) {
      await userEvent.hover(row);
      expect(row.matches(":hover"), `${row.dataset.ref} hovered`).toBe(true);
      weak.push(...weakOutcomes(`hovering ${row.dataset.ref}`));
    }
    expect(weak).toEqual([]);
  });

  it("in the closed trades, each opened", async () => {
    await desk(() => { window.fetch = closedBookService().fetch; });
    const journal = screen.getByRole("region", { name: "closed trades" });
    fireEvent.click(within(journal).getByRole("button", { name: "Closed trades" }));
    await waitFor(() => expect(journal.querySelectorAll("[data-closed]")).toHaveLength(3));
    await settle();
    const weak = weakOutcomes("the fold opened");
    for (const id of [...journal.querySelectorAll<HTMLElement>("[data-closed]")].map((r) => r.dataset.closed!)) {
      await act(async () => { fireEvent.click(journal.querySelector(`[data-closed="${id}"] th button`)!); });
      await settle();
      expect(journal.querySelector(`[data-closed="${id}"]`)!.hasAttribute("data-open")).toBe(true);
      weak.push(...weakOutcomes(`${id} opened`));
      await userEvent.hover(journal.querySelector(`[data-closed="${id}"] [data-fig="made"]`)!);
      weak.push(...weakOutcomes(`${id} opened, hovered`));
    }
    expect(weak).toEqual([]);
  });

  for (const [scheme, ground] of [["light", "var(--card)"], ["dark", "var(--muted)"]] as const) {
    it(`draws an opened closed trade on ${ground} in the ${scheme} scheme (Q24)`, async () => {
      await commands.colorScheme(scheme);
      await desk(() => { window.fetch = closedBookService().fetch; });
      const journal = screen.getByRole("region", { name: "closed trades" });
      fireEvent.click(within(journal).getByRole("button", { name: "Closed trades" }));
      await waitFor(() => expect(journal.querySelectorAll("[data-closed]")).toHaveLength(3));
      await act(async () => { fireEvent.click(journal.querySelector("[data-closed] th button")!); });
      const row = journal.querySelector<HTMLElement>("tr[data-open]")!;
      expect(getComputedStyle(row).backgroundColor).toBe(computedGround(ground));
    });
  }

  it("on the account page, its combined rows opened and hovered", async () => {
    await page.viewport(1440, 900);
    await showAccount(COMBOS);
    const weak = weakOutcomes("account");
    await openCombos();
    weak.push(...weakOutcomes("account, combined rows opened"));
    for (const b of document.querySelectorAll<HTMLElement>(".nx-acct-fold, .nx-acct-combo-toggle")) {
      await userEvent.hover(b);
      weak.push(...weakOutcomes(`account, hovering ${b.textContent!.slice(0, 16)}`));
    }
    // folded, a heading carries its own P&L: the underlyings first, then the sections over them
    for (const headings of ["[data-underlying] .nx-acct-fold", "[data-section] > h2 .nx-acct-fold"]) {
      const folds = [...document.querySelectorAll<HTMLElement>(headings)];
      for (const b of folds) if (b.getAttribute("aria-expanded") === "true") await act(async () => { fireEvent.click(b); });
      for (const b of folds) {
        await userEvent.hover(b);
        await settle();
        weak.push(...weakOutcomes(`account, hovering ${b.textContent!.slice(0, 16)}, folded`));
      }
    }
    expect(weak).toEqual([]);
  });
});
