/** Editing, closing, correcting and deleting a holding (#294), on the desk's
 *  inspector and the phone's sheet, against a service that remembers what it was sent
 *  (`testing/holdingService.ts`). Behaviour only; what the phone must MEASURE — 44pt targets, 16px
 *  boxes, nothing past the edge — is `__browser__/NextHolding.iphone.test.tsx`.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Holding, Monitor } from "../shared/api";
import { HoldingActions } from "../HoldingActions";
import { Next } from "../Next";
import { holdingService, type HoldingService } from "../testing/holdingService";
import { HOLDINGS, MONITORS, QUOTES } from "../testing/ownerBook";

const COOKIES = ["ui_arrangement", "ui_privacy", "ui_cols_combo"];
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const n of COOKIES) document.cookie = `${n}=;path=/;max-age=0`;
});

/** Noon in New York on 12 November, in the session: 01:00 on the 13th
 *  in Singapore, where the owner reads it. */
const IN_SESSION = new Date("2026-11-12T17:00:00Z");

async function open(arrangement: "desk" | "phone", service: HoldingService, privacy = false, at = IN_SESSION) {
  vi.useFakeTimers({ toFake: ["Date"], now: at });
  document.cookie = `ui_arrangement=${arrangement};path=/`;
  if (privacy) document.cookie = "ui_privacy=on;path=/";
  vi.stubGlobal("fetch", service.fetch);
  render(<Next />);
  await waitFor(() => expect(document.querySelector('[data-ref="h-ic"]')).not.toBeNull());
}

/** The holding's detail: the desk's inspector, or the phone's sheet. */
async function detail(arrangement: "desk" | "phone", id: string): Promise<HTMLElement> {
  if (arrangement === "desk") {
    const row = document.querySelector<HTMLElement>(`.nxd-row[data-ref="${id}"]`)!;
    fireEvent.click(row.querySelector(".nxd-name")!);
    return screen.getByRole("complementary", { name: /^inspector:/ });
  }
  const card = document.querySelector<HTMLElement>(`article[data-ref="${id}"]`)!;
  fireEvent.click(within(card).getAllByRole("button")[0]!);
  return screen.findByRole("dialog");
}

const typeIn = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
/** The words behind `inside`'s icon for `about`, shut again once read. */
async function noteOf(inside: HTMLElement, about: string): Promise<string> {
  const icon = within(inside).getByRole("button", { name: `about ${about}` });
  fireEvent.click(icon);
  const words = (await screen.findByRole("dialog", { name: `about ${about}` })).textContent!;
  fireEvent.click(icon);
  await waitFor(() => expect(screen.queryByRole("dialog", { name: `about ${about}` })).toBeNull());
  return words;
}
const writes = (s: HoldingService) => s.writes().map((w) => `${w.method} ${w.path}`);

/** A 4-leg condor whose Cost to close is a half-cent mid, and a long put bought for a debit whose
 *  Cost to close is NEGATIVE — selling it pays you. */
const LONG_PUT = {
  ...HOLDINGS[0]!, id: "h-long", name: "1218_LP6800", entry: -5, cost_to_close: -7.25,
  legs: [{ side: "long", option_type: "PUT", strike: 6800 }],
} as Holding;
/** The rules as `/monitors` serves them, the condor's own value rule carrying its legs and its scope:
 *  the whole of the holding it values. */
const withValueRule = () => MONITORS.map((m) => {
  const q = QUOTES.find((e) => e.id === m.id);
  const linked = q && q.positions.length > 0 ? { ...m, positions: q.positions } : m;
  return m.id === "r-ic" ? { ...linked, legs: q!.legs, scope: "all" } : linked;
}) as Monitor[];

const book = () => [
  ...HOLDINGS.map((h) => h.id === "h-ic" ? { ...h, cost_to_close: 1.225, fetched_at: "2026-11-12 23:14:05+08:00" } : h),
  LONG_PUT,
];

for (const arrangement of ["desk", "phone"] as const) {
  describe(`on the ${arrangement}`, () => {
    it("edits Entry, contracts and Opened, sending only what changed", async () => {
      const s = holdingService({ holdings: book() });
      await open(arrangement, s);
      const d = await detail(arrangement, "h-ic");
      // mounted empty, so a screen reader announces it when it fills
      expect(within(d).getByRole("status").textContent).toBe("");
      fireEvent.click(within(d).getByRole("button", { name: "edit" }));
      const form = within(d).getByRole("form", { name: "edit 1231_IC" });
      expect((within(form).getByLabelText("entry, per contract") as HTMLInputElement).value).toBe("5");
      typeIn(within(form).getByLabelText("entry, per contract"), "5.4");
      typeIn(within(form).getByLabelText("opened"), "2026-11-04");
      fireEvent.click(within(form).getByRole("button", { name: "save" }));
      await waitFor(() => expect(writes(s)).toEqual(["PATCH /positions/h-ic"]));
      expect(s.writes()[0]!.body).toEqual({ entry: 5.4, opened_at: "2026-11-04" });
      await waitFor(() => expect(s.stored.get("h-ic")!.entry).toBe(5.4));
      // said where it was saved, not in a toast that lands over the inspector's buttons
      expect(within(d).getByRole("status").textContent).toBe("saved 1231_IC");
    });

    it("says the name and the legs are not edited, and why, rather than offering boxes that do nothing", async () => {
      const s = holdingService({ holdings: book() });
      await open(arrangement, s);
      const d = await detail(arrangement, "h-ic");
      fireEvent.click(within(d).getByRole("button", { name: "edit" }));
      const form = within(d).getByRole("form", { name: "edit 1231_IC" });
      expect(within(form).queryByLabelText(/strike|name/)).toBeNull();
      expect(form.textContent).toMatch(/The name, the contracts and their sides stay as recorded/);
      const words = await noteOf(form, "what stays as recorded");
      // a wrong name is not worth the samples; delete-and-add-again is for wrong LEGS, and says the cost
      expect(words).toMatch(/Keep a wrong name: the daily samples are worth more than it\./);
      // said once: "the service does not edit them" repeated "stay as recorded", and the quantities
      // are the fields just above the note (2026-11-17)
      expect(form.textContent + words).not.toMatch(/does not edit them|cannot be changed|corrected above/);
      expect(words).toMatch(/A wrong strike or side is a different holding: delete it and add it again — which deletes its daily samples for good/);
      expect(words).toMatch(/its 1 rule is kept/);
      expect(form.textContent + words).not.toMatch(/Recorded wrongly\? Delete it/);
    });

    it("corrects a leg's quantity, previewing what changes and saying what becomes of the samples (#359)", async () => {
      const s = holdingService({ holdings: book(), monitors: withValueRule() });
      await open(arrangement, s);
      const d = await detail(arrangement, "h-ic");
      fireEvent.click(within(d).getByRole("button", { name: "edit" }));
      const form = within(d).getByRole("form", { name: "edit 1231_IC" });
      const qty = within(form).getByRole("group", { name: "quantity of each leg" });
      const putQty = within(qty).getByLabelText("quantity, short PUT 6300") as HTMLInputElement;
      expect(putQty.value).toBe("1");
      // nothing to preview until a quantity differs
      expect(within(qty).queryByRole("group", { name: "what the correction changes" })).toBeNull();
      typeIn(putQty, "2");
      const change = await within(qty).findByRole("group", { name: "what the correction changes" });
      // the service's payoff, per contract, before and after: nothing is worked out here
      await waitFor(() => expect(s.sent.filter((w) => w.path === "/positions/payoff")).toHaveLength(2));
      const asked = s.sent.filter((w) => w.path === "/positions/payoff").map((w) => w.body as { legs: { qty?: number }[] });
      expect(asked.map((b) => b.legs.map((l) => l.qty ?? 1))).toEqual([[1, 1, 1, 1], [1, 1, 2, 1]]);
      await waitFor(() => expect(change.textContent).toMatch(/max loss/));
      // worded from the rules the page has: 1231_IC values the whole condor, so it follows
      expect(qty.textContent).toMatch(/1231_IC values the whole structure, so it takes the new quantities and starts unrung/);
      expect(await noteOf(qty, "correcting a quantity")).toMatch(/daily samples are kept as they are/);
      fireEvent.click(within(form).getByRole("button", { name: "save" }));
      await waitFor(() => expect(writes(s)).toEqual(["PATCH /positions/h-ic"]));
      // ...and said after it from what the service answered, with the rule's editor to rename it
      await waitFor(() => expect(within(d).getByRole("status").textContent)
        .toBe("saved 1231_IC · 1231_IC took the new quantities and starts unrung"));
      const renames = within(d).getByRole("group", { name: "rename the rules that followed" });
      expect(renames.textContent).toMatch(/Its alarms still call it 1231_IC/);
      expect(within(renames).getByRole("button", { name: /^edit / })).toBeTruthy();
      expect(s.writes()[0]!.body).toEqual({ legs: [
        { side: "short", option_type: "CALL", strike: 7400 }, { side: "long", option_type: "CALL", strike: 7450 },
        { side: "short", option_type: "PUT", strike: 6300, qty: 2 }, { side: "long", option_type: "PUT", strike: 6250 },
      ] });
    });

    it("says no rule's legs change where no rule values the structure whole", async () => {
      const s = holdingService({ holdings: book() });
      await open(arrangement, s);
      const d = await detail(arrangement, "h-ic");
      fireEvent.click(within(d).getByRole("button", { name: "edit" }));
      const qty = within(d).getByRole("group", { name: "quantity of each leg" });
      typeIn(within(qty).getByLabelText("quantity, short PUT 6300"), "2");
      expect(qty.textContent).toMatch(/No rule values this structure as a whole, so no rule's legs change/);
      expect(qty.textContent).not.toMatch(/takes the new quantities/);
      fireEvent.click(within(d).getByRole("button", { name: "save" }));
      await waitFor(() => expect(within(d).getByRole("status").textContent).toBe("saved 1231_IC"));
      expect(within(d).queryByRole("group", { name: "rename the rules that followed" })).toBeNull();
    });

    it("says a refusal that is not about the quantities where other refusals go", async () => {
      const s = holdingService({ holdings: book() });
      await open(arrangement, s);
      const d = await detail(arrangement, "h-ic");
      fireEvent.click(within(d).getByRole("button", { name: "edit" }));
      const form = within(d).getByRole("form", { name: "edit 1231_IC" });
      const qty = within(form).getByRole("group", { name: "quantity of each leg" });
      s.refuse.set("PATCH /positions/h-ic", { status: 404, detail: "position not found" });
      typeIn(within(qty).getByLabelText("quantity, short PUT 6300"), "2");
      fireEvent.click(within(form).getByRole("button", { name: "save" }));
      await waitFor(() => expect(within(form).getByRole("alert").textContent).toBe("position not found"));
      expect(within(qty).queryByRole("alert")).toBeNull();
    });

    it("refuses a quantity beside the quantities, and shows the service's refusal there too", async () => {
      const s = holdingService({ holdings: book() });
      await open(arrangement, s);
      const d = await detail(arrangement, "h-ic");
      fireEvent.click(within(d).getByRole("button", { name: "edit" }));
      const form = within(d).getByRole("form", { name: "edit 1231_IC" });
      const qty = within(form).getByRole("group", { name: "quantity of each leg" });
      typeIn(within(qty).getByLabelText("quantity, short PUT 6300"), "11");
      fireEvent.click(within(form).getByRole("button", { name: "save" }));
      expect(within(qty).getByRole("alert").textContent).toBe("short PUT 6300: a quantity is a whole number from 1 to 10");
      expect(writes(s)).toEqual([]);

      s.refuse.set("PATCH /positions/h-ic", { status: 422, detail: "position '1231_IC' is closed: a leg's quantity is corrected only while it is held" });
      typeIn(within(qty).getByLabelText("quantity, short PUT 6300"), "2");
      fireEvent.click(within(form).getByRole("button", { name: "save" }));
      await waitFor(() => expect(within(qty).getByRole("alert").textContent).toMatch(/is closed/));
    });

    it("prefills the Exit with the served Cost to close and the day with New York's, and posts it", async () => {
      const s = holdingService({ holdings: book() });
      await open(arrangement, s);
      const d = await detail(arrangement, "h-ic");
      fireEvent.click(within(d).getByRole("button", { name: "close…" }));
      const form = within(d).getByRole("form", { name: "close 1231_IC" });
      const exit = within(form).getByLabelText("exit, per contract") as HTMLInputElement;
      expect(Number(exit.value)).toBe(1.225);
      expect((within(form).getByLabelText("closed on") as HTMLInputElement).value).toBe("2026-11-12");
      fireEvent.click(within(form).getByRole("button", { name: "close it" }));
      await waitFor(() => expect(writes(s)).toEqual(["POST /positions/h-ic/close"]));
      expect(s.writes()[0]!.body).toEqual({ exit: 1.225, closed_on: "2026-11-12" });
      expect(s.stored.get("h-ic")!.exit).toBe(1.225);
    });

    it("keeps a long's negative Cost to close negative, and stores an edited Exit as typed", async () => {
      const s = holdingService({ holdings: book() });
      await open(arrangement, s);
      const d = await detail(arrangement, "h-long");
      fireEvent.click(within(d).getByRole("button", { name: "close…" }));
      const form = within(d).getByRole("form", { name: "close 1218_LP6800" });
      const exit = within(form).getByLabelText("exit, per contract") as HTMLInputElement;
      expect(Number(exit.value)).toBe(-7.25);
      typeIn(exit, "-7.4");
      fireEvent.click(within(form).getByRole("button", { name: "close it" }));
      await waitFor(() => expect(s.stored.get("h-long")!.closed_on).toBe("2026-11-12"));
      expect(s.writes()[0]!.body).toEqual({ exit: -7.4, closed_on: "2026-11-12" });
      expect(s.stored.get("h-long")!.exit).toBe(-7.4);
    });

    it("takes a closed holding off the live view at once, and says what it made and where its Monitors went", async () => {
      const extra = {
        ...MONITORS.find((m) => m.id === "r-ic")!, id: "r-ic-put", code: "US.SPXW261231P6300000",
        positions: [{ id: "h-ic", name: "1231_IC" }],
      } as Monitor;
      const s = holdingService({
        holdings: book(), handTo: { "r-ic-put": { id: "h-roll", name: "1231_P6300_roll" } },
        monitors: [...MONITORS.map((m) => m.id === "r-ic" ? { ...m, positions: [{ id: "h-ic", name: "1231_IC" }] } : m), extra],
      });
      await open(arrangement, s);
      // a poll asked before the close and answered after it still lists the holding
      s.stale.values = true;
      const d = await detail(arrangement, "h-ic");
      fireEvent.click(within(d).getByRole("button", { name: "close…" }));
      const form = within(d).getByRole("form", { name: "close 1231_IC" });
      typeIn(within(form).getByLabelText("exit, per contract"), "1.5");
      fireEvent.click(within(form).getByRole("button", { name: "close it" }));

      const result = await screen.findByRole("region", { name: "closed 1231_IC" });
      expect(document.querySelector('[data-ref="h-ic"]')).toBeNull();
      // (5 − 1.5) × 2 contracts, as the service answered it
      expect(within(result).getByTestId("realized").textContent).toBe("7 pts");
      expect(await noteOf(result, "made")).toMatch(/^Points, Entry less Exit across the contracts held/);
      expect(await noteOf(result, "correcting the close")).toMatch(/the holding and its samples are kept either way/);
      const fates = within(result).getAllByRole("listitem").map((li) => li.textContent);
      expect(fates).toEqual([
        expect.stringMatching(/switched off — holding closed$/),
        expect.stringMatching(/handed to 1231_P6300_roll$/),
      ]);
      // read back from the service after the close, not inferred
      const after = s.sent.findIndex((x) => x.method === "POST");
      expect(s.sent.slice(after).some((x) => x.method === "GET" && x.path === "/monitors")).toBe(true);
      // and it stays off the live view when the next poll still lists it
      await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
      expect(document.querySelector('[data-ref="h-ic"]')).toBeNull();
    });

    it("corrects a mistyped close from the result, by PATCH, and says what it now made", async () => {
      const s = holdingService({ holdings: book() });
      await open(arrangement, s);
      const d = await detail(arrangement, "h-ic");
      fireEvent.click(within(d).getByRole("button", { name: "close…" }));
      fireEvent.click(within(within(d).getByRole("form", { name: "close 1231_IC" })).getByRole("button", { name: "close it" }));
      const result = await screen.findByRole("region", { name: "closed 1231_IC" });
      const fix = within(result).getByRole("form", { name: "correct the close of 1231_IC" });
      expect((within(fix).getByLabelText("exit, per contract") as HTMLInputElement).value).toBe("1.225");
      typeIn(within(fix).getByLabelText("exit, per contract"), "1.1");
      typeIn(within(fix).getByLabelText("closed on"), "2026-11-11");
      fireEvent.click(within(fix).getByRole("button", { name: "Save correction" }));
      await waitFor(() => expect(within(result).getByTestId("realized").textContent).toBe("7.8 pts"));
      expect(s.writes().at(-1)).toEqual({ method: "PATCH", path: "/positions/h-ic", body: { exit: 1.1, closed_on: "2026-11-11" } });
      expect(within(result).getByText(/closed on 20261111/)).toBeTruthy();
    });

    it("asks before deleting, says the samples go with it, and offers closing instead", async () => {
      const s = holdingService({ holdings: book() });
      await open(arrangement, s);
      // a poll asked before the delete and answered after it still lists the holding
      s.stale.values = true;
      const d = await detail(arrangement, "h-ic");
      fireEvent.click(within(d).getByRole("button", { name: "delete…" }));
      const ask = within(d).getByRole("group", { name: "delete 1231_IC?" });
      expect(ask.textContent).toMatch(/daily samples are deleted with it/);
      expect(ask.textContent).toMatch(/cannot be re-entered/);
      expect(ask.textContent).toMatch(/If this was a real trade, closing keeps all of it\./);
      // "close it instead" is the button's, said once (2026-11-17)
      expect(ask.textContent!.match(/close it instead/g)).toHaveLength(1);
      expect(within(ask).getByRole("button", { name: "close it instead" })).toBeTruthy();
      expect(writes(s)).toEqual([]);
      fireEvent.click(within(ask).getByRole("button", { name: "keep it" }));
      expect(within(d).queryByRole("group", { name: "delete 1231_IC?" })).toBeNull();
      expect(writes(s)).toEqual([]);

      fireEvent.click(within(d).getByRole("button", { name: "delete…" }));
      fireEvent.click(within(within(d).getByRole("group", { name: "delete 1231_IC?" })).getByRole("button", { name: "delete it" }));
      await waitFor(() => expect(writes(s)).toEqual(["DELETE /positions/h-ic"]));
      await waitFor(() => expect(document.querySelector('[data-ref="h-ic"]')).toBeNull());
      // and it stays off the live view when the re-read still lists it
      await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
      expect(document.querySelector('[data-ref="h-ic"]')).toBeNull();
    });

    it("says how old the Cost to close it starts at is, and links the sign's words to the box", async () => {
      const s = holdingService({ holdings: book() });
      await open(arrangement, s);
      const d = await detail(arrangement, "h-ic");
      fireEvent.click(within(d).getByRole("button", { name: "close…" }));
      const exit = within(d).getByLabelText("exit, per contract");
      const hint = document.getElementById(exit.getAttribute("aria-describedby") ?? "")!;
      // the sign in short stays in sight, since a wrong one is a wrong record; the rest is behind the icon
      expect(hint.textContent).toMatch(/^\+ when closing cost you, − when it paid you\./);
      expect(hint.textContent).toMatch(/Starts at the Cost to close as last valued, at Thu 20261112 23:14:05 SGT/);
      expect(hint.textContent).not.toMatch(/Cost to close now/);
      const form = within(d).getByRole("form", { name: "close 1231_IC" });
      expect(await noteOf(form, "exit, per contract")).toMatch(/signed like the Cost to close.*a long sold.*Blank if you do not know it/);
    });

    it("says in short what a close does, the rest behind an icon, and keeps the form through its Escape", async () => {
      const s = holdingService({ holdings: book() });
      await open(arrangement, s);
      const d = await detail(arrangement, "h-ic");
      fireEvent.click(within(d).getByRole("button", { name: "close…" }));
      const form = within(d).getByRole("form", { name: "close 1231_IC" });
      expect(form.textContent).toMatch(/Kept with its samples; its rules are handed on or switched off/);
      expect(form.textContent).not.toMatch(/still holds its contracts|the New York trading day/);
      expect(await noteOf(form, "closed on")).toBe("the New York trading day");
      typeIn(within(form).getByLabelText("exit, per contract"), "1.25");
      fireEvent.click(within(form).getByRole("button", { name: "about closing" }));
      const note = await screen.findByRole("dialog", { name: "about closing" });
      expect(note.textContent).toMatch(/handed to an open holding that still holds its contracts, or switched off/);
      // the note's Escape, from inside it: the form, and what was typed in it, stays
      fireEvent.keyDown(note, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "about closing" })).toBeNull());
      expect((within(d).getByLabelText("exit, per contract") as HTMLInputElement).value).toBe("1.25");
      // ...and from its icon, which holds the focus while it is open on some browsers
      const icon = within(form).getByRole("button", { name: "about closing" });
      fireEvent.click(icon);
      await screen.findByRole("dialog", { name: "about closing" });
      fireEvent.keyDown(icon, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "about closing" })).toBeNull());
      expect((within(d).getByLabelText("exit, per contract") as HTMLInputElement).value).toBe("1.25");
      // with no note open, it is the form's again
      fireEvent.keyDown(icon, { key: "Escape" });
      expect(within(d).queryByRole("form", { name: "close 1231_IC" })).toBeNull();
    });

    it("sends one close however fast the button is pressed twice", async () => {
      const s = holdingService({ holdings: book() });
      await open(arrangement, s);
      const d = await detail(arrangement, "h-ic");
      fireEvent.click(within(d).getByRole("button", { name: "close…" }));
      const form = within(d).getByRole("form", { name: "close 1231_IC" });
      fireEvent.submit(form);
      fireEvent.submit(form);
      await screen.findByRole("region", { name: "closed 1231_IC" });
      expect(writes(s)).toEqual(["POST /positions/h-ic/close"]);
    });

    it("sends one correction however fast it is pressed twice, and announces it in a live region", async () => {
      const s = holdingService({ holdings: book() });
      await open(arrangement, s);
      const d = await detail(arrangement, "h-ic");
      fireEvent.click(within(d).getByRole("button", { name: "close…" }));
      fireEvent.click(within(within(d).getByRole("form", { name: "close 1231_IC" })).getByRole("button", { name: "close it" }));
      const result = await screen.findByRole("region", { name: "closed 1231_IC" });
      const fix = within(result).getByRole("form", { name: "correct the close of 1231_IC" });
      // mounted empty, so a screen reader announces it when it fills
      expect(within(fix).getByRole("status").textContent).toBe("");
      typeIn(within(fix).getByLabelText("exit, per contract"), "1.3");
      fireEvent.submit(fix);
      fireEvent.submit(fix);
      await waitFor(() => expect(within(fix).getByRole("status").textContent).toBe("corrected"));
      expect(writes(s)).toEqual(["POST /positions/h-ic/close", "PATCH /positions/h-ic"]);
    });

    it("shows Entry and Exit as stored, not rounded to the cent", async () => {
      const s = holdingService({ holdings: book() });
      await open(arrangement, s);
      const d = await detail(arrangement, "h-ic");
      fireEvent.click(within(d).getByRole("button", { name: "close…" }));
      fireEvent.click(within(within(d).getByRole("form", { name: "close 1231_IC" })).getByRole("button", { name: "close it" }));
      const result = await screen.findByRole("region", { name: "closed 1231_IC" });
      expect(result.textContent).toMatch(/entry 5 → exit 1\.225/);
    });

    it("keeps each close's account, and its correction, until its own Done", async () => {
      const s = holdingService({ holdings: book() });
      await open(arrangement, s);
      let d = await detail(arrangement, "h-ic");
      fireEvent.click(within(d).getByRole("button", { name: "close…" }));
      fireEvent.click(within(within(d).getByRole("form", { name: "close 1231_IC" })).getByRole("button", { name: "close it" }));
      const first = await screen.findByRole("region", { name: "closed 1231_IC" });
      typeIn(within(first).getByLabelText("exit, per contract"), "1.3");
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "1231_IC" })).toBeNull());
      d = await detail(arrangement, "h-calls");
      fireEvent.click(within(d).getByRole("button", { name: "close…" }));
      fireEvent.click(within(within(d).getByRole("form", { name: "close 1218_C7300" })).getByRole("button", { name: "close it" }));
      const second = await screen.findByRole("region", { name: "closed 1218_C7300" });
      const again = screen.getByRole("region", { name: "closed 1231_IC" });
      expect((within(again).getByLabelText("exit, per contract") as HTMLInputElement).value).toBe("1.3");
      fireEvent.click(within(second).getByRole("button", { name: "Done" }));
      expect(screen.queryByRole("region", { name: "closed 1218_C7300" })).toBeNull();
      expect(screen.getByRole("region", { name: "closed 1231_IC" })).toBeTruthy();
    });

    it("offers the close from the delete question", async () => {
      const s = holdingService({ holdings: book() });
      await open(arrangement, s);
      const d = await detail(arrangement, "h-ic");
      fireEvent.click(within(d).getByRole("button", { name: "delete…" }));
      fireEvent.click(within(within(d).getByRole("group", { name: "delete 1231_IC?" })).getByRole("button", { name: "close it instead" }));
      expect(within(d).getByRole("form", { name: "close 1231_IC" })).toBeTruthy();
    });

    it("says a refusal in the form, and keeps what was typed", async () => {
      const s = holdingService({ holdings: book() });
      s.refuse.set("POST /positions/h-ic/close", { status: 422, detail: "closed on 2026-11-02, before it was opened on 2026-11-03" });
      await open(arrangement, s);
      const d = await detail(arrangement, "h-ic");
      fireEvent.click(within(d).getByRole("button", { name: "close…" }));
      const form = within(d).getByRole("form", { name: "close 1231_IC" });
      typeIn(within(form).getByLabelText("closed on"), "2026-11-02");
      fireEvent.click(within(form).getByRole("button", { name: "close it" }));
      expect((await within(form).findByRole("alert")).textContent).toBe("closed on 2026-11-02, before it was opened on 2026-11-03");
      expect((within(form).getByLabelText("closed on") as HTMLInputElement).value).toBe("2026-11-02");
      expect(document.querySelector('[data-ref="h-ic"]')).not.toBeNull();
    });

    it("hides the contract count under privacy, and what the close made across the contracts", async () => {
      const s = holdingService({ holdings: book() });
      await open(arrangement, s, true);
      const d = await detail(arrangement, "h-ic");
      fireEvent.click(within(d).getByRole("button", { name: "edit" }));
      expect(within(d).getByLabelText("contracts").classList.contains("nx-private")).toBe(true);
      fireEvent.click(within(d).getByRole("button", { name: "close…" }));
      fireEvent.click(within(within(d).getByRole("form", { name: "close 1231_IC" })).getByRole("button", { name: "close it" }));
      const result = await screen.findByRole("region", { name: "closed 1231_IC" });
      expect(within(result).getByTestId("realized").textContent).toBe("••• pts");
      expect(result.textContent).not.toMatch(/×2/);
    });
  });
}

describe("the day a close starts at", () => {
  /** 01:00 UTC on the 13th: 20:00 on the 12th in New York, where a close is dated. */
  const NY_EVENING = new Date("2026-11-13T01:00:00Z");

  it("is New York's day, not UTC's", async () => {
    const s = holdingService({ holdings: book() });
    await open("desk", s, false, NY_EVENING);
    const d = await detail("desk", "h-ic");
    fireEvent.click(within(d).getByRole("button", { name: "close…" }));
    fireEvent.click(within(within(d).getByRole("form", { name: "close 1231_IC" })).getByRole("button", { name: "close it" }));
    await waitFor(() => expect(writes(s)).toEqual(["POST /positions/h-ic/close"]));
    expect(s.writes()[0]!.body).toEqual({ exit: 1.225, closed_on: "2026-11-12" });
  });

  it("is the expiry for a holding that expired before today, with a hint for a worthless one and no prefill", async () => {
    const expired = { ...LONG_PUT, id: "h-old", name: "1106_P6000", strike_date: "2026-11-06", cost_to_close: null };
    const s = holdingService({ holdings: [...book(), expired as Holding] });
    await open("desk", s, false, NY_EVENING);
    let d = await detail("desk", "h-old");
    fireEvent.click(within(d).getByRole("button", { name: "close…" }));
    let form = within(d).getByRole("form", { name: "close 1106_P6000" });
    // blank is unknown (ADR 0022): 0 is offered in words, never typed for the owner
    expect((within(form).getByLabelText("exit, per contract") as HTMLInputElement).value).toBe("");
    expect(form.textContent).toMatch(/expired worthless\? type 0/i);
    fireEvent.click(within(form).getByRole("button", { name: "close it" }));
    await waitFor(() => expect(writes(s)).toEqual(["POST /positions/h-old/close"]));
    expect(s.writes()[0]!.body).toEqual({ exit: null, closed_on: "2026-11-06" });
    // and no hint on one still to expire
    await screen.findByRole("region", { name: "closed 1106_P6000" });
    d = await detail("desk", "h-ic");
    fireEvent.click(within(d).getByRole("button", { name: "close…" }));
    form = within(d).getByRole("form", { name: "close 1231_IC" });
    expect(form.textContent).not.toMatch(/expired worthless/i);
  });
});

describe("on the desk's inspector", () => {
  it("cancels a form with Escape and keeps the inspector open, the focus back on its button", async () => {
    const s = holdingService({ holdings: book() });
    await open("desk", s);
    const d = await detail("desk", "h-ic");
    const edit = within(d).getByRole("button", { name: "edit" });
    fireEvent.click(edit);
    const entry = within(d).getByLabelText("entry, per contract");
    expect(document.activeElement).toBe(entry);
    fireEvent.keyDown(entry, { key: "Escape" });
    expect(within(d).queryByRole("form", { name: "edit 1231_IC" })).toBeNull();
    expect(screen.getByRole("complementary", { name: /^inspector:/ })).toBeTruthy();
    expect(document.activeElement).toBe(edit);
  });

  it("puts the focus on the result after a close", async () => {
    const s = holdingService({ holdings: book() });
    await open("desk", s);
    const d = await detail("desk", "h-ic");
    fireEvent.click(within(d).getByRole("button", { name: "close…" }));
    fireEvent.click(within(within(d).getByRole("form", { name: "close 1231_IC" })).getByRole("button", { name: "close it" }));
    const result = await screen.findByRole("region", { name: "closed 1231_IC" });
    await waitFor(() => expect(document.activeElement).toBe(within(result).getByRole("heading", { name: "Closed 1231_IC" })));
    fireEvent.click(within(result).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("region", { name: "closed 1231_IC" })).toBeNull();
  });
});

describe("the quantity's preview, under a poll (#359's review)", () => {
  it("asks the payoff route once for a correction, not again each time a poll serves the holding anew", async () => {
    const s = holdingService({ holdings: book() });
    vi.stubGlobal("fetch", s.fetch);
    const h = book().find((x) => x.id === "h-ic")!;
    const writes = { edited: () => {}, closed: () => {}, deleted: () => {} };
    const draw = (holding: Holding) =>
      <HoldingActions holding={holding} monitors={[]} rules={[]} privacy={false} writes={writes} />;
    const { rerender } = render(draw(h));
    fireEvent.click(screen.getByRole("button", { name: "edit" }));
    typeIn(screen.getByLabelText("quantity, short PUT 6300"), "2");
    await waitFor(() => expect(screen.getByRole("group", { name: "what the correction changes" }).textContent).toMatch(/max loss/));
    const asked = () => s.sent.filter((w) => w.path === "/positions/payoff").length;
    expect(asked()).toBe(2);
    // a poll: the same holding, every leg equal, none of them the same object
    for (let i = 0; i < 3; i++) {
      rerender(draw({ ...h, legs: h.legs.map((l) => ({ ...l })) }));
      await act(() => new Promise((r) => setTimeout(r, 250)));
    }
    expect(asked(), "a POST per poll for nothing").toBe(2);
  });
});
