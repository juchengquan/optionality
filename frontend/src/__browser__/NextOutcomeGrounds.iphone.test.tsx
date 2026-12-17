/** P&L's red and green on every ground they are drawn on, under the iPhone profile (owner's
 *  decision (a) on #505, 2026-12-17): the cards and a condor's pair, each card's sheet, the closed
 *  trades with each opened, and the account page. The desk's half is `NextOutcomeGrounds.test.tsx`. */
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { commands, page, userEvent } from "@vitest/browser/context";
import { afterEach, describe, expect, it } from "vitest";

import { Next } from "../Next";
import { COMBOS } from "../testing/account";
import { openCombos, showAccount } from "../testing/accountPage";
import { closedBookService } from "../testing/closedBook";
import { holdingService } from "../testing/holdingService";
import { HOLDINGS } from "../testing/ownerBook";
import { settle } from "./nextBook";
import { computedGround, weakOutcomes } from "./outcomes";

afterEach(async () => {
  cleanup();
  await commands.colorScheme("light");
  await page.viewport(390, 664);
});

async function animationsDone(): Promise<void> {
  await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
  await new Promise((r) => setTimeout(r, 50));
}

async function phone(): Promise<void> {
  window.fetch = closedBookService().fetch;
  render(<Next />);
  await settle();
}

/** The owner's book with its condor ahead: its call spread +$240 where it was −$240, so the pair's
 *  summed P&L is green rather than red. */
async function condorAhead(): Promise<void> {
  window.fetch = holdingService({ holdings: HOLDINGS.map((h) => (h.id === "h-calls" ? { ...h, pnl: 240 } : h)) }).fetch;
  render(<Next />);
  await settle();
}

describe("P&L's red and green on the phone, on every ground they are drawn on", () => {
  it("on the cards, and in each card's sheet", async () => {
    await phone();
    // a condor's two cards together, on their own ground, under their summed P&L
    expect(document.querySelector(".nxp-condor [data-outcome]"), "a condor pair with its P&L").not.toBeNull();
    const weak = weakOutcomes("cards");
    const ids = [...document.querySelectorAll<HTMLElement>("article[data-ref]")]
      .filter((c) => c.querySelector("[data-outcome]")).map((c) => c.dataset.ref!);
    expect(ids.length, "cards with a P&L").toBeGreaterThan(1);
    for (const id of ids) {
      const card = document.querySelector<HTMLElement>(`article[data-ref="${id}"]`)!;
      await userEvent.click(within(card).getAllByRole("button")[0]!);
      await screen.findByRole("dialog");
      await animationsDone();
      weak.push(...weakOutcomes(`${id}'s sheet`));
      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
    expect(weak).toEqual([]);
  });

  it("on a condor's pair whose summed P&L is a gain", async () => {
    await condorAhead();
    expect(document.querySelector('.nxp-condor [data-outcome="gain"]'), "the pair's P&L in green").not.toBeNull();
    expect(weakOutcomes("condor ahead")).toEqual([]);
  });

  for (const [scheme, ground] of [["light", "var(--card)"], ["dark", "color-mix(in oklch, var(--muted) 50%, transparent)"]] as const) {
    it(`draws a condor's pair on ${scheme === "light" ? "a card's white" : "its half-grey"} in the ${scheme} scheme (Q24)`, async () => {
      await commands.colorScheme(scheme);
      await phone();
      expect(getComputedStyle(document.querySelector(".nxp-condor")!).backgroundColor).toBe(computedGround(ground));
    });
  }

  it("in the closed trades, each opened", async () => {
    await phone();
    const journal = screen.getByRole("region", { name: "closed trades" });
    await userEvent.click(within(journal).getByRole("button", { name: "Closed trades" }));
    await waitFor(() => expect(journal.querySelectorAll("[data-closed]")).toHaveLength(3));
    await settle();
    const weak = weakOutcomes("the fold opened");
    for (const id of [...journal.querySelectorAll<HTMLElement>("[data-closed]")].map((r) => r.dataset.closed!)) {
      await userEvent.click(within(journal.querySelector<HTMLElement>(`[data-closed="${id}"]`)!).getAllByRole("button")[0]!);
      await animationsDone();
      weak.push(...weakOutcomes(`${id} opened`));
      if (screen.queryByRole("dialog")) {
        await userEvent.keyboard("{Escape}");
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      }
    }
    expect(weak).toEqual([]);
  });

  it("on the account page, its combined rows opened", async () => {
    await showAccount(COMBOS);
    const weak = weakOutcomes("account");
    await openCombos();
    weak.push(...weakOutcomes("account, combined rows opened"));
    expect(weak).toEqual([]);
  });
});
