/** `main.tsx` sets Flock's `.dark` class on <html> from the system's colour preference, and keeps it
 *  in step as that changes. jsdom has no `matchMedia`, so this stubs one and drives its change
 *  event: without the sync a copied Flock rule keyed on `.dark` would never apply. */
import { act } from "react";
import { expect, it, vi } from "vitest";

vi.mock("../Next", () => ({ Next: () => null }));

it("sets .dark from the system's preference, and follows it when it changes", async () => {
  let changed: (() => void) | null = null;
  const scheme = {
    matches: true,
    addEventListener: (_: string, fn: () => void) => { changed = fn; },
  };
  vi.stubGlobal("matchMedia", vi.fn(() => scheme));
  document.body.innerHTML = '<div id="root"></div>';

  await act(async () => { await import("../main"); });
  expect(document.documentElement.classList.contains("dark")).toBe(true);

  scheme.matches = false;
  await act(async () => { changed?.(); });
  expect(document.documentElement.classList.contains("dark")).toBe(false);

  document.documentElement.classList.remove("dark");
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});
