/** Settings' groups, drawn after Flock's Settings: a tablist of the four groups — the desk's down the
 *  left beside ONE pane (the other groups mounted but inert and transparent), the phone's across the
 *  top of the sheet, one group's card below.
 *
 *  jsdom's window is 0 wide, which is the phone; the desk is forced the way the owner forces it, by
 *  the arrangement cookie (as NextRefresh.test.tsx does).
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Next } from "../Next";
import { servePage } from "../testing/pageService";

afterEach(() => {
  cleanup();
  for (const n of ["ui_arrangement"]) document.cookie = `${n}=;path=/;max-age=0`;
});

async function openSettings(arrangement: "phone" | "desk"): Promise<HTMLElement> {
  servePage();
  if (arrangement === "desk") document.cookie = "ui_arrangement=desk;path=/";
  render(<Next />);
  await waitFor(() => expect(screen.queryByText(/screen \d+[smh] ago/)).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: "settings" }));
  return screen.findByRole("dialog", { name: "Settings" });
}

const tabNames = ["Needs you", "Service", "Look", "This device"];

describe("Settings' groups", () => {
  it("on the phone is a row of tabs over one group's card at a time", async () => {
    const sheet = await openSettings("phone");
    const tabs = within(sheet).getByRole("tablist", { name: "Settings groups" });
    expect(tabs.getAttribute("aria-orientation")).toBe("horizontal");
    const buttons = within(tabs).getAllByRole("tab");
    expect(buttons.map((b) => b.textContent)).toEqual(tabNames);
    expect(buttons.map((b) => b.getAttribute("aria-selected"))).toEqual(["true", "false", "false", "false"]);

    // the chosen group's card is the one shown; the others are in the document but hidden
    const panel = (name: string) =>
      sheet.querySelector<HTMLElement>(`[role="tabpanel"][aria-labelledby="settings-tab-${name}"]`)!;
    expect(panel("needs").hidden).toBe(false);
    expect(panel("look").hidden).toBe(true);
    // and the shown card is the one that holds it, not merely present somewhere
    expect(panel("needs").contains(within(sheet).getByTestId("needs"))).toBe(true);

    fireEvent.click(within(tabs).getByRole("tab", { name: "Look" }));
    expect(panel("look").hidden).toBe(false);
    expect(panel("needs").hidden).toBe(true);
    expect(buttons.map((b) => b.getAttribute("aria-selected"))).toEqual(["false", "false", "true", "false"]);
    // one control from this group is now in the reader's reach
    expect(within(sheet).getByRole("group", { name: "money" })).toBeTruthy();

    fireEvent.click(within(tabs).getByRole("tab", { name: "This device" }));
    expect(within(sheet).getByRole("group", { name: "refresh every" })).toBeTruthy();
  });

  it("moves along the phone's tabs by Left and Right, Home and End, and keeps one tab stop", async () => {
    const sheet = await openSettings("phone");
    const tabs = within(sheet).getByRole("tablist", { name: "Settings groups" });
    const buttons = within(tabs).getAllByRole("tab");
    const selected = () => buttons.map((b) => b.getAttribute("aria-selected"));
    const stops = () => buttons.map((b) => b.getAttribute("tabindex"));
    buttons[0]!.focus();
    expect(stops()).toEqual(["0", "-1", "-1", "-1"]);
    fireEvent.keyDown(buttons[0]!, { key: "ArrowRight" });
    expect(selected()).toEqual(["false", "true", "false", "false"]);
    expect(document.activeElement).toBe(buttons[1]);
    expect(stops()).toEqual(["-1", "0", "-1", "-1"]);
    fireEvent.keyDown(buttons[1]!, { key: "End" });
    expect(selected()).toEqual(["false", "false", "false", "true"]);
    expect(document.activeElement).toBe(buttons[3]);
    // wraps round from the last to the first, and back from the first to the last
    fireEvent.keyDown(buttons[3]!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(buttons[0]);
    fireEvent.keyDown(buttons[0]!, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(buttons[3]);
    fireEvent.keyDown(buttons[3]!, { key: "Home" });
    expect(selected()).toEqual(["true", "false", "false", "false"]);
    expect(document.activeElement).toBe(buttons[0]);
  });

  it("moves along the desk's tabs by Up and Down, Home and End", async () => {
    const sheet = await openSettings("desk");
    const tabs = within(sheet).getByRole("tablist", { name: "Settings groups" });
    const buttons = within(tabs).getAllByRole("tab");
    const selected = () => buttons.map((b) => b.getAttribute("aria-selected"));
    buttons[0]!.focus();
    fireEvent.keyDown(buttons[0]!, { key: "ArrowDown" });
    expect(selected()).toEqual(["false", "true", "false", "false"]);
    expect(document.activeElement).toBe(buttons[1]);
    fireEvent.keyDown(buttons[1]!, { key: "End" });
    expect(document.activeElement).toBe(buttons[3]);
    fireEvent.keyDown(buttons[3]!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(buttons[0]);
    fireEvent.keyDown(buttons[0]!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(buttons[3]);
    fireEvent.keyDown(buttons[3]!, { key: "Home" });
    expect(selected()).toEqual(["true", "false", "false", "false"]);
    expect(document.activeElement).toBe(buttons[0]);
  });

  it("on the desk lists the groups in a tablist down the left and draws only the chosen one", async () => {
    const sheet = await openSettings("desk");
    // the nav takes ~9rem: the sheet's own 384px default is REPLACED by the wider one, not left
    // beside it (both classes would compute 384px: the default's rule comes later in the CSS)
    expect(sheet.className).toContain("data-[side=right]:sm:max-w-lg");
    expect(sheet.className).not.toContain("data-[side=right]:sm:max-w-sm");
    const tabs = within(sheet).getByRole("tablist", { name: "Settings groups" });
    expect(tabs.getAttribute("aria-orientation")).toBe("vertical");
    const buttons = within(tabs).getAllByRole("tab");
    expect(buttons.map((b) => b.textContent)).toEqual(tabNames);
    const current = () => buttons.map((b) => b.getAttribute("aria-selected"));
    expect(current()).toEqual(["true", "false", "false", "false"]);

    const section = (name: string) =>
      sheet.querySelector<HTMLElement>(`[role="tabpanel"][aria-labelledby="settings-tab-${name}"]`)!;
    const chosen = (name: string) => section(name).hasAttribute("inert") === false;
    expect(chosen("needs")).toBe(true);
    expect(chosen("look")).toBe(false);

    fireEvent.click(within(tabs).getByRole("tab", { name: "Look" }));
    expect(chosen("look")).toBe(true);
    expect(chosen("needs")).toBe(false);
    expect(current()).toEqual(["false", "false", "true", "false"]);

    // the other groups stay MOUNTED, so a control is in the document whichever is showing
    expect(within(sheet).getByRole("group", { name: "refresh every" })).toBeTruthy();
  });

  it("ends with what is kept where and a Done that closes it", async () => {
    const sheet = await openSettings("phone");
    expect(within(sheet).getByText("Kept in this browser, except the service's sweep.")).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull());
  });
});
