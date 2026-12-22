/** The bounds of the desk's inspector, and a width held to them (the owner, 2026-12-22): 17rem at
 *  the least, 60% of the desk's main area or 45rem at the most, in the reader's own rem. The widths
 *  as drawn are measured in the browser suite (`__browser__/NextInspectorWidth.test.tsx`). */
import { describe, expect, it } from "vitest";

import { heldWidth, inspectorBounds } from "../desk/inspectorWidth";

describe("the inspector's bounds", () => {
  it("are 17rem and 60% of the main area, on a desk where that is the lesser", () => {
    expect(inspectorBounds(1000, 16)).toEqual({ min: 272, max: 600 });
  });

  it("stop at 45rem on a wide desk", () => {
    expect(inspectorBounds(2500, 16)).toEqual({ min: 272, max: 720 });
  });

  it("follow the reader's text size, at both ends", () => {
    expect(inspectorBounds(2500, 20)).toEqual({ min: 340, max: 900 });
    expect(inspectorBounds(1000, 20)).toEqual({ min: 340, max: 600 });
  });

  it("are 17rem alone where the room is less than that", () => {
    expect(inspectorBounds(400, 16)).toEqual({ min: 272, max: 272 });
    expect(inspectorBounds(900, 32)).toEqual({ min: 544, max: 544 });
  });
});

describe("a width held to its bounds", () => {
  it("is itself inside them, and the nearer end outside", () => {
    const at = inspectorBounds(1000, 16);
    expect(heldWidth(432, at)).toBe(432);
    expect(heldWidth(5, at)).toBe(272);
    expect(heldWidth(99999, at)).toBe(600);
  });

  it("gives way as the window shrinks, and comes back whole as it widens", () => {
    const chosen = 700;
    expect([2000, 1000, 400, 1000, 2000].map((main) => heldWidth(chosen, inspectorBounds(main, 16))))
      .toEqual([700, 600, 272, 600, 700]);
  });
});
