/** A rule's direction as the tests press it: ONE button, the sign in force on it, and a press flips it
 *  (the owner, 2026-12-24; a pair until then, #405). Its name says the sign, what it means, which rule's
 *  it is and that a press flips it: `named` is that rule, "spread 1 value direction". */
import { fireEvent, within } from "@testing-library/react";

const MEANS = { above: "≥ at or above", below: "≤ at or below" } as const;
type Way = keyof typeof MEANS;

export const directionButton = (root: HTMLElement, named = "direction") =>
  within(root).getByRole<HTMLButtonElement>("button", { name: (n) => n.endsWith(`, ${named} — flip`) });

/** The direction it shows, its sign and its name agreeing. */
export function directionOf(root: HTMLElement, named = "direction"): Way {
  const b = directionButton(root, named);
  const way = b.textContent === "≥" ? "above" : b.textContent === "≤" ? "below" : null;
  if (way === null || b.getAttribute("aria-label") !== `${MEANS[way]}, ${named} — flip`) {
    throw new Error(`draws "${b.textContent}" and is named "${b.getAttribute("aria-label")}"`);
  }
  return way;
}

/** Pressed only where it shows the other one, as the owner would. */
export function setDirection(root: HTMLElement, way: Way, named = "direction"): void {
  if (directionOf(root, named) !== way) fireEvent.click(directionButton(root, named));
}
