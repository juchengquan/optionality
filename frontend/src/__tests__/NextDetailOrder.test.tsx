/** The desk's inspector and the phone's sheet draw a holding, and a rule, in ONE order (the owner's
 *  standard of 2026-11-16, part J; ADR 0023): both from `sections.ts`' lists, through
 *  `DetailSections.tsx`. Each section is marked `data-section`; this reads the marks on both
 *  surfaces, for every holding and every watched row of the owner's book, and holds them to the list
 *  and to each other — so a section moved on one surface alone fails here.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { BookProps } from "../Book";
import { DeskBook } from "../desk/DeskBook";
import { MonitorActionsContext, type MonitorActions } from "../MonitorEdit";
import { PhoneBook } from "../phone/PhoneBook";
import { HOLDING_SECTIONS, RULE_SECTIONS, SECTION_HEADINGS } from "../sections";
import { HOLDINGS, MONITORS, QUOTES } from "../testing/ownerBook";
import { heldOrNot } from "../testing/held";

afterEach(cleanup);

const writes = { edited: () => {}, closed: () => {}, deleted: () => {} };
const props = (): BookProps => ({
  quotes: QUOTES, monitors: MONITORS, holdings: HOLDINGS, holdingsError: null, holdingsAt: null,
  session: true, privacy: false, entryStyle: "opportunity", writes,
});

/** What the page lets be done to a rule, which is what draws a watched row's bar (2026-12-24). */
const actions: MonitorActions = {
  patch: async () => {}, remove: async () => {}, retentionDays: 7, recordAsHeld: () => {},
};
const acting = (book: React.ReactNode) => <MonitorActionsContext.Provider value={actions}>{book}</MonitorActionsContext.Provider>;

const sections = (root: Element) => [...root.querySelectorAll<HTMLElement>("[data-section]")].map((s) => s.dataset.section!);

function onDesk(ref: string, name: string): string[] {
  render(acting(<DeskBook {...props()} />));
  const row = [...document.querySelectorAll<HTMLElement>(".nxd-row[data-ref]")].find((r) => r.dataset.ref === ref)!;
  fireEvent.click(within(row).getByRole("button", { name: heldOrNot(name) }));
  const drawn = sections(screen.getByRole("complementary", { name: `inspector: ${name}` }));
  cleanup();
  return drawn;
}

async function onPhone(ref: string, name: string): Promise<string[]> {
  render(acting(<div className="nx"><PhoneBook {...props()} /></div>));
  const card = [...document.querySelectorAll<HTMLElement>("article[data-ref]")].find((c) => c.dataset.ref === ref)!;
  fireEvent.click(within(card).getByRole("button", { name: heldOrNot(`details of ${name}`) }));
  const drawn = sections(await screen.findByRole("dialog"));
  act(() => { window.history.back(); });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  cleanup();
  return drawn;
}

/** Whether `drawn` keeps the list's order, leaving out only what had nothing to draw. */
const inListOrder = (drawn: string[], list: readonly string[]) =>
  drawn.every((s, i) => list.includes(s) && (i === 0 || list.indexOf(s) > list.indexOf(drawn[i - 1]!)));

describe("one section order, on the desk and the phone (part J)", () => {
  it("is the list the owner chose, for a holding and for a rule", () => {
    expect(HOLDING_SECTIONS).toEqual(["level", "strip", "payoff", "figures", "schedule", "pace", "rules", "actions", "history"]);
    expect(RULE_SECTIONS).toEqual(["level", "strip", "payoff", "figures", "rules", "actions", "history"]);
    expect(SECTION_HEADINGS).toEqual({ schedule: "Exit schedule", rules: "Rules" });
  });

  for (const h of HOLDINGS) {
    it(`draws the holding ${h.name} in the same order on both, every section of it`, async () => {
      const desk = onDesk(h.id, h.name);
      const phone = await onPhone(h.id, h.name);
      expect(desk).toEqual(phone);
      expect(inListOrder(desk, HOLDING_SECTIONS), desk.join(" ")).toBe(true);
      // a holding with a schedule and a short leg draws every one of them
      if (h.schedule && h.legs.some((l) => l.side === "short")) expect(desk).toEqual([...HOLDING_SECTIONS]);
    });
  }

  for (const [ref, name] of [["w-dec04", "1204_P6900"], ["w-dec18", "1218_P7150"], ["w-dec31", "1231_C7600"]] as const) {
    it(`draws the watched spread ${name} in the same order on both`, async () => {
      const desk = onDesk(ref, name);
      const phone = await onPhone(ref, name);
      expect(desk).toEqual(phone);
      expect(desk).toEqual([...RULE_SECTIONS]);
    });
  }

  it("draws a single contract's rule in the same order on both, leaving out what a contract has none of", async () => {
    const name = nameOf("w-lone");
    const desk = onDesk("w-lone", name);
    const phone = await onPhone("w-lone", name);
    expect(desk).toEqual(phone);
    expect(inListOrder(desk, RULE_SECTIONS)).toBe(true);
    // no strip and no payoff for one contract: its figures, its rules and its bar still
    expect(desk).toEqual(["level", "figures", "rules", "actions", "history"]);
  });

  it("leaves a rule's value to its main line, and says what it watches in its rule alone, on both (2026-12-24)", async () => {
    render(<DeskBook {...props()} />);
    const row = [...document.querySelectorAll<HTMLElement>(".nxd-row[data-ref]")].find((r) => r.dataset.ref === "w-dec18")!;
    fireEvent.click(within(row).getByRole("button", { name: "1218_P7150" }));
    const said = (root: Element) => [root.querySelector("[data-section='figures'] dt")!.textContent,
      [...root.querySelectorAll("dt")].filter((d) => /^(watches|compare)$/.test(d.textContent!)).length,
      root.querySelector("[data-section='rules'] .nx-rule-short")!.textContent!.startsWith("price ≥ ")];
    expect(said(screen.getByRole("complementary", { name: "inspector: 1218_P7150" }))).toEqual(["Γ", 0, true]);
    cleanup();
    render(<div className="nx"><PhoneBook {...props()} /></div>);
    fireEvent.click(screen.getByRole("button", { name: "details of 1218_P7150" }));
    expect(said(await screen.findByRole("dialog"))).toEqual(["Γ", 0, true]);
  });
});

describe("each thing said once in a detail (review of #420)", () => {
  const faulted = QUOTES.map((q) => q.id === "w-dec18" ? { ...q, error: "contract not found", triggered: true } : q);
  const drawn = (quotes = faulted): BookProps => ({ ...props(), quotes });

  it("draws a rule's chip once, in its head, and its fault once, in its level section, on the desk and the phone", async () => {
    render(<DeskBook {...drawn()} />);
    const row = [...document.querySelectorAll<HTMLElement>(".nxd-row[data-ref]")].find((r) => r.dataset.ref === "w-dec18")!;
    fireEvent.click(within(row).getByRole("button", { name: "1218_P7150" }));
    const insp = screen.getByRole("complementary", { name: "inspector: 1218_P7150" });
    const counts = (root: Element) => ({
      chips: root.querySelectorAll(".nx-chip").length,
      faults: [...root.querySelectorAll(".nx-why, .nxp-error")].filter((el) => el.textContent!.includes("contract not found")).length,
      chipInHead: root.querySelector(".nxp-head .nx-chip") !== null,
      faultInLevel: root.querySelector("[data-section='level'] .nx-why") !== null,
    });
    const desk = counts(insp);
    cleanup();
    render(<div className="nx"><PhoneBook {...drawn()} /></div>);
    fireEvent.click(screen.getByRole("button", { name: "details of 1218_P7150" }));
    const phone = counts(await screen.findByRole("dialog"));
    expect(desk).toEqual({ chips: 1, faults: 1, chipInHead: true, faultInLevel: true });
    expect(phone).toEqual(desk);
  });

  it("draws a holding's chip the same on both: its Level or its Manage-by, with its words", async () => {
    const due = HOLDINGS.map((h) => h.id === "h-puts"
      ? { ...h, schedule: { ...h.schedule!, reached: null, manage_by_due: true } } : h);
    const chipOf = (root: Element) => root.querySelector(".nxp-head .nx-chip")?.textContent ?? null;
    render(<DeskBook {...{ ...props(), holdings: due }} />);
    const row = [...document.querySelectorAll<HTMLElement>(".nxd-row[data-ref]")].find((r) => r.dataset.ref === "h-puts")!;
    fireEvent.click(within(row).getByRole("button", { name: "1218_P6400 held" }));
    const desk = chipOf(screen.getByRole("complementary", { name: "inspector: 1218_P6400" }));
    cleanup();
    render(<div className="nx"><PhoneBook {...{ ...props(), holdings: due }} /></div>);
    fireEvent.click(screen.getByRole("button", { name: "details of 1218_P6400 held" }));
    const phone = chipOf(await screen.findByRole("dialog"));
    expect(desk).toBe("manage-by");
    expect(phone).toBe(desk);
  });

  it("leads a holding's level section with its card's main line, its P&L, its captured share and its cost to close, on both", async () => {
    const h = HOLDINGS.find((x) => x.id === "h-calls")!;
    render(<DeskBook {...props()} />);
    const row = [...document.querySelectorAll<HTMLElement>(".nxd-row[data-ref]")].find((r) => r.dataset.ref === "h-calls")!;
    fireEvent.click(within(row).getByRole("button", { name: heldOrNot(h.name) }));
    const level = (root: Element) => root.querySelector("[data-section='level']")!.textContent;
    const desk = level(screen.getByRole("complementary", { name: `inspector: ${h.name}` }));
    cleanup();
    render(<div className="nx"><PhoneBook {...props()} /></div>);
    fireEvent.click(screen.getByRole("button", { name: heldOrNot(`details of ${h.name}`) }));
    const phone = level(await screen.findByRole("dialog"));
    expect(desk).toMatch(/^−\$240· 50%cost to close 4\.40, entry 2\.00/);
    // the desk's level section ends with its link to the condor's other spread, which was the legs'
    expect(desk).toBe(`${phone}condor with 1218_P6400 →`);
  });
});

/** The name a row is drawn under, read from the desk's own table. */
function nameOf(ref: string): string {
  render(<DeskBook {...props()} />);
  const row = [...document.querySelectorAll<HTMLElement>(".nxd-row[data-ref]")].find((r) => r.dataset.ref === ref)!;
  const name = row.querySelector<HTMLButtonElement>(".nxd-name")!.textContent!;
  cleanup();
  return name;
}
