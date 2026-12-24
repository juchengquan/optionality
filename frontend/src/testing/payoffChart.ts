/** The payoff's chart, which the phone's detail sheet keeps folded away (2026-12-24). */
import { act } from "@testing-library/react";

/** Every payoff chart in `root` still folded away, opened by its button. Returns how many were. */
export function openPayoffCharts(root: Element): number {
  const shut = [...root.querySelectorAll<HTMLButtonElement>(".nx-payoff-toggle[aria-expanded='false']")];
  act(() => { for (const b of shut) b.click(); });
  return shut.length;
}
