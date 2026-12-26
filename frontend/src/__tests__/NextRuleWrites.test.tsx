/** Renaming a combo and splitting a total entry from a rule's controls (#336), and "record as held"
 *  from a watch rule's (#408) — in the desk's inspector and the phone's sheet alike. Behaviour: what is
 *  sent, what is said before and after, and where a refusal is said. That it is VISIBLE, 16px and
 *  44pt on a phone is the browser suites' (`__browser__/NextRuleWrites*.test.tsx`). */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import type { Entry, Monitor } from "../shared/api";
import { SpreadsIn } from "backend/schemas";
import type { BookProps } from "../Book";
import { DeskBook } from "../desk/DeskBook";
import { ruleOfEntry, type Rule } from "../edit";
import { MonitorActionsContext, MonitorControls, type MonitorActions } from "../MonitorEdit";
import { Next } from "../Next";
import { PhoneBook } from "../phone/PhoneBook";
import { MONITORS, QUOTES } from "../testing/ownerBook";
import { READ_WAIT_MS } from "../shared/answered";
import { CONDOR, CS, serveRuleEdits, splitBook, type Reads } from "../testing/ruleEdits";
import { useWatchedActions } from "../WatchedActions";
import { directionOf } from "../testing/direction";

afterEach(cleanup);

const quote = (id: string) => QUOTES.find((q) => q.id === id)!;
const SPREAD = quote("w-dec18");
const LONE = quote("w-lone");
const DELTA = quote("w-dec18-delta");
const HELD = quote("r-calls");
const QUARANTINED = MONITORS.find((m) => m.disabled_reason === "unknown-contract")!;

function actions(over: Partial<MonitorActions> = {}) {
  const sent: { what: string; id?: string; body?: unknown }[] = [];
  const { monitors, holdings } = splitBook();
  const value: MonitorActions = {
    patch: vi.fn(async (id: string, body: unknown) => { sent.push({ what: "PATCH", id, body }); }),
    remove: vi.fn(async (id: string) => { sent.push({ what: "DELETE", id }); }),
    totalEntry: vi.fn(async (id: string, entry: number) => { sent.push({ what: "TOTAL", id, body: { entry } }); }),
    recordAsHeld: vi.fn((rule: Rule) => { sent.push({ what: "RECORD", id: rule.id }); }),
    book: { monitors, holdings, privacy: false },
    retentionDays: 7,
    // the evening of 10 November in New York: the 10th is its trading day
    now: () => new Date("2026-11-11T01:30:00Z"),
    ...over,
  };
  return { value, sent };
}

function controls(entry: Entry, over: Partial<MonitorActions> = {}) {
  const a = actions(over);
  render(
    <MonitorActionsContext.Provider value={a.value}>
      <MonitorControls rule={ruleOfEntry(entry)} />
    </MonitorActionsContext.Provider>,
  );
  return a;
}

/** A watched row's own bar, which has "record as held" since the owner's 2026-12-24. */
function bar(entry: Entry) {
  const a = actions();
  const Bar = () => <>{useWatchedActions(entry)}</>;
  render(<MonitorActionsContext.Provider value={a.value}><Bar /></MonitorActionsContext.Provider>);
  return a;
}

const type = (form: HTMLElement, label: string, value: string) =>
  fireEvent.change(within(form).getByLabelText(label), { target: { value } });

async function openEditor(label: string) {
  fireEvent.click(screen.getByRole("button", { name: `edit ${label}` }));
  return screen.findByRole("form", { name: `editing ${label}` });
}

describe("renaming a combo from its editor", () => {
  it("has a name box for a combo, which sends the new name through PATCH", async () => {
    const { sent } = controls(SPREAD);
    const form = await openEditor("1218_P7150 price");
    const box = within(form).getByLabelText("name") as HTMLInputElement;
    expect(box.value).toBe("1218_P7150");
    type(form, "name", "dec-put-spread");
    fireEvent.click(within(form).getByRole("button", { name: "save" }));
    await waitFor(() => expect(sent).toEqual([{ what: "PATCH", id: SPREAD.id, body: { name: "dec-put-spread" } }]));
  });

  it("has no name box for a single contract", async () => {
    controls(DELTA);
    const form = await openEditor("20261218 P7150 Δ");
    expect(within(form).queryByLabelText("name")).toBeNull();
  });

  it("says a name already taken beside the name, in the service's words", async () => {
    const refusal = "monitor for (1231_C7600, mid_price) already exists";
    controls(SPREAD, { patch: vi.fn(async () => { throw new Error(refusal); }) });
    const form = await openEditor("1218_P7150 price");
    type(form, "name", "1231_C7600");
    fireEvent.click(within(form).getByRole("button", { name: "save" }));
    const alert = await within(form).findByRole("alert");
    expect(alert.textContent).toBe(refusal);
    const box = within(form).getByLabelText("name");
    expect(box.closest(".nx-mon-field")!.contains(alert)).toBe(true);
    expect(box.getAttribute("aria-invalid")).toBe("true");
  });

  it("refuses a blank name beside the name, and sends nothing", async () => {
    const { sent } = controls(SPREAD);
    const form = await openEditor("1218_P7150 price");
    type(form, "name", " ");
    fireEvent.click(within(form).getByRole("button", { name: "save" }));
    const alert = within(form).getByRole("alert");
    expect(alert.textContent).toBe("type a name");
    expect(within(form).getByLabelText("name").closest(".nx-mon-field")!.contains(alert)).toBe(true);
    expect(sent).toEqual([]);
  });

  it("says, for a held spread, that its holding keeps the name it was recorded with", async () => {
    controls(HELD);
    const form = await openEditor("1218_C7300 price");
    expect(form.textContent).toContain("the holding 1218_C7300 keeps its name");
    // said once: "renames this rule only" and "never renames a holding" said it twice more (2026-11-17)
    expect(form.textContent).not.toMatch(/Renames this rule only|never renames/);
  });
});

describe("splitting a total entry", () => {
  const LABEL = "1218_IC price";

  it("is offered on a rule over two holdings, and not on a rule over one", () => {
    controls(CONDOR);
    expect(screen.getByRole("button", { name: `split a total entry across ${LABEL}` })).toBeTruthy();
    cleanup();
    controls(HELD);
    expect(screen.queryByRole("button", { name: /^split a total entry/ })).toBeNull();
  });

  it("shows what each holding gets before saving, and sends the total to the route", async () => {
    const { sent } = controls(CONDOR);
    fireEvent.click(screen.getByRole("button", { name: `split a total entry across ${LABEL}` }));
    const form = screen.getByRole("form", { name: `split a total entry across ${LABEL}` });
    // the focus is in the box, and nothing has been worked out from nothing
    expect(document.activeElement).toBe(within(form).getByLabelText("total entry, per contract"));
    // what the split writes, and how the total is signed, behind the icon beside its label
    expect(form.textContent).not.toMatch(/The service writes one holding/);
    const icon = within(form).getByRole("button", { name: "about total entry" });
    fireEvent.click(icon);
    const note = await screen.findByRole("dialog", { name: "about total entry" });
    expect(note.textContent).toMatch(/received positive, paid negative.*The service writes one holding/);
    // its Escape is the note's, not the form's
    fireEvent.keyDown(note, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "about total entry" })).toBeNull());
    expect(screen.getByRole("form", { name: `split a total entry across ${LABEL}` })).toBe(form);
    type(form, "total entry, per contract", "6.4");
    const rows = within(form).getAllByRole("row").slice(1).map((r) => r.textContent);
    expect(rows).toEqual([
      "1218_C7300" + "2.00" + "2.00 — kept: it has a rule of its own",
      "1218_P6400" + "2.00" + "4.40 — the rest",
    ]);
    fireEvent.click(within(form).getByRole("button", { name: "save the split" }));
    await waitFor(() => expect(sent).toEqual([{ what: "TOTAL", id: CONDOR.id, body: { entry: 6.4 } }]));
    await waitFor(() => expect(screen.queryByRole("form")).toBeNull());
    expect(screen.getByRole("status").textContent).toBe("total entry saved");
  });

  it("says before saving why the service would refuse, and says its refusal beside the box", async () => {
    const refusal = "set the other wings' credits first";
    const { monitors, holdings } = splitBook();
    controls(CONDOR, {
      book: { monitors, holdings: holdings.map((h) => h.id === "h-calls" ? { ...h, entry: null } : h), privacy: false },
      totalEntry: vi.fn(async () => { throw new Error(refusal); }),
    });
    fireEvent.click(screen.getByRole("button", { name: `split a total entry across ${LABEL}` }));
    const form = screen.getByRole("form", { name: `split a total entry across ${LABEL}` });
    type(form, "total entry, per contract", "6.4");
    expect(within(form).getByTestId("split-why").textContent).toBe(`The service will refuse this: ${refusal}.`);
    fireEvent.click(within(form).getByRole("button", { name: "save the split" }));
    const alert = await within(form).findByRole("alert");
    expect(alert.textContent).toBe(refusal);
    expect(within(form).getByLabelText("total entry, per contract").closest(".nx-mon-field")!.contains(alert)).toBe(true);
  });

  it("refuses a total that is not a number, and sends nothing", () => {
    const { sent } = controls(CONDOR);
    fireEvent.click(screen.getByRole("button", { name: `split a total entry across ${LABEL}` }));
    const form = screen.getByRole("form", { name: `split a total entry across ${LABEL}` });
    type(form, "total entry, per contract", "6.4x");
    fireEvent.click(within(form).getByRole("button", { name: "save the split" }));
    expect(within(form).getByRole("alert").textContent).toBe("the total entry is not a number");
    expect(sent).toEqual([]);
  });

  it("cancels on Escape, and the Escape goes no further", () => {
    controls(CONDOR);
    const open = screen.getByRole("button", { name: `split a total entry across ${LABEL}` });
    fireEvent.click(open);
    const outside = vi.fn((e: KeyboardEvent) => e.defaultPrevented);
    document.addEventListener("keydown", outside);
    fireEvent.keyDown(screen.getByLabelText("total entry, per contract"), { key: "Escape" });
    document.removeEventListener("keydown", outside);
    expect(screen.queryByRole("form")).toBeNull();
    expect(document.activeElement).toBe(open);
    expect(outside.mock.results.filter((r) => r.value !== true)).toEqual([]);
  });
});

describe("Record as held (#408)", () => {
  it("is offered on a watched spread and a watched contract, and not on a rule on something held", () => {
    bar(LONE);
    expect(screen.getByRole("button", { name: "record 20261231 C8000 Δ as held" }).textContent).toBe("record as held");
    cleanup();
    bar(SPREAD);
    expect(screen.getByRole("button", { name: "record 1218_P7150 price as held" })).toBeTruthy();
    cleanup();
    bar({ ...LONE, held: true });
    expect(screen.queryByRole("button", { name: /as held$/ })).toBeNull();
    cleanup();
    bar(HELD);
    expect(screen.queryByRole("button", { name: /as held$/ })).toBeNull();
  });

  it("retires #336's in-place form: the press hands the rule to the page, which opens the add form", () => {
    const { sent, value } = bar(SPREAD);
    expect(screen.queryByRole("button", { name: /^I hold/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "record 1218_P7150 price as held" }));
    expect(value.recordAsHeld).toHaveBeenCalledOnce();
    expect(sent).toEqual([{ what: "RECORD", id: SPREAD.id }]);
    expect(screen.queryByRole("form")).toBeNull();
  });
});

describe("deleting one rule", () => {
  it("asks about a signed stop as its own line draws it, the price it is bought back at", () => {
    controls({ ...SPREAD, compare: "signed", direction: "below", threshold: -4.05 });
    fireEvent.click(screen.getByRole("button", { name: "delete 1218_P7150 price" }));
    expect(screen.getByRole("group", { name: "delete 1218_P7150 price?" }).textContent)
      .toContain("Delete the rule price ≥ 4.05 for good?");
  });
});

describe("a draft against the rule as it was opened", () => {
  it("sends only what was changed, though a poll brought a new name in meanwhile", async () => {
    const a = actions();
    const ui = (e: Entry) => (
      <MonitorActionsContext.Provider value={a.value}>
        <MonitorControls rule={ruleOfEntry(e)} />
      </MonitorActionsContext.Provider>
    );
    const { rerender } = render(ui(SPREAD));
    const form = await openEditor("1218_P7150 price");
    // renamed elsewhere — another tab — and served by the next poll while this editor is open
    rerender(ui({ ...SPREAD, code: "dec-put" }));
    type(form, "threshold", "3");
    fireEvent.click(within(form).getByRole("button", { name: "save" }));
    await waitFor(() => expect(a.sent).toEqual([{ what: "PATCH", id: SPREAD.id, body: { threshold: 3 } }]));
  });
});

describe("the split, guarded", () => {
  const LABEL = "1218_IC price";

  it("sends once for two submits in one tick, and cannot be cancelled while it is on its way", () => {
    const totalEntry = vi.fn(() => new Promise<void>(() => undefined));
    controls(CONDOR, { totalEntry });
    fireEvent.click(screen.getByRole("button", { name: `split a total entry across ${LABEL}` }));
    const form = screen.getByRole("form", { name: `split a total entry across ${LABEL}` });
    type(form, "total entry, per contract", "6.4");
    act(() => { fireEvent.submit(form); fireEvent.submit(form); });
    expect(totalEntry).toHaveBeenCalledOnce();
    expect(within(form).getByRole("button", { name: "cancel" }).hasAttribute("disabled")).toBe(true);
    fireEvent.keyDown(within(form).getByLabelText("total entry, per contract"), { key: "Escape" });
    expect(screen.queryByRole("form")).not.toBeNull();
  });

  it("says when the holdings are held in different numbers", () => {
    const { monitors, holdings } = splitBook();
    controls(CONDOR, { book: { monitors, holdings: holdings.map((h) => h.id === "h-puts" ? { ...h, contracts: 2 } : h),
      privacy: true } });
    fireEvent.click(screen.getByRole("button", { name: `split a total entry across ${LABEL}` }));
    expect(screen.getByTestId("split-counts").textContent).toBe("These holdings are held in different numbers: "
      + "the total is per contract, and the service adds their Entries as they are, whatever the count.");
  });
});

describe("from both arrangements", () => {
  function book(over: Partial<BookProps> = {}): BookProps {
    const { quotes, monitors, holdings } = splitBook();
    return {
      quotes, monitors, holdings, holdingsError: null, holdingsAt: null,
      session: true, privacy: false, entryStyle: "opportunity", ...over,
    };
  }
  const wrap = (a: MonitorActions, ui: React.ReactNode) =>
    render(<MonitorActionsContext.Provider value={a}>{ui}</MonitorActionsContext.Provider>);

  it("does all three from the desk's inspector", async () => {
    const { value, sent } = actions();
    wrap(value, <DeskBook {...book()} />);
    fireEvent.click(screen.getByRole("button", { name: "1218_P6400 held" }));
    let panel = screen.getByRole("complementary", { name: /^inspector/ });
    fireEvent.click(within(panel).getByRole("button", { name: "split a total entry across 1218_IC price" }));
    fireEvent.change(within(panel).getByLabelText("total entry, per contract"), { target: { value: "6.4" } });
    fireEvent.click(within(panel).getByRole("button", { name: "save the split" }));
    await waitFor(() => expect(sent).toHaveLength(1));

    fireEvent.click(screen.getByRole("button", { name: "1218_P7150" }));
    panel = screen.getByRole("complementary", { name: /^inspector/ });
    fireEvent.click(within(panel).getByRole("button", { name: "edit 1218_P7150 price" }));
    fireEvent.change(within(panel).getByLabelText("name"), { target: { value: "dec-put" } });
    fireEvent.click(within(panel).getByRole("button", { name: "save" }));
    await waitFor(() => expect(sent).toHaveLength(2));

    fireEvent.click(screen.getByRole("button", { name: "20261231 C8000" }));
    panel = screen.getByRole("complementary", { name: /^inspector/ });
    fireEvent.click(within(panel).getByRole("button", { name: "record 20261231 C8000 Δ as held" }));
    expect(sent.map((s) => s.what)).toEqual(["TOTAL", "PATCH", "RECORD"]);
  });

  it("does all three from the phone's sheet, whose Escape stays inside the form", async () => {
    const { value, sent } = actions();
    wrap(value, <div className="nx"><PhoneBook {...book()} /></div>);
    fireEvent.click(screen.getByRole("button", { name: "details of 1218_P6400 held" }));
    let sheet = await screen.findByRole("dialog");
    fireEvent.click(within(sheet).getByRole("button", { name: "split a total entry across 1218_IC price" }));
    // Escape cancels the form and leaves the sheet open: its dismissal does not ask if it was handled
    fireEvent.keyDown(within(sheet).getByLabelText("total entry, per contract"), { key: "Escape" });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("dialog")).not.toBeNull();
    fireEvent.click(within(sheet).getByRole("button", { name: "split a total entry across 1218_IC price" }));
    fireEvent.change(within(sheet).getByLabelText("total entry, per contract"), { target: { value: "6.4" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "save the split" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    fireEvent.keyDown(sheet, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "details of 1218_P7150" }));
    sheet = await screen.findByRole("dialog");
    fireEvent.click(within(sheet).getByRole("button", { name: "edit 1218_P7150 price" }));
    fireEvent.keyDown(within(sheet).getByLabelText("name"), { key: "Escape" });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("dialog")).not.toBeNull();
    fireEvent.click(within(sheet).getByRole("button", { name: "edit 1218_P7150 price" }));
    fireEvent.change(within(sheet).getByLabelText("name"), { target: { value: "dec-put" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "save" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    fireEvent.keyDown(sheet, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "details of 20261231 C8000" }));
    sheet = await screen.findByRole("dialog");
    fireEvent.click(within(sheet).getByRole("button", { name: "record 20261231 C8000 Δ as held" }));
    expect(sent.map((s) => s.what)).toEqual(["TOTAL", "PATCH", "RECORD"]);
  });
});

describe("through the page, against a service that writes", () => {
  const NOW = () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-10T15:00:00Z") });
    onTestFinished(() => { vi.useRealTimers(); });
  };
  const value = (root: HTMLElement, label: string) => (within(root).getByLabelText(label) as HTMLInputElement).value;
  const addSheet = () => screen.findByRole("dialog", { name: "Add a spread or contract" });

  it("records a watched spread from the phone's sheet: the add form over it, prefilled, its watch rules kept beside (#501)", async () => {
    NOW();
    const writes = serveRuleEdits();
    render(<Next />);
    fireEvent.click(await screen.findByRole("button", { name: "details of 1218_P7150" }));
    const detail = await screen.findByRole("dialog");
    fireEvent.click(within(detail).getByRole("button", { name: "record 1218_P7150 price as held" }));
    const sheet = await addSheet();
    // over the detail, which stays beneath it
    expect(screen.getAllByRole("dialog", { hidden: true })).toHaveLength(2);
    const form = within(sheet).getByRole("form", { name: "add a spread" });
    expect(within(form).getByRole("button", { name: "I hold it" }).getAttribute("aria-pressed")).toBe("true");
    expect([value(form, "expiry"), value(form, "opened"), value(form, "spread 1 name")])
      .toEqual(["2026-12-18", "2026-11-10", "1218_P7150"]);
    expect([value(form, "spread 1, leg 1 strike"), value(form, "spread 1, leg 2 strike")]).toEqual(["7150", "7100"]);
    expect(within(form).getByRole("button", { name: "spread 1, leg 1 side: short — flip" })).toBeTruthy();
    expect(within(form).getByRole("button", { name: "spread 1, leg 2 side: long — flip" })).toBeTruthy();
    expect([value(form, "spread 1, leg 1 quantity"), value(form, "spread 1, leg 2 quantity")]).toEqual(["1", "1"]);
    // the watch rules it keeps beside its own, named before the save
    expect(within(form).getByText("Kept beside this holding's rules: 1218_P7150 price ≥ 6.00, 7150 put |Δ| ≥ 0.20 — still watch rules.")).toBeTruthy();
    fireEvent.change(within(form).getByLabelText("spread 1 entry"), { target: { value: "2.40" } });
    fireEvent.change(within(form).getByLabelText("spread 1 contracts"), { target: { value: "3" } });
    fireEvent.click(within(form).getByRole("button", { name: "Record holding + 2 rules" }));
    await waitFor(() => expect(writes.map((w) => w.what)).toEqual(["POST /spreads"]));
    expect(SpreadsIn.safeParse(writes[0]!.body).success).toBe(true);
    expect(writes[0]!.body).toEqual({
      strike_date: "2026-12-18",
      spreads: [{
        name: "1218_P7150", held: true, entry: 2.4, contracts: 3, opened_at: "2026-11-10",
        legs: [{ side: "short", option_type: "PUT", strike: 7150 }, { side: "long", option_type: "PUT", strike: 7100 }],
        monitors: [{ threshold: -4.8, direction: "below", compare: "signed" }, { option_type: "PUT", strike: 7150, threshold: 0.3 }],
      }],
    });
    expect(await screen.findByText(
      "added 1 holding and 2 rules; kept beside it: 1218_P7150 price ≥ 6.00, 7150 put |Δ| ≥ 0.20 — still watch rules")).toBeTruthy();
    // the add form gone, the holding in the book — and the watch rule's detail still open beneath it,
    // the rule being kept (#501), but no longer offering itself as one to record: its contracts are held
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a spread or contract" })).toBeNull());
    expect(detail.isConnected).toBe(true);
    await waitFor(() => expect(screen.queryByRole("button", { name: /record 1218_P7150 price as held/ })).toBeNull());
    fireEvent.keyDown(detail, { key: "Escape" });
    await screen.findByRole("button", { name: "details of 1218_P7150 held" });
  });

  it("closes only the add form on Back or Cancel, the detail it was opened from still there", async () => {
    NOW();
    serveRuleEdits();
    render(<Next />);
    fireEvent.click(await screen.findByRole("button", { name: "details of 1218_P7150" }));
    const detail = await screen.findByRole("dialog");
    fireEvent.click(within(detail).getByRole("button", { name: "record 1218_P7150 price as held" }));
    await addSheet();
    act(() => { window.history.back(); });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a spread or contract" })).toBeNull());
    expect(screen.getByRole("dialog")).toBe(detail);
    fireEvent.click(within(detail).getByRole("button", { name: "record 1218_P7150 price as held" }));
    fireEvent.click(within(await addSheet()).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a spread or contract" })).toBeNull());
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByRole("dialog")).toBe(detail);
    // and the next Back closes the detail, as it did before
    act(() => { window.history.back(); });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("records a watched contract from the phone's sheet, carrying its rule, named apart from the holdings on record", async () => {
    NOW();
    const writes = serveRuleEdits();
    render(<Next />);
    fireEvent.click(await screen.findByRole("button", { name: "details of 20261231 C8000" }));
    const detail = await screen.findByRole("dialog");
    fireEvent.click(within(detail).getByRole("button", { name: "record 20261231 C8000 Δ as held" }));
    const form = within(await addSheet()).getByRole("form", { name: "add one contract" });
    expect(within(form).getByRole("button", { name: "I hold it" }).getAttribute("aria-pressed")).toBe("true");
    expect([value(form, "expiry"), value(form, "strike"), value(form, "delta threshold"), value(form, "name"), value(form, "opened")])
      .toEqual(["2026-12-31", "8000", "0.1", "20261231_C8000", "2026-11-10"]);
    // its delta by size is the |Δ| line's; the price line is off, so no rule is made that was not asked for
    const on = (name: string) => within(form).getByRole("switch", { name }).getAttribute("aria-checked");
    expect([on("price rule"), on("delta rule"), within(form).queryByLabelText(/^added rule/)]).toEqual(["false", "true", null]);
    expect(within(form).getByRole("button", { name: "type: CALL — change" })).toBeTruthy();
    expect(within(form).getByRole("button", { name: "side: short — flip" })).toBeTruthy();
    // the rule carried over is the watch rule exactly: attached, not copied (#501)
    expect(within(form).getByText(
      "Also links to this holding: 8000 call |Δ| ≥ 0.10 is already set: attached to this holding.")).toBeTruthy();
    fireEvent.change(within(form).getByLabelText("entry"), { target: { value: "0.8" } });
    fireEvent.click(within(form).getByRole("button", { name: "Record holding + 1 rule" }));
    await waitFor(() => expect(writes.map((w) => w.what)).toEqual(["POST /spreads"]));
    expect(writes[0]!.body).toEqual({
      strike_date: "2026-12-31",
      spreads: [{
        name: "20261231_C8000", held: true, legs: [{ side: "short", option_type: "CALL", strike: 8000 }],
        entry: 0.8, contracts: 1, opened_at: "2026-11-10",
        monitors: [{ option_type: "CALL", strike: 8000, field: "option_delta", threshold: 0.1, direction: "above", compare: "abs" }],
      }],
    });
    expect(await screen.findByText("added 1 holding; also linked to it: 8000 call |Δ| ≥ 0.10")).toBeTruthy();
    await screen.findByRole("button", { name: "details of 20261231_C8000 held" });
  });

  it("records a watched ratio from the desk's inspector: its signs and quantities kept, the Entry focused", async () => {
    NOW();
    document.cookie = "ui_arrangement=desk;path=/";
    onTestFinished(() => { document.cookie = "ui_arrangement=;path=/;max-age=0"; });
    const RATIO = {
      ...CS, id: "m-ratio", code: "1231_+C7700_-2C7750",
      legs: [{ sign: 1, option_type: "CALL", strike: 7700 }, { sign: -1, option_type: "CALL", strike: 7750, qty: 2 }],
    } as Entry;
    const writes = serveRuleEdits({}, [RATIO]);
    render(<Next />);
    fireEvent.click(await screen.findByRole("button", { name: "1231_+C7700_-2C7750" }));
    const panel = screen.getByRole("complementary", { name: /^inspector/ });
    fireEvent.click(within(panel).getByRole("button", { name: "record 1231_+C7700_-2C7750 price as held" }));
    const add = await screen.findByRole("dialog", { name: "Add a spread or contract" });
    const form = within(add).getByRole("form", { name: "add a spread" });
    await waitFor(() => expect(document.activeElement).toBe(within(form).getByLabelText("spread 1 entry")));
    expect(within(form).getByRole("button", { name: "spread 1, leg 1 side: long — flip" })).toBeTruthy();
    expect(within(form).getByRole("button", { name: "spread 1, leg 2 side: short — flip" })).toBeTruthy();
    expect([value(form, "spread 1, leg 1 quantity"), value(form, "spread 1, leg 2 quantity")]).toEqual(["1", "2"]);
    expect(value(form, "spread 1 name")).toBe("1231_+C7700_-2C7750");
    fireEvent.change(within(form).getByLabelText("spread 1 entry"), { target: { value: "0.50" } });
    fireEvent.click(within(form).getByRole("button", { name: "Record holding + 2 rules" }));
    await waitFor(() => expect(writes.map((w) => w.what)).toEqual(["POST /spreads"]));
    expect(writes[0]!.body).toEqual({
      strike_date: "2026-12-31",
      spreads: [{
        name: "1231_+C7700_-2C7750", held: true, entry: 0.5, contracts: 1, opened_at: "2026-11-10",
        legs: [{ side: "long", option_type: "CALL", strike: 7700 }, { side: "short", option_type: "CALL", strike: 7750, qty: 2 }],
        monitors: [{ threshold: -1, direction: "below", compare: "signed" }, { option_type: "CALL", strike: 7750, threshold: 0.3 }],
      }],
    });
    expect(await screen.findByText(/^added 1 holding and 2 rules; kept beside it: 1231_\+C7700_-2C7750 price ≥ /)).toBeTruthy();
  });

  it("starts a watched debit's stop on at ≤ and empty, and says so in words before sending anything (owner, #408)", async () => {
    NOW();
    document.cookie = "ui_arrangement=desk;path=/";
    onTestFinished(() => { document.cookie = "ui_arrangement=;path=/;max-age=0"; });
    const writes = serveRuleEdits();
    render(<Next />);
    fireEvent.click(await screen.findByRole("button", { name: "1218_P7150" }));
    const panel = screen.getByRole("complementary", { name: /^inspector/ });
    fireEvent.click(within(panel).getByRole("button", { name: "record 1218_P7150 price as held" }));
    const form = within(await screen.findByRole("dialog", { name: "Add a spread or contract" }))
      .getByRole("form", { name: "add a spread" });
    // bought, as the owner says by typing a debit: the stop is a fall in its value
    fireEvent.change(within(form).getByLabelText("spread 1 entry"), { target: { value: "-2.40" } });
    expect(within(form).getByRole("switch", { name: "spread 1 value rule" }).getAttribute("aria-checked")).toBe("true");
    expect(directionOf(form, "spread 1 value direction")).toBe("below");
    expect(value(form, "spread 1 value threshold")).toBe("");
    expect(within(form).getByText(/^Kept beside this holding's rules: 1218_P7150 price ≥ 6\.00/)).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: /^Record holding/ }));
    expect(within(form).getByRole("alert").textContent).toBe("spread 1: type the value its rule watches for");
    expect(writes).toEqual([]);
  });

  it("names the rules a held spread takes over besides, before the save, and reads them back after (#408)", async () => {
    NOW();
    // a Θ rule on the watched spread: on nothing the save makes, so the new holding takes it over
    const THETA = { ...SPREAD, id: "w-theta", field: "option_theta", threshold: 0.5 } as Entry;
    const writes = serveRuleEdits({}, [THETA]);
    render(<Next />);
    // two cards share the name: the value rule's is the one before the Θ's
    fireEvent.click((await screen.findAllByRole("button", { name: "details of 1218_P7150" }))[0]!);
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "record 1218_P7150 price as held" }));
    const form = within(await addSheet()).getByRole("form", { name: "add a spread" });
    expect(within(form).getByText("Kept beside this holding's rules: 1218_P7150 price ≥ 6.00, 7150 put |Δ| ≥ 0.20 — still watch rules.")).toBeTruthy();
    expect(within(form).getByText(
      "Also links to this holding: 1218_P7150 |Θ| ≥ 0.50 — kept as they are; edit or delete them after.")).toBeTruthy();
    fireEvent.change(within(form).getByLabelText("spread 1 entry"), { target: { value: "2.40" } });
    fireEvent.click(within(form).getByRole("button", { name: "Record holding + 2 rules" }));
    await waitFor(() => expect(writes.map((w) => w.what)).toEqual(["POST /spreads"]));
    expect(await screen.findByText("added 1 holding and 2 rules; kept beside it: 1218_P7150 price ≥ 6.00, "
      + "7150 put |Δ| ≥ 0.20 — still watch rules; also linked to it: 1218_P7150 |Θ| ≥ 0.50")).toBeTruthy();
  });

  it("names a watched spread holding the contract as taken over by a held contract, and reads it back", async () => {
    NOW();
    serveRuleEdits({}, [CS]);
    render(<Next />);
    fireEvent.click(await screen.findByRole("button", { name: "details of 20261231 C8000" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "record 20261231 C8000 Δ as held" }));
    const form = within(await addSheet()).getByRole("form", { name: "add one contract" });
    // the contract's own watch rule, as carried, is attached; the spread holding it taken over (#501)
    expect(within(form).getByText(
      /^Also links to this holding: 8000 call \|Δ\| ≥ 0\.10 is already set: attached to this holding; cs price ≥ /)).toBeTruthy();
    fireEvent.change(within(form).getByLabelText("entry"), { target: { value: "0.8" } });
    fireEvent.click(within(form).getByRole("button", { name: "Record holding + 1 rule" }));
    expect(await screen.findByText(/^added 1 holding; also linked to it: .*cs price ≥ /)).toBeTruthy();
  });

  it("opens a watched spread from its row's own legs where /monitors has not been read", async () => {
    NOW();
    const writes = serveRuleEdits({}, [], { monitorsFail: true });
    render(<Next />);
    fireEvent.click(await screen.findByRole("button", { name: "details of 1218_P7150" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "record 1218_P7150 price as held" }));
    const form = within(await addSheet()).getByRole("form", { name: "add a spread" });
    expect([value(form, "spread 1, leg 1 strike"), value(form, "spread 1, leg 2 strike"), value(form, "spread 1 name")])
      .toEqual(["7150", "7100", "1218_P7150"]);
    expect(within(form).getByRole("button", { name: "spread 1, leg 1 side: short — flip" })).toBeTruthy();
    expect(writes).toEqual([]);
  });

  it("names a watched contract's holding apart from a closed one of the same name", async () => {
    NOW();
    const writes = serveRuleEdits({}, [], { names: ["20261231_C8000"] });
    render(<Next />);
    fireEvent.click(await screen.findByRole("button", { name: "details of 20261231 C8000" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "record 20261231 C8000 Δ as held" }));
    const form = within(await addSheet()).getByRole("form", { name: "add one contract" });
    expect(value(form, "name")).toBe("20261231_C8000-2");
    fireEvent.change(within(form).getByLabelText("entry"), { target: { value: "0.8" } });
    fireEvent.click(within(form).getByRole("button", { name: "Record holding + 1 rule" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect((writes[0]!.body as { spreads: { name: string }[] }).spreads[0]!.name).toBe("20261231_C8000-2");
  });

  it("says before saving that a watched spread's name is a holding's already, and what renaming does", async () => {
    NOW();
    serveRuleEdits({}, [], { names: ["1218_P7150"] });
    render(<Next />);
    fireEvent.click(await screen.findByRole("button", { name: "details of 1218_P7150" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "record 1218_P7150 price as held" }));
    const form = within(await addSheet()).getByRole("form", { name: "add a spread" });
    expect(within(form).getByRole("status", { name: "spread 1's name" }).textContent).toBe(
      "A holding named 1218_P7150 is already on record, closed ones included, so saving under this name is refused. "
      + "Rename it in the name box: the watch rule 1218_P7150 is then kept, linked to the new holding.");
    fireEvent.change(within(form).getByLabelText("spread 1 name"), { target: { value: "dec-put" } });
    expect(within(form).queryByRole("status", { name: "spread 1's name" })).toBeNull();
    // renamed, the value rule is on nothing the save makes: it is taken over, as it is
    expect(within(form).getByText("Kept beside this holding's rules: 7150 put |Δ| ≥ 0.20 — still watch rules.")).toBeTruthy();
    expect(within(form).getByText(
      "Also links to this holding: 1218_P7150 price ≥ 6.00 — kept as they are; edit or delete them after.")).toBeTruthy();
  });

  it("hands the focus back to the desk's Record as held when the panel it opened is cancelled", async () => {
    NOW();
    document.cookie = "ui_arrangement=desk;path=/";
    onTestFinished(() => { document.cookie = "ui_arrangement=;path=/;max-age=0"; });
    serveRuleEdits();
    render(<Next />);
    fireEvent.click(await screen.findByRole("button", { name: "1218_P7150" }));
    const record = within(screen.getByRole("complementary", { name: /^inspector/ }))
      .getByRole("button", { name: "record 1218_P7150 price as held" });
    fireEvent.click(record);
    const add = await screen.findByRole("dialog", { name: "Add a spread or contract" });
    fireEvent.click(within(add).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a spread or contract" })).toBeNull());
    expect(document.activeElement).toBe(record);
    // and by Escape
    fireEvent.click(record);
    const again = await screen.findByRole("dialog", { name: "Add a spread or contract" });
    fireEvent.keyDown(within(again).getByLabelText("spread 1 entry"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a spread or contract" })).toBeNull());
    expect(document.activeElement).toBe(record);
  });

  it("splits a total entry and the holding's Entry is the service's afterwards", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-10T15:00:00Z") });
    onTestFinished(() => { vi.useRealTimers(); });
    const writes = serveRuleEdits();
    render(<Next />);
    fireEvent.click(await screen.findByRole("button", { name: "details of 1218_P6400 held" }));
    const sheet = await screen.findByRole("dialog");
    fireEvent.click(within(sheet).getByRole("button", { name: "split a total entry across 1218_IC price" }));
    fireEvent.change(within(sheet).getByLabelText("total entry, per contract"), { target: { value: "6.4" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "save the split" }));
    await waitFor(() => expect(writes).toEqual([{ what: "POST /monitors/r-condor/total-entry", body: { entry: 6.4 } }]));
    // the sheet's facts are the service's own after the reload
    await waitFor(() => expect(within(sheet).getByText("entry").nextSibling?.textContent).toBe("4.40"));
  });

  it("renames a combo, and the service's new name is the one drawn", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-10T15:00:00Z") });
    onTestFinished(() => { vi.useRealTimers(); });
    const writes = serveRuleEdits();
    render(<Next />);
    fireEvent.click(await screen.findByRole("button", { name: "details of 1218_P7150" }));
    const sheet = await screen.findByRole("dialog");
    fireEvent.click(within(sheet).getByRole("button", { name: "edit 1218_P7150 price" }));
    fireEvent.change(within(sheet).getByLabelText("name"), { target: { value: "dec-put" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "save" }));
    await waitFor(() => expect(writes).toEqual([{ what: "PATCH /monitors/w-dec18", body: { name: "dec-put" } }]));
    await within(sheet).findByRole("button", { name: "edit dec-put price" });
  });

  /** each write of a rule's own controls, on the phone's sheet: `press` sends it, and `said` is what the
   *  sheet then says where the page is not read again after it */
  const WRITES = [
    { what: "edit", of: "1218_P7150", sent: "PATCH /monitors/w-dec18", said: "saved: the change is shown here once the page is read again",
      press: (sheet: HTMLElement) => {
        fireEvent.click(within(sheet).getByRole("button", { name: "edit 1218_P7150 price" }));
        fireEvent.change(within(sheet).getByLabelText("threshold"), { target: { value: "7" } });
        fireEvent.click(within(sheet).getByRole("button", { name: "save" }));
      } },
    { what: "mute", of: "1218_P7150", sent: "PATCH /monitors/w-dec18", said: "saved: the change is shown here once the page is read again",
      press: (sheet: HTMLElement) => { fireEvent.click(within(sheet).getByRole("button", { name: "mute 1218_P7150 price" })); } },
    { what: "delete", of: "1218_P7150", sent: "DELETE /monitors/w-dec18", said: "deleted: it goes from here once the page is read again",
      press: (sheet: HTMLElement) => {
        fireEvent.click(within(sheet).getByRole("button", { name: "delete 1218_P7150 price" }));
        fireEvent.click(within(sheet).getByRole("button", { name: "delete it" }));
      } },
    { what: "split entry", of: "1218_P6400 held", sent: "POST /monitors/r-condor/total-entry", said: "total entry saved",
      press: (sheet: HTMLElement) => {
        fireEvent.click(within(sheet).getByRole("button", { name: "split a total entry across 1218_IC price" }));
        fireEvent.change(within(sheet).getByLabelText("total entry, per contract"), { target: { value: "6.4" } });
        fireEvent.click(within(sheet).getByRole("button", { name: "save the split" }));
      } },
  ];
  /** the page with `of`'s detail open, on the phone's sheet or in the desk's inspector, whose rules are read
   *  as `then` says from the moment a write is taken; `of` null is the page itself, where the rules that are
   *  off are listed */
  async function stored(of: string | null, then: Reads, surface: "phone" | "desk" = "phone",
    refuse: (nth: number) => [number, string] | null = () => null) {
    NOW();
    if (surface === "desk") {
      document.cookie = "ui_arrangement=desk;path=/";
      onTestFinished(() => { document.cookie = "ui_arrangement=;path=/;max-age=0"; });
    }
    const reads: Reads = {};
    let sent = 0;
    const takes = () => { Object.assign(reads, then); return refuse(++sent); };
    const writes = serveRuleEdits({ patch: takes, remove: takes, totalEntry: takes }, [], reads);
    render(<Next />);
    if (of !== null) fireEvent.click(await screen.findByRole("button", { name: surface === "desk" ? of : `details of ${of}` }));
    else await screen.findByRole("button", { name: `switch ${OFF} back on` });
    const sheet = of === null ? document.body
      : surface === "desk" ? screen.getByRole("complementary", { name: /^inspector/ }) : await screen.findByRole("dialog");
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: new Date("2026-11-10T15:00:00Z") });
    const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    const refresh = async () => { fireEvent.click(screen.getByRole("button", { name: "refresh now", hidden: true })); await pass(0); };
    return { writes, sheet, reads, pass, refresh };
  }
  const OFF = "20261211 C8000 Δ";
  const switchOn = () => {
    fireEvent.click(screen.getByRole("button", { name: `switch ${OFF} back on` }));
    fireEvent.click(screen.getByRole("button", { name: "switch it on" }));
  };
  const busy = (sheet: HTMLElement) => within(sheet).getAllByRole<HTMLButtonElement>("button", { name: /^edit / }).some((b) => b.disabled);

  it.each([
    ...WRITES.map((w) => ({ ...w, surface: "phone" as const })), { ...WRITES[0]!, surface: "desk" as const },
  ])("ends a stored $what within 8 seconds, as saved, where the rules are not answered after it, on the $surface (#558)", async ({ of, sent, said, press, surface }) => {
    const { writes, sheet, pass } = await stored(of, { monitorsSilent: true }, surface);
    press(sheet);
    await pass(READ_WAIT_MS - 1);
    expect(writes.map((w) => w.what)).toEqual([sent]);
    expect(busy(sheet)).toBe(true);
    expect(within(sheet).queryByText(said)).toBeNull();
    // there and empty before it is filled, or a reader hears nothing
    const lines = [...sheet.querySelectorAll('.nx-mon > :is([aria-live="polite"], [role="status"])')];
    await pass(1);
    expect(busy(sheet)).toBe(false);
    expect(within(sheet).queryByRole("form")).toBeNull();
    expect(within(sheet).queryByRole("group", { name: /^delete .*\?$/ })).toBeNull();
    expect(within(sheet).queryByRole("alert")).toBeNull();
    // to the eye, and heard
    const line = within(sheet).getByText(said);
    expect(line.className).toBe("nx-meta");
    expect(lines).toContain(line);
    await pass(READ_WAIT_MS);
    expect(writes).toHaveLength(1);
  });

  it("says a stored edit is saved where the page could not be read after it, until it is (#558)", async () => {
    const { sheet, reads, refresh, pass } = await stored("1218_P7150", { quotesFail: true });
    WRITES[0]!.press(sheet);
    await pass(0);
    expect(within(sheet).getByText(WRITES[0]!.said)).toBeTruthy();
    // read again, but not the list this rule is drawn from: it is still drawn as it was
    await refresh();
    expect(within(sheet).queryAllByText(/price ≥ 7\.00/)).toEqual([]);
    expect(within(sheet).getByText(WRITES[0]!.said)).toBeTruthy();
    reads.quotesFail = false;
    await refresh();
    expect(within(sheet).queryByText(WRITES[0]!.said)).toBeNull();
    expect(within(sheet).getAllByText(/price ≥ 7\.00/).length).toBeGreaterThan(0);
    // and set back elsewhere later, or not read again, it is not said again
    reads.quotes = (served) => served.map((q) => (q.id === SPREAD.id ? SPREAD : q));
    await refresh();
    expect(within(sheet).queryAllByText(/price ≥ 7\.00/)).toEqual([]);
    reads.quotesFail = true;
    await refresh();
    expect(within(sheet).queryByText(WRITES[0]!.said)).toBeNull();
  });

  it("says a quarantined rule was switched on until the rules are read, though it is quarantined again by then (#558)", async () => {
    const { reads, refresh, pass } = await stored(null, { monitorsFail: true });
    const { said } = WRITES[0]!;
    switchOn();
    await pass(0);
    expect(screen.getByText(said)).toBeTruthy();
    // `/quotes` has been read since, and does not draw this rule
    await refresh();
    expect(screen.getByText(said)).toBeTruthy();
    // the next sweep switched it off again before the page could read it on
    Object.assign(reads, { monitorsFail: false, rules: (served: Monitor[]) => served.map((m) => (
      m.id === QUARANTINED.id ? QUARANTINED : m)) });
    await refresh();
    expect(screen.getByRole("button", { name: `switch ${OFF} back on` })).toBeTruthy();
    expect(screen.queryByText(said)).toBeNull();
  });

  it("says nothing of the page where a change saved is what it drew already, set elsewhere meanwhile (#558)", async () => {
    const { writes, sheet, reads, refresh, pass } = await stored("1218_P7150", {});
    fireEvent.click(within(sheet).getByRole("button", { name: "edit 1218_P7150 price" }));
    reads.quotes = (served) => served.map((q) => (q.id === SPREAD.id ? { ...q, threshold: 7 } : q));
    await refresh();
    expect(within(sheet).getAllByText(/price ≥ 7\.00/).length).toBeGreaterThan(0);
    fireEvent.change(within(sheet).getByLabelText("threshold"), { target: { value: "7" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "save" }));
    await pass(0);
    expect(writes).toEqual([{ what: "PATCH /monitors/w-dec18", body: { threshold: 7 } }]);
    expect(within(sheet).queryByRole("form")).toBeNull();
    expect(within(sheet).queryByText(WRITES[0]!.said)).toBeNull();
  });

  it("goes on saying it is saved where a read asked before the write was answered lands late (#558)", async () => {
    const { sheet, reads, refresh, pass } = await stored("1218_P7150", { monitorsSilent: true });
    const { press, said } = WRITES[0]!;
    // the service holds the write's answer back, and that of `/monitors` asked meanwhile
    const served = window.fetch;
    let answer = () => {};
    let late = () => {};
    window.fetch = ((url: string, init?: RequestInit) => {
      const got = served(url, init);
      return init?.method === "PATCH" ? new Promise((done) => { answer = () => done(got); }) : got;
    }) as typeof fetch;
    press(sheet);
    await pass(0);
    // the rule as it was set elsewhere before this write: 5
    Object.assign(reads, { monitorsSilent: false, quotes: (q: Entry[]) => q.map((r) => (r.id === SPREAD.id ? { ...r, threshold: 5 } : r)) });
    const holding = window.fetch;
    window.fetch = ((url: string, init?: RequestInit) => {
      const got = holding(url, init);
      return String(url).endsWith("/monitors") ? new Promise((done) => { late = () => done(got); }) : got;
    }) as typeof fetch;
    await refresh();
    window.fetch = holding;
    Object.assign(reads, { monitorsSilent: true, quotes: undefined });
    answer();
    await pass(READ_WAIT_MS);
    expect(within(sheet).getByText(said)).toBeTruthy();
    late();
    await pass(0);
    expect(within(sheet).getAllByText(/price ≥ 5\.00/).length).toBeGreaterThan(0);
    expect(within(sheet).getByText(said)).toBeTruthy();
  });

  it("says a refusal in place of \"saved\", which is back once the refusal goes (#558)", async () => {
    const { sheet, pass } = await stored("1218_P7150", { quotesFail: true }, "phone", (n) => (n === 1 ? null : [500, "the database is locked"]));
    const { press, said } = WRITES[1]!;
    press(sheet);
    await pass(0);
    expect(within(sheet).getByText(said)).toBeTruthy();
    press(sheet);
    await pass(0);
    expect(within(sheet).getByRole("alert").textContent).toContain("the database is locked");
    expect(within(sheet).queryByText(said)).toBeNull();
    fireEvent.click(within(sheet).getByRole("button", { name: "delete 1218_P7150 price" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "keep it" }));
    expect(within(sheet).queryByRole("alert")).toBeNull();
    expect(within(sheet).getByText(said)).toBeTruthy();
  });

  it.each(["phone", "desk"] as const)("goes on saying it is saved through a form cancelled and a question answered no, on the %s (#558)", async (surface) => {
    const { writes, sheet, pass } = await stored("1218_P7150", { quotesFail: true }, surface);
    const { press, said } = WRITES[0]!;
    press(sheet);
    await pass(0);
    fireEvent.click(within(sheet).getByRole("button", { name: "edit 1218_P7150 price" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "cancel" }));
    expect(within(sheet).getByText(said)).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "delete 1218_P7150 price" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "keep it" }));
    expect(within(sheet).getByText(said)).toBeTruthy();
    expect(writes).toHaveLength(1);
  });

  it.each(["phone", "desk"] as const)("goes on saying it is saved where the detail is closed and opened again, on the %s (#558)", async (surface) => {
    const { sheet, reads, pass } = await stored("1218_P7150", { quotesFail: true }, surface);
    const { press, said } = WRITES[0]!;
    press(sheet);
    await pass(0);
    const reopened = async () => {
      vi.useRealTimers();
      if (surface === "desk") {
        const row = screen.getByRole("button", { name: "1218_P7150" });
        fireEvent.click(within(screen.getByRole("complementary", { name: /^inspector/ })).getByRole("button", { name: /^close/ }));
        await waitFor(() => expect(screen.queryByRole("button", { name: "edit 1218_P7150 price" })).toBeNull());
        fireEvent.click(row);
        return screen.getByRole("complementary", { name: /^inspector/ });
      }
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      fireEvent.click(await screen.findByRole("button", { name: "details of 1218_P7150" }));
      return screen.findByRole("dialog");
    };
    const again = await reopened();
    expect(again.contains(within(again).getByRole("button", { name: "edit 1218_P7150 price" }))).toBe(true);
    expect(within(again).getByText(said)).toBeTruthy();
    reads.quotesFail = false;
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "refresh now", hidden: true })); });
    await waitFor(() => expect(within(again).queryByText(said)).toBeNull());
    expect(within(await reopened()).queryByText(said)).toBeNull();
  });

  it("says a change is saved where the sheet was closed before the page was read after it (#558)", async () => {
    const { sheet, pass } = await stored("1218_P7150", { monitorsSilent: true });
    const { press, said } = WRITES[0]!;
    press(sheet);
    await pass(0);
    vi.useRealTimers();
    fireEvent.keyDown(sheet, { key: "Escape" });
    // the form's own Escape first, then the sheet's
    if (screen.queryByRole("dialog")) fireEvent.keyDown(sheet, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(await screen.findByRole("button", { name: "details of 1218_P7150" }));
    expect(within(await screen.findByRole("dialog")).getByText(said)).toBeTruthy();
  });

  it("says it of the rule it was about, and of no other in the same detail (#558)", async () => {
    const { writes, sheet, refresh, pass, reads } = await stored("1218_C7300 held", { quotesFail: true });
    const of = (rule: string) => within(within(sheet).getByRole("button", { name: `edit ${rule}` }).closest<HTMLElement>(".nx-mon")!);
    const [first, second] = ["1218_C7300 price", "1218_IC price"];
    fireEvent.click(of(first).getByRole("button", { name: `mute ${first}` }));
    await pass(0);
    expect(of(first).getByText(WRITES[1]!.said)).toBeTruthy();
    expect(of(second).queryByText(/once the page is read again/)).toBeNull();
    // and a write to the other leaves the first's where it is
    fireEvent.click(of(second).getByRole("button", { name: `mute ${second}` }));
    await pass(0);
    expect(of(first).getByText(WRITES[1]!.said)).toBeTruthy();
    expect(of(second).getByText(WRITES[1]!.said)).toBeTruthy();
    expect(writes).toHaveLength(2);
    reads.quotesFail = false;
    await refresh();
    expect(within(sheet).queryAllByText(/once the page is read again/)).toEqual([]);
  });

  it("keeps \"saved\" through a split entry, which writes a holding and not the rule (#558)", async () => {
    const { sheet, pass } = await stored("1218_P6400 held", { quotesFail: true });
    fireEvent.click(within(sheet).getByRole("button", { name: "mute 1218_IC price" }));
    await pass(0);
    expect(within(sheet).getByText(WRITES[1]!.said)).toBeTruthy();
    WRITES[3]!.press(sheet);
    await pass(0);
    expect(within(sheet).getByText(WRITES[3]!.said)).toBeTruthy();
    expect(within(sheet).getByText(WRITES[1]!.said)).toBeTruthy();
  });

  describe("a save while a stored change is not drawn yet (#558)", () => {
    const edit = "edit 1218_P7150 price";
    const box = (sheet: HTMLElement, name = "threshold") => within(sheet).getByLabelText(name) as HTMLInputElement;
    const save = (sheet: HTMLElement) => { fireEvent.click(within(sheet).getByRole("button", { name: "save" })); };

    it("sends the value still drawn, typed to set the change back, and says that is saved", async () => {
      const { writes, sheet, reads, refresh, pass } = await stored("1218_P7150", { quotesFail: true });
      WRITES[0]!.press(sheet);
      await pass(0);
      expect(within(sheet).getAllByText(/price ≥ 6\.00/).length).toBeGreaterThan(0);
      fireEvent.click(within(sheet).getByRole("button", { name: edit }));
      fireEvent.change(box(sheet), { target: { value: "6" } });
      save(sheet);
      await pass(0);
      expect(writes.map((w) => w.body)).toEqual([{ threshold: 7 }, { threshold: 6 }]);
      expect(within(sheet).queryByRole("form")).toBeNull();
      expect(within(sheet).getByText(WRITES[0]!.said)).toBeTruthy();
      reads.quotesFail = false;
      await refresh();
      expect(within(sheet).getAllByText(/price ≥ 6\.00/).length).toBeGreaterThan(0);
      expect(within(sheet).queryByText(WRITES[0]!.said)).toBeNull();
      // read again: no change sends nothing, as ever
      fireEvent.click(within(sheet).getByRole("button", { name: edit }));
      save(sheet);
      await pass(0);
      expect(writes).toHaveLength(2);
      expect(within(sheet).queryByRole("form")).toBeNull();
    });

    it("opens on what is stored, so a change to something else does not undo it", async () => {
      const { writes, sheet, pass } = await stored("1218_P7150", { quotesFail: true });
      WRITES[0]!.press(sheet);
      await pass(0);
      fireEvent.click(within(sheet).getByRole("button", { name: edit }));
      expect(box(sheet).value).toBe("7");
      fireEvent.change(box(sheet, "name"), { target: { value: "dec-put" } });
      save(sheet);
      await pass(0);
      expect(writes[1]!.body).toEqual({ name: "dec-put" });
      // and both of them are still not drawn
      fireEvent.click(within(sheet).getByRole("button", { name: edit }));
      expect([box(sheet).value, box(sheet, "name").value]).toEqual(["7", "dec-put"]);
      fireEvent.change(box(sheet, "name"), { target: { value: "1218_P7150" } });
      save(sheet);
      await pass(0);
      expect(writes[2]!.body).toEqual({ name: "1218_P7150" });
    });

    it.each(["phone", "desk"] as const)("does not undo what was set elsewhere since, where only the rules were read, on the %s", async (surface) => {
      const { writes, sheet, reads, refresh, pass } = await stored("1218_P7150", { quotesFail: true }, surface);
      WRITES[0]!.press(sheet);
      await pass(0);
      reads.rules = (served) => served.map((m) => (m.id === SPREAD.id ? { ...m, threshold: 9 } : m));
      await refresh();
      expect(within(sheet).getByText(WRITES[0]!.said)).toBeTruthy();
      fireEvent.click(within(sheet).getByRole("button", { name: edit }));
      fireEvent.change(box(sheet, "compare"), { target: { value: "signed" } });
      save(sheet);
      await pass(0);
      expect(writes[1]!.body).toEqual({ compare: "signed" });
    });

    it("opens on what the rules say, where they were read after it was stored", async () => {
      const { sheet, reads, refresh, pass } = await stored("1218_P7150", { quotesFail: true });
      WRITES[0]!.press(sheet);
      await pass(0);
      reads.rules = (served) => served.map((m) => (m.id === SPREAD.id ? { ...m, threshold: 9 } : m));
      await refresh();
      fireEvent.click(within(sheet).getByRole("button", { name: edit }));
      expect(box(sheet).value).toBe("9");
    });

    it("sends nothing where nothing was typed", async () => {
      const { writes, sheet, pass } = await stored("1218_P7150", { quotesFail: true });
      WRITES[0]!.press(sheet);
      await pass(0);
      fireEvent.click(within(sheet).getByRole("button", { name: edit }));
      save(sheet);
      await pass(0);
      expect(writes).toHaveLength(1);
      expect(within(sheet).queryByRole("form")).toBeNull();
    });

    it("sends a value typed though the form opened on it, until the rule is read again; what a form cancelled had is forgotten", async () => {
      const { writes, sheet, reads, refresh, pass } = await stored("1218_P7150", { quotesFail: true });
      WRITES[0]!.press(sheet);
      await pass(0);
      const typed = () => {
        fireEvent.click(within(sheet).getByRole("button", { name: edit }));
        for (const value of ["6", "7"]) fireEvent.change(box(sheet), { target: { value } });
      };
      typed();
      fireEvent.click(within(sheet).getByRole("button", { name: "cancel" }));
      fireEvent.click(within(sheet).getByRole("button", { name: edit }));
      save(sheet);
      await pass(0);
      expect(writes).toHaveLength(1);
      typed();
      // and still, once another field is changed after it
      fireEvent.change(box(sheet, "compare"), { target: { value: "signed" } });
      save(sheet);
      await pass(0);
      expect(writes.map((w) => w.body)).toEqual([{ threshold: 7 }, { threshold: 7, compare: "signed" }]);
      reads.quotesFail = false;
      await refresh();
      typed();
      save(sheet);
      await pass(0);
      expect(writes).toHaveLength(2);
    });

    it("says a refused threshold beside it, though a rename is not read yet", async () => {
      const { sheet, pass } = await stored("1218_P7150", { quotesFail: true }, "phone",
        (n) => (n === 1 ? null : [409, "monitor for (dec-put, mid_price) already exists: value ≥ 8.00"]));
      fireEvent.click(within(sheet).getByRole("button", { name: edit }));
      fireEvent.change(box(sheet, "name"), { target: { value: "dec-put" } });
      save(sheet);
      await pass(0);
      fireEvent.click(within(sheet).getByRole("button", { name: edit }));
      fireEvent.change(box(sheet), { target: { value: "8" } });
      save(sheet);
      await pass(0);
      expect(within(sheet).getByRole("alert")).toBeTruthy();
      expect([box(sheet), box(sheet, "name")].map((b) => b.getAttribute("aria-invalid"))).toEqual(["true", null]);
    });

    it("forgets a change once it has been read, though a later one has not been", async () => {
      const { writes, sheet, reads, refresh, pass } = await stored("1218_P7150", { quotesFail: true });
      WRITES[0]!.press(sheet);
      await pass(0);
      // read, and set to 5 elsewhere since
      const five = <R extends { id: string; threshold: number | null }>(rows: R[]) => rows.map((r) => (r.id === SPREAD.id ? { ...r, threshold: 5 } : r));
      Object.assign(reads, { quotesFail: false, quotes: five<Entry>, rules: five<Monitor> });
      await refresh();
      // neither list read after the next one: what is drawn is the newest there is
      reads.monitorsFail = true;
      fireEvent.click(within(sheet).getByRole("button", { name: "mute 1218_P7150 price" }));
      await pass(0);
      expect(within(sheet).getByText(WRITES[1]!.said)).toBeTruthy();
      fireEvent.click(within(sheet).getByRole("button", { name: edit }));
      expect(box(sheet).value).toBe("5");
      save(sheet);
      await pass(0);
      expect(writes).toHaveLength(2);
    });
  });

  it("says nothing of the page where the change is drawn as it is saved", async () => {
    const { sheet, pass } = await stored("1218_P7150", {});
    WRITES[0]!.press(sheet);
    await pass(0);
    expect(within(sheet).getAllByText(/price ≥ 7\.00/).length).toBeGreaterThan(0);
    expect(within(sheet).queryByText(/once the page is read again/)).toBeNull();
  });
});
