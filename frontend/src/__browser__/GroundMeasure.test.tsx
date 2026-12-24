/** The contrast measure on a real element (`nextBook.ts`'s `contrastInSitu`): an element's
 *  background layers all reach the ground it reports, not only the topmost (review of #506). The
 *  parsing of a `background-image` is `__tests__/GroundMeasure.test.ts`'s. */
import { afterEach, describe, expect, it } from "vitest";

import { contrastInSitu, contrastSeen } from "./nextBook";
import { weakMarks, weakText } from "./weakText";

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

describe("words in a faded box", () => {
  /** black on a white card over a black page, the card faded as said */
  function card(opacity: string): HTMLElement {
    document.body.innerHTML = `<div style="background: rgb(0, 0, 0)"><div style="background: rgb(255, 255, 255); opacity: ${opacity}">`
      + `<p style="color: rgb(0, 0, 0)">words</p></div></div>`;
    return document.querySelector("p")!;
  }

  it("counts the fading, which the colours as written do not say", () => {
    expect(contrastSeen(card("1"))).toBeCloseTo(21, 1);
    // half of white over black is mid grey, and the words are still black: 5.3:1
    expect(contrastSeen(card("0.5"))).toBeCloseTo(5.28, 1);
    expect(contrastInSitu(card("0.5"))).toBeCloseTo(21, 1);
  });

  it("counts a fade inside a fade", () => {
    document.body.innerHTML = '<div style="background: rgb(255, 255, 255)"><div style="opacity: 0.5"><p style="opacity: 0.5; color: rgb(0, 0, 0)">words</p></div></div>';
    // a quarter of black over white
    expect(contrastSeen(document.querySelector("p")!)).toBeCloseTo(1.83, 1);
  });
});

describe("the words a page draws too faint", () => {
  it("are named: text, an SVG's and a placeholder; and not a disabled control's, nor what is not drawn", () => {
    document.body.innerHTML = `<div style="background: rgb(255, 255, 255)">
      <p style="color: rgb(200, 200, 200)">faint</p><p style="color: rgb(0, 0, 0)">plain</p>
      <svg width="50" height="20"><text y="15" fill="rgb(200, 200, 200)">drawn</text></svg>
      <style>#hint::placeholder { color: rgb(200, 200, 200); opacity: 1 }</style>
      <input id="hint" style="color: rgb(0, 0, 0); background: rgb(255, 255, 255)" placeholder="a hint">
      <button disabled style="color: rgb(200, 200, 200)">off</button>
      <p hidden style="color: rgb(200, 200, 200)">hidden</p></div>`;
    expect(weakText().map((w) => /"([^"]*)"/.exec(w)![1])).toEqual(["faint", "drawn", "a hint"]);
  });
});

describe("the marks a page draws too faint", () => {
  it("are named: an icon by its button, a switch's knob and its track; and not a disabled button's icon, nor what is not drawn", () => {
    const icon = (ink: string) => `<svg class="lucide" width="16" height="16" fill="none" stroke="${ink}"><path d="M2 2 14 14" /></svg>`;
    const [faint, plain] = ["rgb(200, 200, 200)", "rgb(0, 0, 0)"];
    const rule = (name: string, track: string) => `<button role="switch" aria-checked="true" aria-label="${name}">
      <span class="nx-add-track" style="display: block; width: 28px; height: 16px; background: ${track}"></span></button>`;
    document.body.innerHTML = `<style>button { background: rgb(255, 255, 255) } .nx-add-track::before { content: ""; background: ${plain} }
        [aria-label="pale"] .nx-add-track::before { background: ${faint} }</style>
      <div style="background: rgb(255, 255, 255)"><button aria-label="weak">${icon(faint)}</button><button>${icon(plain)} strong</button>
      <button disabled>${icon(faint)} off</button><button style="display: none">${icon(faint)} hidden</button>
      ${rule("clear", "rgb(255, 255, 255)")}${rule("pale", "rgb(230, 230, 230)")}</div>`;
    const seen: string[] = [];
    expect(weakMarks(document.body, (what) => seen.push(what)).map((w) => /"([^"]*)"/.exec(w)![1]))
      .toEqual(["weak", "pale, on: its knob on its track", "pale, on: on its card"]);
    expect(seen).toEqual(["weak", "strong", "clear, on: its knob on its track", "clear, on: on its card",
      "pale, on: its knob on its track", "pale, on: on its card"]);
  });
});
