/** What a reader sees of some words, measured from a screenshot — browser-only, so apart from
 *  `nextBook.ts`, which the jsdom suite imports too. */
import { page } from "@vitest/browser/context";

/** How tall the INK of an element's words is, in CSS pixels: the rows of its screenshot holding a
 *  pixel darker than mid-grey. A box's height is its line's, whatever the font draws inside it; this
 *  is what a reader sees (the needs-you label, whose small capitals Geist draws smaller, 2026-12-17). */
export async function inkHeight(el: Element): Promise<number> {
  // unsaved, the screenshot IS the base64 (vitest 3.2), whatever its type says
  const shot: unknown = await page.screenshot({ element: el, save: false });
  const base64 = typeof shot === "string" ? shot : (shot as { base64: string }).base64;
  const img = new Image();
  img.src = `data:image/png;base64,${base64}`;
  await img.decode();
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [img.naturalWidth, img.naturalHeight];
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const rows: number[] = [];
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const k = (y * canvas.width + x) * 4;
      if (data[k]! + data[k + 1]! + data[k + 2]! < 3 * 160) { rows.push(y); break; }
    }
  }
  const scale = img.naturalWidth / el.getBoundingClientRect().width;
  return rows.length === 0 ? 0 : (rows.at(-1)! - rows[0]! + 1) / scale;
}
