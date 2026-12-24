/** Each thing said once (the owner, 2026-11-17: "we can still remove some descriptive text more,
 *  currently there are still duplicate about them and their titles"; ADR 0023, amended). On the desk
 *  and the phone alike:
 *
 *  - over the whole page walk, in session and out: no sentence drawn twice in one place — an
 *    inspector, a sheet, a form, the page — and no bar toward a rule's threshold, which said again
 *    what the rule's arrowed distance says (`↑1.31`, #388). The reader is `testing/saidOnce.ts`,
 *    held here by its self-tests; `PageWalk.test.tsx` walks the page and applies it, with the page's
 *    other guards, in one walk per state;
 *  - and each repeat that was removed, by name, with the fact it carried that is still said.
 */
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Holding } from "../shared/api";
import { MONDAY, openPage, settle, stale, STALE_SPX_REASON as REASON } from "../testing/pageWalk";
import { heldOrNot } from "../testing/held";
import { bareName } from "../testing/held";
import { twice } from "../testing/saidOnce";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const n of ["ui_arrangement", "ui_price_map", "ui_privacy"]) document.cookie = `${n}=;path=/;max-age=0`;
});

/** Reaches a group's controls: the desk lists the groups as tabs beside every mounted pane, the
 *  phone lists them as rows that open one group at a time. */
function reveal(scope: HTMLElement, name: string) {
  const tab = within(scope).queryByRole("tab", { name });
  if (tab) fireEvent.click(tab);
  else fireEvent.click(within(scope).getByRole("button", { name }));
}

/** The same, for a second group in one sheet: the phone's opened group goes back to the list first. */
function openGroup(scope: HTMLElement, name: string) {
  const back = within(scope).queryByRole("button", { name: "back to Settings" });
  if (back) fireEvent.click(back);
  reveal(scope, name);
}

describe("the check sees what is said twice (each fails on a planted fault)", () => {
  it("a sentence twice in one place, across markup", () => {
    const root = document.createElement("div");
    root.innerHTML = `<p>a leg has no figure, and no sum is taken from part of them</p>
      <div><span>a leg has <b>no figure</b>, and no sum is taken from part of them</span></div>`;
    expect(twice(root)).toEqual(["twice: a leg has no figure, and no sum is taken from part of them"]);
  });

  it("the rule line again \"as saved\": a drawn short form is what a viewer reads", () => {
    const root = document.createElement("div");
    const line = `<span class="sr-only">|value| ≥ 4.51 — now −3.20, 1.31 away</span><span aria-hidden="true">|value| ≥ 4.51   −3.20  ↑1.31</span>`;
    root.innerHTML = `<li><span>${line}</span><form><p>as saved: ${line}</p></form></li>`;
    expect(twice(root)).toEqual(["twice: |value| ≥ 4.51 −3.20 ↑1.31"]);
  });

  it("a phrase said in two notes", () => {
    const root = document.createElement("div");
    root.innerHTML = `<p>A raw code: so a code nothing can price is refused here rather than becoming a permanent dash.</p>
      <p>A vendor this build cannot reach is refused here with that reason, rather than becoming a permanent dash.</p>`;
    expect(twice(root).join("\n")).toMatch(/phrase "rather than becoming a permanent dash/);
  });

  it("not a reader's copy beside what is drawn, nor figures, nor a rule drawn in two cards", () => {
    const root = document.createElement("div");
    root.innerHTML = `<span class="sr-only">|value| ≥ 5.51 — now −1.80, 3.71 away</span>
      <span aria-hidden="true">|value| ≥ 5.51   −1.80  ↑3.71</span>
      <p>−48.00 pts per contract</p><p>−48.00 pts per contract</p>
      <article class="nxp-card"><p>|value| ≥ 8.00   6.40  ↑1.60 on the condor</p></article>
      <article class="nxp-card"><p>|value| ≥ 8.00   6.40  ↑1.60 on the condor</p></article>`;
    expect(twice(root)).toEqual([]);
  });
});

/** A holding's or a watched spread's detail: the desk's inspector or the phone's sheet. */
async function detail(arrangement: "desk" | "phone", name: string): Promise<HTMLElement> {
  if (arrangement === "phone") {
    fireEvent.click(screen.getByRole("button", { name: heldOrNot(`details of ${name}`) }));
    await settle();
    return screen.getByRole("dialog");
  }
  fireEvent.click([...document.querySelectorAll<HTMLButtonElement>(".nxd-row .nxd-name")].find((b) => bareName(b) === name)!);
  await settle();
  return screen.getByRole("complementary", { name: `inspector: ${name}` });
}

/** What a sighted viewer reads in `root`: its text, a reader's copies left out. */
function seen(root: Element): string {
  const copy = root.cloneNode(true) as Element;
  for (const el of copy.querySelectorAll(".sr-only")) el.remove();
  return copy.textContent ?? "";
}

const count = (text: string, part: string) => text.split(part).length - 1;

for (const arrangement of ["desk", "phone"] as const) {
  describe(`on the ${arrangement}`, () => {
    it("says SPX's reason once in a detail: behind its strike strip's icon (2026-12-24), not again under the payoff", async () => {
      await openPage(arrangement, MONDAY, stale);
      for (const name of ["1218_C7300", "1218_P7150"]) {
        const d = await detail(arrangement, name);
        await waitFor(() => expect(d.querySelector("[aria-label='payoff at expiry'] dl")).toBeTruthy());
        expect(count(seen(d), REASON), name).toBe(0);
        const strip = d.querySelector<HTMLElement>("[aria-label='strike strip']")!;
        expect(within(strip).getAllByRole("button", { name: "about SPX's price" }), name).toHaveLength(1);
        expect(strip.textContent).toContain(REASON);
        expect(d.querySelector("[aria-label='payoff at expiry']")!.textContent).not.toContain(REASON);
        if (arrangement === "phone") { act(() => { window.history.back(); }); await settle(); }
      }
    });

    it("says SPX's reason once for the whole page, each strip marking its price instead", async () => {
      await openPage(arrangement, MONDAY, stale);
      const book = document.querySelector(".nx-book")!;
      // said by the page's References since 2026-12-17 — the SPX pill's asterisk, or with no SPX
      // pill kept, as here, a line of its own beside them — and never by the book
      const page = document.querySelector(".nx")!;
      expect(count(seen(book), REASON)).toBe(0);
      // once in what is seen, and once in what a reader hears: the marks are hidden from it
      expect(count(seen(page), REASON)).toBe(1);
      const heard = page.cloneNode(true) as Element;
      for (const el of heard.querySelectorAll("[aria-hidden='true']")) el.remove();
      expect(count(heard.textContent!, REASON)).toBe(1);
      expect(within(page as HTMLElement).getByText(`* SPX: ${REASON}`)).toBeTruthy();
      const strips = [...book.querySelectorAll("figure[aria-label='strike strip']")];
      if (arrangement === "phone") {
        // every card's strip: its price and the mark, never the reason
        expect(strips.length).toBeGreaterThan(3);
        for (const f of strips) {
          expect(f.querySelector(".nxs-spx-words")!.textContent).toMatch(/^SPX (\d+\.\d{2}|—)\*$/);
          expect(f.querySelector("[data-spx-mark]")!.getAttribute("aria-hidden")).toBe("true");
        }
      } else {
        // the desk's rows draw the hollow dot alone; the note is the book's one sentence
        expect(strips).toHaveLength(0);
        expect(book.querySelectorAll(".nxs-spx[data-stale]").length).toBeGreaterThan(3);
      }
    });

    it("says an expired rule is expired once, beside the day it expired and the day it goes", async () => {
      await openPage(arrangement);
      const row = arrangement === "phone"
        ? document.querySelector("[data-monitor='m-expired']")!
        : document.querySelector(".nxd-muted [data-ref='m-expired']")!;
      expect(count(seen(row).toLowerCase(), "expired")).toBe(1);
      expect(seen(row)).toMatch(/20261106 — the service deletes it on \d{8}/);
    });

    it("says SPX's reason under the payoff where no strip is drawn to say it (review of #423)", async () => {
      // a short leg with no strike the service placed, and no long one: the strip draws nothing
      const bare = (path: string, body: unknown): unknown => {
        const b = stale(path, body);
        if (path !== "/positions/values") return b;
        return (b as Holding[]).map((h) => h.id !== "h-calls" ? h
          : { ...h, legs: h.legs.filter((l) => l.side === "short"), short_strikes: [] });
      };
      await openPage(arrangement, MONDAY, bare);
      let d: HTMLElement;
      if (arrangement === "phone") {
        // its rule now stands apart under the same name: the holding's own card
        fireEvent.click(document.querySelector<HTMLButtonElement>("[data-ref='h-calls'] .nxp-open")!);
        await settle();
        d = screen.getByRole("dialog");
      } else {
        // cut to its short leg it is a contract, drawn under Contracts, and its value rule — which now
        // names a leg it does not hold — a spread under Spreads, above it: the holding's row, by ref
        fireEvent.click(document.querySelector<HTMLButtonElement>("[data-ref='h-calls'] .nxd-name")!);
        await settle();
        d = screen.getByRole("complementary", { name: "inspector: 1218_C7300" });
      }
      await waitFor(() => expect(d.querySelector("[aria-label='payoff at expiry'] dl")).toBeTruthy());
      expect(d.querySelector("[aria-label='strike strip']")).toBeNull();
      expect(count(seen(d), REASON)).toBe(1);
      expect(d.querySelector("[aria-label='payoff at expiry']")!.textContent).toContain(REASON);
    });

    it("draws each short strike's Δ once on its strip, and still says it to a reader", async () => {
      await openPage(arrangement);
      const d = await detail(arrangement, "1218_C7300");
      const strip = d.querySelector("[aria-label='strike strip']")!;
      // over its strike on the scale, and no longer in the line under it too
      expect(count(seen(strip), "Δ 0.330")).toBe(1);
      expect(strip.querySelector(".nxs-scale")!.textContent).toContain("Δ 0.330");
      // the reader's line, which the scale is decoration to, keeps every figure — and a lone
      // short strike is named by its own label over the scale, so the caption says only its Δ
      expect(strip.querySelector("figcaption")!.textContent).toMatch(/Δ 0\.330 · 399\.50 pts · 1\.00σ away/);
      // and the distance, drawn on the scale since 2026-11-17, seen there once and not under it
      expect(count(seen(strip), "399.50 pts")).toBe(1);
      expect(strip.querySelector(".nxs-scale")!.textContent).toContain("399.50 pts");
      expect(seen(strip.querySelector("figcaption")!)).not.toMatch(/399\.50 pts/);
    });

    it("draws no rule's name under its own card's or sheet's heading, and a leg rule's name where it differs", async () => {
      await openPage(arrangement);
      if (arrangement === "phone") {
        // the held rule named as its holding, on the holding's card
        const card = document.querySelector("[data-ref='h-calls']")!;
        expect(count(card.textContent!, "1218_C7300")).toBe(1);
        expect(card.querySelector("[data-ref='r-calls'] .nxp-rule-name")).toBeNull();
        expect(card.querySelector("[data-ref='r-calls'] .nxp-sentence")).toBeTruthy();
        // a rule over more than this holding keeps its name: it is not the card's
        expect(card.querySelector("[data-ref='r-condor'] .nxp-rule-name")!.textContent).not.toBe("1218_C7300");
        // a watched spread has no leg rule under it to name (2026-11-17): the leg's rule is a card
        // of its own, whose heading is its name, said once there
        const watch = document.querySelector("[data-ref='w-dec18']")!;
        expect([...watch.querySelectorAll(".nxp-rule-name")]).toEqual([]);
        const leg = document.querySelector("[data-ref='w-dec18-delta']")!;
        expect(count(leg.textContent!, "20261218 P7150")).toBe(1);
        const sheet = await detail(arrangement, "1218_P7150");
        expect([...sheet.querySelectorAll(".nxp-rule-name")]).toEqual([]);
      } else {
        // the desk's inspector never drew a rule's name in Rules: held to that
        const d = await detail(arrangement, "1218_P7150");
        expect(d.querySelector("[data-section='rules']")!.textContent).not.toContain("1218_P7150");
      }
    });

    it("edits a rule under its own line, without repeating that line \"as saved\"", async () => {
      await openPage(arrangement);
      const d = await detail(arrangement, "1218_P7150");
      fireEvent.click(within(d).getByRole("button", { name: "edit 1218_P7150 price" }));
      const form = within(d).getByRole("form", { name: "editing 1218_P7150 price" });
      expect(form.textContent).not.toMatch(/as saved/);
      // the served figure and its distance: on the rule's own line, still there above the form
      expect(count(seen(d), "price ≥ 6.00 — now")).toBe(0);
      expect(within(d).getAllByText("price ≥ 6.00 — now 2.40, 3.60 away")).toHaveLength(1);
      expect(seen(d.querySelector("[data-section='rules']")!)).toContain("↑3.60");
      expect(count(seen(form), "↑3.60")).toBe(0);
    });

    it("says a shared reason for its dashes once, naming the figures it is for", async () => {
      await openPage(arrangement);
      const d = await detail(arrangement, "1204_P6900");
      const figures = d.querySelector("[aria-label='figures']")!.parentElement!;
      const why = "a leg has no figure, and no sum is taken from part of them";
      expect(count(figures.textContent!, why)).toBe(1);
      expect(figures.querySelector("[data-figures-why]")!.textContent).toBe(`Δ Γ Θ ν: ${why}`);
      // each figure still draws its dash, Δ in the main line over them and there alone (2026-12-24)
      for (const k of ["option_gamma", "option_theta", "option_vega"]) {
        expect(figures.querySelector(`[data-figure='${k}'] dd`)!.textContent).toBe("—");
      }
      expect(figures.querySelector("[data-figure='option_delta']")).toBeNull();
      expect(d.querySelector(".nxp-watch-figs [data-delta] dd")!.textContent).toBe("—");
    });

    it("says what a quarantine found once, under a line that already ends in its clause", async () => {
      await openPage(arrangement);
      const clause = "the provider does not know its contract";
      const where = arrangement === "phone"
        ? document.querySelector("[data-monitor='q-unknown']")!
        : await (async () => {
          fireEvent.click([...document.querySelectorAll<HTMLButtonElement>(".nxd-row .nxd-name")].find((b) => b.textContent === "20261211 C8000")!);
          await settle();
          return screen.getByRole("complementary", { name: "inspector: 20261211 C8000" });
        })();
      expect(count(seen(where), clause)).toBe(1);
      expect(seen(where)).not.toMatch(/Switched off by the service/);
      // what only the note says: the code the provider did not know, and why
      expect(seen(where)).toContain("US.SPXW261211C8300000: its strike or its expiry is not one it lists.");
    });

    it("draws no title on the Add sheet: the button said add, its choices say a spread or a contract", async () => {
      await openPage(arrangement);
      fireEvent.click(screen.getByRole("button", { name: "add" }));
      // named in full to a reader, and nothing of it on screen (the owner, 2026-12-24)
      const sheet = await screen.findByRole("dialog", { name: "Add a spread or contract" });
      expect(seen(sheet)).not.toMatch(/\bAdd\b/);
      const choice = within(sheet).getByRole("group", { name: "what to add" });
      expect(within(choice).getByRole("button", { name: "put spread" })).toBeTruthy();
      expect(within(choice).getByRole("button", { name: "contract" })).toBeTruthy();
      // the payoff preview's note says no "per contract": every figure under it does
      fireEvent.click(within(sheet).getByRole("button", { name: "contract" }));
      fireEvent.click(within(sheet).getByRole("button", { name: "I hold it" }));
      fireEvent.change(within(sheet).getByLabelText("strike"), { target: { value: "7150" } });
      expect(await within(sheet).findByText("no Entry given, so drawn at 0")).toBeTruthy();
      expect(within(sheet).queryByText(/^per contract/)).toBeNull();
    });

    it("says what privacy keeps, and what a source is, behind their icons and nowhere else in Settings", async () => {
      await openPage(arrangement);
      fireEvent.click(screen.getByRole("button", { name: "settings" }));
      await settle();
      const panel = screen.getAllByRole("dialog").at(-1)!;
      openGroup(panel, "Look");
      const amounts = within(panel).getByLabelText<HTMLSelectElement>("dollar amounts");
      expect([...amounts.options].map((o) => o.value)).toEqual(["shown", "hidden"]);
      const note = async (label: string) => {
        fireEvent.click(within(panel).getByRole("button", { name: `about ${label}` }));
        return (await screen.findByRole("dialog", { name: `about ${label}` })).textContent!;
      };
      const kept = "Percentages, Δ, DTE and prices in points stay.";
      expect(count(await note("dollar amounts"), kept)).toBe(1);
      expect(count(panel.textContent!, kept)).toBe(0);
      // the References' notes are with the References, another group
      openGroup(panel, "Service");
      const unmarked = "moomoo doesn't, so no mark there doesn't mean it's live.";
      expect(count(await note("source"), unmarked)).toBe(1);
      expect(count(panel.textContent!, unmarked)).toBe(0);
    });
  });
}
