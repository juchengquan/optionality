/** Renaming a combo and splitting a total entry from the desk's inspector (#336), and "Record as
 *  held" from a watch rule's (#408), in a real layout engine, against a service that writes
 *  (`testing/ruleEdits.ts`): each sent through its route, the service's answer drawn after the
 *  reload, and a refusal said VISIBLY beside the box it is about. The phone is
 *  `NextRuleWrites.iphone.test.tsx`; the behaviour in detail is the jsdom suite's
 *  (`__tests__/NextRuleWrites.test.tsx`).
 */
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { page, userEvent } from "vitest/browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Next } from "../Next";
import { serveRuleEdits, type Refusals } from "../testing/ruleEdits";
import { settle } from "./nextBook";

/* a day before every expiry in the book; only Date is faked, the page's timers run */
beforeEach(() => { vi.setSystemTime(new Date("2026-11-10T15:00:00Z")); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

async function openDesk(refuse?: Refusals, width = 1440) {
  await page.viewport(width, 900);
  const writes = serveRuleEdits(refuse);
  render(<Next />);
  await settle();
  return writes;
}

const inspector = () => screen.getByRole("complementary", { name: /^inspector/ });

async function inspect(row: string) {
  await userEvent.click(screen.getByRole("button", { name: row }));
  return inspector();
}

/** Whether `el` is on the screen and on top: nothing drawn over its middle. */
function visible(el: HTMLElement): boolean {
  el.scrollIntoView({ block: "center" });
  const r = el.getBoundingClientRect();
  const on = r.width > 0 && r.height > 0 && r.left >= 0 && r.top >= 0
    && r.right <= document.documentElement.clientWidth + 0.5 && r.bottom <= window.innerHeight + 0.5;
  return on && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
}

/** `below` is straight under `box`, in its column: said beside it. */
function beside(box: HTMLElement, below: HTMLElement) {
  const b = box.getBoundingClientRect();
  const s = below.getBoundingClientRect();
  expect(s.top).toBeGreaterThanOrEqual(b.bottom - 0.5);
  expect(s.top - b.bottom).toBeLessThan(16);
  expect(Math.abs(s.left - b.left)).toBeLessThan(2);
}

describe("renaming a combo from the inspector", () => {
  it("sends the name through PATCH, and the inspector is the service's renamed rule", async () => {
    const writes = await openDesk();
    const panel = await inspect("1218_P7150");
    await userEvent.click(within(panel).getByRole("button", { name: "edit 1218_P7150 price" }));
    const form = within(panel).getByRole("form", { name: "editing 1218_P7150 price" });
    await userEvent.fill(within(form).getByLabelText("name"), "dec-put");
    await userEvent.click(within(form).getByRole("button", { name: "save" }));
    await waitFor(() => expect(writes).toEqual([{ what: "PATCH /monitors/w-dec18", body: { name: "dec-put" } }]));
    await within(inspector()).findByRole("button", { name: "edit dec-put price" });
  });

  it("says a name already taken beside the name, on screen and on top", async () => {
    const writes = await openDesk();
    const panel = await inspect("1218_P7150");
    await userEvent.click(within(panel).getByRole("button", { name: "edit 1218_P7150 price" }));
    const form = within(panel).getByRole("form", { name: "editing 1218_P7150 price" });
    // the 12-31 call spread's value rule is on mid_price too
    await userEvent.fill(within(form).getByLabelText("name"), "1231_C7600");
    await userEvent.click(within(form).getByRole("button", { name: "save" }));
    const alert = await within(form).findByRole("alert");
    expect(writes).toHaveLength(1);
    // a combo name means one structure (#501): the 12-31 call spread's name is another spread's
    expect(alert.textContent).toBe("'1231_C7600' already names a combo with other legs");
    expect(visible(alert)).toBe(true);
    beside(within(form).getByLabelText("name"), alert);
  });
});

describe("splitting a total entry from a holding's inspector", () => {
  it("shows what each holding gets, sends the total, and the holding's Entry is the service's after", async () => {
    const writes = await openDesk();
    const panel = await inspect("1218_P6400 held");
    await userEvent.click(within(panel).getByRole("button", { name: "split a total entry across 1218_IC price" }));
    const form = within(panel).getByRole("form", { name: "split a total entry across 1218_IC price" });
    await userEvent.fill(within(form).getByLabelText("total entry, per contract"), "6.4");
    const table = within(form).getByRole("table");
    // inside the form it is part of: wider, it spilled past the inspector's edge, which scrolling
    // into view hid from `visible`
    expect(table.getBoundingClientRect().right).toBeLessThanOrEqual(form.getBoundingClientRect().right + 0.5);
    expect(visible(table)).toBe(true);
    expect(within(table).getAllByRole("row").slice(1).map((r) => r.textContent)).toEqual([
      "1218_C7300" + "2.00" + "2.00 — kept: it has a rule of its own",
      "1218_P6400" + "2.00" + "4.40 — the rest",
    ]);
    await userEvent.click(within(form).getByRole("button", { name: "save the split" }));
    await waitFor(() => expect(writes).toEqual([{ what: "POST /monitors/r-condor/total-entry", body: { entry: 6.4 } }]));
    await waitFor(() => expect(within(inspector()).queryByRole("form")).toBeNull());
    // the inspector's figures are the service's own, read again
    await waitFor(() => expect(within(inspector()).getByText("entry").nextSibling?.textContent).toBe("4.40"));
  });

  it("says the service's refusal beside the total, on screen and on top", async () => {
    const refusal = "every wing here has a rule of its own — set them individually";
    await openDesk({ totalEntry: () => [422, refusal] });
    const panel = await inspect("1218_P6400 held");
    await userEvent.click(within(panel).getByRole("button", { name: "split a total entry across 1218_IC price" }));
    const form = within(panel).getByRole("form", { name: "split a total entry across 1218_IC price" });
    await userEvent.fill(within(form).getByLabelText("total entry, per contract"), "6.4");
    await userEvent.click(within(form).getByRole("button", { name: "save the split" }));
    const alert = await within(form).findByRole("alert");
    expect(alert.textContent).toBe(refusal);
    expect(visible(alert)).toBe(true);
    beside(within(form).getByLabelText("total entry, per contract"), alert);
  });
});

/** What of `root` is drawn past the inspector it is in, or cut short. */
function pastInspector(root: HTMLElement): string[] {
  const edge = root.closest("aside")!.getBoundingClientRect();
  return [...root.querySelectorAll<HTMLElement>("*")].filter((el) => el.getClientRects().length > 0 && !el.closest(".sr-only"))
    .filter((el) => el.getBoundingClientRect().right > edge.right + 0.5 || el.getBoundingClientRect().left < edge.left - 0.5
      || (el.matches("button") && el.scrollWidth > el.clientWidth))
    .map((el) => `${el.tagName.toLowerCase()} ${el.getAttribute("aria-label") ?? el.textContent}`);
}

describe("adding a rule from the inspector", () => {
  for (const width of [1440, 900]) {
    for (const [row, name] of [["1218_P7150", "1218_P7150"], ["20261231 C8000", "20261231 C8000"], ["1218_C7300 held", "1218_C7300"]] as const) {
      it(`adds one to ${row}: its button on the heading's line, its form inside, a refusal on top, at ${width}px`, async () => {
        const writes = await openDesk({}, width);
        const panel = await inspect(row);
        const section = panel.querySelector<HTMLElement>('[data-section="rules"]')!;
        const button = within(panel).getByRole("button", { name: `add rule to ${name}` });
        expect(visible(button)).toBe(true);
        const [b, h] = [button, within(section).getByRole("heading")].map((el) => el.getBoundingClientRect());
        expect(Math.abs((b!.top + b!.bottom) / 2 - (h!.top + h!.bottom) / 2)).toBeLessThan(3);
        expect(b!.left).toBeGreaterThan(h!.right - 0.5);
        expect(pastInspector(section)).toEqual([]);
        await userEvent.click(button);
        const form = within(panel).getByRole("form", { name: `adding a rule to ${name}` });
        expect(pastInspector(section)).toEqual([]);
        await userEvent.click(within(form).getByRole("button", { name: "add" }));
        const alert = await within(form).findByRole("alert");
        expect(alert.textContent).toBe("type a threshold");
        expect(visible(alert)).toBe(true);
        beside(within(form).getByLabelText("threshold"), alert);
        expect(pastInspector(section)).toEqual([]);
        expect(writes).toEqual([]);
        const lines = () => inspector().querySelectorAll('[data-section="rules"] li').length;
        const before = lines();
        await userEvent.fill(within(form).getByLabelText("threshold"), "9.5");
        await userEvent.click(within(form).getByRole("button", { name: "add" }));
        await waitFor(() => expect(lines()).toBe(before + 1));
        expect(writes.map((w) => w.what)).toEqual(["POST /spreads"]);
      });
    }
  }
});

describe("a watched row's own bar in the inspector", () => {
  for (const width of [1440, 900]) {
    for (const [row, id] of [["1218_P7150", "w-dec18"], ["20261231 C8000", "w-lone"]] as const) {
      it(`asks before it deletes ${row}, inside the inspector and on top, then the row is gone, at ${width}px`, async () => {
        const writes = await openDesk({}, width);
        const panel = await inspect(row);
        const bar = panel.querySelector<HTMLElement>('[data-section="actions"]')!;
        const buttons = () => [...bar.querySelectorAll<HTMLElement>("button")];
        const fits = () => {
          expect(pastInspector(bar)).toEqual([]);
          for (const b of buttons()) expect(visible(b), b.textContent!).toBe(true);
        };
        expect(buttons().map((b) => b.textContent)).toEqual(["record as held", "delete…"]);
        fits();
        await userEvent.click(within(panel).getByRole("button", { name: "delete…" }));
        await waitFor(() => expect(buttons().map((b) => b.textContent)).toEqual(["record as held", "delete…", "delete it", "keep it"]));
        fits();
        const ask = within(panel).getByRole("group", { name: `delete ${row}?` });
        for (const said of ask.querySelectorAll<HTMLElement>("p, li")) expect(visible(said), said.textContent!).toBe(true);
        expect(writes).toEqual([]);
        await userEvent.click(within(ask).getByRole("button", { name: "delete it" }));
        await waitFor(() => expect(screen.queryByRole("button", { name: row })).toBeNull());
        expect(writes.map((w) => w.what)).toEqual([`DELETE /monitors/${id}`]);
      });
    }
  }
});

describe("a holding's own bar in the inspector", () => {
  it("keeps each icon beside its word where the inspector is narrowest: over it is the phone's (#560)", async () => {
    await openDesk({}, 900);
    const panel = await inspect("1218_C7300 held");
    const bar = panel.querySelector<HTMLElement>(".nx-hold-bar")!;
    // narrower than what stacks the phone's
    expect(bar.getBoundingClientRect().width).toBeLessThan(16.75 * 16);
    const buttons = [...bar.querySelectorAll<HTMLElement>("button")];
    expect(buttons.map((b) => b.textContent)).toEqual(["edit", "close…", "delete…"]);
    for (const b of buttons) {
      const word = document.createRange();
      word.selectNodeContents(b.lastChild!);
      expect(b.querySelector("svg")!.getBoundingClientRect().right, b.textContent!).toBeLessThan(word.getBoundingClientRect().left);
      expect(b.scrollWidth, b.textContent!).toBeLessThanOrEqual(b.clientWidth);
    }
  });
});

describe("Record as held from the inspector (#408)", () => {
  it("opens the add sheet on screen, prefilled as held, the Entry focused; the save keeps the watch rules beside (#501)", async () => {
    const writes = await openDesk();
    const panel = await inspect("1218_P7150");
    const button = within(panel).getByRole("button", { name: "record 1218_P7150 price as held" });
    expect(visible(button)).toBe(true);
    await userEvent.click(button);
    const add = await screen.findByRole("dialog", { name: "Add a spread or contract" });
    const form = within(add).getByRole("form", { name: "add a spread" });
    const entry = within(form).getByLabelText("spread 1 entry");
    await waitFor(() => expect(document.activeElement).toBe(entry));
    expect(visible(entry)).toBe(true);
    const kept = within(form).getByText(/^Kept beside this holding's rules:/);
    expect(kept.textContent).toBe("Kept beside this holding's rules: 1218_P7150 price ≥ 6.00, 7150 put |Δ| ≥ 0.20 — still watch rules.");
    expect(visible(kept)).toBe(true);
    for (const el of add.querySelectorAll<HTMLElement>("input, button")) {
      expect(el.getBoundingClientRect().right, el.outerHTML.slice(0, 80)).toBeLessThanOrEqual(add.getBoundingClientRect().right + 0.5);
    }
    await userEvent.fill(entry, "2.40");
    await userEvent.click(within(form).getByRole("button", { name: "Record holding + 2 rules" }));
    await waitFor(() => expect(writes.map((w) => w.what)).toEqual(["POST /spreads"]));
    expect((writes[0]!.body as { spreads: { name: string; legs: unknown[] }[] }).spreads[0]).toMatchObject({
      name: "1218_P7150", held: true, entry: 2.4,
      legs: [{ side: "short", option_type: "PUT", strike: 7150 }, { side: "long", option_type: "PUT", strike: 7100 }],
    });
    await screen.findByText(
      "added 1 holding and 2 rules; kept beside it: 1218_P7150 price ≥ 6.00, 7150 put |Δ| ≥ 0.20 — still watch rules");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a spread or contract" })).toBeNull());
  });
});
