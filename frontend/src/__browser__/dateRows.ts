/** The Add forms' dates as they are drawn, MEASURED (the owner, 2026-12-24): each date a line of its
 *  own, its box on the left and what it is called to the right of it. Shared by the desk's and the
 *  phone's suites, for both forms; and iOS's rule for a date box, which every form's meets. */

/** 09:30 on 11 November in Singapore, the evening of the 10th in New York: 18 December is 38 days off. */
export const NOW = new Date("2026-11-11T01:30:00Z");
export const EXPIRY = "2026-12-18";

export const dateBoxes = (root: HTMLElement) => [...root.querySelectorAll<HTMLInputElement>('input[type="date"]')];

/** What WebKit does on iOS to a date box that keeps the system's look, and only to one that does
 *  (`adjustInputElementButtonStyle`, RenderThemeIOS.mm): its padding is added to its width. Chromium
 *  under an iPhone's profile does not, which is how two overlapping boxes reached the owner's phone. */
export function asIos(boxes: HTMLInputElement[]) {
  for (const e of boxes.filter((b) => getComputedStyle(b).appearance !== "none")) {
    e.style.setProperty("box-sizing", "content-box", "important");
    e.style.setProperty("min-width", "95px", "important");
  }
}

/** A box's label as drawn: the words beside it, and the ⓘ that is among them. */
export const labelOf = (box: HTMLElement) => box.closest(".nx-add-date")!.querySelector<HTMLElement>(":scope > span:not(.nx-add-datebox)")!;

/** Where the words themselves are, whatever room their element has: not the ⓘ after them, whose target
 *  is taller than they are. */
function wordsBox(el: HTMLElement): DOMRect {
  const r = document.createRange();
  r.selectNodeContents(el);
  const icon = el.querySelector(":scope > button");
  if (icon) r.setEndBefore(icon);
  return r.getBoundingClientRect();
}

/** What is wrong with the dates in `root`, in words; nothing when nothing is. `below` allows a label
 *  to have wrapped under its box, which only a 24px text size may do. */
export function dateFaults(root: HTMLElement, below = false): string[] {
  const boxes = dateBoxes(root), faults: string[] = [];
  const card = boxes[0]!.closest(".nx-add-card")!.getBoundingClientRect();
  const first = boxes[0]!.getBoundingClientRect();
  let floor = card.top;
  for (const box of boxes) {
    const name = box.getAttribute("aria-label")!;
    const b = box.getBoundingClientRect(), el = labelOf(box), w = wordsBox(el);
    const under = below && w.top >= b.bottom - 0.5;
    if (!under && w.left < b.right) faults.push(`${name}: its label is not to the right of its box`);
    if (!under && Math.abs((w.top + w.bottom) / 2 - (b.top + b.bottom) / 2) > 1.5) faults.push(`${name}: its label is not centred on its box`);
    if (Math.abs(b.left - first.left) > 0.5 || Math.abs(b.width - first.width) > 0.5) faults.push(`${name}: its box is not in line with the first`);
    if (b.top < floor) faults.push(`${name}: its line lies over what is above it`);
    if (Math.max(b.right, w.right) > card.right - 1 || Math.max(b.bottom, w.bottom) > card.bottom) faults.push(`${name}: past its card's edge`);
    if (el.scrollWidth > el.clientWidth + 0.5) faults.push(`${name}: its label is cut off`);
    // no narrower than a date needs as Chromium draws one, its fields a pixel apart either side and
    // its calendar button 1.25em with a quarter's gap (its own max-content allows for wider dates than
    // any it writes, so it is not asked), nor than an iPhone's "25 Sept 2026" needs; and not half as
    // wide again as that
    const drawn = getComputedStyle(box), font = parseFloat(drawn.fontSize);
    const pads = b.width - box.clientWidth + 2 * parseFloat(drawn.paddingLeft);
    const text = (words: string) => {
      const s = document.createElement("span");
      s.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap;width:max-content";
      // one by one: the shorthand reads empty for a box whose figures are tabular
      for (const p of ["fontFamily", "fontSize", "fontWeight", "fontVariantNumeric"] as const) s.style[p] = drawn[p];
      s.textContent = words;
      box.parentElement!.append(s);
      const w = s.getBoundingClientRect().width;
      s.remove();
      return w;
    };
    const needs = pads + Math.max(text("dd/mm/yyyy") + 6 + 1.5 * font, text("25 Sept 2026"));
    if (b.width < needs - 0.5) faults.push(`${name}: ${b.width}px wide, and a date needs ${needs}`);
    if (b.width > needs * 1.5) faults.push(`${name}: ${b.width}px wide, where a date needs ${needs}`);
    floor = Math.max(b.bottom, w.bottom);
  }
  return faults;
}

/** Where the dates' boxes, their labels' starts and every card of the form are: the same before and
 *  after a date is chosen, or something moved. */
export const placesOf = (root: HTMLElement) => [
  ...dateBoxes(root).flatMap((box) => { const w = wordsBox(labelOf(box)); return [box.getBoundingClientRect(), new DOMRect(w.left, w.top, 0, w.height)]; }),
  ...[...root.querySelectorAll(".nx-add-card")].map((c) => c.getBoundingClientRect()),
].map((r) => [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10).join(" "));
