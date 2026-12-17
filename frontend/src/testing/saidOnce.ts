/** The said-once guard's reader (the owner, 2026-11-17; ADR 0023, amended): what is said twice in
 *  one place, and a bar toward a rule's threshold. Held by its self-tests in `SaidOnce.test.tsx`,
 *  and applied over the whole page walk by `PageWalk.test.tsx`.
 *
 *  What is compared is what a sighted viewer reads: an element's whole text with what a reader alone
 *  hears (`.sr-only`) left out — a drawn short form hidden from a reader (`aria-hidden`) included, so
 *  the rule line drawn twice is caught — each text counted at the innermost element that draws all of
 *  it, at least 16 characters with a word in it. And a PHRASE: six words in a row said in two
 *  places of one screen. A book is read one row or card at a time, and around them: a rule drawn
 *  under each holding it covers is drawn in two cards, not twice in one.
 */

/** `el`'s text as a sighted viewer reads it: a reader's copies left out. */
function visible(el: Element): string {
  const copy = el.cloneNode(true) as Element;
  for (const x of copy.querySelectorAll(".sr-only, svg, script, style")) x.remove();
  return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** Words that are a figure's unit, not prose: a text of figures and units says nothing twice when
 *  two figures happen to agree — a payoff's maximum and its P&L at the axis' end. */
const UNITS = new Set(["pts", "per", "contract", "contracts", "dte", "unchanged"]);
const isProse = (text: string) =>
  text.toLowerCase().split(/[^a-z']+/).some((w) => w.length >= 3 && !UNITS.has(w));

interface Said { el: Element; text: string }

/** Every text drawn in `root`, each at the innermost element that draws all of it. */
export function sentencesOf(root: Element): Said[] {
  const out: Said[] = [];
  for (const el of [root, ...root.querySelectorAll("*")]) {
    if (el.closest(".sr-only, svg, script, style")) continue;
    const text = visible(el);
    if (text.length < 16 || !isProse(text)) continue;
    // an element whose one child draws the same text is that child, counted once
    if ([...el.children].some((c) => visible(c) === text)) continue;
    // a row of buttons, or the labels of a form's boxes: controls are named for what they act on,
    // and a rule's "edit · mute · delete…" under each rule is one set of words per rule
    if (onlyIn(el, "button, label, legend")) continue;
    out.push({ el, text });
  }
  return out;
}

/** Whether every visible word of `el` is inside one of `selector`'s elements. */
function onlyIn(el: Element, selector: string): boolean {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let any = false;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent!.trim() || n.parentElement!.closest(".sr-only")) continue;
    any = true;
    const holder = n.parentElement!.closest(selector);
    if (!holder || !el.contains(holder) && holder !== el) return false;
  }
  return any;
}

/** Six words in a row, lower-cased and bare of punctuation, of a text. */
function phrasesOf(text: string): Set<string> {
  const words = text.toLowerCase().split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}|]+|[^\p{L}\p{N}|]+$/gu, ""))
    .filter((w) => /[a-z]/.test(w));
  const out = new Set<string>();
  for (let k = 0; k + 6 <= words.length; k++) out.add(words.slice(k, k + 6).join(" "));
  return out;
}

/** The units a place is read in: each row of the desk's book and each card of the phone's apart,
 *  and the rest of it around them. */
const UNIT = ".nxd-row, .nxp-card, .nx-book > section";
function units(root: Element): Element[] {
  // each list of the book — Holdings, Watchlist — is read apart: each has its expiries' headings
  const parts = [...root.querySelectorAll(UNIT)];
  if (parts.length === 0) return [root];
  const out: Element[] = [];
  for (const p of parts) {
    const own = p.cloneNode(true) as Element;
    for (const x of own.querySelectorAll(UNIT)) x.remove();
    out.push(own);
  }
  const rest = root.cloneNode(true) as Element;
  for (const x of rest.querySelectorAll(UNIT)) x.remove();
  return [...parts.filter((p) => p.matches(".nxd-row, .nxp-card")), ...out.filter((_, i) => !parts[i]!.matches(".nxd-row, .nxp-card")), rest];
}

const related = (a: Element, b: Element) => a.contains(b) || b.contains(a);

/** What is said more than once in one unit of `root`: a whole text in two places, or six words in a
 *  row in two texts — never counting a text and the element around it, which is one saying. */
export function twice(root: Element): string[] {
  const found = new Set<string>();
  for (const unit of units(root)) {
    const said = sentencesOf(unit);
    const phrases = said.map((s) => phrasesOf(s.text));
    for (let a = 0; a < said.length; a++) {
      for (let b = a + 1; b < said.length; b++) {
        if (related(said[a]!.el, said[b]!.el)) continue;
        if (said[a]!.text === said[b]!.text) { found.add(`twice: ${said[a]!.text}`); continue; }
        const shared = [...phrases[a]!].find((p) => phrases[b]!.has(p));
        if (shared) found.add(`phrase "${shared}" in: ${said[a]!.text} | ${said[b]!.text}`);
      }
    }
  }
  return [...found];
}

/** A bar toward a rule's threshold, however drawn: the desk's meter or the phone's progress bar. */
export const BARS = "[role=progressbar], [role=meter], .nxp-progress, .nxd-fill, [data-fill]";

/** Everything said twice in `root`, and a bar toward a threshold there: the rule's arrowed distance
 *  says how close (the owner, 2026-11-17). */
export function saidTwice(root: Element): string[] {
  return [...twice(root), ...(root.querySelector(BARS) ? ["a bar toward a threshold"] : [])];
}
