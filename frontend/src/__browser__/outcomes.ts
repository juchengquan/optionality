/** P&L's red and green, measured where they are drawn (owner's decision (a) on #505, 2026-12-17):
 *  every element whose words are in either colour, against the ground the browser composites under
 *  it — the row's tint, a hover, an opened trade, a card — at the 4.5:1 small text needs. Read from
 *  the rendered page rather than a list of tokens, so a surface nobody listed is measured too. */
import { contrastInSitu } from "./nextBook";

/** The two outcome colours as this page computes them, read off a probe inside its token scope. */
function outcomeColours(): Map<string, "--green" | "--red"> {
  const scope = document.querySelector(".nx, .nx-tokens") ?? document.body;
  return new Map((["--green", "--red"] as const).map((name) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${name})`;
    scope.append(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return [c, name] as const;
  }));
}

/** The grounds the rule does not hold yet, by name (the owner, Q25 on #505, 2026-12-17): the desk's
 *  STATE tints, each darkening the cream under a figure. They stay as they are; each selector is the
 *  stylesheet's own for the tint, so a figure is let off only while that tint is under it. */
export const STATE_TINTS: readonly { selector: string; reason: string; only?: readonly ("--green" | "--red")[] }[] = [
  { selector: '.nxd-row:not([data-state="calm"])',
    reason: "an alert-tinted row: a state tint; the shortfall predates the palette; a readability pass may follow" },
  // green only (the owner, Q26 on #505): the hover's shade was lightened so red reads on it; green,
  // at 4.57:1 on the bare cream, cannot clear any darkening shade without the hover vanishing
  { selector: ".nxd-row:hover", only: ["--green"],
    reason: "green on a hovered row: a state tint; green is 4.57:1 on the bare cream, so any visible shade takes it under 4.5:1; a readability pass may follow" },
  { selector: ".nxd-row[data-selected]",
    reason: "the selected row: a state tint; the shortfall predates the palette; a readability pass may follow" },
  { selector: ".nxd-inspector",
    reason: "the inspector: a state tint; the shortfall predates the palette; a readability pass may follow" },
];

/** whether an element draws words of its own, rather than only holding elements that do */
const hasText = (el: Element) => [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim() !== "");

/** Every red or green word on screen under 4.5:1 against its ground, said with where it is — but
 *  those on a named state tint (`STATE_TINTS`). */
export function weakOutcomes(where: string): string[] {
  const colours = outcomeColours();
  const out: string[] = [];
  for (const el of document.querySelectorAll<HTMLElement>("body *")) {
    const colour = colours.get(getComputedStyle(el).color);
    if (!hasText(el) || !colour) continue;
    if (STATE_TINTS.some(({ selector, only }) => el.closest(selector) && (!only || only.includes(colour)))) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const c = contrastInSitu(el);
    if (c < 4.5) {
      const place = el.closest("[data-closed], .nxd-row, .nxd-inspector, .nxp-card, .nxp-condor, [role=dialog], tr, section")?.className || "";
      out.push(`${where}: "${el.textContent!.trim().slice(0, 24)}" in ${String(place).slice(0, 40)} at ${c.toFixed(2)}:1`);
    }
  }
  return out;
}

/** `background` as the page computes it inside its token scope, for comparing a surface's ground. */
export function computedGround(background: string): string {
  const scope = document.querySelector(".nx, .nx-tokens") ?? document.body;
  const probe = document.createElement("div");
  probe.style.background = background;
  scope.append(probe);
  const c = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return c;
}
