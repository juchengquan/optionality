/** What to add, as the tests press it: ONE row of shapes, "put spread" to "contract" (the owner,
 *  2026-12-24), and "another spread" at the form's foot, whose card carries its own row. */
import { fireEvent, within } from "@testing-library/react";

export const SHAPES = ["put spread", "call spread", "condor", "contract"] as const;

/** The pressed ones of the top row, by name; none where the legs are no shape of it. */
export const pressedShapes = (root: HTMLElement, group = "what to add") =>
  within(within(root).getByRole("group", { name: group })).getAllByRole("button")
    .filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.getAttribute("aria-label"));

/** Another spread added, `n` its number, and made this shape where it is not that already. */
export function addAnother(root: HTMLElement, n: number, shape: "put spread" | "call spread" | "condor"): void {
  fireEvent.click(within(root).getByRole("button", { name: "add another spread" }));
  fireEvent.click(within(root).getByRole("button", { name: `spread ${n}: ${shape}` }));
}
