/** The contrast measure's reading of a computed `background-image` (`__browser__/nextBook.ts`), which
 *  the outcome-grounds suites trust to say every ground a word may be drawn on: never optimistic —
 *  every colour between two stops is a ground, layers stack, and a colour or an image it cannot read
 *  is an error rather than nothing (review of #506, 2026-12-17). */
import { describe, expect, it } from "vitest";

import { backgroundFills, groundsUnder } from "../__browser__/nextBook";

const WHITE: [number, number, number] = [1, 1, 1];
const near = (a: readonly number[], b: readonly number[]) => a.every((x, i) => Math.abs(x - b[i]!) < 0.02);

describe("a background-image as the fills it may paint", () => {
  it("reads none as no layer", () => {
    expect(backgroundFills("none")).toEqual([]);
  });

  it("reads a gradient's stops, and the colours between them", () => {
    const [layer] = backgroundFills("linear-gradient(90deg, rgb(0, 0, 0) 0%, rgb(255, 255, 255) 100%)");
    const greys = layer!.map((f) => f.rgb[0]);
    expect(Math.min(...greys)).toBeCloseTo(0, 5);
    expect(Math.max(...greys)).toBeCloseTo(1, 5);
    // halfway, in sRGB, is a mid-grey; a reading of the stops alone has none
    expect(greys.some((g) => Math.abs(g - 0.5) < 0.07)).toBe(true);
  });

  it("samples a translucent stop fading to transparent, premultiplied", () => {
    const [layer] = backgroundFills("linear-gradient(90deg, oklch(0.45 0.2 340 / 0.14) 60%, rgba(0, 0, 0, 0))");
    const alphas = layer!.map((f) => f.alpha);
    expect(Math.max(...alphas)).toBeCloseTo(0.14, 5);
    expect(alphas.some((a) => a > 0.03 && a < 0.11)).toBe(true);
    // fading to a transparent BLACK keeps the stop's hue, as premultiplied interpolation does
    const half = layer!.find((f) => f.alpha > 0.05 && f.alpha < 0.09)!;
    expect(near(half.rgb, layer!.find((f) => Math.abs(f.alpha - 0.14) < 1e-9)!.rgb)).toBe(true);
  });

  // what Chromium computes a colour-mix() in oklab to: a placeholder's half-faded ink, a hover's fill
  it("reads an oklab colour, its negatives and its alpha", () => {
    const [layer] = backgroundFills(
      "linear-gradient(oklab(0.627955 0.224863 0.125846 / 0.5), oklab(0.86644 -0.233888 0.179498 / 0.5))");
    expect(near(layer!.at(0)!.rgb, [1, 0, 0])).toBe(true);
    expect(near(layer!.at(-1)!.rgb, [0, 1, 0])).toBe(true);
    expect(layer!.every((f) => Math.abs(f.alpha - 0.5) < 1e-9)).toBe(true);
  });

  it("keeps each layer of several, topmost first", () => {
    const layers = backgroundFills(
      "linear-gradient(rgba(255, 0, 0, 0.5), rgba(255, 0, 0, 0.5)), linear-gradient(rgb(0, 0, 255), rgb(0, 0, 255))");
    expect(layers).toHaveLength(2);
    expect(layers[0]!.every((f) => near(f.rgb, [1, 0, 0]) && f.alpha === 0.5)).toBe(true);
    expect(layers[1]!.every((f) => near(f.rgb, [0, 0, 1]) && f.alpha === 1)).toBe(true);
  });

  it("reads a direction, a hint and calc() positions as no colour", () => {
    const [layer] = backgroundFills("linear-gradient(to right, rgb(0, 0, 0) calc(10% + 2px), 40%, rgb(255, 255, 255))");
    expect(layer!.length).toBeGreaterThan(2);
  });

  for (const image of [
    "linear-gradient(90deg, lch(50 30 20) 0%, rgb(0, 0, 0))",
    "linear-gradient(lab(50 20 20), rgb(0, 0, 0))",
    "linear-gradient(color(display-p3 1 0 0), rgb(0, 0, 0))",
    "linear-gradient(hsl(0 100% 50%), rgb(0, 0, 0))",
  ]) {
    it(`refuses a colour it cannot read: ${image.slice(16, 40)}`, () => {
      expect(() => backgroundFills(image)).toThrow(/not a colour this reads/);
    });
  }

  for (const image of [
    "linear-gradient(in oklch longer hue 90deg, rgb(255, 0, 0), rgb(0, 0, 255))",
    "linear-gradient(90deg in hsl, rgb(255, 0, 0), rgb(0, 0, 255))",
    "linear-gradient(in srgb-linear, rgb(255, 0, 0), rgb(0, 0, 255))",
    "radial-gradient(circle in display-p3, rgb(255, 0, 0), rgb(0, 0, 255))",
  ]) {
    it(`refuses a space it does not sample in: ${image.slice(16, 44)}`, () => {
      expect(() => backgroundFills(image)).toThrow(/interpolation/);
    });
  }

  it("reads a gradient in srgb or oklab, the two spaces it samples in", () => {
    for (const space of ["in srgb", "in oklab", "90deg in oklab"]) {
      expect(backgroundFills(`linear-gradient(${space}, rgb(255, 0, 0), rgb(0, 0, 255))`)[0]!.length).toBeGreaterThan(2);
    }
  });

  it("refuses an image that is no gradient", () => {
    expect(() => backgroundFills('url("a.png")')).toThrow(/cannot measure/);
  });
});

describe("the grounds under stacked layers", () => {
  it("composites each layer over the ones beneath it, bottom first", () => {
    // listed bottom first: white, then an opaque blue fill, then a gradient of half red over it
    const grounds = groundsUnder([
      { fills: [{ rgb: [0, 0, 1], alpha: 1 }], covers: true },
      { fills: [{ rgb: [1, 0, 0], alpha: 0.5 }], covers: false },
    ], WHITE);
    expect(grounds.some((g) => near(g, [0.5, 0, 0.5]))).toBe(true);
    // blue alone, where a gradient may not reach, is a ground too: never fewer grounds than painted
    expect(grounds.some((g) => near(g, [0, 0, 1]))).toBe(true);
  });

  it("lets nothing under an opaque fill through", () => {
    const grounds = groundsUnder([{ fills: [{ rgb: [0, 0, 0], alpha: 1 }], covers: true }], WHITE);
    expect(grounds).toEqual([[0, 0, 0]]);
  });
});
