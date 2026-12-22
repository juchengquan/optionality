/** Every word on screen too faint to read (2026-12-22): each element with text of its own, each
 *  select's shown choice and each empty box's placeholder, against the ground it is drawn on with
 *  any fading counted (`contrastSeen`), at the 4.5:1 small text needs. Read from the rendered page
 *  rather than a list of tokens, so a surface nobody listed is measured too. A disabled control is
 *  let off, as WCAG lets it off: faint is what says it is disabled. */
import { contrastSeen } from "./nextBook";

const hasText = (el: Element) =>
  [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim() !== "");

/** drawn at all: laid out, not transparent, and not the 1px box a screen reader's words are kept in */
function drawn(el: Element): boolean {
  const r = el.getBoundingClientRect();
  return r.width > 1 && r.height > 1 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
}

const placeOf = (el: Element): string => {
  const chain: string[] = [];
  for (let e: Element | null = el; e && chain.length < 3; e = e.parentElement) {
    const c = e.getAttribute("class")?.split(/\s+/).filter((x) => /^nx/.test(x)).join(".");
    const slot = e.getAttribute("data-slot");
    if (c || slot) chain.push(c || `[${slot}]`);
  }
  return chain.reverse().join(" > ");
};

export function weakText(root: Element = document.body): string[] {
  const out: string[] = [];
  for (const el of [root, ...root.querySelectorAll("*")]) {
    if (["SCRIPT", "STYLE", "OPTION", "TITLE"].includes(el.tagName.toUpperCase())) continue;
    const box = el instanceof HTMLInputElement && !["checkbox", "radio"].includes(el.type) ? el : null;
    const said = box ? box.value || box.placeholder
      : el instanceof HTMLSelectElement ? el.selectedOptions[0]?.text : hasText(el) && el.textContent;
    if (!said || !drawn(el)) continue;
    if (el.closest(":disabled, [aria-disabled=true]")) continue;
    const c = contrastSeen(el, box && !box.value ? getComputedStyle(box, "::placeholder").color : undefined);
    if (c < 4.5) {
      out.push(`${c.toFixed(2)}:1 "${said.trim().slice(0, 28)}" ${el.tagName.toLowerCase()} in ${placeOf(el)}`);
    }
  }
  return out;
}
