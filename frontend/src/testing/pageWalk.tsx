/** The whole page, walked (review of #418; the owner's standard of 2026-11-16): every place it
 *  draws words or a figure, opened and read from the page itself (`<Next />`) behind a service —
 *  the table or the cards, every inspector and sheet with its payoff's crosshair moved along, the
 *  References' pills, the price map, the closed trades each opened, a holding's edit form (its
 *  quantity changed, so its payoff comparison draws) and its close form, each note behind an icon there,
 *  a rule's total Entry split, a rule's and a watched spread's delete questions,
 *  and Settings. Each place is handed to `read` with where it is, and `PageWalk.test.tsx` applies
 *  every guard there, in one walk per state: the sign of every figure (`hyphens.ts`), the page's
 *  words — "rule", never "Monitor"; a zone on every clock; no ISO date; no raw error (`words.ts`) —
 *  and each thing said once (`saidOnce.ts`).
 *
 *  Copy as text is NOT walked: it writes a figure's minus as the hyphen on purpose (the owner,
 *  2026-11-16, `MARKDOWN_FIGURE_MINUS`), and `NextPlainView.test.tsx` holds it to that.
 */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, vi } from "vitest";

import type { Entry, Holding, WatchSamples } from "../shared/api";
import { Next } from "../Next";
import { closedBookService } from "./closedBook";
import { watchSamplesAnswer } from "./ownerBook";
import { CONDOR } from "./ruleEdits";
import { bareName } from "../testing/held";
import { openPayoffCharts } from "./payoffChart";

export type Read = (where: string, root: Element) => void;

/** Monday 16 November, 10:00 New York: in session, so every payoff and figure is live. */
export const MONDAY = new Date("2026-11-16T15:00:00Z");
/** Sunday 15 November, 10:00 in Singapore: outside every session, so the page says when each thing
 *  was valued and read. */
export const SUNDAY = new Date("2026-11-15T02:00:00Z");

/** SPX's price, not current, with the reason the service gives (#416): every holding and row. */
export const STALE_SPX_REASON = "index not computed overnight — the last close's level";
/** A world for `openPage`'s `shape`: SPX the last close's level, on every holding and row. */
export const stale = (path: string, body: unknown): unknown => {
  if (path === "/positions/values") return (body as Holding[]).map((h) => ({ ...h, spx_reason: STALE_SPX_REASON }));
  if (path === "/quotes") return (body as Entry[]).map((e) => ({ ...e, spx_reason: STALE_SPX_REASON }));
  return body;
};

/** A Reference down on the day, and one its source could not price. */
const REFERENCES = [
  { id: "ref1", code: "US..SPX", label: "S&P 500", source: "moomoo", figure: 7561.67, change: -0.004, field: "mid_price",
    name: "S&P 500", error: null, last_known: false, delayed: null, delayed_by_minutes: null, fetched_at: "2026-11-16 23:00:05+08:00" },
];

/** The served book with a negative in every figure a holding has, and the split's condor added. A
 *  watched spread's days are drawn under a SIGNED price rule, so its history's figures and its value
 *  axis' ticks are negative too (#510: an axis tick written with a hyphen went unseen, because no
 *  chart in the walk had a tick below 0). */
function negative(path: string, body: unknown): unknown {
  if (path === "/references") return REFERENCES;
  if (/^\/monitors\/[^/]+\/samples$/.test(path)) {
    const served = body as WatchSamples;
    return served.price_rule === null ? served
      : { ...served, price_rule: { ...served.price_rule, compare: "signed", threshold: -6 } };
  }
  if (path === "/quotes") return [...(body as Entry[]), CONDOR];
  if (path === "/positions/values") {
    return (body as Holding[]).map((h) => ({
      ...h, captured: -0.12,
      greeks: { option_delta: -0.0204, option_gamma: -0.00004, option_theta: -0.11, option_vega: -0.79 },
      schedule: { dte_at_open: 45, on_pace: 4.48, pace_gap: -1.53, target: 2.36, stop: 9.44, target_dte: 11,
        manage_by_dte: 21, reached: null, manage_by_due: false },
    }));
  }
  return body;
}

/** @param shape changes what the service answers, after the walk's own negatives: a test's world */
export async function openPage(arrangement: "desk" | "phone", now: Date = MONDAY,
  shape: (path: string, body: unknown) => unknown = (_, body) => body) {
  const s = closedBookService();
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now });
  document.cookie = `ui_arrangement=${arrangement};path=/`;
  vi.stubGlobal("fetch", (async (url: string, init?: RequestInit) => {
    const path = String(url).replace(/^.*\/api/, "").replace(/\?.*$/, "");
    // a watched rule's days, which the book's service does not keep (#402)
    const watched = (init?.method ?? "GET") === "GET" ? watchSamplesAnswer(path) : null;
    if (watched) return { ok: true, status: 200, json: () => Promise.resolve(shape(path, negative(path, watched))) } as Response;
    const answer = await s.fetch(url, init);
    if ((init?.method ?? "GET") !== "GET" || !answer.ok) return answer;
    const body: unknown = await answer.json().catch(() => null);
    return { ok: true, status: 200, json: () => Promise.resolve(shape(path, negative(path, body))) } as Response;
  }) as typeof fetch);
  render(<Next />);
  await waitFor(() => expect(document.querySelectorAll("[data-ref]").length).toBeGreaterThan(5));
  await settle();
}

/** Turns the event loop until what was asked has answered and drawn (setTimeout is real here). */
export const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 20)); });

/** Every payoff chart in `root` moved along with the keys: the readout and its tooltip, read. */
async function moveCrosshairs(root: Element, read: Read): Promise<number> {
  const charts = [...root.querySelectorAll<HTMLElement>("[role=group][aria-label^='payoff at expiry by SPX price']")];
  for (const chart of charts) {
    for (const key of ["Home", "ArrowRight", "ArrowRight", "End"]) {
      fireEvent.keyDown(chart, { key });
      read(`crosshair ${key}`, chart.closest("[aria-label='payoff at expiry']") ?? chart);
    }
  }
  return charts.length;
}

/** Settings, opened from the header: its notes, its References and the service's line. */
async function readSettings(read: Read): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: "settings" }));
  await settle();
  const panel = screen.getAllByRole("dialog").at(-1)!;
  read("settings", panel);
  act(() => { window.history.back(); });
  await settle();
}

/** The Add sheet, opened from the header: its spread form and its contract form, each read. */
async function readAdd(read: Read): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: "add" }));
  await settle();
  const sheet = screen.getAllByRole("dialog").at(-1)!;
  read("add: a spread", sheet);
  const contract = within(sheet).queryByRole("button", { name: "contract" });
  if (contract) {
    fireEvent.click(contract);
    await settle();
    read("add: one contract", sheet);
  }
  act(() => { window.history.back(); });
  await settle();
}

/** A holding's bar in `root`: edit, close and delete. A watched spread or contract has a bar of its own
 *  (2026-12-24), in the same place, which holds none of the three. */
const holdingBar = (root: Element) => [...root.querySelectorAll<HTMLElement>(".nx-hold-actions")]
  .find((bar) => within(bar).queryByRole("button", { name: "edit" })) ?? null;

/** What was in sight until 2026-12-23 and is behind an icon now: each note in `root` opened, read and
 *  shut again, each kind once in a walk. `seen` keeps the kinds. */
async function readNotes(where: string, root: Element, read: Read, seen: Set<string>): Promise<void> {
  const icons = [...root.querySelectorAll<HTMLButtonElement>("button[aria-label^='about ']")];
  for (const icon of icons) {
    const about = icon.getAttribute("aria-label")!;
    if (seen.has(about)) continue;
    fireEvent.click(icon);
    await settle();
    read(`${where}, ${about}`, screen.getByRole("dialog", { name: about }));
    seen.add(about);
    fireEvent.click(icon);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: about })).toBeNull());
  }
}
/** The kinds a holding's detail and its forms put behind one. */
const DETAIL_NOTES = ["about on pace", "about what vol did"];

/** A watched row's own bar: the question its "delete…" asks, read, and answered with "keep it".
 *  Returns whether there was one. */
async function readWatchedDelete(where: string, root: Element, read: Read): Promise<boolean> {
  const bar = root.querySelector<HTMLElement>(".nx-hold-actions");
  const del = bar === null || holdingBar(root) ? null : within(bar).queryByRole("button", { name: "delete…" });
  if (!del) return false;
  fireEvent.click(del);
  await settle();
  const ask = root.querySelector<HTMLElement>(".nx-hold-ask")!;
  expect(within(ask).getByRole("button", { name: "delete it" })).toBeTruthy();
  read(`${where} delete, watched`, root);
  fireEvent.click(within(ask).getByRole("button", { name: "keep it" }));
  await settle();
  return true;
}

/** A rule's editor and its delete question, opened in `root` (an inspector or a sheet) and read,
 *  then left as they were: the editor cancelled, the question kept. Returns whether there was one. */
async function readRuleForms(where: string, root: Element, read: Read): Promise<boolean> {
  const edit = root.querySelector<HTMLButtonElement>(".nx-mon-actions button[aria-label^='edit ']");
  if (!edit) return false;
  fireEvent.click(edit);
  await settle();
  read(`${where} rule edit`, root);
  fireEvent.click(within(root.querySelector<HTMLElement>(".nx-mon")!).getByRole("button", { name: "cancel" }));
  await settle();
  const del = root.querySelector<HTMLButtonElement>(".nx-mon-actions button[aria-label^='delete ']")!;
  fireEvent.click(del);
  await settle();
  read(`${where} rule delete`, root);
  fireEvent.click(within(root.querySelector<HTMLElement>(".nx-mon-ask")!).getByRole("button", { name: "keep it" }));
  await settle();
  return true;
}

/** The desk's palette, opened, its finds and its actions read, and shut. */
async function readPalette(read: Read): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: /^find and act/ }));
  await settle();
  const palette = screen.getAllByRole("dialog").at(-1)!;
  read("palette", palette);
  fireEvent.keyDown(palette, { key: "Escape" });
  await settle();
}

/** The desk, walked: what it read, and how much of it was drawn to be read. */
/** @param now the page's clock: Monday 10:00 New York, in session, unless given */
/** @param shape the world the service answers, as `openPage`'s */
export async function walkDesk(read: Read, now: Date = MONDAY, shape?: (path: string, body: unknown) => unknown): Promise<{ names: number; charts: number; compared: number; split: number }> {
  await openPage("desk", now, shape);
  read("page", document.body);
  // the References' pills, down on the day
  expect(document.body.textContent).toContain("−0.40%");

  // the price map, opened
  fireEvent.click(screen.getByRole("button", { name: "price map" }));
  await settle();
  const map = document.querySelector(".nxm")!;
  expect(map, "the price map drew nothing").toBeTruthy();
  expect(map.textContent).toMatch(/Δ/);
  read("price map", map);

  // the closed trades, each opened
  fireEvent.click(screen.getByRole("button", { name: "Closed trades" }));
  const journal = await screen.findByRole("region", { name: "closed trades" });
  await waitFor(() => expect(journal.querySelectorAll("[data-closed]").length).toBeGreaterThan(2));
  for (const row of [...journal.querySelectorAll<HTMLElement>("[data-closed] button[aria-expanded]")]) {
    fireEvent.click(row);
    await settle();
    read("journal", journal);
  }
  expect(journal.textContent).toContain("−");

  // each holding's forms, and each payoff's crosshair
  let charts = 0, compared = 0, split = 0;
  const notes = new Set<string>();
  const names = [...document.querySelectorAll<HTMLButtonElement>(".nxd-row .nxd-name")].map(bareName);
  for (const name of names) {
    fireEvent.click([...document.querySelectorAll<HTMLButtonElement>(".nxd-row .nxd-name")].find((b) => bareName(b) === name)!);
    await settle();
    const insp = screen.getByRole("complementary", { name: `inspector: ${name}` });
    read(name, insp);
    charts += await moveCrosshairs(insp, read);
    await readNotes(name, insp, read, notes);
    const actions = holdingBar(insp);
    if (actions) {
      // the edit form, a leg's quantity changed: the payoff as recorded and as corrected
      fireEvent.click(within(actions).getByRole("button", { name: "edit" }));
      const qty = insp.querySelector<HTMLInputElement>("input[aria-label^='quantity, ']");
      if (qty) {
        fireEvent.change(qty, { target: { value: "3" } });
        // asked a moment after the typing stops (HoldingActions' QuantityChange)
        for (let i = 0; i < 4; i++) await settle();
        const change = insp.querySelector("[aria-label='what the correction changes']");
        if (change?.querySelector(".nx-payoff-kv")) compared++;
      }
      read(`${name} edit`, insp);
      await readNotes(`${name} edit`, insp, read, notes);
      fireEvent.click(within(insp.querySelector<HTMLElement>(".nx-hold")!).getByRole("button", { name: "cancel" }));
      // the close form
      fireEvent.click(within(actions).getByRole("button", { name: "close…" }));
      await settle();
      read(`${name} close`, insp);
      await readNotes(`${name} close`, insp, read, notes);
      charts += await moveCrosshairs(insp, read);
      fireEvent.click(within(insp).getByRole("button", { name: "keep it" }));
    }
    // a rule's total Entry split, where it is offered: a total paid, so every share is negative
    const splitButton = insp.querySelector<HTMLButtonElement>("button[aria-label^='split a total entry across']");
    if (splitButton) {
      if (splitButton.getAttribute("aria-expanded") !== "true") fireEvent.click(splitButton);
      await settle();
      const total = within(insp).getByLabelText("total entry, per contract");
      fireEvent.change(total, { target: { value: "-9" } });
      await settle();
      if (insp.querySelector("table")) split++;
      read(`${name} split`, insp);
      await readNotes(`${name} split`, insp, read, notes);
    }
  }
  expect(names.length).toBeGreaterThan(8);
  // worth nothing unless each was drawn and read
  expect(charts, "crosshairs moved").toBeGreaterThan(3);
  expect(compared, "quantity comparisons drawn").toBeGreaterThan(1);
  expect(split, "split tables drawn").toBeGreaterThan(0);
  expect([...notes], "notes read").toEqual(expect.arrayContaining(DETAIL_NOTES));
  // a rule's editor and its delete question, from the first rule row's inspector
  let ruleForms = 0, watchedDeletes = 0;
  for (const name of names) {
    fireEvent.click([...document.querySelectorAll<HTMLButtonElement>(".nxd-row .nxd-name")].find((b) => bareName(b) === name)!);
    await settle();
    const insp = screen.getByRole("complementary", { name: `inspector: ${name}` });
    if (holdingBar(insp)) continue;
    if (watchedDeletes === 0 && await readWatchedDelete(name, insp, read)) watchedDeletes++;
    if (ruleForms === 0 && await readRuleForms(name, insp, read)) ruleForms++;
    if (ruleForms > 0 && watchedDeletes > 0) break;
  }
  expect(ruleForms, "a rule's forms read").toBe(1);
  expect(watchedDeletes, "a watched row's delete read").toBe(1);
  await readSettings(read);
  await readAdd(read);
  await readPalette(read);
  return { names: names.length, charts, compared, split };
}

/** The phone, walked. */
export async function walkPhone(read: Read, now: Date = MONDAY, shape?: (path: string, body: unknown) => unknown): Promise<{ opens: number; charts: number; closes: number }> {
  await openPage("phone", now, shape);
  read("page", document.body);
  expect(document.body.textContent).toContain("−0.40%");
  fireEvent.click(screen.getByRole("button", { name: "Closed trades" }));
  const journal = await screen.findByRole("region", { name: "closed trades" });
  await waitFor(() => expect(journal.querySelectorAll("[data-closed]").length).toBeGreaterThan(2));
  for (const row of [...journal.querySelectorAll<HTMLElement>("[data-closed] button[aria-expanded]")]) {
    fireEvent.click(row);
    await settle();
    read("journal", journal);
  }
  let charts = 0, closes = 0;
  const notes = new Set<string>();
  const opens = [...document.querySelectorAll<HTMLButtonElement>(".nxp-open")].map((b) => b.getAttribute("aria-label")!);
  for (const label of opens) {
    fireEvent.click(screen.getByRole("button", { name: label }));
    await settle();
    const sheet = screen.getByRole("dialog");
    read(label, sheet);
    // its payoff's chart is folded away until asked for
    openPayoffCharts(sheet);
    charts += await moveCrosshairs(sheet, read);
    await readNotes(label, sheet, read, notes);
    const actions = holdingBar(sheet);
    // a closed trade's sheet offers no close
    if (actions && within(actions).queryByRole("button", { name: "close…" })) {
      closes++;
      fireEvent.click(within(actions).getByRole("button", { name: "close…" }));
      await settle();
      read(`${label} close`, sheet);
      await readNotes(`${label} close`, sheet, read, notes);
      fireEvent.click(within(sheet).getByRole("button", { name: "keep it" }));
    }
    act(() => { window.history.back(); });
    await settle();
  }
  expect(opens.length).toBeGreaterThan(5);
  // out of the session a watched spread with no close recorded has no payoff to draw
  expect(charts).toBeGreaterThan(now === MONDAY ? 3 : 2);
  expect(closes, "close forms read").toBeGreaterThan(1);
  expect([...notes], "notes read").toEqual(expect.arrayContaining(DETAIL_NOTES));
  // a rule's editor and its delete question, in a watched row's sheet
  let ruleForms = 0, watchedDeletes = 0;
  for (const label of opens) {
    fireEvent.click(screen.getByRole("button", { name: label }));
    await settle();
    const sheet = screen.getByRole("dialog");
    if (!holdingBar(sheet)) {
      if (watchedDeletes === 0 && await readWatchedDelete(label, sheet, read)) watchedDeletes++;
      if (ruleForms === 0 && await readRuleForms(label, sheet, read)) ruleForms++;
    }
    act(() => { window.history.back(); });
    await settle();
    if (ruleForms > 0 && watchedDeletes > 0) break;
  }
  expect(ruleForms, "a rule's forms read").toBe(1);
  expect(watchedDeletes, "a watched row's delete read").toBe(1);
  await readSettings(read);
  await readAdd(read);
  return { opens: opens.length, charts, closes };
}
