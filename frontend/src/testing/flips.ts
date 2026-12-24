/** A rule's one direction button (2026-12-24), MEASURED: pressed from ≥ to ≤ it keeps its place and its
 *  size, and so does every other control beside it. A note's icon alone may go or come, where the note
 *  is true one way round only. Shared by the desk's and the phone's suites. */
import { userEvent } from "vitest/browser";
import { expect } from "vitest";

import { directionButton, directionOf } from "./direction";

/** Pressed once, ≥ to ≤, and left there. */
export async function flipMovesNothing(root: HTMLElement, named = "direction"): Promise<void> {
  const button = directionButton(root, named);
  button.scrollIntoView({ block: "center" });
  const controls = () => [...root.querySelectorAll("button, input, select")];
  const places = (of: Element[]) => of
    .map((el) => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10).join(" "); });
  expect(directionOf(root, named)).toBe("above");
  const there = controls(), before = places(there);
  await userEvent.click(button);
  expect(directionOf(root, named)).toBe("below");
  const now = controls(), kept = there.filter((el) => now.includes(el));
  const changed = [...there.filter((el) => !now.includes(el)), ...now.filter((el) => !there.includes(el))];
  expect(changed.filter((el) => !el.getAttribute("aria-label")?.startsWith("about "))).toEqual([]);
  expect(places(kept)).toEqual(before.filter((_, i) => kept.includes(there[i]!)));
  // something to press: a ground and a line of its own, where a label has neither
  const own = getComputedStyle(button), around = getComputedStyle(button.parentElement!);
  expect(own.borderTopStyle).toBe("solid");
  expect(own.backgroundColor).not.toBe(around.backgroundColor);
  expect(own.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
  // the line is the ink's, as a PUT's is its hue's: a plain border left it a flat grey box, as if disabled
  const probe = button.parentElement!.appendChild(document.createElement("i"));
  probe.style.color = "var(--border)";
  const plain = getComputedStyle(probe).color;
  probe.remove();
  expect(own.borderTopColor).not.toBe(plain);
}
