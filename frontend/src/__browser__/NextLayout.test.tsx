/** The page at the desk, measured in a real layout engine (ADR 0008, ADR 0023).
 *  The phone is measured in `NextLayout.iphone.test.tsx`, under an iPhone profile. */
import { StrictMode } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { commands, page } from "vitest/browser";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Next } from "../Next";
import { contrast, contrastInSitu, headerBottom, longBook, oklab, overflowsSideways, providerDown, serveBook, settle, token } from "./nextBook";

const root = () => document.querySelector<HTMLElement>(".nx")!;

async function show(down = false) {
  serveBook();
  if (down) providerDown();
  render(<Next />);
  await settle();
}

afterEach(async () => {
  cleanup();
  document.cookie = "ui_up=;path=/;max-age=0";
  document.cookie = "ui_privacy=;path=/;max-age=0";
  await commands.colorScheme("light");
  await page.viewport(1280, 900);
});

describe("the arrangement is chosen by the measured width", () => {
  it("is the desk at 1280px, with nothing pushed sideways", async () => {
    await page.viewport(1280, 900);
    await show();
    expect(root().dataset.arrangement).toBe("desk");
    expect(overflowsSideways()).toBe(false);
  });

  it("is still the desk at 900px and the phone a pixel narrower", async () => {
    await page.viewport(900, 900);
    await show();
    expect(root().dataset.arrangement).toBe("desk");
    expect(overflowsSideways()).toBe(false);
    cleanup();
    await page.viewport(899, 900);
    await show();
    expect(root().dataset.arrangement).toBe("phone");
  });

  it("re-chooses when the window is resized across the line", async () => {
    await page.viewport(1280, 900);
    await show();
    expect(root().dataset.arrangement).toBe("desk");
    await page.viewport(600, 900);
    await settle();
    expect(root().dataset.arrangement).toBe("phone");
    await page.viewport(1440, 900);
    await settle();
    expect(root().dataset.arrangement).toBe("desk");
  });

  for (const width of [320, 899]) {
    it(`pushes nothing sideways at ${width}px either`, async () => {
      await page.viewport(width, 900);
      await show();
      expect(root().dataset.arrangement).toBe("phone");
      expect(overflowsSideways()).toBe(false);
    });
  }

  it("fits a wide desk too", async () => {
    await page.viewport(2560, 1200);
    await show();
    expect(overflowsSideways()).toBe(false);
  });
});

/** The desk's header with no switch in it (#375): "optionality", the spacer, and the buttons on one
 *  row at the right — no gap where the Live/Review switch stood, in session and out of it. Among
 *  them since #471 the account page's link, a plain `a` drawn as the buttons are, and since #554 the
 *  reports' after it. */
describe("the header, with no switch", () => {
  const SUNDAY = new Date("2026-11-15T17:00:00Z"); // 12:00 ET, outside the session
  for (const width of [900, 1280, 2560]) for (const outside of [false, true]) {
    it(`at ${width}px ${outside ? "outside the session" : "in session"}: the title, then the buttons on one row`, async () => {
      if (outside) vi.setSystemTime(SUNDAY);
      await page.viewport(width, 900);
      await show();
      expect(root().dataset.arrangement).toBe("desk");
      const head = document.querySelector<HTMLElement>(".nx-head")!;
      const kids = [...head.children] as HTMLElement[];
      const [title, spacer, ...buttons] = kids;
      const box = (el: Element) => el.getBoundingClientRect();
      expect(kids.map((k) => k.tagName.toLowerCase() + (k.className.includes("nx-spacer") ? ".spacer" : "")))
        .toEqual(["div", "span.spacer", "button", "button", "button", "button", "button", "a", "a", "button", "button"]);
      // the title, and under it the status line (2026-12-17): the buttons on the title's row
      const h1 = title!.querySelector("h1")!;
      const status = title!.querySelector<HTMLElement>(".nx-status")!;
      expect(title!.firstElementChild).toBe(h1);
      expect(box(status).top).toBeGreaterThanOrEqual(box(h1).bottom - 0.5);
      expect(Math.abs(box(buttons[0]!).top + box(buttons[0]!).height / 2 - (box(h1).top + box(h1).height / 2)),
        "the buttons beside the title").toBeLessThan(4);
      expect(buttons.map((b) => b.getAttribute("aria-label")!.replace(/ \(.*\)$/, "")))
        .toEqual(["save as image", "copy as text", "hide the money", "refresh now", "find and act", "account", "reports", "add", "settings"]);
      // the two links drawn as their neighbours are: the same height, centred on their row
      for (const link of [buttons[5]!, buttons[6]!]) {
        expect(box(link).height).toBeCloseTo(box(buttons[4]!).height, 0);
        expect(box(link).top).toBeCloseTo(box(buttons[4]!).top, 0);
      }
      // nothing clipped: each drawn whole, its glyph inside it
      for (const b of buttons) {
        const label = b.getAttribute("aria-label")!;
        expect(b.scrollWidth, label).toBeLessThanOrEqual(b.clientWidth);
        const glyph = box(b.querySelector("svg")!);
        expect(glyph.width, label).toBeGreaterThan(0);
        expect(glyph.left >= box(b).left - 0.5 && glyph.right <= box(b).right + 0.5, label).toBe(true);
      }
      expect(within(head).queryByRole("group")).toBeNull();
      expect(head.textContent).not.toMatch(/live|review|by the clock|your choice/i);
      const gap = parseFloat(getComputedStyle(head).columnGap);
      // no gap left where the switch stood: the spacer starts one flex gap after the title
      expect(box(spacer!).left - box(title!).right).toBeCloseTo(gap, 0);
      // the buttons on one row, one flex gap apart, the last at the header's own right edge
      const tops = new Set(buttons.map((b) => Math.round(box(b).top)));
      expect(tops.size, "the buttons wrapped").toBe(1);
      for (let i = 1; i < buttons.length; i++) {
        expect(box(buttons[i]!).left - box(buttons[i - 1]!).right, `before ${buttons[i]!.getAttribute("aria-label")}`)
          .toBeCloseTo(gap, 0);
      }
      const inner = box(head).right - parseFloat(getComputedStyle(head).paddingRight);
      expect(box(buttons.at(-1)!).right).toBeCloseTo(inner, 0);
      // and the title on that row too: one row, as tall as its tallest child and its padding
      const row = box(head).height - parseFloat(getComputedStyle(head).paddingTop)
        - parseFloat(getComputedStyle(head).paddingBottom) - 1; // its bottom border
      expect(row).toBeLessThanOrEqual(Math.max(...kids.map((k) => box(k).height)) + 0.5);
      expect(overflowsSideways()).toBe(false);
    });
  }
});

/** The header held at the top while the page scrolls (#410), and what sticks under it: the table's
 *  own column heads and the inspector stop at its bottom edge, and a row brought into view lands
 *  below both rather than under them. */
describe("the sticky header on the desk", () => {
  async function long() {
    await page.viewport(1280, 700);
    serveBook(longBook(40));
    render(<Next />);
    await settle();
    expect(root().dataset.arrangement).toBe("desk");
  }
  const head = () => document.querySelector<HTMLElement>(".nx-head")!;

  it("stays at the top, opaque and over the table, with the column heads stuck under it", async () => {
    await long();
    expect(getComputedStyle(head()).position).toBe("sticky");
    // contained: a measurement miss may clip a control, never scroll the whole page sideways
    expect(getComputedStyle(head()).overflowX).toBe("clip");
    window.scrollTo(0, 800);
    await settle();
    expect(window.scrollY, "the page scrolled").toBeGreaterThan(700);
    expect(head().getBoundingClientRect().top).toBeCloseTo(0, 0);
    const { left, bottom } = head().getBoundingClientRect();
    const under = document.elementFromPoint(left + 4, bottom - 2)!;
    expect(head().contains(under), `drawn over the header: ${under.outerHTML.slice(0, 80)}`).toBe(true);
    // the table's own header row sticks at the page header's bottom edge, not behind it
    const cols = document.querySelector<HTMLElement>(".nxd-head")!.getBoundingClientRect();
    expect(cols.top).toBeCloseTo(headerBottom(), 0);
  });

  it("measures its height before the first paint, StrictMode's remount included", async () => {
    await page.viewport(1280, 900);
    serveBook();
    render(<StrictMode><Next /></StrictMode>);
    const el = document.querySelector<HTMLElement>(".nx-head")!;
    // no settle: the header's ref measured it in the commit, where the ResizeObserver would come a
    // frame on, and StrictMode's remount, which takes the property off, put it back
    expect(document.documentElement.style.getPropertyValue("--nx-head-h"))
      .toBe(`${el.getBoundingClientRect().height}px`);
    await settle();
  });

  it("keeps the inspector below it", async () => {
    await long();
    fireEvent.click(document.querySelector<HTMLElement>('.nxd [data-ref="f0"]')!);
    await settle();
    const insp = document.querySelector<HTMLElement>(".nxd-inspector");
    expect(insp, "an inspector opened").toBeTruthy();
    window.scrollTo(0, 800);
    await settle();
    const r = insp!.getBoundingClientRect();
    expect(r.top).toBeGreaterThanOrEqual(headerBottom());
    expect(r.bottom).toBeLessThanOrEqual(window.innerHeight + 0.5);
  });

  it("brings a row scrolled past into view below the header and the column heads", async () => {
    await long();
    const row = document.querySelector<HTMLElement>('[data-ref="f2"]')!;
    window.scrollTo(0, document.documentElement.scrollHeight);
    await settle();
    expect(row.getBoundingClientRect().bottom).toBeLessThan(headerBottom());
    // as j, k, the palette and the price map bring one (desk/keys.ts, DeskBook)
    row.scrollIntoView({ block: "nearest" });
    await settle();
    const cols = document.querySelector<HTMLElement>(".nxd-head")!.getBoundingClientRect();
    expect(row.getBoundingClientRect().top).toBeGreaterThanOrEqual(cols.bottom - 0.5);
  });
});

/** Motion is a courtesy: a reader whose system asks for less gets none of it (2026-12-22). */
describe("motion", () => {
  it("stops the refresh's spin when the reader asked for less motion", async () => {
    await page.viewport(1280, 900);
    await show();
    const served = window.fetch;
    let release = () => {};
    const held = new Promise<void>((r) => { release = r; });
    window.fetch = (async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/positions/values")) await held;
      return served(url, init);
    }) as typeof fetch;
    await commands.reducedMotion("reduce");
    try {
      fireEvent.click(screen.getByRole("button", { name: "refresh now" }));
      const icon = await vi.waitFor(() => {
        const svg = screen.getByRole("button", { name: "refresh now" }).querySelector("svg")!;
        expect(svg.classList.contains("animate-spin"), "the refresh finished too soon").toBe(true);
        return svg;
      });
      expect(getComputedStyle(icon).animationName).toBe("none");
    } finally {
      release();
      await settle();
      await commands.reducedMotion("no-preference");
    }
  });
});

/** The rule the three colour families exist for: flipping which way is up moves direction and
 *  outcome together, and moves nothing that asks for attention (ADR 0023). */
describe("the colour families", () => {
  const tokens = (names: string[]) => Object.fromEntries(names.map((n) => [n, token(root(), n)]));
  const ATTENTION = ["--alarm", "--warn", "--fault", "--entry", "--chip-ink"];

  it("swaps up and down, and gain and loss with them, when red is up", async () => {
    await show();
    const green = tokens(["--up", "--down", "--gain", "--loss"]);
    expect(green["--up"]).not.toBe(green["--down"]);
    expect(green["--gain"]).toBe(green["--up"]);
    expect(green["--loss"]).toBe(green["--down"]);

    root().dataset.up = "red";
    const red = tokens(["--up", "--down", "--gain", "--loss"]);
    expect(red["--up"]).toBe(green["--down"]);
    expect(red["--down"]).toBe(green["--up"]);
    expect(red["--gain"]).toBe(red["--up"]);
    expect(red["--loss"]).toBe(red["--down"]);
  });

  for (const scheme of ["light", "dark"] as const) {
    it(`leaves every attention colour where it was, in the ${scheme} scheme`, async () => {
      await commands.colorScheme(scheme);
      await show();
      expect(matchMedia("(prefers-color-scheme: dark)").matches).toBe(scheme === "dark");
      const before = tokens(ATTENTION);
      root().dataset.up = "red";
      expect(tokens(ATTENTION)).toEqual(before);
    });

    /** Not merely different strings: far enough apart to be told apart at a glance, and apart in
     *  LIGHTNESS too, as ADR 0023 says — so a viewer who cannot tell the hues apart still can. */
    it(`keeps every attention colour well away from up and from down, in the ${scheme} scheme`, async () => {
      await commands.colorScheme(scheme);
      await show();
      const near: string[] = [];
      for (const up of ["green", "red"]) {
        root().dataset.up = up;
        for (const direction of ["--up", "--down"]) {
          const d = oklab(token(root(), direction));
          // and as words on the page, which at night are lighter than the fills (2026-12-22)
          for (const name of ["--alarm", "--warn", "--fault", "--entry",
            "--alarm-text", "--warn-text", "--fault-text", "--entry-text"]) {
            const t = oklab(token(root(), name));
            const dE = Math.hypot(t.L - d.L, t.a - d.a, t.b - d.b);
            if (dE < 0.15 || Math.abs(t.L - d.L) < 0.08) {
              near.push(`${name} vs ${direction} (up ${up}): ΔE ${dE.toFixed(3)}, ΔL ${(t.L - d.L).toFixed(3)}`);
            }
          }
        }
      }
      expect(near).toEqual([]);
    });
  }

  for (const scheme of ["light", "dark"] as const) {
    /** Readable, not merely distinct: a chip's text against its fill at the 4.5:1 that small text
     *  needs, and a glyph or a border against the page at the 3:1 a graphic needs (WCAG 2.2). */
    it(`keeps every chip readable and every glyph visible, in the ${scheme} scheme`, async () => {
      await commands.colorScheme(scheme);
      await show();
      const page = token(root(), "--background");
      const weak: string[] = [];
      for (const [fill, ink] of [["--alarm", "--chip-ink"], ["--fault", "--chip-ink"],
        ["--entry", "--chip-ink"], ["--warn", "--warn-ink"]]) {
        const text = contrast(token(root(), fill!), token(root(), ink!));
        if (text < 4.5) weak.push(`${ink} on ${fill}: ${text.toFixed(2)}:1`);
        const glyph = contrast(token(root(), fill!), page);
        if (glyph < 3) weak.push(`${fill} on the page: ${glyph.toFixed(2)}:1`);
      }
      expect(weak).toEqual([]);
    });
  }

  it("draws the dark scheme from colours of its own", async () => {
    await commands.colorScheme("light");
    await show();
    const light = tokens(ATTENTION);
    cleanup();
    await commands.colorScheme("dark");
    await show();
    expect(tokens(ATTENTION)["--alarm"]).not.toBe(light["--alarm"]);
  });

  it("paints a fired entry signal as an alarm only when the viewer asks for that", async () => {
    await show();
    const chip = document.querySelector<HTMLElement>('[data-attention="entry"]')!;
    const alarm = getComputedStyle(root()).getPropertyValue("--alarm").trim();
    expect(getComputedStyle(chip).getPropertyValue("--chip").trim()).not.toBe(alarm);
    root().dataset.entry = "risk";
    expect(getComputedStyle(chip).getPropertyValue("--chip").trim()).toBe(alarm);
  });
});

/** The light ground is flock's warm palette (the owner, 2026-12-17): its cream page, white cards and
 *  its two warm greys, in the page's own token layer — and the dark scheme as it was. */
describe("the ground, in flock's warm palette", () => {
  const FLOCK = {
    "--background": "#faf9f5", "--card": "#ffffff", "--popover": "#ffffff",
    "--border": "#e6e3d8", "--input": "#e6e3d8",
    "--muted": "#f0eee6", "--secondary": "#f0eee6", "--accent": "#f0eee6",
  };

  it("is flock's in the light scheme", async () => {
    await show();
    expect(Object.fromEntries(Object.keys(FLOCK).map((n) => [n, token(root(), n)]))).toEqual(FLOCK);
  });

  it("is the dark scheme's own at night, none of flock's", async () => {
    await commands.colorScheme("dark");
    await show();
    expect(token(root(), "--background")).toBe("oklch(0.145 0 0)");
    for (const n of Object.keys(FLOCK)) expect(token(root(), n), n).not.toMatch(/^#/);
  });

  /** Text at the 4.5:1 small text needs (WCAG 2.2 AA) on the cream page and on the warm grey that
   *  hover, the secondary buttons and an opened journal row are drawn on. */
  it("keeps every text colour readable on the cream page, and the greys on the warm grey", async () => {
    await show();
    const weak: string[] = [];
    const on = (ground: string, names: string[]) => {
      for (const n of names) {
        const c = contrast(token(root(), n), token(root(), ground));
        if (c < 4.5) weak.push(`${n} on ${ground}: ${c.toFixed(2)}:1`);
      }
    };
    on("--background", ["--foreground", "--muted-foreground", "--green", "--red", "--call", "--put",
      "--alarm", "--warn", "--fault", "--entry"]);
    on("--muted", ["--foreground", "--muted-foreground"]);
    expect(weak).toEqual([]);
  });

  it("writes the page in Geist, and the desk's figures still in a monospace face", async () => {
    await page.viewport(1280, 900);
    await show();
    await document.fonts.ready;
    expect(getComputedStyle(root()).fontFamily).toMatch(/^"Geist Variable",/);
    expect(document.fonts.check('16px "Geist Variable"', "optionality")).toBe(true);
    const geist = [...document.fonts].filter((f) => f.family.replace(/"/g, "") === "Geist Variable");
    expect(geist.some((f) => f.status === "loaded")).toBe(true);
    // the text drawn at once in the system face and redrawn in Geist, never held back for it
    expect(geist.map((f) => f.display)).toEqual(["swap", "swap"]);
    const cell = document.querySelector(".nxd-row [data-col]")!;
    expect(getComputedStyle(cell).fontFamily).toMatch(/monospace$/);
  });
});

/** The held tag (2026-12-23): a grey tag with white ink by day (the owner: greyer), the page's ink
 *  inverted at night as it was. Readable, not merely different, in both schemes. */
for (const scheme of ["light", "dark"] as const) {
  it(`draws the held tag readable on its fill, in the ${scheme} scheme`, async () => {
    await commands.colorScheme(scheme);
    await show();
    const held = document.querySelector<HTMLElement>(".nx-held")!;
    expect(held).toBeTruthy();
    expect(contrastInSitu(held), "held tag ink on its fill").toBeGreaterThanOrEqual(4.5);
    const fill = (css: string) => {
      const probe = document.createElement("span");
      probe.style.background = css;
      root().append(probe);
      const out = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return out;
    };
    const style = getComputedStyle(held);
    if (scheme === "light") {
      expect(style.backgroundColor).toBe(fill("oklch(0.54 0 0)"));
      expect(style.color).toBe(fill("oklch(0.99 0 0)"));
      expect(style.backgroundColor).not.toBe(fill("var(--foreground)"));
    } else {
      expect(style.backgroundColor).toBe(fill("var(--foreground)"));
      expect(style.color).toBe(fill("var(--background)"));
    }
  });
}

describe("privacy, in a real browser", () => {
  it("leaves no money anywhere on the page, and keeps the share captured", async () => {
    document.cookie = "ui_privacy=on;path=/";
    await show();
    const page = root().textContent!;
    expect(page).not.toMatch(/\$\s*[\d,]/);
    for (const m of document.querySelectorAll("[data-money]")) expect(m.textContent).not.toMatch(/\d/);
    expect(page).toContain("captured 60%");
  });
});

describe("the desk's Settings panel, drawn outside the page", () => {
  for (const scheme of ["light", "dark"] as const) {
    it(`draws each glyph in its kind's colour, as the line does, in the ${scheme} scheme`, async () => {
      await commands.colorScheme(scheme);
      await show(true);
      const onLine = document.querySelector('.nx-needs [data-kind="fault"] svg.nx-glyph')!;
      fireEvent.click(screen.getByRole("button", { name: "settings" }));
      const panel = await screen.findByRole("dialog", { name: "Settings" });
      // the panel is a portal: outside .nx, where the colour tokens were not
      expect(panel.closest(".nx")).toBeNull();
      const inPanel = panel.querySelector('[data-testid="needs"] [data-kind="fault"] svg.nx-glyph')!;
      expect(getComputedStyle(inPanel).color).toBe(getComputedStyle(onLine).color);
      expect(getComputedStyle(inPanel).color).not.toBe(getComputedStyle(panel).color);
    });
  }
});
