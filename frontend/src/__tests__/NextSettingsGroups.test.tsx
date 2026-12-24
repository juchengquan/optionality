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

const groupNames = ["Needs you", "Service", "Look", "Refresh"];

describe("Settings' groups", () => {
  it("on the phone lists the four groups, and one opens under a back arrow", async () => {
    const sheet = await openSettings("phone");
    const list = within(sheet).getByRole("navigation", { name: "Settings groups" });
    const rows = within(list).getAllByRole("button");
    expect(rows.map((b) => b.textContent)).toEqual(groupNames);
    // and last, after them, the way to the reports (#554): a link, no fifth group
    const items = within(list).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual([...groupNames, "Reports"]);
    const reports = within(items.at(-1)!).getByRole("link", { name: "Reports" });
    expect(reports.getAttribute("href")).toBe("/spx/");
    expect(reports.hasAttribute("target")).toBe(false);
    // nothing of a group is shown until one is opened
    expect(within(sheet).queryByLabelText("dollar amounts")).toBeNull();

    fireEvent.click(within(list).getByRole("button", { name: "Look" }));
    expect(within(sheet).getByRole("heading", { name: "Look" })).toBeTruthy();
    expect(within(sheet).getByLabelText("dollar amounts")).toBeTruthy();
    // the button that had the focus is unmounted, so focus moves with the view: to the way back
    expect(document.activeElement).toBe(within(sheet).getByRole("button", { name: "back to Settings" }));

    fireEvent.click(within(sheet).getByRole("button", { name: "back to Settings" }));
    expect(within(sheet).getByRole("navigation", { name: "Settings groups" })).toBeTruthy();
    expect(within(sheet).queryByLabelText("dollar amounts")).toBeNull();
    // and back again to the row that opened it
    expect(document.activeElement).toBe(within(sheet).getByRole("button", { name: "Look" }));

    fireEvent.click(within(sheet).getByRole("button", { name: "Refresh" }));
    expect(within(sheet).getByLabelText("this page refreshes every")).toBeTruthy();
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
    // the reports are the header's on the desk (#554), not Settings'
    expect(within(sheet).queryAllByRole("link")).toEqual([]);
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
    expect(within(sheet).getByLabelText("this page refreshes every")).toBeTruthy();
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
    expect(within(sheet).getByText("Saved in this browser, except what's under Service.")).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull());
  });
});
