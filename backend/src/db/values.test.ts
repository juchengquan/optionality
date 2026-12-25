/** The two readers a reply about a damaged row is written with (#574). The rest of the module is held by
 *  its callers' tests. */
import { describe, expect, it } from "vitest";

import { finiteOrNull, textOrNull } from "./values.ts";

describe("a stored value for a reply that must answer whatever is stored (#574)", () => {
  it("gives the text it is, and null for anything else", () => {
    expect(textOrNull("calls")).toBe("calls");
    expect(textOrNull("")).toBe("");
    for (const bad of [null, undefined, 0, 5, 1e999, new Uint8Array([1])]) expect(textOrNull(bad), String(bad)).toBeNull();
  });

  it("gives the figure it is, and null for an infinity, text or nothing", () => {
    for (const ok of [0, -4.05, 1e308]) expect(finiteOrNull(ok)).toBe(ok);
    for (const bad of [Infinity, -Infinity, NaN, "5", null, undefined, new Uint8Array([1])]) {
      expect(finiteOrNull(bad), String(bad)).toBeNull();
    }
  });
});
