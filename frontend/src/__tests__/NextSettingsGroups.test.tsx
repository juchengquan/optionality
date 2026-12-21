/** Settings' groups, drawn after Flock's Settings: the desk a tablist of them beside ONE pane (the
 *  other groups mounted but inert and transparent), the phone a list that drills into one group
 *  under a back arrow.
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

const groupNames = ["Needs you", "Service", "Look", "This device"];

describe("Settings' groups", () => {
  it("on the phone lists the four groups, and one opens under a back arrow", async () => {
    const sheet = await openSettings("phone");
    const list = within(sheet).getByRole("navigation", { name: "Settings groups" });
    const rows = within(list).getAllByRole("button");
    expect(rows.map((b) => b.textContent)).toEqual(groupNames);
    // nothing of a group is shown until one is opened
    expect(within(sheet).queryByRole("group", { name: "money" })).toBeNull();

    fireEvent.click(within(list).getByRole("button", { name: "Look" }));
    expect(within(sheet).getByRole("heading", { name: "Look" })).toBeTruthy();
    expect(within(sheet).getByRole("group", { name: "money" })).toBeTruthy();
    // the button that had the focus is unmounted, so focus moves with the view: to the way back
    expect(document.activeElement).toBe(within(sheet).getByRole("button", { name: "back to Settings" }));

    fireEvent.click(within(sheet).getByRole("button", { name: "back to Settings" }));
    expect(within(sheet).getByRole("navigation", { name: "Settings groups" })).toBeTruthy();
    expect(within(sheet).queryByRole("group", { name: "money" })).toBeNull();
    // and back again to the row that opened it
    expect(document.activeElement).toBe(within(sheet).getByRole("button", { name: "Look" }));

    fireEvent.click(within(sheet).getByRole("button", { name: "This device" }));
    expect(within(sheet).getByRole("group", { name: "refresh every" })).toBeTruthy();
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
    expect(buttons.map((b) => b.textContent)).toEqual(groupNames);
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

  it("moves along the desk's tabs by Up and Down, Home and End, and keeps one tab stop", async () => {
    const sheet = await openSettings("desk");
    const tabs = within(sheet).getByRole("tablist", { name: "Settings groups" });
    const buttons = within(tabs).getAllByRole("tab");
    const selected = () => buttons.map((b) => b.getAttribute("aria-selected"));
    const stops = () => buttons.map((b) => b.getAttribute("tabindex"));
    buttons[0]!.focus();
    expect(stops()).toEqual(["0", "-1", "-1", "-1"]);
    fireEvent.keyDown(buttons[0]!, { key: "ArrowDown" });
    expect(selected()).toEqual(["false", "true", "false", "false"]);
    expect(document.activeElement).toBe(buttons[1]);
    expect(stops()).toEqual(["-1", "0", "-1", "-1"]);
    fireEvent.keyDown(buttons[1]!, { key: "End" });
    expect(document.activeElement).toBe(buttons[3]);
    // wraps round both ways
    fireEvent.keyDown(buttons[3]!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(buttons[0]);
    fireEvent.keyDown(buttons[0]!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(buttons[3]);
    fireEvent.keyDown(buttons[3]!, { key: "Home" });
    expect(selected()).toEqual(["true", "false", "false", "false"]);
    expect(document.activeElement).toBe(buttons[0]);
  });

  it("ends with what is kept where and a Done that closes it", async () => {
    const sheet = await openSettings("phone");
    expect(within(sheet).getByText("Kept in this browser, except the service's sweep.")).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull());
  });
});
