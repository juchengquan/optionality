/** A watched spread's or contract's own bar (the owner, 2026-12-24): "record as held" and "delete…", in the
 *  place a holding has edit, close and delete. What a delete takes and what it leaves, that it asks first,
 *  and what is said when the service refuses part way. Its size on a phone is the browser suite's
 *  (`__browser__/NextRuleWrites.iphone.test.tsx`). */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { ruleOfMonitor } from "../edit";
import { Next } from "../Next";
import type { Entry, Monitor } from "../shared/api";
import { monitor, QUOTES } from "../testing/ownerBook";
import { serveRuleEdits, type Refusals } from "../testing/ruleEdits";
import { alreadyGone, goingWords, keptOnLegs, rulesOnWatched } from "../watched";

afterEach(cleanup);

const SPREAD = QUOTES.find((q) => q.id === "w-dec18")!;
const SECOND = { ...SPREAD, id: "w-second", threshold: 3.25 } as Entry;
const asRule = (over: Partial<Monitor>) => monitor("m", { code: SPREAD.code, strike_date: SPREAD.strike_date,
  legs: SPREAD.legs!, field: "mid_price", threshold: 9, ...over });
const ids = (monitors: Monitor[], entry = SPREAD) => rulesOnWatched(entry, monitors).map((r) => r.id);

describe("which rules go with a watched spread", () => {
  it("is every watch rule on it, off as well as on, its own last", () => {
    expect(ids([asRule({ id: SPREAD.id }), asRule({ id: "on" }), asRule({ id: "off", enabled: false, disabled_reason: "manual" })]))
      .toEqual(["on", "off", SPREAD.id]);
  });

  it("is never a holding's rule, nor one of the same name on other legs or another expiry, nor another spread's", () => {
    const [first, second] = SPREAD.legs!;
    expect(ids([
      asRule({ id: "linked", positions: [{ id: "h", name: "h" }] }),
      asRule({ id: "wider", legs: [first!, { ...second!, strike: second!.strike - 50 }] }),
      asRule({ id: "ratio", legs: [first!, { ...second!, qty: 2 }] }),
      asRule({ id: "later", strike_date: "2026-12-31" }),
      asRule({ id: "other", code: "1231_C7600" }),
      asRule({ id: "contract", legs: null }),
    ])).toEqual([SPREAD.id]);
  });

  it("is its own alone where the rules have not been read", () => expect(ids([])).toEqual([SPREAD.id]));

  it("is, for one contract, every watch rule on that contract", () => {
    const lone = QUOTES.find((q) => q.id === "w-lone")!;
    const on = (id: string, code: string) => monitor(id, { code, strike_date: lone.strike_date });
    expect(ids([on("same", lone.code), on("not", "US.SPXW261231C8050000")], lone)).toEqual(["same", "w-lone"]);
  });

  it("names the rules on one of its contracts alone, which stay", () => {
    const leg = monitor("d", { code: "US.SPXW261218P7150000", option_type: "PUT", strike: 7150, threshold: 0.2 });
    expect(keptOnLegs(SPREAD, [leg, asRule({})])).toEqual(["20261218 P7150 |Δ| ≥ 0.20"]);
  });

  it("says of each what it is, where it is not on", () => {
    const words = (over: Partial<Monitor>) => goingWords(ruleOfMonitor(asRule(over)), "2026-11-10");
    expect(words({})).toBe("|value| ≥ 9.00");
    expect(words({ enabled: false, disabled_reason: "manual" })).toBe("|value| ≥ 9.00 · muted");
    expect(words({ enabled: false, disabled_reason: "no-figure" })).toBe("|value| ≥ 9.00 · switched off by the service");
    expect(words({ enabled: false, disabled_reason: "expired" })).toBe("|value| ≥ 9.00 · expired");
  });

  it("knows a rule that is already gone from any other refusal", () => {
    expect([alreadyGone("monitor not found"), alreadyGone("the database is locked")]).toEqual([true, false]);
  });
});

/** The page on `surface` with `name`'s detail open. */
async function open(surface: "phone" | "desk", name: string, refuse: Refusals = {}, extra: Entry[] = []) {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-10T15:00:00Z") });
  onTestFinished(() => { vi.useRealTimers(); });
  if (surface === "desk") {
    document.cookie = "ui_arrangement=desk;path=/";
    onTestFinished(() => { document.cookie = "ui_arrangement=;path=/;max-age=0"; });
  }
  const writes = serveRuleEdits(refuse, extra);
  render(<Next />);
  if (surface === "desk") {
    fireEvent.click((await screen.findAllByRole("button", { name }))[0]!);
    return { writes, detail: screen.getByRole("complementary", { name: /^inspector/ }) };
  }
  fireEvent.click((await screen.findAllByRole("button", { name: `details of ${name}` }))[0]!);
  return { writes, detail: await screen.findByRole("dialog") };
}
const bar = (detail: HTMLElement) => detail.querySelector<HTMLElement>('[data-section="actions"] .nx-hold-bar');
const press = (within_: HTMLElement, name: string) => fireEvent.click(within(within_).getByRole("button", { name }));

describe("a watched spread's bar", () => {
  for (const surface of ["phone", "desk"] as const) {
    it(`holds what works, in the place a holding's own has, on the ${surface}`, async () => {
      const { detail } = await open(surface, "1218_P7150");
      expect(bar(detail)!.getAttribute("aria-label")).toBe("change 1218_P7150");
      expect([...bar(detail)!.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["record as held", "delete…"]);
    });

    it(`deletes the spread with every rule on it, once asked, on the ${surface}`, async () => {
      const { writes, detail } = await open(surface, "1218_P7150", {}, [SECOND]);
      press(detail, "delete…");
      const ask = within(detail).getByRole("group", { name: "delete 1218_P7150?" });
      expect(ask.textContent).toContain("Stop watching 1218_P7150 and delete its 2 rules for good?");
      expect(within(ask).getAllByRole("listitem").map((l) => l.textContent)).toEqual(["|value| ≥ 3.25", "|value| ≥ 6.00"]);
      expect(ask.textContent).toContain("So is the rule on one contract alone: 20261218 P7150");
      // Enter on arrival deletes nothing, and nothing has been sent
      expect(document.activeElement).toBe(within(ask).getByRole("button", { name: "keep it" }));
      expect(writes).toEqual([]);
      press(ask, "delete it");
      await waitFor(() => expect(screen.queryByText("1218_P7150")).toBeNull());
      expect(writes.map((w) => w.what)).toEqual(["DELETE /monitors/w-second", "DELETE /monitors/w-dec18"]);
      // the rule on its short put alone is a row of its own, and still there
      expect(screen.getAllByText(/20261218 P7150/).length).toBeGreaterThan(0);
      await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    });
  }

  it("keeps everything on Escape and on \"keep it\", the detail open and the focus on its button", async () => {
    const { writes, detail } = await open("phone", "1218_P7150");
    const button = within(detail).getByRole("button", { name: "delete…" });
    for (const back of ["key", "button"]) {
      fireEvent.click(button);
      const keep = within(detail).getByRole("button", { name: "keep it" });
      if (back === "key") fireEvent.keyDown(keep, { key: "Escape" }); else fireEvent.click(keep);
      expect(within(detail).queryByRole("group", { name: "delete 1218_P7150?" })).toBeNull();
      expect(document.activeElement).toBe(button);
    }
    expect(screen.getByRole("dialog")).toBe(detail);
    expect(writes).toEqual([]);
  });

  it("says what went and what did not where the service refuses part way, and deletes the rest when asked again", async () => {
    let locked = true;
    const { writes, detail } = await open("desk", "1218_P7150", {
      remove: (id) => (id === "w-dec18" && locked ? [500, "the database is locked"] : null),
    }, [SECOND]);
    press(detail, "delete…");
    press(detail, "delete it");
    const alert = await within(detail).findByRole("alert");
    expect(alert.textContent).toContain("1 of 2 rules deleted, then: the database is locked");
    const ask = within(detail).getByRole("group", { name: "delete 1218_P7150?" });
    expect(within(ask).getAllByRole("listitem").map((l) => l.textContent)).toEqual(["|value| ≥ 6.00"]);
    // the page has read that the first is gone
    await waitFor(() => expect(detail.querySelectorAll('[data-section="rules"] li')).toHaveLength(1));
    locked = false;
    press(detail, "delete it");
    await waitFor(() => expect(screen.queryByText("1218_P7150")).toBeNull());
    expect(writes.map((w) => w.what)).toEqual(
      ["DELETE /monitors/w-second", "DELETE /monitors/w-dec18", "DELETE /monitors/w-dec18"]);
  });

  it("goes on past a rule already gone elsewhere", async () => {
    const { writes, detail } = await open("desk", "1218_P7150", {
      remove: (id) => (id === "w-second" ? [404, "monitor not found"] : null),
    }, [SECOND]);
    press(detail, "delete…");
    press(detail, "delete it");
    await waitFor(() => expect(writes.map((w) => w.what)).toEqual(["DELETE /monitors/w-second", "DELETE /monitors/w-dec18"]));
  });

  it("deletes a watched contract with its rule", async () => {
    const { writes, detail } = await open("phone", "20261231 C8000");
    press(detail, "delete…");
    expect(within(detail).getByText("Stop watching 20261231 C8000 and delete its rule for good?")).toBeTruthy();
    press(detail, "delete it");
    await waitFor(() => expect(writes.map((w) => w.what)).toEqual(["DELETE /monitors/w-lone"]));
  });

  it("is not drawn on a holding, which has its own three", async () => {
    const { detail } = await open("desk", "1218_C7300 held");
    expect([...bar(detail)!.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["edit", "close…", "delete…"]);
  });
});
