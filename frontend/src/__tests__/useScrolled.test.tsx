/** The document says when it is scrolled off its top (2026-12-24): there, and wherever a mouse is used,
 *  it does not bounce past its end, which carried the header up with it (next.css). */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { useScrolled } from "../shared/useScrolled";

afterEach(() => { cleanup(); Object.defineProperty(window, "scrollY", { value: 0, configurable: true }); });

function Page() { useScrolled(); return null; }
const to = (y: number) => act(() => {
  Object.defineProperty(window, "scrollY", { value: y, configurable: true });
  window.dispatchEvent(new Event("scroll"));
});
const said = () => document.documentElement.hasAttribute("data-nx-scrolled");

it("is on the document while the page is off its top, and gone at the top and with the page", () => {
  const { unmount } = render(<Page />);
  expect(said()).toBe(false);
  to(1);
  expect(said()).toBe(true);
  // iOS reads a negative scroll while the top is pulled down to refresh
  to(-20);
  expect(said()).toBe(false);
  to(300);
  unmount();
  expect(said()).toBe(false);
});
