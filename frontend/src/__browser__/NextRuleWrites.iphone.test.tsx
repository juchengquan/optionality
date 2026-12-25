/** Renaming a combo and splitting a total entry on the phone (#336), and "Record as held" from a
 *  watch rule's sheet (#408), MEASURED under Playwright's iPhone profile against a service that writes
 *  (`testing/ruleEdits.ts`): each from the detail sheet, through its route; a refusal said in the
 *  sheet, on screen and on top; every box 16px so iOS does not zoom, every control 44pt, nothing
 *  pushed sideways at 390px; and the count hidden under privacy. Runs in the `iphone` instance only.
 */
/// <reference types="@vitest/browser-playwright" />
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { cdp, page, userEvent } from "vitest/browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Next } from "../Next";
import { serveRuleEdits, type Reads, type Refusals } from "../testing/ruleEdits";
import { B, LEG, LEG_RULE, PASSED, refusalOf, TAKEN, TAKER } from "../testing/passedOn";
import { QUOTES } from "../testing/ownerBook";
import type { Entry } from "../shared/api";
import { overflowsSideways, settle } from "./nextBook";
import { hitBox } from "./targets";
import { directionOf } from "../testing/direction";

beforeEach(() => { vi.setSystemTime(new Date("2026-11-10T15:00:00Z")); });
afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  document.cookie = "ui_privacy=; max-age=0; path=/";
  await page.viewport(390, 664);
});

async function show(refuse?: Refusals) {
  const writes = serveRuleEdits(refuse);
  render(<Next />);
  await settle();
  await settle();
  return writes;
}

/** A dialog slides in, and a box measured mid-animation is not where it will be. */
async function animationsDone(): Promise<void> {
  await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
  await new Promise((r) => setTimeout(r, 50));
}

async function openSheet(card: string) {
  await userEvent.click(screen.getByRole("button", { name: `details of ${card}` }));
  const sheet = await screen.findByRole("dialog");
  await animationsDone();
  return sheet;
}

/** Whether `el` is on the screen and on top: nothing — not the sheet's backdrop, not a toast —
 *  drawn over its middle. */
function visible(el: HTMLElement): boolean {
  el.scrollIntoView({ block: "center" });
  const r = el.getBoundingClientRect();
  const on = r.width > 0 && r.height > 0 && r.left >= 0 && r.top >= 0
    && r.right <= document.documentElement.clientWidth + 0.5 && r.bottom <= window.innerHeight + 0.5;
  return on && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
}

/** The phone's rules for a form inside the sheet: 16px boxes, 44pt targets, nothing past the edge. */
function measured(sheet: HTMLElement, form: HTMLElement) {
  const small = [...form.querySelectorAll("input, select")]
    .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16)
    .map((el) => `${el.id} ${getComputedStyle(el).fontSize}`);
  expect(small).toEqual([]);
  const tiny = [...sheet.querySelectorAll<HTMLElement>(".nx-mon button, .nx-mon input, .nx-mon select")]
    .filter((el) => el.getClientRects().length > 0)
    .filter((el) => { const r = hitBox(el); return r.width < 44 || r.height < 44; })
    .map((el) => el.getAttribute("aria-label") ?? el.id ?? el.textContent);
  expect(tiny).toEqual([]);
  const edge = document.documentElement.clientWidth;
  expect([...sheet.querySelectorAll<HTMLElement>(".nx-mon *")]
    .filter((el) => el.getBoundingClientRect().right > edge + 0.5).map((el) => el.className || el.tagName)).toEqual([]);
  expect(overflowsSideways()).toBe(false);
}

describe("renaming a combo from the sheet", () => {
  it("renames it, the name box 16px and 44pt, and keeps the sheet open when Escape cancels", async () => {
    const writes = await show();
    const sheet = await openSheet("1218_P7150");
    await userEvent.click(within(sheet).getByRole("button", { name: "edit 1218_P7150 price" }));
    let form = within(sheet).getByRole("form", { name: "editing 1218_P7150 price" });
    // name, what it watches, compare and threshold, and the direction's one ≥ / ≤ button
    expect(form.querySelectorAll("input, select")).toHaveLength(4);
    expect(directionOf(form)).toBe("above");
    measured(sheet, form);
    await userEvent.click(within(form).getByLabelText("name"));
    await userEvent.keyboard("{Escape}");
    expect(within(sheet).queryByRole("form")).toBeNull();
    await animationsDone();
    expect(screen.queryByRole("dialog")).not.toBeNull();

    await userEvent.click(within(sheet).getByRole("button", { name: "edit 1218_P7150 price" }));
    form = within(sheet).getByRole("form", { name: "editing 1218_P7150 price" });
    await userEvent.fill(within(form).getByLabelText("name"), "dec-put");
    await userEvent.click(within(form).getByRole("button", { name: "save" }));
    await waitFor(() => expect(writes).toEqual([{ what: "PATCH /monitors/w-dec18", body: { name: "dec-put" } }]));
    await within(sheet).findByRole("button", { name: "edit dec-put price" });
  });

  it("says a name already taken in the sheet, on screen and on top", async () => {
    await show();
    const sheet = await openSheet("1218_P7150");
    await userEvent.click(within(sheet).getByRole("button", { name: "edit 1218_P7150 price" }));
    const form = within(sheet).getByRole("form", { name: "editing 1218_P7150 price" });
    await userEvent.fill(within(form).getByLabelText("name"), "1231_C7600");
    await userEvent.click(within(form).getByRole("button", { name: "save" }));
    const alert = await within(form).findByRole("alert");
    // a combo name means one structure (#501): the 12-31 call spread's name is another spread's
    expect(alert.textContent).toBe("'1231_C7600' already names a combo with other legs");
    expect(visible(alert)).toBe(true);
  });
});

describe("adding a rule from a sheet", () => {
  for (const width of [390, 320]) {
    for (const [card, name] of [["1218_P7150", "1218_P7150"], ["20261231 C8000", "20261231 C8000"], ["1218_C7300 held", "1218_C7300"]] as const) {
      it(`adds one to ${card}: its button and form 44pt, 16px and inside the screen, a refusal on top, at ${width}px`, async () => {
        await page.viewport(width, 664);
        const writes = await show();
        const sheet = await openSheet(card);
        const button = within(sheet).getByRole("button", { name: `add rule to ${name}` });
        expect(visible(button)).toBe(true);
        const hit = hitBox(button);
        expect([hit.width >= 44, hit.height >= 44]).toEqual([true, true]);
        expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(document.documentElement.clientWidth);
        await userEvent.click(button);
        const form = within(sheet).getByRole("form", { name: `adding a rule to ${name}` });
        measured(sheet, form);
        await userEvent.click(within(form).getByRole("button", { name: "add" }));
        const alert = await within(form).findByRole("alert");
        expect(alert.textContent).toBe("type a threshold");
        expect(visible(alert)).toBe(true);
        measured(sheet, form);
        expect(writes).toEqual([]);
        const lines = () => sheet.querySelectorAll('[data-section="rules"] li').length;
        const before = lines();
        await userEvent.fill(within(form).getByLabelText("threshold"), "9.5");
        await userEvent.click(within(form).getByRole("button", { name: "add" }));
        await waitFor(() => expect(lines()).toBe(before + 1));
        expect(writes.map((w) => w.what)).toEqual(["POST /spreads"]);
        expect(overflowsSideways()).toBe(false);
      });
    }
  }
});

describe("a watched row's own bar", () => {
  for (const width of [390, 320]) {
    for (const [card, name] of [["1218_P7150", "1218_P7150"], ["20261231 C8000", "20261231 C8000"]] as const) {
      it(`asks before it deletes ${card}: 44pt, inside the screen and on top, then the row is gone, at ${width}px`, async () => {
        await page.viewport(width, 664);
        const writes = await show();
        const sheet = await openSheet(card);
        const targets = () => [...sheet.querySelectorAll<HTMLElement>('[data-section="actions"] button')];
        const fits = () => {
          const edge = document.documentElement.clientWidth;
          for (const b of targets()) {
            expect(visible(b), b.textContent!).toBe(true);
            const hit = hitBox(b);
            expect([b.textContent, hit.width >= 44, hit.height >= 44]).toEqual([b.textContent, true, true]);
            expect(b.scrollWidth, b.textContent!).toBeLessThanOrEqual(b.clientWidth);
          }
          expect([...sheet.querySelectorAll<HTMLElement>('[data-section="actions"] *')]
            .filter((el) => el.getBoundingClientRect().right > edge + 0.5)).toEqual([]);
          expect(overflowsSideways()).toBe(false);
        };
        expect(targets()).toHaveLength(2);
        fits();
        await userEvent.click(within(sheet).getByRole("button", { name: "delete…" }));
        // the rules are read afresh first (`WatchedActions.tsx`)
        await waitFor(() => expect(targets()).toHaveLength(4));
        fits();
        expect(visible(within(sheet).getByRole("group", { name: `delete ${name}?` }).querySelector("p")!)).toBe(true);
        await userEvent.click(within(sheet).getByRole("button", { name: "delete it" }));
        await waitFor(() => expect(screen.queryByRole("button", { name: `details of ${card}` })).toBeNull());
        expect(writes.map((w) => w.what)).toEqual([`DELETE /monitors/${card === "1218_P7150" ? "w-dec18" : "w-lone"}`]);
      });
    }
  }
});

describe("a rule's delete the service refused (#565)", () => {
  async function refused(card: string, rule: string, then: Reads, now: string) {
    const reads: Reads = {};
    serveRuleEdits({ remove: () => { Object.assign(reads, then); return [409, refusalOf(now)]; } }, [LEG], reads);
    render(<Next />);
    await settle();
    const sheet = await openSheet(card);
    await userEvent.click(within(sheet).getByRole("button", { name: `delete ${rule}` }));
    await userEvent.click(within(sheet).getByRole("button", { name: "delete it" }));
    const said = await screen.findByText(`${rule}: ${refusalOf(now)}`);
    await animationsDone();
    return { sheet, said };
  }
  /** a finger put down on the middle of `el`, moved `by` px down and lifted: Chrome's own touch */
  async function finger(el: Element, by = 0) {
    const r = el.getBoundingClientRect(), x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
    const send = (type: "touchStart" | "touchMove" | "touchEnd", at?: number) =>
      cdp().send("Input.dispatchTouchEvent", { type, touchPoints: at === undefined ? [] : [{ x, y: at }] });
    await send("touchStart", y);
    for (let moved = 10; moved <= by; moved += 10) {
      await new Promise((f) => { requestAnimationFrame(f); });
      await send("touchMove", y + moved);
    }
    await new Promise((f) => { requestAnimationFrame(f); });
    await send("touchEnd");
  }
  const closeButton = () => document.querySelector<HTMLElement>('[data-slot="toast-close"]')!;

  // still drawn under its sheet; and its sheet kept open without it, since the holdings could not be valued
  for (const [what, card, rule, then] of [
    ["the rule still in it", "20261218 C7300", LEG_RULE, PASSED],
    ["the rule gone from it, the holdings not valued", "1218_C7300 held", "1218_C7300 price", { ...PASSED, valuesFail: true }],
  ] as const) {
    for (const [way, dismiss] of [
      ["its button tapped", () => finger(closeButton())],
      ["it swiped down", () => finger(document.querySelector('[data-slot="toast"]')!, 80)],
      ["Escape pressed on it", async () => { closeButton().focus(); await userEvent.keyboard("{Escape}"); }],
    ] as const) {
      it(`is said in front of the open sheet, ${what}, and dismissed there with ${way}, the sheet left open`, async () => {
        const { sheet, said } = await refused(card, rule, then, B.name);
        expect(sheet.isConnected && !sheet.hasAttribute("data-closed")).toBe(true);
        expect(within(sheet).queryAllByRole("button", { name: `delete ${rule}` })).toHaveLength(rule === LEG_RULE ? 1 : 0);
        expect(within(sheet).queryByRole("button", { name: "keep it" })).toBeNull();
        expect(visible(said)).toBe(true);
        expect(said.scrollHeight).toBeLessThanOrEqual(said.closest<HTMLElement>('[data-slot="toast-content"]')!.clientHeight);
        // a reader is told: nothing it is in is hidden from one by the sheet
        expect(said.closest('[aria-hidden="true"], [inert]')).toBeNull();
        expect(overflowsSideways()).toBe(false);
        await dismiss();
        await waitFor(() => expect(said.isConnected).toBe(false));
        await animationsDone();
        expect(sheet.isConnected && !sheet.hasAttribute("data-closed")).toBe(true);
        // and the sheet is used as before
        await userEvent.click(within(sheet).getByRole("button", { name: "close sheet" }));
        await waitFor(() => expect(sheet.isConnected).toBe(false));
      });
    }
  }

  // a rule on a leg, a holding's own and a watched one: each sheet's last controls, wherever they stand
  for (const [width, height] of [[390, 664], [390, 844], [320, 568]] as const) {
    for (const [card, rule] of [
      ["20261218 C7300", LEG_RULE], ["1218_C7300 held", "1218_C7300 price"], ["1218_P7150", "1218_P7150 price"],
    ] as const) {
      it(`leaves every button of the sheet of ${card} in reach while it stays, and "delete…" pressed puts it away, at ${width}×${height}`, async () => {
        await page.viewport(width, height);
        const { sheet, said } = await refused(card, rule, {}, B.name);
        expect(parseFloat(getComputedStyle(said).fontSize)).toBe(13.5);
        const buttons = within(sheet).getAllByRole("button").filter((b) => b.getClientRects().length > 0);
        expect(buttons.filter((b) => !visible(b)).map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual([]);
        const ask = within(sheet).getByRole("button", { name: `delete ${rule}` });
        expect(visible(ask)).toBe(true);
        await userEvent.click(ask);
        await waitFor(() => expect(said.isConnected).toBe(false));
        expect(within(sheet).getByRole("button", { name: "keep it" })).toBeTruthy();
        // and the room goes with it
        await animationsDone();
        const body = sheet.querySelector<HTMLElement>(".nxp-sheet-body")!;
        expect(parseFloat(getComputedStyle(body).paddingBottom)).toBe(16);
        expect(overflowsSideways()).toBe(false);
      });
    }
  }

  it("leaves the add form's save in reach while it stays", async () => {
    const { sheet, said } = await refused("20261218 C7300", LEG_RULE, {}, B.name);
    await userEvent.click(within(sheet).getByRole("button", { name: "close sheet" }));
    await waitFor(() => expect(sheet.isConnected).toBe(false));
    await userEvent.click(screen.getAllByRole("button", { name: /^add/i })[0]!);
    const form = await waitFor(() => {
      const foot = document.querySelector<HTMLElement>(".nx-add-actions");
      expect(foot).toBeTruthy();
      return foot!;
    });
    await animationsDone();
    expect(said.isConnected).toBe(true);
    const save = form.querySelector<HTMLElement>('[type="submit"]')!;
    // where it stands, not brought there: the foot is in sight however far the form is scrolled
    const r = save.getBoundingClientRect();
    expect(save.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))).toBe(true);
  });

  for (const [what, card, rule, then, now] of [
    ["its holding closed elsewhere", "1218_C7300 held", "1218_C7300 price", PASSED, B.name],
    ["it was watched, and is held elsewhere since", "1218_P7150", "1218_P7150 price", TAKEN, TAKER.name],
  ] as const) {
    it(`stays, on screen and on top, its sheet gone, where ${what}`, async () => {
      const { sheet, said } = await refused(card, rule, then, now);
      await waitFor(() => expect(sheet.isConnected).toBe(false));
      await animationsDone();
      expect(visible(said)).toBe(true);
      // it stays until it is put away
      await userEvent.click(closeButton());
      await waitFor(() => expect(said.isConnected).toBe(false));
      expect(overflowsSideways()).toBe(false);
    });
  }
});

describe("a row's own bar, at every text size", () => {
  afterEach(() => { document.documentElement.style.fontSize = ""; });
  for (const [what, card, words] of [
    ["a watched row", "1218_P7150", ["record as held", "delete…"]],
    ["a holding", "1218_P6400 held", ["edit", "close…", "delete…"]],
  ] as const) {
    for (const [width, size] of [[390, ""], [320, ""], [390, "24px"], [320, "24px"]] as const) {
      it(`${what}: keeps each button's words inside it, side by side and as tall, at ${width}px${size ? ` and a ${size} text size` : ""}`, async () => {
        await page.viewport(width, 664);
        document.documentElement.style.fontSize = size;
        await show();
        const sheet = await openSheet(card);
        const buttons = [...sheet.querySelectorAll<HTMLElement>('[data-section="actions"] button')];
        expect(buttons.map((b) => b.textContent)).toEqual(words);
        for (const b of buttons) {
          const inside = document.createRange();
          inside.selectNodeContents(b);
          const [at, drawn] = [b.getBoundingClientRect(), inside.getBoundingClientRect()];
          // its border and the room at its sides, less the last fraction of a pixel
          expect(drawn.left - at.left, `${b.textContent}: left`).toBeGreaterThan(5);
          expect(at.right - drawn.right, `${b.textContent}: right`).toBeGreaterThan(5);
          expect(drawn.top, `${b.textContent}: top`).toBeGreaterThanOrEqual(at.top);
          expect(drawn.bottom, `${b.textContent}: bottom`).toBeLessThanOrEqual(at.bottom);
          // the icon whole, and beside the words but in a holding's three at the large size, over them there
          const icon = b.querySelector("svg")!.getBoundingClientRect();
          inside.selectNodeContents(b.lastChild!);
          const text = inside.getBoundingClientRect();
          expect(icon.width, `${b.textContent}: icon`).toBe(size === "" ? 16 : 24);
          if (what === "a holding" && size !== "") expect(icon.bottom, b.textContent!).toBeLessThanOrEqual(text.top + 0.5);
          else expect(icon.right, b.textContent!).toBeLessThan(text.left);
        }
        const [first, ...rest] = buttons.map((el) => el.getBoundingClientRect());
        for (const r of rest) expect([r.top, r.height]).toEqual([first!.top, first!.height]);
        // the usual text size leaves it on one line, as it was
        if (size === "") expect(first!.height).toBe(40);
        expect(overflowsSideways()).toBe(false);
      });
    }
  }
});

/** What is wrong with a rule's own line as it is drawn, in words: a button under 44pt, off its line,
 *  cut short, covered, or over another button or the rule's words. */
function lineFaults(line: HTMLElement): string[] {
  const out: string[] = [];
  const over = (a: Element, b: Element) => {
    const [r, s] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
    return r.left < s.right - 0.5 && s.left < r.right - 0.5 && r.top < s.bottom - 0.5 && s.top < r.bottom - 0.5;
  };
  const buttons = [...line.querySelectorAll<HTMLElement>(".nx-mon-actions button")];
  for (const [i, b] of buttons.entries()) {
    const name = b.getAttribute("aria-label")!, hit = hitBox(b);
    if (hit.width < 44 || hit.height < 44) out.push(`${name}: ${hit.width}×${hit.height}`);
    const at = b.getBoundingClientRect(), edge = line.getBoundingClientRect();
    if (at.left < edge.left - 0.5 || at.right > edge.right + 0.5) out.push(`${name}: off its line`);
    if (b.scrollWidth > b.clientWidth) out.push(`${name}: cut short`);
    if (!visible(b)) out.push(`${name}: covered`);
    for (const o of buttons.slice(i + 1)) if (over(b, o)) out.push(`${name}: over ${o.getAttribute("aria-label")}`);
    for (const words of line.querySelectorAll(".nxp-name, .nxp-rule-name, .nxp-sentence, .nxp-meta, .nx-chip, .nx-mon-note")) {
      if (over(words, b)) out.push(`${name}: over "${words.textContent}"`);
    }
  }
  if (line.getBoundingClientRect().right > document.documentElement.clientWidth + 0.5) out.push("past the screen");
  return out;
}

describe("a rule's own line, every button it can have (2026-12-23)", () => {
  for (const width of [390, 320]) {
    it(`over several holdings, "split entry" stands with its icons, at ${width}px`, async () => {
      await page.viewport(width, 664);
      await show();
      const sheet = await openSheet("1218_P6400 held");
      const split = within(sheet).getByRole("button", { name: "split a total entry across 1218_IC price" });
      const line = split.closest<HTMLElement>(".nxp-rule")!;
      expect([...line.querySelectorAll(".nx-mon-actions button")].map((b) => b.textContent || b.getAttribute("title")))
        .toEqual(["edit", "mute", "split entry", "delete…"]);
      expect(lineFaults(line)).toEqual([]);
      expect(overflowsSideways()).toBe(false);
    });

    it(`switched off by the service, and muted by hand: its icons and what puts it back, at ${width}px`, async () => {
      await page.viewport(width, 664);
      await show();
      const off = screen.getByRole("region", { name: "Switched off" });
      const drawn = new Map([...off.querySelectorAll<HTMLElement>("[data-monitor]")].map((line) =>
        [line.dataset.monitor!, [...line.querySelectorAll(".nx-mon-actions button")].map((b) => b.textContent || b.getAttribute("title"))]));
      expect(drawn.get("q-unknown")).toEqual(["edit", "switch back on", "delete…"]);
      expect(drawn.get("m-muted")).toEqual(["edit", "unmute", "delete…"]);
      for (const line of off.querySelectorAll<HTMLElement>("[data-monitor]")) expect(lineFaults(line), line.dataset.monitor).toEqual([]);
      expect(overflowsSideways()).toBe(false);
    });
  }
});

describe("splitting a total entry from a holding's sheet", () => {
  it("shows what each holding gets inside 390px, and the holding's Entry is the service's after", async () => {
    const writes = await show();
    const sheet = await openSheet("1218_P6400 held");
    await userEvent.click(within(sheet).getByRole("button", { name: "split a total entry across 1218_IC price" }));
    const form = within(sheet).getByRole("form", { name: "split a total entry across 1218_IC price" });
    await userEvent.fill(within(form).getByLabelText("total entry, per contract"), "6.4");
    const table = within(form).getByRole("table");
    expect(table.getBoundingClientRect().right).toBeLessThanOrEqual(form.getBoundingClientRect().right + 0.5);
    expect(visible(table)).toBe(true);
    measured(sheet, form);
    await userEvent.keyboard("{Escape}");
    await animationsDone();
    expect(screen.queryByRole("dialog")).not.toBeNull();
    await userEvent.click(within(sheet).getByRole("button", { name: "split a total entry across 1218_IC price" }));
    await userEvent.fill(within(sheet).getByLabelText("total entry, per contract"), "6.4");
    await userEvent.click(within(sheet).getByRole("button", { name: "save the split" }));
    await waitFor(() => expect(writes).toEqual([{ what: "POST /monitors/r-condor/total-entry", body: { entry: 6.4 } }]));
    await waitFor(() => expect(within(sheet).getByText("entry").nextSibling?.textContent).toBe("4.40"));
  });

  it("says the service's refusal in the sheet, on screen and on top", async () => {
    const refusal = "set the other wings' credits first";
    await show({ totalEntry: () => [422, refusal] });
    const sheet = await openSheet("1218_P6400 held");
    await userEvent.click(within(sheet).getByRole("button", { name: "split a total entry across 1218_IC price" }));
    const form = within(sheet).getByRole("form", { name: "split a total entry across 1218_IC price" });
    await userEvent.fill(within(form).getByLabelText("total entry, per contract"), "6.4");
    await userEvent.click(within(form).getByRole("button", { name: "save the split" }));
    const alert = await within(form).findByRole("alert");
    expect(alert.textContent).toBe(refusal);
    expect(visible(alert)).toBe(true);
  });
});

describe("Record as held from a watch rule's sheet (#408)", () => {
  /** Every control a finger has to hit inside `root`, under 44pt. */
  const tooSmall = (root: Element) => [...root.querySelectorAll<HTMLElement>("button, select, input, a")]
    .filter((el) => el.getClientRects().length > 0)
    .filter((el) => { const r = hitBox(el); return r.width < 44 || r.height < 44; })
    .map((el) => el.getAttribute("aria-label") ?? el.textContent);
  const pastTheEdge = (root: Element) => [...root.querySelectorAll<HTMLElement>("*")]
    .filter((el) => el.getBoundingClientRect().right > document.documentElement.clientWidth + 0.5)
    .map((el) => el.className || el.tagName);

  for (const [card, label, kind] of [
    ["1218_P7150", "1218_P7150 price", "add a spread"], ["20261231 C8000", "20261231 C8000 Δ", "add one contract"],
  ] as const) {
    it(`opens the add sheet over ${card}'s, prefilled, 44pt and inside the screen, and records it`, async () => {
      const writes = await show();
      const detail = await openSheet(card);
      const button = within(detail).getByRole("button", { name: `record ${label} as held` });
      expect(tooSmall(button.parentElement!)).toEqual([]);
      expect(visible(button)).toBe(true);
      await userEvent.click(button);
      const sheet = await screen.findByRole("dialog", { name: "Add a spread or contract" });
      await animationsDone();
      const form = within(sheet).getByRole("form", { name: kind });
      expect(within(form).getByRole("button", { name: "I hold it" }).getAttribute("aria-pressed")).toBe("true");
      // what the save does to the watch rule (#501): the spread's kept beside its own, the contract's,
      // carried as it is, attached
      const said = within(form).getByText(kind === "add a spread" ? /^Kept beside this holding's rules:/ : /^Also links to this holding:/);
      expect(visible(said)).toBe(true);
      expect(tooSmall(sheet)).toEqual([]);
      expect(pastTheEdge(sheet)).toEqual([]);
      expect([...form.querySelectorAll("input, select")].filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16))
        .toEqual([]);
      expect(overflowsSideways()).toBe(false);
      const entry = within(form).getByLabelText(kind === "add a spread" ? "spread 1 entry" : "entry");
      await userEvent.fill(entry, "0.8");
      await userEvent.click(within(form).getByRole("button", { name: /^Record holding/ }));
      await waitFor(() => expect(writes.map((w) => w.what)).toEqual(["POST /spreads"]));
      // the add sheet gone, and the holding in the book; the watch rule's sheet still beneath it, the
      // rule being kept (#501)
      await waitFor(() => expect(sheet.isConnected).toBe(false));
      // a spread's watch rule is kept, its sheet still open beneath; a contract's, carried as it is, is
      // attached to the holding and drawn under it, its sheet gone with it
      if (kind === "add a spread") expect(detail.isConnected).toBe(true);
      else await waitFor(() => expect(detail.isConnected).toBe(false));
      await screen.findByText(/^added 1 holding/);
    });
  }

  // the phone's sheet hands it back as Base UI does by itself, so there is no line of the page to break:
  // `finalFocus={false}` on `PhoneSheet`'s content is what turns these three red
  for (const way of ["Cancel", "close sheet", "Back"]) {
    it(`gives the focus back to its button in the sheet beneath, the add sheet left by ${way}`, async () => {
      await show();
      const detail = await openSheet("1218_P7150");
      const button = within(detail).getByRole("button", { name: "record 1218_P7150 price as held" });
      await userEvent.click(button);
      const sheet = await screen.findByRole("dialog", { name: "Add a spread or contract" });
      await animationsDone();
      if (way === "Back") window.history.back();
      else await userEvent.click(within(sheet).getByRole("button", { name: way }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a spread or contract" })).toBeNull());
      await animationsDone();
      expect(screen.getByRole("dialog")).toBe(detail);
      expect(document.activeElement).toBe(button);
    });
  }

  it("says what it keeps, what it takes over and a name already on record, all inside the screen", async () => {
    const THETA = { ...QUOTES.find((q) => q.id === "w-dec18")!, id: "w-theta", field: "option_theta", threshold: 0.5 } as Entry;
    serveRuleEdits({}, [THETA], { names: ["1218_P7150"] });
    render(<Next />);
    await settle();
    await userEvent.click((await screen.findAllByRole("button", { name: "details of 1218_P7150" }))[0]!);
    const detail = await screen.findByRole("dialog");
    await animationsDone();
    await userEvent.click(within(detail).getByRole("button", { name: "record 1218_P7150 price as held" }));
    const sheet = await screen.findByRole("dialog", { name: "Add a spread or contract" });
    await animationsDone();
    const form = within(sheet).getByRole("form", { name: "add a spread" });
    for (const said of [
      within(form).getByText(/^Kept beside this holding's rules:/), within(form).getByText(/^Also links to this holding:/),
      within(form).getByRole("status", { name: "spread 1's name" }),
    ]) expect(visible(said)).toBe(true);
    expect(tooSmall(sheet)).toEqual([]);
    expect(pastTheEdge(sheet)).toEqual([]);
    expect(overflowsSideways()).toBe(false);
  });
});
