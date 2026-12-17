/** The contrast measure on a real element (`nextBook.ts`'s `contrastInSitu`): an element's
 *  background layers all reach the ground it reports, not only the topmost (review of #506). The
 *  parsing of a `background-image` is `__tests__/GroundMeasure.test.ts`'s. */
import { afterEach, describe, expect, it } from "vitest";

import { contrastInSitu } from "./nextBook";

afterEach(() => { document.body.replaceChildren(); });

describe("an element's gradient layers, stacked", () => {
  it("measures black words against a black gradient under a clear one", () => {
    const el = document.createElement("div");
    el.textContent = "words";
    // topmost listed first: a clear gradient over an opaque black one, on the white page
    el.style.backgroundImage = "linear-gradient(rgba(0, 0, 0, 0), rgba(0, 0, 0, 0)), linear-gradient(rgb(0, 0, 0), rgb(0, 0, 0))";
    el.style.color = "rgb(0, 0, 0)";
    document.body.append(el);
    // with only the topmost layer it would read as black on white, 21:1
    expect(contrastInSitu(el)).toBeLessThan(1.1);
  });
});
