/** A watched spread's or contract's own bar (the owner, 2026-12-24): "record as held" and "delete…", in the
 *  place a holding has edit, close and delete. What a delete takes and what it leaves, that it asks first,
 *  and what is said when the service refuses part way. Its size on a phone is the browser suite's
 *  (`__browser__/NextRuleWrites.iphone.test.tsx`). */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { holdOnDesk } from "../desk/keys";
import { ruleLabelAmong, ruleOfMonitor } from "../edit";
import { MonitorActionsContext, type MonitorActions } from "../MonitorEdit";
import { Next } from "../Next";
import type { Entry, Monitor } from "../shared/api";
import { monitor, QUOTES } from "../testing/ownerBook";
import { READ_WAIT_MS } from "../shared/answered";
import { serveRuleEdits, type Reads, type Refusals } from "../testing/ruleEdits";
import { alreadyGone, goingWords, sameRules, watchedNow } from "../watched";
import { useWatchedActions } from "../WatchedActions";

afterEach(cleanup);

const SPREAD = QUOTES.find((q) => q.id === "w-dec18")!;
const SECOND = { ...SPREAD, id: "w-second", threshold: 3.25 } as Entry;
const asRule = (over: Partial<Monitor>) => monitor("m", { code: SPREAD.code, strike_date: SPREAD.strike_date,
  legs: SPREAD.legs!, field: "mid_price", threshold: 9, ...over });
const OWN = asRule({ id: SPREAD.id, threshold: SPREAD.threshold });
const ids = (monitors: Monitor[], entry = SPREAD) => watchedNow(entry, monitors).going.map((r) => r.id);
const HELD = [{ id: "h", name: "1218_P7150 held" }];

describe("which rules go with a watched spread", () => {
  it("is every watch rule on it, off as well as on, its own last", () => {
    expect(ids([asRule({ id: SPREAD.id }), asRule({ id: "on" }), asRule({ id: "off", enabled: false, disabled_reason: "manual" })]))
      .toEqual(["on", "off", SPREAD.id]);
  });

  it("is never one of the same name on other legs or another expiry, nor another spread's", () => {
    const [first, second] = SPREAD.legs!;
    expect(ids([
      OWN,
      asRule({ id: "wider", legs: [first!, { ...second!, strike: second!.strike - 50 }] }),
      asRule({ id: "ratio", legs: [first!, { ...second!, qty: 2 }] }),
      asRule({ id: "later", strike_date: "2026-12-31" }),
      asRule({ id: "other", code: "1231_C7600" }),
      asRule({ id: "contract", legs: null }),
    ])).toEqual([SPREAD.id]);
  });

  it("is none at all once a holding has one of them, its own or another, and says which holding", () => {
    for (const rules of [[{ ...OWN, positions: HELD }, asRule({ id: "on" })], [OWN, asRule({ id: "on", positions: HELD })]]) {
      const now = watchedNow(SPREAD, rules);
      expect([now.going, now.holders]).toEqual([[], ["1218_P7150 held"]]);
    }
  });

  it("is only what the service still has: a rule gone from it is not listed from the row drawn", () => {
    expect(ids([asRule({ id: "on" })])).toEqual(["on"]);
    expect(ids([])).toEqual([]);
  });

  it("follows its own rule to a new name", () => {
    const now = watchedNow(SPREAD, [{ ...OWN, code: "new" }, asRule({ id: "renamed", code: "new" }), asRule({ id: "old" })]);
    expect([now.name, now.going.map((r) => r.id)]).toEqual(["new", ["renamed", SPREAD.id]]);
  });

  it("knows a list that changed: a rule more, a rule less, another threshold, a mute, a name, the quantities", () => {
    const now = (...m: Monitor[]) => watchedNow(SPREAD, m);
    const twice = SPREAD.legs!.map((l) => ({ ...l, qty: 2 }));
    const was = now(OWN, asRule({ id: "on" }));
    expect(sameRules(was, now(asRule({ id: "on" }), OWN))).toBe(true);
    for (const then of [
      now(OWN), now(OWN, asRule({ id: "on" }), asRule({ id: "more", threshold: 4 })), now(OWN, asRule({ id: "on", threshold: 4 })),
      now(OWN, asRule({ id: "on", enabled: false, disabled_reason: "manual" })),
      now({ ...OWN, code: "new" }, asRule({ id: "on", code: "new" })), now({ ...OWN, legs: twice }, asRule({ id: "on", legs: twice })),
    ]) expect(sameRules(was, then)).toBe(false);
  });

  it("is, for one contract, every watch rule on that contract", () => {
    const lone = QUOTES.find((q) => q.id === "w-lone")!;
    const on = (id: string, code: string) => monitor(id, { code, strike_date: lone.strike_date });
    expect(ids([on("w-lone", lone.code), on("same", lone.code), on("not", "US.SPXW261231C8050000")], lone)).toEqual(["same", "w-lone"]);
  });

  it("names the rules on one of its contracts alone, which stay", () => {
    const leg = monitor("d", { code: "US.SPXW261218P7150000", option_type: "PUT", strike: 7150, threshold: 0.2 });
    expect(watchedNow(SPREAD, [OWN, leg, asRule({})]).kept).toEqual(["20261218 P7150 |Δ| ≥ 0.20"]);
  });

  it("says of each what it is, where it is not on", () => {
    const words = (over: Partial<Monitor>) => goingWords(ruleOfMonitor(asRule(over)), "2026-11-10");
    expect(words({})).toBe("price ≥ 9.00");
    expect(words({ enabled: false, disabled_reason: "manual" })).toBe("price ≥ 9.00 · muted");
    expect(words({ enabled: false, disabled_reason: "no-figure" })).toBe("price ≥ 9.00 · switched off by the service");
    expect(words({ enabled: false, disabled_reason: "expired" })).toBe("price ≥ 9.00 · expired");
  });

  it("says a signed stop as the price its line draws, in the list and on its buttons", () => {
    const stop = asRule({ id: "stop", compare: "signed", direction: "below", threshold: -4.05 });
    expect(goingWords(ruleOfMonitor(stop), "2026-11-10")).toBe("price ≥ 4.05");
    expect(ruleLabelAmong(ruleOfMonitor(stop), [stop, OWN])).toBe("1218_P7150 price ≥ 4.05");
  });

  it("knows a rule that is already gone from any other refusal", () => {
    expect([alreadyGone("monitor not found"), alreadyGone("the database is locked")]).toEqual([true, false]);
  });
});

/** The page on `surface` with `name`'s detail open. */
async function open(surface: "phone" | "desk", name: string, refuse: Refusals = {}, extra: Entry[] = [], reads: Reads = {}) {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-10T15:00:00Z") });
  onTestFinished(() => { vi.useRealTimers(); });
  if (surface === "desk") {
    document.cookie = "ui_arrangement=desk;path=/";
    onTestFinished(() => { document.cookie = "ui_arrangement=;path=/;max-age=0"; });
  }
  const writes = serveRuleEdits(refuse, extra, reads);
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
/** the question, once it has read the rules and may be answered */
const asked = async (detail: HTMLElement, name = "1218_P7150") => {
  await within(detail).findByRole("button", { name: "delete it" });
  return within(detail).getByRole("group", { name: `delete ${name}?` });
};
const listed = (ask: HTMLElement) => within(ask).getAllByRole("listitem").map((l) => l.textContent);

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
      const ask = await asked(detail);
      expect(ask.textContent).toContain("Stop watching 1218_P7150 and delete its 2 rules for good?");
      expect(within(ask).getAllByRole("listitem").map((l) => l.textContent)).toEqual(["price ≥ 3.25", "price ≥ 6.00"]);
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
    await asked(detail);
    press(detail, "delete it");
    const alert = await within(detail).findByRole("alert");
    expect(alert.textContent).toContain("1 of 2 rules deleted, then: the database is locked");
    const ask = within(detail).getByRole("group", { name: "delete 1218_P7150?" });
    expect(within(ask).getAllByRole("listitem").map((l) => l.textContent)).toEqual(["price ≥ 6.00"]);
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
    await asked(detail);
    press(detail, "delete it");
    await waitFor(() => expect(writes.map((w) => w.what)).toEqual(["DELETE /monitors/w-second", "DELETE /monitors/w-dec18"]));
  });

  it("deletes a watched contract with its rule", async () => {
    const { writes, detail } = await open("phone", "20261231 C8000");
    press(detail, "delete…");
    await asked(detail, "20261231 C8000");
    expect(within(detail).getByText("Stop watching 20261231 C8000 and delete its rule for good?")).toBeTruthy();
    press(detail, "delete it");
    await waitFor(() => expect(writes.map((w) => w.what)).toEqual(["DELETE /monitors/w-lone"]));
  });

  it("deletes nothing where a holding took the rules while the question was open, and says which", async () => {
    const reads: Reads = {};
    const { writes, detail } = await open("desk", "1218_P7150", {}, [SECOND], reads);
    press(detail, "delete…");
    await asked(detail);
    reads.rules = (served) => served.map((m) => (["w-dec18", "w-second"].includes(m.id) ? { ...m, positions: HELD } : m));
    press(detail, "delete it");
    const alert = await within(detail).findByRole("alert");
    expect(alert.textContent).toBe("Nothing was deleted: 1218_P7150 held has it now. Its rules are changed on the holding.");
    expect(within(detail).queryByRole("button", { name: "delete it" })).toBeNull();
    // the button that had the focus has gone, and the safe one has it
    expect(document.activeElement).toBe(within(detail).getByRole("button", { name: "keep it" }));
    expect(writes).toEqual([]);
  });

  it("deletes nothing where a rule was added or changed meanwhile: it lists what there is now, and asks again", async () => {
    const reads: Reads = {};
    const { writes, detail } = await open("desk", "1218_P7150", {}, [SECOND], reads);
    press(detail, "delete…");
    const ask = await asked(detail);
    reads.rules = (served) => [...served.map((m) => (m.id === "w-second" ? { ...m, threshold: 4 } : m)), asRule({ id: "w-third" })];
    within(ask).getByRole("button", { name: "delete it" }).focus();
    press(detail, "delete it");
    expect((await within(detail).findByRole("alert")).textContent).toBe("Nothing was deleted: its rules changed while this was open. Check the list, then delete again.");
    expect(listed(ask)).toEqual(["price ≥ 4.00", "price ≥ 9.00", "price ≥ 6.00"]);
    // Enter now keeps it: the list is not the one said yes to
    expect(document.activeElement).toBe(within(ask).getByRole("button", { name: "keep it" }));
    expect(writes).toEqual([]);
    press(detail, "delete it");
    await waitFor(() => expect(writes.map((w) => w.what)).toEqual(
      ["DELETE /monitors/w-second", "DELETE /monitors/w-third", "DELETE /monitors/w-dec18"]));
  });

  it("deletes nothing where the rules cannot be read again", async () => {
    const reads: Reads = {};
    const { writes, detail } = await open("desk", "1218_P7150", {}, [], reads);
    press(detail, "delete…");
    await asked(detail);
    reads.monitorsFail = true;
    press(detail, "delete it");
    expect((await within(detail).findByRole("alert")).textContent).toContain("Nothing was deleted: its rules could not be read. the service failed (503)");
    expect(writes).toEqual([]);
  });

  it("offers no delete where the rules have never been read, though the row is drawn", async () => {
    const { writes, detail } = await open("desk", "1218_P7150", {}, [SECOND], { monitorsFail: true });
    press(detail, "delete…");
    expect((await within(detail).findByRole("alert")).textContent).toContain("its rules could not be read");
    expect(within(detail).queryByRole("button", { name: "delete it" })).toBeNull();
    expect(within(detail).getByRole("group", { name: "delete 1218_P7150?" }).textContent).not.toContain("Stop watching");
    expect(writes).toEqual([]);
  });

  it("offers no delete where the service already links the row's own rule to a holding, though the row does not say so", async () => {
    const { detail } = await open("desk", "1218_P7150", {}, [], {
      rules: (served) => served.map((m) => (m.id === "w-dec18" ? { ...m, positions: HELD } : m)),
    });
    press(detail, "delete…");
    expect((await within(detail).findByRole("alert")).textContent).toContain("1218_P7150 held has it now");
    expect(within(detail).queryByRole("button", { name: "delete it" })).toBeNull();
  });

  it("is not opened again by rules that arrive after it was closed", async () => {
    const { detail } = await open("desk", "1218_P7150");
    press(detail, "delete…");
    press(detail, "keep it");
    press(detail, "delete…");
    press(detail, "keep it");
    await new Promise((done) => { setTimeout(done, 50); });
    expect(within(detail).queryByRole("group", { name: "delete 1218_P7150?" })).toBeNull();
    press(detail, "delete…");
    // nor answered by them: this asking reads its own
    expect(within(detail).queryByRole("button", { name: "delete it" })).toBeNull();
    await asked(detail);
  });

  it("says so where every rule was deleted elsewhere meanwhile", async () => {
    const { detail } = await open("desk", "1218_P7150", {}, [], { rules: (served) => served.filter((m) => m.id !== "w-dec18") });
    press(detail, "delete…");
    expect((await within(detail).findByRole("alert")).textContent).toBe("Nothing here can be deleted: its rules are gone already, deleted elsewhere.");
  });

  it("holds the desk's keys and its poll from the press, before the rules are read", async () => {
    const { detail } = await open("desk", "1218_P7150");
    const desk = document.querySelector(".nxd");
    expect(holdOnDesk(desk)).toBeNull();
    press(detail, "delete…");
    expect(holdOnDesk(desk)).toBe("other");
    await asked(detail);
    expect(holdOnDesk(desk)).toBe("other");
  });

  it("draws the delete finished before it moves the focus, however soon that is (#350)", async () => {
    const { detail } = await open("desk", "1218_P7150", {}, [SECOND]);
    press(detail, "delete…");
    await asked(detail);
    const real = window.setTimeout;
    const atFocus: boolean[] = [];
    const spy = vi.spyOn(window, "setTimeout").mockImplementation(((run: () => void, ms?: number, ...rest: unknown[]) => {
      if (ms === 0 && String(run).includes("settleFocus")) {
        atFocus.push(screen.queryByRole("group", { name: "delete 1218_P7150?" }) !== null);
      }
      return real(run, ms, ...rest);
    }) as typeof window.setTimeout);
    onTestFinished(() => { spy.mockRestore(); });
    press(detail, "delete it");
    await waitFor(() => expect(atFocus).toEqual([false]));
  });

  it("leaves a holding its own three", async () => {
    const { detail } = await open("desk", "1218_C7300 held");
    expect([...bar(detail)!.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["edit", "close…", "delete…"]);
  });
});

/** The bar alone, each of its reads answered when the test says. */
function alone() {
  const reads: { answer: (rules: Monitor[]) => void; fail: (why: Error) => void }[] = [];
  const value: MonitorActions = {
    patch: vi.fn(), remove: vi.fn(), retentionDays: 7, now: () => new Date("2026-11-10T15:00:00Z"),
    removeAll: vi.fn(async () => undefined),
    readRules: () => new Promise((answer, fail) => { reads.push({ answer, fail }); }),
  };
  const Bar = ({ entry }: { entry: Entry }) => <>{useWatchedActions(entry)}</>;
  let serve = (_: Entry) => undefined as void;
  const Page = () => {
    const [entry, setEntry] = useState(SPREAD);
    serve = setEntry;
    return (
      <MonitorActionsContext.Provider value={value}><Bar entry={entry} /><input aria-label="elsewhere" /></MonitorActionsContext.Provider>
    );
  };
  render(<Page />);
  /** the question opened on `OWN` and answered yes, its second read on its way */
  const yes = async () => {
    press(document.body, "delete…");
    reads.at(-1)!.answer([OWN]);
    const it = await screen.findByRole("button", { name: "delete it" });
    // a press takes the focus, which `fireEvent` does not do
    it.focus();
    fireEvent.click(it);
  };
  const settled = () => act(async () => { await new Promise((done) => { setTimeout(done, 20); }); });
  return { reads, value, yes, settled, serve: (entry: Entry) => { serve(entry); } };
}

describe("a delete whose last read is still on its way", () => {
  it("deletes nothing once the page has learned the row is held, whatever that read then says", async () => {
    const { reads, value, yes, settled, serve } = alone();
    await yes();
    act(() => { serve({ ...SPREAD, held: true }); });
    expect(screen.queryByRole("button", { name: "delete…" })).toBeNull();
    reads.at(-1)!.answer([OWN]);
    await settled();
    expect(value.removeAll).not.toHaveBeenCalled();
  });

  it("deletes nothing where that read answers in the very moment the bar goes", async () => {
    const { reads, value, yes, serve } = alone();
    await yes();
    // drawn as the page's own poll is, outside the tests' `act`, which would tidy up before the answer
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const was = env.IS_REACT_ACT_ENVIRONMENT;
    env.IS_REACT_ACT_ENVIRONMENT = false;
    const seen = new MutationObserver(() => {
      if (screen.queryByRole("button", { name: "delete…" }) === null) reads.at(-1)!.answer([OWN]);
    });
    onTestFinished(() => { env.IS_REACT_ACT_ENVIRONMENT = was; seen.disconnect(); });
    seen.observe(document.body, { childList: true, subtree: true });
    serve({ ...SPREAD, held: true });
    await new Promise((done) => { setTimeout(done, 50); });
    expect(screen.queryByRole("button", { name: "delete…" })).toBeNull();
    expect(value.removeAll).not.toHaveBeenCalled();
  });

  it("deletes nothing where the page has heard the row is held and has yet to draw it", async () => {
    const { reads, value, yes, serve } = alone();
    await yes();
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const was = env.IS_REACT_ACT_ENVIRONMENT;
    env.IS_REACT_ACT_ENVIRONMENT = false;
    onTestFinished(() => { env.IS_REACT_ACT_ENVIRONMENT = was; });
    // the read's answer is taken up before the page's own news is drawn
    await new Promise((done) => {
      setTimeout(() => { serve({ ...SPREAD, held: true }); reads.at(-1)!.answer([OWN]); setTimeout(done, 50); }, 0);
    });
    expect(screen.queryByRole("button", { name: "delete…" })).toBeNull();
    expect(value.removeAll).not.toHaveBeenCalled();
  });

  it("can be called off, and the next asking is its own", async () => {
    const { reads, value, yes, settled } = alone();
    await yes();
    expect((screen.getByRole("button", { name: "checking…" }) as HTMLButtonElement).disabled).toBe(true);
    press(document.body, "keep it");
    press(document.body, "delete…");
    reads[2]!.answer([OWN]);
    fireEvent.click(await screen.findByRole("button", { name: "delete it" }));
    // the answer called off arrives while the next one's is awaited: it neither deletes nor lets go
    reads[1]!.answer([OWN]);
    await settled();
    expect(value.removeAll).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "checking…" })).toBeTruthy();
    reads[3]!.answer([OWN]);
    await waitFor(() => expect(value.removeAll).toHaveBeenCalledOnce());
  });

  it("leaves the focus where the owner has gone on to type, when it fails late", async () => {
    const { reads } = alone();
    press(document.body, "delete…");
    const elsewhere = screen.getByRole("textbox", { name: "elsewhere" });
    elsewhere.focus();
    reads[0]!.fail(new Error("down"));
    await screen.findByRole("alert");
    expect(document.activeElement).toBe(elsewhere);
  });

  it("keeps the focus on \"keep it\" while the rules are read once more, so Escape is the question's", async () => {
    const { value, yes, settled } = alone();
    await yes();
    const keep = screen.getByRole("button", { name: "keep it" });
    expect(document.activeElement).toBe(keep);
    fireEvent.keyDown(keep, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "delete 1218_P7150?" })).toBeNull();
    await settled();
    expect(value.removeAll).not.toHaveBeenCalled();
  });

  it("cannot be called off from the moment the first delete leaves", async () => {
    const { reads, value, yes } = alone();
    const atSend: boolean[] = [];
    vi.mocked(value.removeAll!).mockImplementation(async () => {
      atSend.push((screen.getByRole("button", { name: "keep it" }) as HTMLButtonElement).disabled);
    });
    await yes();
    reads.at(-1)!.answer([OWN]);
    await waitFor(() => expect(atSend).toEqual([true]));
  });
});

describe("a delete that stopped part way", () => {
  const ON = asRule({ id: "on" });
  const again = () => screen.queryByRole<HTMLButtonElement>("button", { name: "delete it" });
  const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
  /** the first of two gone and the second refused: the list is being read again */
  async function stopped() {
    const bar = alone();
    vi.mocked(bar.value.removeAll!).mockImplementation(async (which, gone) => {
      gone(which[0]!);
      throw new Error("the database is locked");
    });
    press(document.body, "delete…");
    bar.reads.at(-1)!.answer([ON, OWN]);
    fireEvent.click(await screen.findByRole("button", { name: "delete it" }));
    bar.reads.at(-1)!.answer([ON, OWN]);
    await screen.findByRole("alert");
    return bar;
  }

  it("says so at once, and is not answered again until the rules as they are now are drawn", async () => {
    const { reads, value } = await stopped();
    expect(screen.getByRole("alert").textContent).toBe("1 of 2 rules deleted, then: the database is locked");
    expect(again()).toBeNull();
    expect(button("reading…").disabled).toBe(true);
    // which may be left all the same
    expect(button("keep it").disabled).toBe(false);
    expect(document.activeElement).toBe(button("keep it"));
    fireEvent.click(button("reading…"));
    expect(reads).toHaveLength(3);
    // one was changed meanwhile, and another added
    await act(async () => { reads.at(-1)!.answer([{ ...OWN, threshold: 7 }, asRule({ id: "new", threshold: 4 })]); });
    expect(screen.getAllByRole("listitem").map((l) => l.textContent)).toEqual(["price ≥ 4.00", "price ≥ 7.00"]);
    expect(screen.getByText("Its rules changed meanwhile: check the list.").closest('[role="alert"]')!.textContent)
      .toContain("1 of 2 rules deleted, then: the database is locked");
    expect(again()!.disabled).toBe(false);
    expect(value.removeAll).toHaveBeenCalledTimes(1);
  });

  it("offers no second delete where the rules cannot be read again, or a holding has them now", async () => {
    for (const [then, words] of [
      [(r: { fail: (e: Error) => void }) => { r.fail(new Error("/monitors → 503")); },
        "Its rules could not be read again. To go on, press \"keep it\" and then \"delete…\"."],
      [(r: { answer: (m: Monitor[]) => void }) => { r.answer([{ ...OWN, positions: HELD }]); },
        "1218_P7150 held has it now. Its rules are changed on the holding."],
    ] as const) {
      const { reads } = await stopped();
      await act(async () => { then(reads.at(-1)!); });
      expect(again()).toBeNull();
      expect(screen.queryByRole("button", { name: "reading…" })).toBeNull();
      expect(screen.getByText(words).closest('[role="alert"]')!.textContent).toContain("1 of 2 rules deleted, then: ");
      cleanup();
    }
  });

  it("does not fill the next question with that reading once it was left", async () => {
    const { reads } = await stopped();
    press(document.body, "keep it");
    press(document.body, "delete…");
    await act(async () => { reads[2]!.answer([OWN]); });
    expect(again()).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    await act(async () => { reads[3]!.answer([OWN]); });
    expect(again()!.disabled).toBe(false);
  });
});

describe("a delete of several rules, something changing between them", () => {
  /** the desk's detail asked to delete two, `then` done elsewhere once the first has gone */
  async function between(then: (reads: Reads) => void) {
    const reads: Reads = {};
    const page = await open("desk", "1218_P7150", { remove: (id) => { if (id === "w-second") then(reads); return null; } }, [SECOND], reads);
    press(page.detail, "delete…");
    await asked(page.detail);
    press(page.detail, "delete it");
    return page;
  }

  it("stops before a rule a holding has just taken, and says which", async () => {
    const { writes, detail } = await between((reads) => {
      reads.rules = (served) => served.map((m) => (m.id === "w-dec18" ? { ...m, positions: HELD } : m));
    });
    expect((await within(detail).findByRole("alert")).textContent)
      .toBe("1 of 2 rules deleted, then: 1218_P7150 held has it now. Its rules are changed on the holding.");
    expect(within(detail).queryByRole("button", { name: "delete it" })).toBeNull();
    expect(writes.map((w) => w.what)).toEqual(["DELETE /monitors/w-second"]);
  });

  it("says so on the page where the row has turned out held too, its bar gone with it", async () => {
    const { writes, detail } = await between((reads) => {
      reads.rules = (served) => served.map((m) => (m.id === "w-dec18" ? { ...m, positions: HELD } : m));
      reads.quotes = (served) => served.map((q) => (q.id === "w-dec18" ? { ...q, positions: HELD, scope: "all", held: true } : q));
    });
    expect(await screen.findByText("1218_P7150 was not all deleted: 1 of 2 rules deleted, then: "
      + "1218_P7150 held has it now. Its rules are changed on the holding.")).toBeTruthy();
    expect(within(detail).queryByRole("button", { name: "delete…" })).toBeNull();
    expect(writes.map((w) => w.what)).toEqual(["DELETE /monitors/w-second"]);
  });

  it("stops where a holding takes a rule after the last read and the service refuses it, and says which (#553)", async () => {
    const reads: Reads = {};
    const third = { ...SPREAD, id: "w-third", threshold: 4.5 } as Entry;
    const { writes, detail } = await open("desk", "1218_P7150", { remove: (id) => {
      if (id !== "w-third") return null;
      reads.rules = (served) => served.map((m) => (m.id === "w-third" ? { ...m, positions: HELD } : m));
      return [409, "this rule watches the holding '1218_P7150 held': nothing was deleted"];
    } }, [SECOND, third], reads);
    press(detail, "delete…");
    await asked(detail);
    press(detail, "delete it");
    // the service's words, then what to do about it, from the rules read once more
    const after = await within(detail).findByText("1218_P7150 held has it now. Its rules are changed on the holding.");
    expect(after.closest('[role="alert"]')!.textContent).toContain(
      "1 of 3 rules deleted, then: this rule watches the holding '1218_P7150 held': nothing was deleted");
    expect(within(detail).queryByRole("button", { name: "delete it" })).toBeNull();
    // the third is never asked for, and no delete says that a rule is a holding's
    expect(writes.map((w) => w.what)).toEqual(["DELETE /monitors/w-second", "DELETE /monitors/w-third"]);
  });

  it("is finished, with nothing said, where the rest were deleted elsewhere", async () => {
    const { writes } = await between((reads) => {
      reads.rules = (served) => served.filter((m) => m.id !== "w-dec18");
    });
    // the whole page is asked: the detail itself leaves with its last rule
    await waitFor(() => expect(screen.queryByRole("group", { name: "delete 1218_P7150?" })).toBeNull());
    expect(writes.map((w) => w.what)).toEqual(["DELETE /monitors/w-second", "DELETE /monitors/w-dec18"]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/was not all deleted/)).toBeNull();
  });

  it("is not finished where one is gone elsewhere and a holding has the other", async () => {
    const reads: Reads = {};
    const third = { ...SPREAD, id: "w-third", threshold: 4.5 } as Entry;
    const { writes, detail } = await open("desk", "1218_P7150", { remove: (id) => {
      // the held one is still there and BEFORE the one that is gone, so taking any for all would delete it
      if (id === "w-second") {
        reads.rules = (served) => served.filter((m) => m.id !== "w-dec18")
          .map((m) => (m.id === "w-third" ? { ...m, positions: HELD } : m));
      }
      return null;
    } }, [SECOND, third], reads);
    press(detail, "delete…");
    await asked(detail);
    press(detail, "delete it");
    expect((await within(detail).findByRole("alert")).textContent)
      .toBe("1 of 3 rules deleted, then: 1218_P7150 held has it now. Its rules are changed on the holding.");
    expect(writes.map((w) => w.what)).toEqual(["DELETE /monitors/w-second"]);
  });

  it("does not take a rule renamed meanwhile for one that is gone", async () => {
    const { writes, detail } = await between((reads) => {
      reads.rules = (served) => served.map((m) => (m.id === "w-dec18" ? { ...m, code: "renamed" } : m));
    });
    expect((await within(detail).findByRole("alert")).textContent).toContain("1 of 2 rules deleted, then: its rules changed meanwhile.");
    expect(writes.map((w) => w.what)).toEqual(["DELETE /monitors/w-second"]);
  });

  it("stops before a rule that was changed, and lists it as it is now", async () => {
    const { writes, detail } = await between((reads) => {
      reads.rules = (served) => served.map((m) => (m.id === "w-dec18" ? { ...m, threshold: 7 } : m));
    });
    expect((await within(detail).findByRole("alert")).textContent).toContain("1 of 2 rules deleted, then: its rules changed meanwhile.");
    expect(listed(within(detail).getByRole("group", { name: "delete 1218_P7150?" }))).toEqual(["price ≥ 7.00"]);
    expect(writes.map((w) => w.what)).toEqual(["DELETE /monitors/w-second"]);
  });

  it("stops where the rules cannot be read between them", async () => {
    const { writes, detail } = await between((reads) => { reads.monitorsFail = true; });
    expect((await within(detail).findByRole("alert")).textContent).toContain(
      "1 of 2 rules deleted: price ≥ 3.25. Not deleted: price ≥ 6.00, since its rules could not be read again: the service failed (503)");
    // and read once more it still cannot be: what to do, and not the reason twice
    expect(await within(detail).findByText("To go on, press \"keep it\" and then \"delete…\".")).toBeTruthy();
    expect(writes.map((w) => w.what)).toEqual(["DELETE /monitors/w-second"]);
  });

  it("stops where the rules are not answered between them, and says what went and what did not", async () => {
    const reads: Reads = {};
    const { writes, detail } = await open("desk", "1218_P7150",
      { remove: (id) => { if (id === "w-second") reads.monitorsSilent = true; return null; } }, [SECOND], reads);
    press(detail, "delete…");
    await asked(detail);
    // the page's clock is `open`'s, which puts the real one back
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: new Date("2026-11-10T15:00:00Z") });
    press(detail, "delete it");
    const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    await pass(READ_WAIT_MS - 1);
    expect(writes.map((w) => w.what)).toEqual(["DELETE /monitors/w-second"]);
    expect(within(detail).queryByRole("alert")).toBeNull();
    // and the page, read again after it, waits no longer than that either
    await pass(1 + READ_WAIT_MS);
    expect(within(detail).getByRole("alert").textContent).toContain("1 of 2 rules deleted: price ≥ 3.25. Not deleted: price ≥ 6.00, "
      + "since its rules could not be read again: the service did not answer in 8 seconds");
    await pass(10 * READ_WAIT_MS);
    expect(writes.map((w) => w.what)).toEqual(["DELETE /monitors/w-second"]);
  });

  it("is said by the page where the detail was closed meanwhile", async () => {
    let close = () => undefined as void;
    const page = await open("desk", "1218_P7150", {
      remove: (id) => { if (id === "w-second") { close(); return null; } return [500, "the database is locked"]; },
    }, [SECOND]);
    close = () => { fireEvent.click(within(page.detail).getByRole("button", { name: /^close/i })); };
    press(page.detail, "delete…");
    await asked(page.detail);
    press(page.detail, "delete it");
    expect(await screen.findByText("1218_P7150 was not all deleted: 1 of 2 rules deleted, then: the database is locked")).toBeTruthy();
  });
});
