/** A rule's delete the service refused (#565, the owner's decisions of 2026-12-25): the page is read again and
 *  the question closes, so "delete…" asks about the holding the rule watches now. The refusal is said in one
 *  place, a toast that names the rule and stays: until it is dismissed, "delete…" is pressed on that rule
 *  again wherever it is drawn by then, or the rule is deleted. A delete that failed any other way leaves the
 *  question as it was. On the phone's sheet and in the desk's inspector alike. */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { READ_WAIT_MS } from "../shared/answered";
import { Next } from "../Next";
import { B, LEG, LEG_RULE, PASSED, refusalOf, TAKEN, TAKER } from "../testing/passedOn";
import { serveRuleEdits, type Reads } from "../testing/ruleEdits";

afterEach(cleanup);

type Surface = "phone" | "desk";
const SURFACES = ["phone", "desk"] as const;

/** the service's own check: refused where the rule is B's and B was not named */
const ofB = (held: string[]): [number, string] | null => (held.includes(B.id) ? null : [409, refusalOf(B.name)]);

/** The page with `row`'s detail open. `reads` is how it is read, changed by a test as things change
 *  elsewhere; a delete is judged by `answer` of the holdings it named, or taken, and a mute by `mute`. */
async function open(surface: Surface, row: string, answer: (held: string[]) => [number, string] | null,
  mute?: () => [number, string] | null) {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-10T15:00:00Z") });
  onTestFinished(() => { vi.useRealTimers(); });
  if (surface === "desk") {
    document.cookie = "ui_arrangement=desk;path=/";
    onTestFinished(() => { document.cookie = "ui_arrangement=;path=/;max-age=0"; });
  }
  const reads: Reads = {};
  const sent = () => writes.map((w) => w.what);
  const writes = serveRuleEdits({
    patch: mute,
    remove: () => answer(new URL(sent().at(-1)!.slice("DELETE ".length), "http://service").searchParams.get("held")?.split(",") ?? []),
  }, [LEG], reads);
  const served = window.fetch;
  let asked = 0;
  const late = { ms: 0 };
  window.fetch = ((url: string, init?: RequestInit) => {
    if (String(url).endsWith("/monitors")) asked += 1;
    if (late.ms === 0 || init?.method === "DELETE") return served(url, init);
    return new Promise((done) => { setTimeout(() => { done(served(url, init)); }, late.ms); });
  }) as typeof fetch;
  render(<Next />);
  const rowOf = (name: string) => (surface === "desk" ? name : `details of ${name}`);
  const drawn = () => (surface === "desk" ? screen.getByRole("complementary", { name: /^inspector/ }) 
    // a toast is a dialog by its role too
    : document.querySelector<HTMLElement>("[data-slot=sheet-content]:not([data-closed])")!);
  fireEvent.click(await screen.findByRole("button", { name: rowOf(row) }));
  await screen.findByRole(surface === "desk" ? "complementary" : "dialog");
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: new Date("2026-11-10T15:00:00Z") });
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const press = (name: string) => { fireEvent.click(within(drawn()).getByRole("button", { name })); };
  /** another row's detail, once the page has it: the first one's own is shut where it is still open */
  const openRow = async (name: string) => {
    if (surface === "phone" && document.querySelector("[data-slot=sheet-content]")) { press("close sheet"); await pass(1_000); }
    fireEvent.click(screen.getByRole("button", { name: rowOf(name) }));
    await pass(0);
  };
  const refresh = async () => { fireEvent.click(screen.getByRole("button", { name: "refresh now", hidden: true })); await pass(0); };
  const question = () => within(drawn()).queryByRole("group", { name: /^delete .*\?$/ });
  return { reads, late, sent, detail: drawn, pass, press, openRow, refresh, question, asked: () => asked };
}

/** What the page's toasts say, but for one on its way out. */
const toasts = () => [...document.querySelectorAll('[data-slot="toast"]:not([data-ending-style])')]
  .map((t) => t.querySelector('[data-slot="toast-title"]')?.textContent);

const legRow = "20261218 C7300";
const SAID = `${LEG_RULE}: ${refusalOf(B.name)}`;
/** a rule on the whole spread, whose detail goes as another holding takes it */
const CALLS = "1218_C7300 price";
const CALLS_SAID = `${CALLS}: ${refusalOf(B.name)}`;

describe("a rule's delete the service refused (#565)", () => {
  it.each(SURFACES)("closes the question, says the refusal in a toast alone and asks afresh about the holding it watches now, on the %s", async (surface) => {
    const { reads, sent, detail, pass, press, question } = await open(surface, legRow, ofB);
    press(`delete ${LEG_RULE}`);
    expect(question()!.textContent).toContain("your holding 1218_C7300,");
    Object.assign(reads, PASSED);
    press("delete it");
    await pass(0);
    expect(question()).toBeNull();
    expect(toasts()).toEqual([SAID]);
    expect(within(detail()).queryByRole("alert")).toBeNull();

    // it goes as "delete…" is pressed, and the delete that then goes through leaves none
    press(`delete ${LEG_RULE}`);
    expect(toasts()).toEqual([]);
    expect(question()!.textContent).toContain("your holding dec-calls,");
    press("delete it");
    await pass(0);
    expect(sent()).toEqual(["DELETE /monitors/r-leg?held=h-calls", "DELETE /monitors/r-leg?held=h-b"]);
    expect(toasts()).toEqual([]);
  });

  it.each(SURFACES)("is gone once the rule is asked about from the holding that has it now, and deleted, on the %s", async (surface) => {
    const { reads, sent, pass, press, openRow, question } = await open(surface, "1218_C7300 held", ofB);
    press(`delete ${CALLS}`);
    Object.assign(reads, PASSED);
    press("delete it");
    await pass(0);
    expect(toasts()).toEqual([CALLS_SAID]);
    await openRow("dec-calls held");
    expect(toasts()).toEqual([CALLS_SAID]);
    press(`delete ${CALLS}`);
    expect(toasts()).toEqual([]);
    expect(question()!.textContent).toContain("your holding dec-calls,");
    press("delete it");
    await pass(0);
    expect(sent()).toEqual(["DELETE /monitors/r-calls?held=h-calls", "DELETE /monitors/r-calls?held=h-b"]);
    expect(toasts()).toEqual([]);
  });

  it.each(SURFACES)("refused twice, is said once, on the %s", async (surface) => {
    const { pass, press } = await open(surface, legRow, ofB);
    for (let i = 0; i < 2; i += 1) {
      press(`delete ${LEG_RULE}`);
      press("delete it");
      await pass(0);
      expect(toasts()).toEqual([SAID]);
    }
  });

  it("goes with the watched spread's own delete, where that takes the rule", async () => {
    const { reads, sent, detail, pass, press, refresh, openRow } = await open("desk", "1218_P7150",
      () => (sent().length === 1 ? [409, refusalOf(TAKER.name)] : null));
    press("delete 1218_P7150 price");
    Object.assign(reads, TAKEN);
    press("delete it");
    await pass(0);
    const said = `1218_P7150 price: ${refusalOf(TAKER.name)}`;
    expect(toasts()).toEqual([said]);
    // the holding deleted as recorded by mistake: the spread is only watched again
    for (const read of ["quotes", "rules", "holdings"] as const) delete reads[read];
    await refresh();
    await openRow("1218_P7150");
    fireEvent.click(within(detail()).getByRole("button", { name: "delete…" }));
    await pass(0);
    expect(toasts()).toEqual([said]);
    press("delete it");
    await pass(0);
    expect(sent()).toEqual(["DELETE /monitors/w-dec18", "DELETE /monitors/w-dec18"]);
    expect(toasts()).toEqual([]);
  });

  it("goes with the delete that goes through, where it was said over that one's question", async () => {
    const { reads, sent, pass, press, openRow, question } = await open("phone", legRow, () => (sent().length === 1 ? [409, refusalOf(B.name)] : null));
    press(`delete ${LEG_RULE}`);
    reads.monitorsSilent = true;
    press("delete it");
    await pass(0);
    await openRow(legRow);
    press(`delete ${LEG_RULE}`);
    await pass(READ_WAIT_MS);
    expect(toasts()).toEqual([SAID]);
    expect(question()).toBeTruthy();
    reads.monitorsSilent = false;
    press("delete it");
    await pass(0);
    expect(sent()).toHaveLength(2);
    expect(toasts()).toEqual([]);
  });

  it("is not said after all where the rule was deleted from here while the page was being read", async () => {
    const { reads, sent, pass, press, openRow } = await open("phone", legRow, () => (sent().length === 1 ? [409, refusalOf(B.name)] : null));
    press(`delete ${LEG_RULE}`);
    reads.monitorsSilent = true;
    press("delete it");
    await pass(0);
    await openRow(legRow);
    press(`delete ${LEG_RULE}`);
    press("delete it");
    await pass(2 * READ_WAIT_MS);
    expect(sent()).toHaveLength(2);
    expect(toasts()).toEqual([]);
  });

  it.each(SURFACES)("says the refusal within 8 seconds where the page cannot be read again after it, on the %s", async (surface) => {
    const { reads, detail, pass, press, question } = await open(surface, legRow, ofB);
    press(`delete ${LEG_RULE}`);
    reads.monitorsSilent = true;
    press("delete it");
    await pass(READ_WAIT_MS - 1);
    expect(within(detail()).getByRole<HTMLButtonElement>("button", { name: "keep it" }).disabled).toBe(true);
    expect(toasts()).toEqual([]);
    await pass(1);
    expect(question()).toBeNull();
    expect(toasts()).toEqual([SAID]);
    expect(within(detail()).getByRole<HTMLButtonElement>("button", { name: `delete ${LEG_RULE}` }).disabled).toBe(false);
  });

  it.each(SURFACES)("stays where the page is read only after those 8 seconds, and the detail goes then, on the %s", async (surface) => {
    const { reads, late, pass, press } = await open(surface, "1218_C7300 held", ofB);
    press(`delete ${CALLS}`);
    Object.assign(reads, PASSED);
    late.ms = READ_WAIT_MS + 200;
    press("delete it");
    await pass(READ_WAIT_MS);
    expect(toasts()).toEqual([CALLS_SAID]);
    expect(screen.queryAllByRole("button", { name: `delete ${CALLS}` })).toHaveLength(1);
    await pass(1_000);
    expect(screen.queryByRole("button", { name: `delete ${CALLS}` })).toBeNull();
    await pass(60_000);
    expect(toasts()).toEqual([CALLS_SAID]);
  });

  it.each(SURFACES)("stays where the page fails to be read and then is, and the detail goes then, on the %s", async (surface) => {
    const { reads, pass, press, refresh } = await open(surface, "1218_C7300 held", ofB);
    press(`delete ${CALLS}`);
    Object.assign(reads, PASSED, { quotesFail: true, monitorsFail: true, valuesFail: true });
    press("delete it");
    await pass(0);
    expect(toasts()).toEqual([CALLS_SAID]);
    expect(screen.queryAllByRole("button", { name: `delete ${CALLS}` })).toHaveLength(1);
    Object.assign(reads, { quotesFail: false, monitorsFail: false, valuesFail: false });
    await refresh();
    await pass(60_000);
    expect(screen.queryByRole("button", { name: `delete ${CALLS}` })).toBeNull();
    expect(toasts()).toEqual([CALLS_SAID]);
  });

  it.each(SURFACES)("asks about the holding `/monitors` gives it while `/quotes` fails, on the %s", async (surface) => {
    const { reads, sent, pass, press, question } = await open(surface, legRow, ofB);
    press(`delete ${LEG_RULE}`);
    Object.assign(reads, PASSED, { quotesFail: true });
    press("delete it");
    await pass(0);
    press(`delete ${LEG_RULE}`);
    expect(question()!.textContent).toContain("your holding dec-calls,");
    press("delete it");
    await pass(0);
    expect(sent()).toEqual(["DELETE /monitors/r-leg?held=h-calls", "DELETE /monitors/r-leg?held=h-b"]);
  });

  it.each(SURFACES)("puts the focus where \"keep it\" does, on the %s", async (surface) => {
    const { reads, detail, pass, press } = await open(surface, legRow, ofB);
    press(`delete ${LEG_RULE}`);
    press("keep it");
    const kept = document.activeElement;
    expect(kept).toBe(within(detail()).getByRole("button", { name: `edit ${LEG_RULE}` }));
    press(`delete ${LEG_RULE}`);
    Object.assign(reads, PASSED);
    within(detail()).getByRole("button", { name: "delete it" }).focus();
    press("delete it");
    await pass(0);
    expect(toasts()).toEqual([SAID]);
    expect(document.activeElement).toBe(kept);
  });

  it.each(["a button elsewhere on the page", "a box in the same detail"])("leaves the focus on %s, where it was moved during the wait", async (where) => {
    const { reads, detail, pass, press } = await open("desk", legRow, ofB);
    press(`add rule to ${legRow}`);
    press(`delete ${LEG_RULE}`);
    reads.monitorsSilent = true;
    press("delete it");
    await pass(0);
    const to = where.startsWith("a box") ? within(detail()).getByLabelText("threshold") : screen.getByRole("button", { name: "refresh now" });
    to.focus();
    await pass(READ_WAIT_MS);
    // the focus is settled a timer later
    await pass(100);
    expect(toasts()).toEqual([SAID]);
    expect(document.activeElement).toBe(to);
  });

  it.each([
    ...SURFACES.map((surface) => ({ surface, what: "its holding closed elsewhere", row: "1218_C7300 held", rule: CALLS, then: PASSED, now: B.name })),
    ...SURFACES.map((surface) => ({ surface, what: "watched, and held elsewhere since", row: "1218_P7150", rule: "1218_P7150 price", then: TAKEN, now: TAKER.name })),
  ])("stays where the detail goes as the page is read: $what, on the $surface", async ({ surface, row, rule, then, now }) => {
    const { reads, pass, press } = await open(surface, row, () => [409, refusalOf(now)]);
    press(`delete ${rule}`);
    Object.assign(reads, then);
    press("delete it");
    await pass(0);
    expect(toasts()).toEqual([`${rule}: ${refusalOf(now)}`]);
    await pass(60_000);
    expect(toasts()).toEqual([`${rule}: ${refusalOf(now)}`]);
    expect(document.activeElement).not.toBe(document.body);
  });

  it.each(SURFACES)("is said where the detail was closed while the page was being read, on the %s", async (surface) => {
    const { reads, pass, press } = await open(surface, legRow, ofB);
    press(`delete ${LEG_RULE}`);
    reads.monitorsSilent = true;
    press("delete it");
    await pass(0);
    press(surface === "phone" ? "close sheet" : "close the inspector");
    await pass(READ_WAIT_MS);
    expect(toasts()).toEqual([SAID]);
  });

  it("keeps the raw text beside its words where the service gave none", async () => {
    const { pass, press } = await open("desk", legRow, ofB);
    const served = window.fetch;
    window.fetch = ((url: string, init?: RequestInit) => (init?.method === "DELETE"
      ? Promise.resolve(new Response("", { status: 403 })) : served(url, init))) as typeof fetch;
    press(`delete ${LEG_RULE}`);
    press("delete it");
    await pass(0);
    expect(toasts()).toEqual([`${LEG_RULE}: the service refused it (403)`]);
    expect(document.querySelector('[data-slot="toast-description"]')?.textContent).toMatch(/ → 403$/);
  });

  it("leaves the desk its keys and its palette while it stays", async () => {
    const { pass, press } = await open("desk", legRow, ofB);
    press(`delete ${LEG_RULE}`);
    press("delete it");
    await pass(0);
    const cursor = () => document.querySelector<HTMLElement>(".nxd-row[data-cursor]")?.dataset.ref;
    const from = cursor();
    fireEvent.keyDown(document.body, { key: "k" });
    expect(cursor()).not.toBe(from);
    fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
    expect(screen.getByRole("combobox")).toBeTruthy();
    expect(toasts()).toEqual([SAID]);
  });

  it.each(SURFACES)("is a delete's alone: a mute refused while the question is open is said under the rule, the question kept, on the %s", async (surface) => {
    const { detail, pass, press, question, asked } = await open(surface, legRow, ofB, () => [409, "not now"]);
    press(`delete ${LEG_RULE}`);
    const before = asked();
    press(`mute ${LEG_RULE}`);
    await pass(READ_WAIT_MS);
    expect(within(detail()).getByRole("alert").textContent).toBe("not now");
    expect(question()!.textContent).toContain("your holding 1218_C7300,");
    expect(toasts()).toEqual([]);
    expect(asked()).toBe(before);
  });

  it.each([
    { what: "the rule has gone", answer: [404, "monitor not found"] as [number, string] },
    { what: "the service failed", answer: [500, "the database is locked"] as [number, string] },
    { what: "no answer came", answer: null },
  ])("leaves the question as it was where $what, and does not read the page for it", async ({ answer }) => {
    const { detail, pass, press, question, asked } = await open("phone", legRow, () => answer);
    if (answer === null) {
      const served = window.fetch;
      window.fetch = ((url: string, init?: RequestInit) =>
        (init?.method === "DELETE" ? Promise.reject(new TypeError("Failed to fetch")) : served(url, init))) as typeof fetch;
    }
    press(`delete ${LEG_RULE}`);
    const before = asked();
    press("delete it");
    await pass(READ_WAIT_MS);
    expect(within(detail()).getByRole("alert").textContent).toContain(answer === null ? "the service did not answer" : answer[1]);
    expect(question()!.textContent).toContain("your holding 1218_C7300,");
    expect(asked()).toBe(before);
    expect(toasts()).toEqual([]);
  });

  it("is never noted as stored, and leaves the word of a change not drawn yet (#558)", async () => {
    const { reads, detail, pass, press, question } = await open("phone", legRow, ofB);
    const saved = "saved: the change is shown here once the page is read again";
    reads.quotesFail = true;
    press(`mute ${LEG_RULE}`);
    await pass(0);
    expect(within(detail()).getByText(saved)).toBeTruthy();
    press(`delete ${LEG_RULE}`);
    press("delete it");
    await pass(0);
    expect(question()).toBeNull();
    expect(toasts()).toEqual([SAID]);
    expect(within(detail()).getByText(saved)).toBeTruthy();
    expect(within(detail()).queryByText(/^deleted:/)).toBeNull();
  });
});
