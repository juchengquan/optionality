/** Editing a Monitor in place from the desk's inspector (#292), in a real layout engine, against a
 *  service that writes (`testing/editBook.ts`): every field sent, the sentence coming back as the
 *  service's with its new distance, a refusal said VISIBLY beside the field it is about, and mute,
 *  unmute and delete — delete asking first. The phone is `NextEdit.iphone.test.tsx`; the behaviour
 *  in detail is the jsdom suite's (`__tests__/NextMonitorEdit.test.tsx`).
 */
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { page, userEvent } from "vitest/browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Next } from "../Next";
import { serveEditing } from "../testing/editBook";
import { B, LEG, LEG_RULE, refusalOf } from "../testing/passedOn";
import { serveRuleEdits } from "../testing/ruleEdits";
import { settle } from "./nextBook";
import { flipMovesNothing } from "../testing/flips";

/* The page's clock, on a day before every expiry in the owner's book but the expired rule's: a rule
   past its expiry offers no unmute (#292), so a suite on the real clock would change its answers
   when December came. Only Date is faked; the page's timers run. */
beforeEach(() => { vi.setSystemTime(new Date("2026-11-10T15:00:00Z")); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const DELTA = "20261218 P7150 Δ";

async function openDesk(refuse?: Parameters<typeof serveEditing>[0]) {
  await page.viewport(1440, 900);
  const writes = serveEditing(refuse);
  render(<Next />);
  await settle();
  return writes;
}

const inspector = () => screen.getByRole("complementary", { name: /^inspector/ });

/** The delta rule under the 12-18 put spread, opened in the inspector. */
async function inspectDelta() {
  await userEvent.click(screen.getByRole("button", { name: "20261218 P7150" }));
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

describe("editing a Monitor from the inspector", () => {
  it("saves a new threshold, and the sentence comes back with the service's distance", async () => {
    const writes = await openDesk();
    const panel = await inspectDelta();
    expect(within(panel).getByText(/^\|Δ\| ≥ 0\.20 — now −0\.170, 0\.030 away$/)).toBeTruthy();
    await userEvent.click(within(panel).getByRole("button", { name: `edit ${DELTA}` }));
    const form = within(panel).getByRole("form", { name: `editing ${DELTA}` });
    await userEvent.fill(within(form).getByLabelText("threshold"), "0.3");
    // the draft follows the typing; the distance is still the saved rule's until the service says
    // drawn short (#388), and said in words
    expect(within(form).getByTestId("draft").querySelector(".nx-rule-short")!.textContent).toBe("|Δ| ≥ 0.3");
    // as typed, the short form IS its words: written once (2026-11-16)
    expect(within(form).getByTestId("draft").textContent).toBe("|Δ| ≥ 0.3");
    // ... on the rule's own line, still drawn above the form, which does not repeat it (2026-11-17)
    expect(within(panel).getByText(/^\|Δ\| ≥ 0\.20 — now −0\.170, 0\.030 away$/)).toBeTruthy();
    expect(form.textContent).not.toMatch(/as saved|0\.030/);
    await userEvent.click(within(form).getByRole("button", { name: "save" }));

    await waitFor(() => expect(within(inspector()).queryByRole("form")).toBeNull());
    expect(writes).toEqual([{ what: `PATCH /monitors/w-dec18-delta`, body: { threshold: 0.3 } }]);
    // the service's figure, from the reload: 0.3 − |−0.17|
    expect(within(inspector()).getByText(/^\|Δ\| ≥ 0\.30 — now −0\.170, 0\.130 away$/)).toBeTruthy();
    expect([...inspector().querySelectorAll(".nx-rule-short")].map((el) => el.textContent))
      .toContain("|Δ| ≥ 0.30   \u22120.170  ↑0.130");
  });

  it("sends every field it can change, as the route takes them", async () => {
    const writes = await openDesk();
    const panel = await inspectDelta();
    await userEvent.click(within(panel).getByRole("button", { name: `edit ${DELTA}` }));
    const form = within(panel).getByRole("form", { name: `editing ${DELTA}` });
    await userEvent.selectOptions(within(form).getByLabelText("what it watches"), "option_vega");
    await flipMovesNothing(form);
    await userEvent.selectOptions(within(form).getByLabelText("compare"), "signed");
    await userEvent.fill(within(form).getByLabelText("threshold"), "-0.5");
    expect(within(form).getByTestId("draft").textContent).toBe("ν ≤ -0.5");
    expect(within(form).getByTestId("draft").querySelector(".nx-rule-short")!.textContent).toBe("ν ≤ -0.5");
    await userEvent.click(within(form).getByRole("button", { name: "save" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.body).toEqual({ field: "option_vega", direction: "below", compare: "signed", threshold: -0.5 });
  });

  it("says a signed threshold of 0 beside the threshold, on screen and on top", async () => {
    const refusal = "signed threshold cannot be 0; use e.g. ±0.01";
    const writes = await openDesk((_, body) => body.threshold === 0 ? refusal : null);
    const panel = await inspectDelta();
    await userEvent.click(within(panel).getByRole("button", { name: `edit ${DELTA}` }));
    const form = within(panel).getByRole("form", { name: `editing ${DELTA}` });
    await userEvent.selectOptions(within(form).getByLabelText("compare"), "signed");
    await userEvent.fill(within(form).getByLabelText("threshold"), "0");
    await userEvent.click(within(form).getByRole("button", { name: "save" }));

    const alert = await within(form).findByRole("alert");
    expect(writes).toHaveLength(1);
    expect(alert.textContent).toBe(refusal);
    expect(visible(alert)).toBe(true);
    // beside the box it is about: straight under it, in its column
    const box = within(form).getByLabelText("threshold").getBoundingClientRect();
    const said = alert.getBoundingClientRect();
    expect(said.top).toBeGreaterThanOrEqual(box.bottom - 0.5);
    expect(said.top - box.bottom).toBeLessThan(16);
    expect(Math.abs(said.left - box.left)).toBeLessThan(2);
  });
});

describe("mute, unmute and delete from the desk", () => {
  it("mutes a rule from the inspector, and unmutes it from the muted list", async () => {
    const writes = await openDesk();
    const panel = await inspectDelta();
    await userEvent.click(within(panel).getByRole("button", { name: `mute ${DELTA}` }));
    await waitFor(() => expect(writes).toHaveLength(1));
    // the inspector went with the row; the focus is somewhere a keyboard can go on from, not the body
    await waitFor(() => expect(document.activeElement?.matches("h2, h3, h4, summary")).toBe(true));
    // muted, it leaves the table, and the inspector with it; it is in the muted list instead
    const muted = await screen.findByText(/^Muted and expired · /);
    await userEvent.click(muted);
    const list = muted.closest("details")!;
    await userEvent.click(within(list).getByRole("button", { name: `unmute ${DELTA}` }));
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes.map((w) => [w.what, w.body])).toEqual([
      ["PATCH /monitors/w-dec18-delta", { enabled: false }],
      ["PATCH /monitors/w-dec18-delta", { enabled: true }],
    ]);
  });

  it("asks before deleting, and deletes on the answer", async () => {
    const writes = await openDesk();
    const panel = await inspectDelta();
    await userEvent.click(within(panel).getByRole("button", { name: `delete ${DELTA}` }));
    const ask = within(panel).getByRole("group", { name: `delete ${DELTA}?` });
    expect(visible(ask)).toBe(true);
    expect(writes).toEqual([]);
    await userEvent.click(within(ask).getByRole("button", { name: "delete it" }));
    await waitFor(() => expect(writes).toEqual([{ what: "DELETE /monitors/w-dec18-delta", body: null }]));
    await waitFor(() => expect(screen.queryByRole("button", { name: "20261218 P7150" })).toBeNull());
  });

  it("switches a quarantined rule back on only after saying why it was switched off", async () => {
    const writes = await openDesk();
    await userEvent.click(screen.getByRole("button", { name: "20261211 C8000" }));
    const panel = inspector();
    await userEvent.click(within(panel).getByRole("button", { name: "switch 20261211 C8000 Δ back on" }));
    const ask = within(panel).getByRole("group", { name: "switch 20261211 C8000 Δ back on?" });
    expect(ask.textContent).toMatch(/the provider does not know its contract — US\.SPXW261211C8300000/);
    expect(writes).toEqual([]);
    await userEvent.click(within(ask).getByRole("button", { name: "switch it on" }));
    await waitFor(() => expect(writes).toEqual([{ what: "PATCH /monitors/q-unknown", body: { enabled: true } }]));
  });

  it("says when an expired rule is deleted, from the retention the service serves", async () => {
    await openDesk();
    await userEvent.click(await screen.findByText(/^Muted and expired · /));
    // beside its reason's label "expired", the note says the day without the word again (2026-11-17)
    const note = screen.getByText("20261106 — the service deletes it on 20261112");
    expect(note.closest("li")!.textContent!.match(/expired/g)).toHaveLength(1);
  });
});

describe("a rule's delete the service refused (#565)", () => {
  it("is said on top, and dismissed by its button or Escape with the inspector left open", async () => {
    await page.viewport(1440, 900);
    serveRuleEdits({ remove: () => [409, refusalOf(B.name)] }, [LEG]);
    render(<Next />);
    await settle();
    await userEvent.click(screen.getByRole("button", { name: "20261218 C7300" }));
    for (const way of ["button", "Escape"]) {
      await userEvent.click(within(inspector()).getByRole("button", { name: `delete ${LEG_RULE}` }));
      await userEvent.click(within(inspector()).getByRole("button", { name: "delete it" }));
      const said = await screen.findByText(`${LEG_RULE}: ${refusalOf(B.name)}`);
      await waitFor(() => expect(visible(said)).toBe(true));
      const close = said.closest('[data-slot="toast"]')!.querySelector<HTMLElement>('[data-slot="toast-close"]')!;
      if (way === "button") await userEvent.click(close);
      else { close.focus(); await userEvent.keyboard("{Escape}"); }
      await waitFor(() => expect(said.isConnected).toBe(false));
      expect(inspector()).toBeTruthy();
    }
  });
});
