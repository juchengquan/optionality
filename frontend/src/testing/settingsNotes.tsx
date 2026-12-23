/** Settings' notes as a hand or a keyboard meets them, in a browser: each opened at its icon, measured
 *  against the screen, and closed with Settings left open under it. The desk's and the iPhone's halves
 *  (`__browser__/NextSettingsNotes.test.tsx`, `.iphone.test.tsx`) say on which screens. */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect } from "vitest";
import { userEvent } from "vitest/browser";

import { Next } from "../Next";
import { serveBook, settle } from "../__browser__/nextBook";

/** every note there is, by its group: one gone from the page, or not listed here, fails */
export const NOTES = {
  Service: ["about alarms are checked every", "about code", "about source"],
  Look: ["about up / down colours", "about entry signal colour", "about dollar amounts", "about layout"],
  Refresh: ["about this page refreshes every"],
} as const;
export type Group = keyof typeof NOTES;
export const GROUPS = Object.keys(NOTES) as Group[];

export async function openGroup(arrangement: "desk" | "phone", group: string): Promise<HTMLElement> {
  serveBook();
  document.cookie = `ui_arrangement=${arrangement};path=/`;
  render(<Next />);
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "settings" }));
  const sheet = await screen.findByRole("dialog", { name: "Settings" });
  await settle();
  fireEvent.click(within(sheet).getByRole(arrangement === "desk" ? "tab" : "button", { name: group }));
  await settle();
  return sheet;
}

/** the icons of the group shown: the desk keeps the others mounted, `inert` */
export const icons = () =>
  screen.queryAllByRole("button", { name: /^about / }).filter((b) => b.closest("[inert]") === null);
const note = (about: string) => screen.queryByRole("dialog", { name: about });

/** Every note of the group open: what is wrong with where it is drawn or how it closes. */
export async function faultsOfNotes(sheet: HTMLElement, group: Group): Promise<string[]> {
  const faults: string[] = [];
  const names = icons().map((b) => b.getAttribute("aria-label")!);
  expect(names).toEqual(NOTES[group]);
  const icon = (about: string) => screen.getByRole("button", { name: about });
  const open = async (about: string) => {
    await userEvent.click(icon(about));
    await waitFor(() => expect(note(about), about).toBeTruthy());
  };
  const shut = async (about: string, how: string) => {
    await waitFor(() => expect(note(about), `${about}, ${how}`).toBeNull());
    await settle();
    if (screen.queryByRole("dialog", { name: "Settings" }) !== sheet) faults.push(`${about}: ${how} closed Settings`);
  };
  for (const about of names) {
    await open(about);
    // at once, before the note has come to rest: a quick Escape is the note's too
    await userEvent.keyboard("{Escape}");
    await shut(about, "Escape at once");
    await open(about);
    await settle();
    const r = note(about)!.getBoundingClientRect();
    const [w, h] = [document.documentElement.clientWidth, window.innerHeight];
    if (r.left < 0 || r.right > w || r.top < 0 || r.bottom > h) {
      faults.push(`${about}: drawn at ${[r.left, r.top, r.right, r.bottom].map(Math.round).join(",")} on ${w}×${h}`);
    }
    if (r.width < 100 || r.height < 20) faults.push(`${about}: ${Math.round(r.width)}×${Math.round(r.height)}`);
    if (document.documentElement.scrollWidth > w) faults.push(`${about}: pushes the page sideways`);
    await userEvent.keyboard("{Escape}");
    await shut(about, "Escape");
    await open(about);
    await settle();
    await userEvent.click(icon(about));
    await shut(about, "its icon again");
  }
  return faults;
}
