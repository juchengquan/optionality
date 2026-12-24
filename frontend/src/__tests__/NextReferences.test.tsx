/** The References — a pill per name since 2026-12-17, a strip before — and the Settings panel that
 *  keeps them (ADR 0018), carried from `References.test.tsx` (#337), which held them against the old
 *  page's `App` until #301 deleted both. A slow source is `NextSlowReferences.test.tsx`'s; the
 *  References outside the session, `NextPage`'s.
 *
 *  Both arrangements: Settings is the desk's side panel and the phone's sheet, and the pills sit on
 *  both. 10:00 New York on a Tuesday, in session, where the References are polled.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SOURCES } from "backend/schemas";

import type { Reference } from "../shared/api";
import { Next } from "../Next";
import { servePage, SPX_REFERENCE as SPX, type PageService } from "../testing/pageService";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.cookie = "ui_arrangement=;path=/;max-age=0";
});

const arrangements = ["phone", "desk"] as const;
type Arrangement = (typeof arrangements)[number];

async function open(arrangement: Arrangement, references: Reference[]): Promise<PageService> {
  const svc = servePage(references);
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-10T15:00:00Z") });
  if (arrangement === "desk") document.cookie = "ui_arrangement=desk;path=/";
  render(<Next />);
  await waitFor(() => expect(document.querySelector('[data-ref="w-dec18"]')).toBeTruthy());
  await waitFor(() => expect(svc.count("/references")).toBe(1));
  return svc;
}

const strip = () => document.querySelector(".nx .nx-pills");
const drain = () => new Promise((r) => setTimeout(r, 50));

/** The References panel in Settings: the desk's side panel, or the phone's sheet (#410). */
async function panel(_arrangement: Arrangement): Promise<HTMLElement> {
  fireEvent.click(screen.getByRole("button", { name: "settings" }));
  const sheet = await screen.findByRole("dialog", { name: "Settings" });
  reveal(sheet, "Service");
  return screen.findByTestId("references");
}

/** Reaches a group's controls: the desk lists the groups as tabs beside every mounted pane, the
 *  phone lists them as rows that open one group at a time. */
function reveal(scope: HTMLElement, name: string) {
  const tab = within(scope).queryByRole("tab", { name });
  if (tab) fireEvent.click(tab);
  else fireEvent.click(within(scope).getByRole("button", { name }));
}

describe.each(arrangements)("on the %s, the strip", (arrangement) => {
  it("draws the figure the poll brought back", async () => {
    await open(arrangement, [SPX]);
    await waitFor(() => expect(strip()).toBeTruthy());
    // the reading's whole words are its pill's name, the figure drawn in it
    expect(within(strip() as HTMLElement).getByRole("button", { name: /^SPX \(moomoo\) 7587\.30/ })).toBeTruthy();
    expect(within(strip() as HTMLElement).getByText("7587.30")).toBeTruthy();
  });

  it("sits with the status line, above what needs you, quiet beside it (the owner, 2026-12-17)", async () => {
    // furniture by design, and a pill rather than a line now: the needs-you line under it is the one
    // that appears, and stays the conspicuous one by its bar and colours. The owner's book has two
    // rules that fired, so the line has something to say.
    await open(arrangement, [SPX]);
    await waitFor(() => expect(strip()).toBeTruthy());
    // on the desk the rows say it, highlighted, and no line does (the owner, 2026-12-24)
    const needs = screen.queryByRole("status", { name: "needs you" });
    expect(needs !== null).toBe(arrangement === "phone");
    if (needs) expect(needs.compareDocumentPosition(strip()!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    // on the desk on the status line's first row, in the header; on the phone under the status line
    const status = document.querySelector(".nx-status")!;
    if (arrangement === "desk") expect(status.querySelector(".nx-status-main")!.contains(strip())).toBe(true);
    else expect(status.compareDocumentPosition(strip()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("stays away entirely while nothing is kept", async () => {
    await open(arrangement, []);
    await drain();
    expect(strip()).toBeNull();
  });

  it("goes away rather than showing figures it cannot vouch for", async () => {
    // a refusal here must neither blank the book nor leave a stale index level reading as current
    const svc = await open(arrangement, [SPX]);
    await waitFor(() => expect(strip()?.textContent).toContain("7587.30"));
    svc.refuse.add("/references");
    fireEvent.click(document.querySelector('[aria-label="refresh now"]')!);
    await waitFor(() => expect(svc.count("/references")).toBe(2));
    await waitFor(() => expect(strip()).toBeNull());
    // and the page is not claiming a failed poll: the book's own figures arrived
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.body.textContent).not.toMatch(/502|references failed/);
    expect(document.querySelector('[data-ref="w-dec18"]')).toBeTruthy();
  });
});

describe.each(arrangements)("on the %s, keeping one", (arrangement) => {
  it("posts the code, the label and the source", async () => {
    const svc = await open(arrangement, []);
    const refs = await panel(arrangement);
    fireEvent.change(within(refs).getByLabelText("code"), { target: { value: "US.SPY" } });
    fireEvent.change(within(refs).getByLabelText("name (optional)"), { target: { value: "SPX" } });
    fireEvent.change(within(refs).getByLabelText("source"), { target: { value: "ibkr" } });
    fireEvent.click(within(refs).getByRole("button", { name: "add reference" }));
    await waitFor(() => expect(svc.writes).toHaveLength(1));
    expect(svc.writes[0]).toEqual({
      what: "POST /references", body: { code: "US.SPY", label: "SPX", source: "ibkr" },
    });
    // and it is listed once the service says it is kept
    await waitFor(() => expect(within(refs).getByText(/SPX \(ibkr\)/)).toBeTruthy());
  });

  it("sends no label where that box was left alone, and the default source", async () => {
    // the label is absent rather than null or empty — the service reads a missing one as "the
    // code is its own name". The source is never absent: it is required, and defaults to moomoo
    const svc = await open(arrangement, []);
    const refs = await panel(arrangement);
    fireEvent.change(within(refs).getByLabelText("code"), { target: { value: "US.QQQ" } });
    fireEvent.click(within(refs).getByRole("button", { name: "add reference" }));
    await waitFor(() => expect(svc.writes).toHaveLength(1));
    expect(svc.writes[0]!.body).toEqual({ code: "US.QQQ", source: "moomoo" });
  });

  it("offers exactly the vendors the backend knows about", async () => {
    // the schema's list, not the component's: a vendor added beside its client reaches this box
    // with nobody editing a form, and one removed leaves it
    await open(arrangement, []);
    const refs = await panel(arrangement);
    const select = within(refs).getByLabelText("source") as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.value)).toEqual([...SOURCES]);
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual([...SOURCES]);
  });

  it("states the reason a kept Reference has no figure, which the strip only hints at", async () => {
    await open(arrangement, [{
      ...SPX, code: "US..SPX", figure: null, field: null, change: null, name: null,
      error: "snapshot API failed: US stock indices are not supported",
    }]);
    const refs = await panel(arrangement);
    await waitFor(() => expect(refs.textContent).toContain("US stock indices are not supported"));
  });

  it("offers to remove one, and asks first", async () => {
    const svc = await open(arrangement, [SPX]);
    const refs = await panel(arrangement);
    fireEvent.click(await within(refs).findByRole("button", { name: "remove" }));
    // the confirmation, because nothing here is removed by a misclick
    const confirm = within(await screen.findByRole("alertdialog"));
    expect(confirm.getByText(/Delete SPX \(moomoo\)\?/)).toBeTruthy();
    expect(svc.writes).toEqual([]);
    // the action, then the safe answer, in the page's words for every question (part H)
    expect(confirm.getAllByRole("button").map((b) => b.textContent)).toEqual(["delete it", "keep it"]);
    fireEvent.click(confirm.getByRole("button", { name: "delete it" }));
    await waitFor(() => expect(svc.writes).toEqual([{ what: "DELETE /references/r1", body: null }]));
    // and the list is the service's again: nothing kept
    await waitFor(() => expect(refs.textContent).toContain("none yet"));
  });
});
