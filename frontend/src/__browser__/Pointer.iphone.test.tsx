/** The mouse a test clicks with does not stay over the next test's page (`pointer.setup.ts`, #567).
 *  The two tests go together: the first leaves the mouse on a button, the second draws the same
 *  button under it. */
import { userEvent } from "vitest/browser";
import { afterEach, expect, it } from "vitest";

function button(): HTMLElement {
  document.body.innerHTML = '<button style="position: fixed; left: 16px; top: 500px; width: 300px; height: 100px">a row</button>';
  return document.querySelector("button")!;
}

afterEach(() => { document.body.innerHTML = ""; });

it("rests on what a test clicked, for the rest of that test", async () => {
  const b = button();
  await userEvent.click(b);
  expect(b.matches(":hover")).toBe(true);
});

it("is over nothing when the next test starts", async () => {
  const b = button();
  // the browser looks again at what lies under the mouse once the page has been drawn
  await new Promise((r) => setTimeout(r, 200));
  expect(b.matches(":hover")).toBe(false);
});
