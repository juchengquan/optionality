/** The desk's last Flock patterns (the polish slice: docs/flock-parity.md), measured in a real
 *  layout engine: the inspector's groups and an opened closed trade's parted by hairlines, the page's
 *  two small tables ruled between their rows alone, a row's boxes level whatever is written under one
 *  of them, a fold's heading lifted under the pointer as the account page's is, and Settings'
 *  Reference form with room between its fields. The phone's half is `NextDetailCards.iphone.`'s. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { commands, page, userEvent } from "@vitest/browser/context";
import { afterEach, describe, expect, it } from "vitest";

import { Next } from "../Next";
import { closedBookService } from "../testing/closedBook";
import { serveOneBook } from "../testing/oneBookServe";
import { serveRuleEdits } from "../testing/ruleEdits";
import { settle } from "./nextBook";
import { computedGround } from "./outcomes";

afterEach(async () => {
  cleanup();
  await commands.colorScheme("light");
  document.cookie = "ui_folded=;path=/;max-age=0";
  document.cookie = "ui_arrangement=;path=/;max-age=0";
  await page.viewport(1280, 900);
});

async function desk(serve: () => unknown = () => { window.fetch = closedBookService().fetch; }) {
  await page.viewport(1440, 900);
  document.cookie = "ui_arrangement=desk;path=/";
  serve();
  render(<Next />);
  await settle();
}

const inspect = async (row: string) => {
  fireEvent.click(document.querySelector(`.nxd-row${row} .nxd-name`)!);
  await settle();
  return screen.getByRole("complementary", { name: /^inspector:/ });
};

async function closedTrades() {
  const journal = screen.getByRole("region", { name: "closed trades" });
  fireEvent.click(within(journal).getByRole("button", { name: "Closed trades" }));
  await waitFor(() => expect(journal.querySelectorAll("[data-closed]")).toHaveLength(3));
  await settle();
  return journal;
}

/** What is wrong with how `box` parts its groups, or nothing: a line over each but the first, room on
 *  both sides of it, and no box round any. */
function hairlineWrongs(box: HTMLElement): string[] {
  const groups = [...box.querySelectorAll<HTMLElement>(".nx-group")];
  return groups.flatMap((g, i) => {
    const s = getComputedStyle(g);
    const lines = `${s.borderTopWidth} ${s.borderRightWidth} ${s.borderBottomWidth} ${s.borderLeftWidth}`;
    const wanted = i === 0 ? "0px 0px 0px 0px" : "1px 0px 0px 0px";
    const over = i === 0 ? 8 : g.getBoundingClientRect().top - groups[i - 1]!.getBoundingClientRect().bottom;
    return [
      ...(lines === wanted ? [] : [`${g.dataset.group}: lines ${lines}`]),
      ...(over >= 8 && (i === 0 || parseFloat(s.paddingTop) >= 8) ? [] : [`${g.dataset.group}: ${over}px and ${s.paddingTop} round its line`]),
    ];
  });
}

describe("hairlines, not boxes, inside the desk's panels", () => {
  it("parts a holding's groups in the inspector, no second line under the last rule", async () => {
    await desk();
    const insp = await inspect('[data-ref="h-calls"]');
    expect([...insp.querySelectorAll<HTMLElement>(".nx-group")].map((g) => g.dataset.group))
      .toEqual(["level", "payoff", "figures", "schedule", "rules", "actions", "history"]);
    expect(hairlineWrongs(insp)).toEqual([]);
    const rules = insp.querySelectorAll(".nxd-monitor");
    expect(rules.length).toBeGreaterThan(0);
    expect(getComputedStyle(rules[rules.length - 1]!).borderBottomWidth).toBe("0px");
  });

  it("parts an opened closed trade's", async () => {
    await desk();
    const journal = await closedTrades();
    fireEvent.click(journal.querySelector("[data-closed] th button")!);
    await settle();
    const trade = journal.querySelector<HTMLElement>(".nx-trade")!;
    expect([...trade.querySelectorAll<HTMLElement>(".nx-group")].map((g) => g.dataset.group))
      .toEqual(["figures", "history", "correction", "actions"]);
    expect(hairlineWrongs(trade)).toEqual([]);
  });
});

/** What is wrong with a table ruled between its rows alone, or nothing. */
function tableWrongs(table: HTMLElement): string[] {
  const out: string[] = [];
  const rows = [...table.querySelectorAll("tr")];
  const line = computedGround("var(--border)");
  rows.forEach((tr, i) => {
    for (const c of tr.querySelectorAll<HTMLElement>("th, td")) {
      const s = getComputedStyle(c), at = `row ${i}, "${c.textContent}"`;
      if (s.borderLeftWidth !== "0px" || s.borderRightWidth !== "0px") out.push(`${at}: a line down its side`);
      if (s.position !== "static") out.push(`${at}: ${s.position}`);
      if (s.boxShadow !== "none") out.push(`${at}: shadow ${s.boxShadow}`);
      // no ground of its own, which would cut a hole in the open row's
      if (s.backgroundColor !== "rgba(0, 0, 0, 0)") out.push(`${at}: on ${s.backgroundColor}`);
    }
    // the line under the heads and between rows, on the row or its cells, in the page's border
    if (i === 0) return;
    const [above, own] = [getComputedStyle(rows[i - 1]!.children[0]!), getComputedStyle(tr.children[0]!)];
    const [rowAbove, rowOwn] = [getComputedStyle(rows[i - 1]!), getComputedStyle(tr)];
    const drawn = [[above.borderBottomWidth, above.borderBottomColor], [own.borderTopWidth, own.borderTopColor],
      [rowAbove.borderBottomWidth, rowAbove.borderBottomColor], [rowOwn.borderTopWidth, rowOwn.borderTopColor]]
      .filter(([w]) => w !== "0px");
    if (drawn.length === 0 || drawn.some(([w, c]) => w !== "1px" || c !== line)) out.push(`over row ${i}: ${JSON.stringify(drawn)}`);
  });
  const last = getComputedStyle(rows[rows.length - 1]!.children[0]!);
  if (last.borderBottomWidth !== "0px") out.push("a line under the last row");
  return out;
}

describe("the page's small tables", () => {
  for (const width of [900, 1440]) {
    it(`rules the closed trades between their rows alone at ${width}px`, async () => {
      await desk();
      await page.viewport(width, 900);
      const journal = await closedTrades();
      fireEvent.click(journal.querySelector("[data-closed] th button")!);
      await settle();
      expect(tableWrongs(journal.querySelector("table")!)).toEqual([]);
    });
  }

  it("rules a split's the same", async () => {
    await desk(serveRuleEdits);
    const insp = await inspect('[data-ref="h-puts"]');
    fireEvent.click(within(insp).getByRole("button", { name: /^split a total entry/ }));
    await settle();
    expect(tableWrongs(insp.querySelector(".nx-mon-split")!)).toEqual([]);
  });
});

describe("a row's boxes, level", () => {
  const tops = (root: HTMLElement, names: string[]) =>
    names.map((n) => Math.round(within(root).getByLabelText(n).getBoundingClientRect().top));

  it("in Add, the trading day written under opened alone", async () => {
    await desk();
    fireEvent.click(screen.getByRole("button", { name: "add" }));
    await settle();
    const spread = screen.getByRole("form", { name: "add a spread" });
    fireEvent.click(within(spread).getByRole("button", { name: "I hold it" }));
    await settle();
    const [expiry, opened] = tops(spread, ["expiry", "opened"]);
    expect(expiry).toBe(opened);
    fireEvent.click(screen.getByRole("button", { name: "one contract" }));
    await settle();
    const contract = screen.getByRole("form", { name: "add one contract" });
    fireEvent.click(within(contract).getByRole("button", { name: "I hold it" }));
    await settle();
    const [e, o] = tops(contract, ["expiry", "opened"]);
    expect(e).toBe(o);
    // PUT and CALL stand on the strike's own line still, not up beside its label
    const put = within(contract).getByRole("button", { name: "PUT" }).getBoundingClientRect();
    const strike = within(contract).getByLabelText("strike").getBoundingClientRect();
    expect(Math.abs(put.bottom - strike.bottom)).toBeLessThan(1);
  });

  it("in a closed trade's correction, the longer hint under one of them", async () => {
    await desk();
    const journal = await closedTrades();
    fireEvent.click(journal.querySelector("[data-closed] th button")!);
    await settle();
    const [exit, day] = tops(journal.querySelector<HTMLElement>(".nx-trade")!, ["exit, per contract", "closed on"]);
    expect(exit).toBe(day);
  });
});

describe("a fold's heading under the pointer", () => {
  it.each([["light", "var(--card)"], ["dark", "color-mix(in oklch, var(--foreground) 5%, transparent)"]] as const)(
    "is lifted while folded, its mark in the ink: %s", async (scheme, folded) => {
      await commands.colorScheme(scheme);
      await desk(serveOneBook);
      const wash = computedGround("color-mix(in oklch, var(--foreground) 5%, transparent)");
      const head = document.querySelector<HTMLElement>("[data-section] [data-expiry] h3 button")!;
      const closed = screen.getByRole("button", { name: "Closed trades" });
      // an expiry's starts open and the closed trades' starts folded: each hovered both ways
      for (const [b, first] of [[head, "true"], [closed, "false"]] as const) {
        expect(b.getAttribute("aria-expanded")).toBe(first);
        for (let i = 0; i < 2; i++) {
          await userEvent.hover(b);
          await settle();
          const shut = b.getAttribute("aria-expanded") === "false";
          expect(getComputedStyle(b).backgroundColor, `${b.textContent} ${shut ? "folded" : "open"}`)
            .toBe(shut ? computedGround(folded) : wash);
          expect(getComputedStyle(b.querySelector("svg")!).color)
            .toBe(computedGround(shut ? "var(--foreground)" : "var(--muted-foreground)"));
          fireEvent.click(b);
          await settle();
        }
      }
    });
});

it("keeps room between the Reference form's fields in Settings", async () => {
  await desk();
  fireEvent.click(screen.getByRole("button", { name: "settings" }));
  await settle();
  fireEvent.click(screen.getByRole("tab", { name: /^Service/ }));
  await settle();
  const form = screen.getByTestId("references").querySelector("form")!;
  const parts = [...form.children].map((el) => el.getBoundingClientRect());
  expect(parts.length).toBe(4);
  for (let i = 1; i < parts.length; i++) expect(parts[i]!.top - parts[i - 1]!.bottom).toBeGreaterThanOrEqual(8);
});
