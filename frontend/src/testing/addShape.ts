/** The add form's shape (the owner, 2026-12-23), MEASURED: Save in sight however far the form is
 *  scrolled, a refusal of it too; a rule named in its kind's colour, its switch drawn in it; and each
 *  explanation behind its icon, opening over the form and leaving it open. Shared by the desk's and the
 *  phone's suites, for both forms. */
import { screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "vitest/browser";
import { expect } from "vitest";

/** What is not wholly in sight of `els`, in words: inside the sheet and the screen, and nothing drawn
 *  over it at its middle or just inside its four corners. */
function hidden(sheet: HTMLElement, els: [string, HTMLElement][]): string[] {
  const box = sheet.getBoundingClientRect(), faults: string[] = [];
  const [top, bottom] = [Math.max(0, box.top), Math.min(innerHeight, box.bottom)];
  const [left, right] = [Math.max(0, box.left), Math.min(document.documentElement.clientWidth, box.right)];
  for (const [what, el] of els) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.top < top - 0.5 || r.bottom > bottom + 0.5 || r.left < left - 0.5 || r.right > right + 0.5) {
      faults.push(`${what} is out of sight: ${[r.left, r.top, r.right, r.bottom].map(Math.round).join(" ")}`);
      continue;
    }
    for (const [x, y] of [[(r.left + r.right) / 2, (r.top + r.bottom) / 2],
      [r.left + 6, r.top + 6], [r.right - 6, r.top + 6], [r.left + 6, r.bottom - 6], [r.right - 6, r.bottom - 6]] as const) {
      if (!el.contains(document.elementFromPoint(x, y))) faults.push(`${what} is covered at ${Math.round(x)} ${Math.round(y)}`);
    }
  }
  return faults;
}

/** Save, and the refusal where one is showing, with the form at its top, its middle and its end. Says
 *  how far it scrolled, since a form with nothing to scroll would prove nothing. */
export async function saveInSight(sheet: HTMLElement): Promise<{ faults: string[]; scrolled: number }> {
  const faults: string[] = [], end = sheet.scrollHeight - sheet.clientHeight;
  for (const at of [0, end / 2, end]) {
    sheet.scrollTop = at;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const alert = within(sheet).queryByRole("alert");
    faults.push(...hidden(sheet, [["Save", sheet.querySelector<HTMLElement>('.nx-add-actions button[type="submit"]')!],
      ...(alert ? [["the refusal", alert] as [string, HTMLElement]] : [])]).map((f) => `scrolled ${Math.round(at)}: ${f}`));
  }
  return { faults, scrolled: end };
}

/** A colour of the page's, as the browser works it out inside `at`. */
function colourOf(at: HTMLElement, name: string): string {
  const s = document.createElement("span");
  s.style.color = `var(${name})`;
  at.append(s);
  const c = getComputedStyle(s).color;
  s.remove();
  return c;
}

/** Each rule in the form, once its switch has finished moving: its kind's word, then whose colour the
 *  word is and whose its switch's track is: a ringing rule's, an entry signal's, or a rule's that is off. */
export async function kindsDrawn(sheet: HTMLElement): Promise<string[]> {
  await Promise.all(sheet.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => undefined)));
  const whose = (colour: string, of: Record<string, string>): string => {
    const known = Object.entries(of).map(([name, token]) => [name, colourOf(sheet, token)] as const);
    // each its own colour, or the answer would name the wrong one
    expect(new Set(known.map(([, c]) => c)).size).toBe(known.length);
    return known.find(([, c]) => c === colour)?.[0] ?? colour;
  };
  return [...sheet.querySelectorAll<HTMLElement>(".nx-add-monitor")].map((line) => {
    const kind = line.querySelector<HTMLElement>(".nx-add-kind")!, track = line.querySelector(".nx-add-track")!;
    return [kind.textContent,
      whose(getComputedStyle(kind).color, { alarm: "--alarm-text", entry: "--entry-text", off: "--muted-foreground" }),
      whose(getComputedStyle(track).backgroundColor, { alarm: "--alarm", entry: "--entry", off: "--muted" })].join(" ");
  });
}

/** Opens every explanation of the form in turn, on the screen whole, and shuts it by Escape or by a
 *  press elsewhere in the form, by turns: the form is still there, and what was typed. Answers with
 *  what each was about. */
export async function openNotes(sheet: HTMLElement): Promise<string[]> {
  const typed = () => [...sheet.querySelectorAll("input")].map((i) => i.value);
  const before = typed(), abouts: string[] = [];
  const icons = [...sheet.querySelectorAll<HTMLElement>("form button[aria-label^='about ']")];
  for (const [i, icon] of icons.entries()) {
    const about = icon.getAttribute("aria-label")!;
    icon.scrollIntoView({ block: "center" });
    await userEvent.click(icon);
    const note = await screen.findByRole("dialog", { name: about });
    await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
    expect(note.textContent!.trim().length, about).toBeGreaterThan(10);
    const r = note.getBoundingClientRect();
    expect(r.left, about).toBeGreaterThanOrEqual(0);
    expect(r.top, about).toBeGreaterThanOrEqual(0);
    expect(r.right, about).toBeLessThanOrEqual(document.documentElement.clientWidth + 0.5);
    expect(r.bottom, about).toBeLessThanOrEqual(innerHeight + 0.5);
    expect(note.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)), about).toBe(true);
    if (i % 2 === 0) await userEvent.keyboard("{Escape}");
    else await userEvent.click(sheet.querySelector<HTMLElement>(".nx-add-says")!);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: about })).toBeNull());
    expect(sheet.isConnected && sheet.getClientRects().length > 0, about).toBe(true);
    expect(typed(), about).toEqual(before);
    abouts.push(about.replace(/^about /, ""));
  }
  return abouts;
}
