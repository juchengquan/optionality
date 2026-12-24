/** The way to the SPX reports (#554), a site of their own beside this one at `/spx/`: a link in the
 *  desk's header, and on the phone, whose header has no room, a row in Settings.
 *
 *  jsdom goes nowhere, so what a press ends in — the reports, and one Back to the book with Settings
 *  closed — is `tools/reports-link.test.mjs`', in a real browser over the real build. Here: where
 *  the links are, which presses the page takes over, and that it leaves only once the sheet's
 *  history entry has gone.
 */
import { cleanup, createEvent, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Next } from "../Next";
import { leaveFromPanel, useDismissOnBack } from "../shared/useDismissOnBack";
import { servePage } from "../testing/pageService";

let back: ReturnType<typeof vi.spyOn>;
beforeEach(() => { back = vi.spyOn(window.history, "back"); });
afterEach(() => {
  cleanup();
  back.mockRestore();
  document.cookie = "ui_arrangement=;path=/;max-age=0";
});

async function header(arrangement: "phone" | "desk", base?: string): Promise<HTMLElement> {
  servePage();
  document.cookie = `ui_arrangement=${arrangement};path=/`;
  render(<Next base={base} />);
  await waitFor(() => expect(screen.queryByText(/screen \d+[smh] ago/)).toBeTruthy());
  return document.querySelector<HTMLElement>(".nx-head")!;
}

describe("the header", () => {
  it.each(["/opt/", "/", "/opt/next"])("on the desk links to the reports right after the account, under the base %s", async (base) => {
    const head = await header("desk", base);
    const link = within(head).getByRole("link", { name: "reports" });
    // the attribute, not the resolved address: `/opt/spx/` would fall through to the book
    expect(link.getAttribute("href")).toBe("/spx/");
    expect(link.hasAttribute("target")).toBe(false);
    expect(link.previousElementSibling).toBe(within(head).getByRole("link", { name: "account" }));
    // an icon of its own: no other control of the header draws it
    const icon = (el: Element) => el.querySelector("svg")!.innerHTML;
    const others = [...head.querySelectorAll("button, a")].filter((el) => el !== link);
    expect(others.length).toBeGreaterThan(6);
    expect(others.map(icon)).not.toContain(icon(link));
  });

  it("on the phone has no link to them", async () => {
    const head = await header("phone");
    expect(within(head).getAllByRole("link").map((a) => a.getAttribute("aria-label"))).toEqual(["account"]);
  });
});

describe("a press of the phone's row", () => {
  async function row(): Promise<HTMLElement> {
    const head = await header("phone");
    fireEvent.click(within(head).getByRole("button", { name: "settings" }));
    const sheet = await screen.findByRole("dialog", { name: "Settings" });
    return within(sheet).getByRole("link", { name: "Reports" });
  }

  it("closes Settings and gives its history entry back, once however often it is pressed", async () => {
    const link = await row();
    const press = createEvent.click(link);
    fireEvent(link, press);
    fireEvent.click(link);
    expect(press.defaultPrevented, "the browser would have gone at once, over the sheet's entry").toBe(true);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull());
    expect(back).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["⌘-click", { metaKey: true }], ["Ctrl-click", { ctrlKey: true }], ["Shift-click", { shiftKey: true }],
    ["Alt-click", { altKey: true }], ["a middle click", { button: 1 }],
  ])("that is %s is the browser's own, and Settings stays open", async (_, how) => {
    const link = await row();
    const press = createEvent.click(link, how);
    fireEvent(link, press);
    expect(press.defaultPrevented).toBe(false);
    await new Promise((r) => setTimeout(r, 50));
    expect(back).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "Settings" })).toBeTruthy();
  });
});

describe("leaving from an open panel", () => {
  const popped = () => new Promise((r) => window.addEventListener("popstate", r, { once: true }));

  it("closes the panel, and goes only once its entry has been taken back", async () => {
    const close = vi.fn(), go = vi.fn();
    const { rerender } = renderHook(({ open }) => useDismissOnBack(open, close), { initialProps: { open: true } });
    const pop = popped();
    leaveFromPanel(go);
    expect(close).toHaveBeenCalledTimes(1);
    rerender({ open: false });
    expect(go, "gone over an entry still on the stack").not.toHaveBeenCalled();
    await pop;
    expect(go).toHaveBeenCalledTimes(1);
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("waits for a closing already under way, and takes nothing more back", async () => {
    const go = vi.fn();
    const { rerender } = renderHook(({ open }) => useDismissOnBack(open, () => undefined), { initialProps: { open: true } });
    const pop = popped();
    rerender({ open: false }); // Done: its back() is on its way
    expect(back).toHaveBeenCalledTimes(1);
    leaveFromPanel(go);
    expect(go).not.toHaveBeenCalled();
    await pop;
    expect(go).toHaveBeenCalledTimes(1);
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("goes, and once, where the panel's page has gone before its entry has", async () => {
    const go = vi.fn();
    const { unmount } = renderHook(() => useDismissOnBack(true, () => undefined));
    const pop = popped();
    leaveFromPanel(go);
    unmount();
    expect(go).not.toHaveBeenCalled();
    await pop;
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("goes at once with no panel open, and a later Back does not go again", async () => {
    const go = vi.fn();
    leaveFromPanel(go);
    expect(go).toHaveBeenCalledTimes(1);
    expect(back).not.toHaveBeenCalled();
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(go).toHaveBeenCalledTimes(1);
  });
});
