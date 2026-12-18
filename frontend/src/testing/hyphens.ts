/** The hyphen-minus guard's reader (the owner's standard, 2026-11-16): a hyphen-minus used as a
 *  SIGN, where the page writes the true minus, U+2212.
 *
 *  A sign is a hyphen-minus with no letter, digit, point or underscore before it, before a digit, a
 *  `$`, a point or a leg (`-C8050`). A hyphen INSIDE a word is not a sign and is left alone: a date
 *  (`2026-12-31`), a name the owner typed (`1218-6800`), and a name the add form derives and stores
 *  (`1231_-C8050+C8100`, add.ts `derivedName`) — stored names are data, written as stored. */
export const HYPHEN_SIGN = /(?<![\w.])-(?=[\d$.]|[CP]\d)/;

/** The attributes a place says things in, besides its text. */
const LABELS = ["title", "aria-label", "aria-valuetext"];

/** What a sign is followed by: `HYPHEN_SIGN`'s lookahead, read at the hyphen. */
const SIGNED = /^-(?:[\d$.]|[CP]\d)/;
/** What a hyphen must not follow to be a sign: `HYPHEN_SIGN`'s lookbehind. */
const IN_A_WORD = /[\w.]$/;

/** Every place `said` uses a hyphen-minus as a sign, with what is around it. Given text, the text
 *  as one run. Given an element (#510), what it and its descendants SAY, as `saidBy` reads it — but
 *  each text node judged as if a space stood before it, where `textContent` runs a label into the
 *  figure after it (`made` `-4.50` as `made-4.50`, one axis tick into the next) and a hyphen after
 *  a letter or a digit reads as a word's. What FOLLOWS a hyphen is still read across nodes, so a
 *  sign drawn apart from its figure is found. A hyphen inside one text node (`2026-12-31`,
 *  `1218-6800`, `1231_-C8050+C8100`) is judged as before; each title and label on its own. */
export function hyphenSigns(said: string | Element): string[] {
  if (typeof said === "string") {
    const out: string[] = [];
    for (const m of said.matchAll(new RegExp(HYPHEN_SIGN.source, "g"))) {
      out.push(said.slice(Math.max(0, m.index - 24), m.index + 12));
    }
    return out;
  }
  const walker = said.ownerDocument.createTreeWalker(said, 4 /* NodeFilter.SHOW_TEXT */);
  const nodes: string[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.textContent) nodes.push(n.textContent);
  const out: string[] = [];
  nodes.forEach((text, i) => {
    for (let at = text.indexOf("-"); at >= 0; at = text.indexOf("-", at + 1)) {
      if (IN_A_WORD.test(text.slice(0, at))) continue;
      // the rest of this node, and the next one's text where the sign ends its own
      const rest = text.slice(at, at + 12);
      const read = rest.length > 1 ? rest : rest + (nodes[i + 1] ?? "").slice(0, 11);
      if (SIGNED.test(read)) out.push(text.slice(Math.max(0, at - 24), at) + read);
    }
  });
  for (const el of [said, ...said.querySelectorAll("*")]) {
    for (const a of LABELS) { const v = el.getAttribute(a); if (v) out.push(...hyphenSigns(v)); }
  }
  return out;
}

/** Everything an element and its descendants SAY: their text, and every title and aria-label — a
 *  figure in a tooltip or read to a screen reader is a figure on the page too. */
export function saidBy(root: Element): string {
  const attrs = [root, ...root.querySelectorAll("*")].flatMap((el) =>
    LABELS.map((a) => el.getAttribute(a)).filter((v): v is string => Boolean(v)));
  return [root.textContent ?? "", ...attrs].join(" | ");
}
