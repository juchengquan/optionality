/** A rule's delete the service refused (#565, the owner's decision of 2026-12-25): the page is read again,
 *  the question closes and the refusal stays, so "delete…" asks about the holding the rule watches now.
 *  Said under the rule where it is still drawn, and by the page where it is not; and a delete that failed
 *  any other way leaves the question as it was. On the phone's sheet and in the desk's inspector alike. */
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
 *  elsewhere; a delete is judged by `answer` of the holdings it named, or taken. */
async function open(surface: Surface, row: string, answer: (held: string[]) => [number, string] | null) {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-10T15:00:00Z") });
  onTestFinished(() => { vi.useRealTimers(); });
  if (surface === "desk") {
    document.cookie = "ui_arrangement=desk;path=/";
    onTestFinished(() => { document.cookie = "ui_arrangement=;path=/;max-age=0"; });
  }
  const reads: Reads = {};
  const sent = () => writes.map((w) => w.what);
  const writes = serveRuleEdits({
    remove: () => answer(new URL(sent().at(-1)!.slice("DELETE ".length), "http://service").searchParams.get("held")?.split(",") ?? []),
  }, [LEG], reads);
  const served = window.fetch;
  let asked = 0;
  window.fetch = ((url: string, init?: RequestInit) => {
    if (String(url).endsWith("/monitors")) asked += 1;
    return served(url, init);
  }) as typeof fetch;
  render(<Next />);
  fireEvent.click(await screen.findByRole("button", { name: surface === "desk" ? row : `details of ${row}` }));
  const detail = surface === "desk" ? screen.getByRole("complementary", { name: /^inspector/ }) : await screen.findByRole("dialog");
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: new Date("2026-11-10T15:00:00Z") });
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const press = (name: string) => { fireEvent.click(within(detail).getByRole("button", { name })); };
  const question = () => within(detail).queryByRole("group", { name: /^delete .*\?$/ });
  return { reads, sent, detail, pass, press, question, asked: () => asked };
}

const legRow = "20261218 C7300";

describe("a rule's delete the service refused (#565)", () => {
  it.each(SURFACES)("closes the question, keeps the refusal and asks afresh about the holding it watches now, on the %s", async (surface) => {
    const { reads, sent, detail, pass, press, question } = await open(surface, legRow, ofB);
    press(`delete ${LEG_RULE}`);
    expect(question()!.textContent).toContain("your holding 1218_C7300,");
    Object.assign(reads, PASSED);
    press("delete it");
    await pass(0);
    expect(question()).toBeNull();
    expect(within(detail).getByRole("alert").textContent).toBe(refusalOf(B.name));
    // once: the page says it only where the rule is not drawn here
    expect(screen.queryByText(`${LEG_RULE}: ${refusalOf(B.name)}`)).toBeNull();

    press(`delete ${LEG_RULE}`);
    expect(within(detail).queryByRole("alert")).toBeNull();
    expect(question()!.textContent).toContain("your holding dec-calls,");
    press("delete it");
    await pass(0);
    expect(sent()).toEqual(["DELETE /monitors/r-leg?held=h-calls", "DELETE /monitors/r-leg?held=h-b"]);
  });

  it.each(SURFACES)("says the refusal within 8 seconds where the page cannot be read again after it, on the %s", async (surface) => {
    const { reads, detail, pass, press, question } = await open(surface, legRow, ofB);
    press(`delete ${LEG_RULE}`);
    reads.monitorsSilent = true;
    press("delete it");
    await pass(READ_WAIT_MS - 1);
    expect(within(detail).getByRole<HTMLButtonElement>("button", { name: "keep it" }).disabled).toBe(true);
    await pass(1);
    expect(question()).toBeNull();
    expect(within(detail).getByRole("alert").textContent).toBe(refusalOf(B.name));
    expect(within(detail).getByRole<HTMLButtonElement>("button", { name: `delete ${LEG_RULE}` }).disabled).toBe(false);
  });

  it.each(SURFACES)("puts the focus where \"keep it\" does, on the %s", async (surface) => {
    const { reads, detail, pass, press } = await open(surface, legRow, ofB);
    press(`delete ${LEG_RULE}`);
    press("keep it");
    const kept = document.activeElement;
    expect(kept).toBe(within(detail).getByRole("button", { name: `edit ${LEG_RULE}` }));
    press(`delete ${LEG_RULE}`);
    Object.assign(reads, PASSED);
    within(detail).getByRole("button", { name: "delete it" }).focus();
    press("delete it");
    await pass(0);
    expect(within(detail).getByRole("alert")).toBeTruthy();
    expect(document.activeElement).toBe(kept);
  });

  it.each([
    ...SURFACES.map((surface) => ({ surface, what: "its holding closed elsewhere", row: "1218_C7300 held", rule: "1218_C7300 price", then: PASSED, now: B.name })),
    ...SURFACES.map((surface) => ({ surface, what: "watched, and held elsewhere since", row: "1218_P7150", rule: "1218_P7150 price", then: TAKEN, now: TAKER.name })),
  ])("says it on the page, to stay, where the detail goes as the page is read: $what, on the $surface", async ({ surface, row, rule, then, now }) => {
    const { reads, pass, press } = await open(surface, row, () => [409, refusalOf(now)]);
    press(`delete ${rule}`);
    Object.assign(reads, then);
    press("delete it");
    await pass(0);
    const said = `${rule}: ${refusalOf(now)}`;
    expect(screen.getByText(said)).toBeTruthy();
    await pass(60_000);
    expect(screen.getByText(said)).toBeTruthy();
    expect(document.activeElement).not.toBe(document.body);
  });

  it.each(SURFACES)("says it on the page where the detail was closed while the page was being read, on the %s", async (surface) => {
    const { reads, pass, press } = await open(surface, legRow, ofB);
    press(`delete ${LEG_RULE}`);
    reads.monitorsSilent = true;
    press("delete it");
    await pass(0);
    press(surface === "phone" ? "close sheet" : "close the inspector");
    await pass(READ_WAIT_MS);
    expect(screen.getByText(`${LEG_RULE}: ${refusalOf(B.name)}`)).toBeTruthy();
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
    expect(within(detail).getByRole("alert").textContent).toContain(answer === null ? "the service did not answer" : answer[1]);
    expect(question()!.textContent).toContain("your holding 1218_C7300,");
    expect(asked()).toBe(before);
  });

  it("is said in place of a change not drawn yet, and is never noted as stored (#558)", async () => {
    const { reads, detail, pass, press, question } = await open("phone", legRow, ofB);
    const saved = "saved: the change is shown here once the page is read again";
    reads.quotesFail = true;
    press(`mute ${LEG_RULE}`);
    await pass(0);
    expect(within(detail).getByText(saved)).toBeTruthy();
    press(`delete ${LEG_RULE}`);
    press("delete it");
    await pass(0);
    expect(question()).toBeNull();
    expect(within(detail).getByRole("alert").textContent).toBe(refusalOf(B.name));
    expect(within(detail).queryByText(/once the page is read again/)).toBeNull();
    // the refusal gone, what was stored before it is said again, and no delete is
    press(`delete ${LEG_RULE}`);
    press("keep it");
    expect(within(detail).getByText(saved)).toBeTruthy();
    expect(within(detail).queryByText(/^deleted:/)).toBeNull();
  });
});
