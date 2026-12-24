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

/** What is drawn for the eye and is no word, too faint to make out (2026-12-24): every icon, by the
 *  line it is drawn in, and every switch, by its knob against its track and by the track or the knob
 *  against what the switch stands on, at the 3:1 a mark needs. A disabled one is let off, as a word is.
 *  `seen` is told of each one measured. */
export function weakMarks(root: Element = document.body, seen: (what: string) => void = () => {}): string[] {
  const out: string[] = [];
  const say = (el: Element, what: string, ratio: number) => {
    seen(what);
    if (ratio < 3) out.push(`${ratio.toFixed(2)}:1 "${what}" ${el.tagName.toLowerCase()} in ${placeOf(el)}`);
  };
  for (const icon of root.querySelectorAll("svg.lucide")) {
    if (!drawn(icon) || icon.closest(":disabled, [aria-disabled=true]")) continue;
    const { stroke, fill } = getComputedStyle(icon);
    const on = icon.closest("button") ?? icon.closest("[aria-label]") ?? icon.parentElement!;
    const named = on.getAttribute("aria-label") ?? on.textContent!.trim();
    say(icon, named, contrastSeen(icon, stroke === "none" ? fill : stroke));
  }
  for (const track of root.querySelectorAll(".nx-add-track")) {
    const knob = getComputedStyle(track, "::before").backgroundColor;
    const button = track.closest<HTMLElement>("[role=switch]")!;
    if (!drawn(track)) continue;
    const name = `${button.getAttribute("aria-label")!}, ${button.getAttribute("aria-checked") === "true" ? "on" : "off"}`;
    say(track, `${name}: its knob on its track`, contrastSeen(track, knob));
    say(track, `${name}: on its card`, Math.max(
      contrastSeen(button, knob), contrastSeen(button, getComputedStyle(track).backgroundColor)));
  }
  return out;
}
