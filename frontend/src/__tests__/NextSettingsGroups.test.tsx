/** Settings' groups, drawn after Flock's Settings: the desk a nav of them beside ONE pane (the other
 *  groups mounted but inert and transparent), the phone every group stacked under its heading.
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

const headings = (sheet: HTMLElement) =>
  [...sheet.querySelectorAll(".nx-settings-stack > section > h3")].map((h) => h.textContent);

describe("Settings' groups", () => {
  it("on the phone stacks every group under its heading, all controls there at once", async () => {
    const sheet = await openSettings("phone");
    expect(headings(sheet)).toEqual(["Needs you", "Service", "Look", "This device"]);
    // one control from a different group each: nothing is behind a tap
    expect(within(sheet).getByRole("group", { name: "money" })).toBeTruthy();
    expect(within(sheet).getByRole("group", { name: "refresh every" })).toBeTruthy();
    expect(within(sheet).getByTestId("needs")).toBeTruthy();
  });

  it("on the desk lists the groups in a nav and draws only the chosen one", async () => {
    const sheet = await openSettings("desk");
    // the nav takes ~9rem: the sheet's own 384px default is REPLACED by the wider one, not left
    // beside it (both classes would compute 384px: the default's rule comes later in the CSS)
    expect(sheet.className).toContain("data-[side=right]:sm:max-w-lg");
    expect(sheet.className).not.toContain("data-[side=right]:sm:max-w-sm");
    const nav = within(sheet).getByRole("navigation", { name: "Settings groups" });
    const buttons = within(nav).getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["Needs you", "Service", "Look", "This device"]);
    const current = () => buttons.map((b) => b.getAttribute("aria-current"));
    expect(current()).toEqual(["true", null, null, null]);

    const section = (name: string) => sheet.querySelector<HTMLElement>(`section[aria-labelledby="settings-group-${name}"]`)!;
    const chosen = (name: string) => section(name).hasAttribute("inert") === false;
    expect(chosen("needs")).toBe(true);
    expect(chosen("look")).toBe(false);

    fireEvent.click(within(nav).getByRole("button", { name: "Look" }));
    expect(chosen("look")).toBe(true);
    expect(chosen("needs")).toBe(false);
    expect(current()).toEqual([null, null, "true", null]);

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
