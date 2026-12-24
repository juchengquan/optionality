/** What each setting means is behind an icon beside its label, and what a choice looks like is drawn
 *  at the end of that row (the owner, 2026-12-23). On the desk and the phone alike:
 *
 *  - the icon opens the note, and closing the note leaves Settings open;
 *  - the icon is a button inside the References form and must not send it;
 *  - each sample is of the choice in force, not of a choice once made;
 *  - the Provider's and the alarms' dots are red when the words beside them are bad.
 *
 *  Where a note lands on the screen, and whether it can be read, is measured in a browser
 *  (`__browser__/NextSettingsNotes*.test.tsx`, `NextReadable*.test.tsx`).
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Next } from "../Next";
import { servePage, type PageService } from "../testing/pageService";

const COOKIES = ["ui_arrangement", "ui_refresh", "ui_up", "ui_entry", "ui_privacy"];

afterEach(() => {
  cleanup();
  for (const n of COOKIES) document.cookie = `${n}=;path=/;max-age=0`;
});

const arrangements = ["phone", "desk"] as const;
type Arrangement = (typeof arrangements)[number];

async function openSettings(
  arrangement: Arrangement, group: string, before: (svc: PageService) => void = () => {},
): Promise<{ sheet: HTMLElement; svc: PageService }> {
  const svc = servePage();
  before(svc);
  document.cookie = `ui_arrangement=${arrangement};path=/`;
  render(<Next />);
  await waitFor(() => expect(document.querySelector("[data-ref]")).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: "settings" }));
  const sheet = await screen.findByRole("dialog", { name: "Settings" });
  fireEvent.click(within(sheet).getByRole(arrangement === "desk" ? "tab" : "button", { name: group }));
  return { sheet, svc };
}

const note = (label: string) => screen.queryByRole("dialog", { name: `about ${label}` });

const NOTES: [string, string, RegExp][] = [
  ["Service", "alarms are checked every", /whether or not this page is open/],
  ["Service", "code", /checked with that source/],
  ["Service", "source", /Who supplies the figure/],
  ["Look", "up / down colours", /price moves and P&L/],
  ["Look", "entry signal colour", /a watchlist rule that has fired/],
  ["Look", "dollar amounts", /when others can see your screen/],
  ["Look", "layout", /a large phone turned on its side/],
  ["Refresh", "this page refreshes every", /It doesn't affect alarms/],
];

/** `/health` as the service answers it, with presets to choose from. */
const withPresets = (svc: PageService) => svc.alter.set("/health", (h) => {
  const health = h as { settings: object };
  return {
    ...health,
    settings: { ...health.settings, sweep_source: "env", sweep_default_seconds: 15,
      sweep_presets: [5, 10, 15, 30, 60], sweep_refused: null },
  };
});

describe.each(arrangements)("on the %s, a note", (arrangement) => {
  it.each(NOTES)("in %s, about \"%s\", opens at its icon and closes without closing Settings", async (group, label, words) => {
    const { sheet } = await openSettings(arrangement, group, withPresets);
    const icon = await within(sheet).findByRole("button", { name: `about ${label}` });
    expect(note(label), "drawn before it was asked for").toBeNull();
    fireEvent.click(icon);
    await waitFor(() => expect(note(label)?.textContent).toMatch(words));
    // the focus moves into the note as it opens, which is where a key then lands
    await waitFor(() => expect(note(label)!.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(note(label)).toBeNull());
    expect(screen.getByRole("dialog", { name: "Settings" })).toBe(sheet);
  });

  it("sends nothing from the References form, whose icons are buttons in it", async () => {
    const { sheet, svc } = await openSettings(arrangement, "Service");
    // a form that would be sent: its one required box is filled
    const code = within(sheet).getByLabelText<HTMLInputElement>("code");
    fireEvent.change(code, { target: { value: "US.SPY" } });
    for (const label of ["code", "source"]) {
      const icon = within(sheet).getByRole<HTMLButtonElement>("button", { name: `about ${label}` });
      expect(icon.form, "an icon outside the form proves nothing").not.toBeNull();
      fireEvent.click(icon);
      await waitFor(() => expect(note(label)).toBeTruthy());
      fireEvent.click(icon);
      await waitFor(() => expect(note(label)).toBeNull());
    }
    expect(svc.writes).toEqual([]);
    expect(code.value).toBe("US.SPY");
    // the control: the form's own button does send it
    fireEvent.click(within(sheet).getByRole("button", { name: "add reference" }));
    await waitFor(() => expect(svc.writes).toHaveLength(1));
  });
});

describe.each(arrangements)("on the %s, a sample", (arrangement) => {
  const sampleOf = (sheet: HTMLElement, label: string) =>
    within(sheet).getByLabelText(label).closest<HTMLElement>('[data-slot="field"]')!
      .querySelector<HTMLElement>(".nx-sample")!;
  const icon = (el: HTMLElement) => [...el.querySelector("svg")!.classList].find((c) => /^lucide-(eye|monitor|smartphone)/.test(c));

  it("of the dollar amounts is an eye, struck through once they are hidden", async () => {
    const { sheet } = await openSettings(arrangement, "Look");
    expect(icon(sampleOf(sheet, "dollar amounts"))).toBe("lucide-eye");
    fireEvent.change(within(sheet).getByLabelText("dollar amounts"), { target: { value: "hidden" } });
    expect(icon(sampleOf(sheet, "dollar amounts"))).toBe("lucide-eye-off");
    fireEvent.change(within(sheet).getByLabelText("dollar amounts"), { target: { value: "shown" } });
    expect(icon(sampleOf(sheet, "dollar amounts"))).toBe("lucide-eye");
  });

  it("of the layout is the one drawn, whichever chose it", async () => {
    const { sheet } = await openSettings(arrangement, "Look");
    const drawn = { desk: "lucide-monitor", phone: "lucide-smartphone" };
    expect(icon(sampleOf(sheet, "layout"))).toBe(drawn[arrangement]);
    // automatic is no layout of its own: jsdom's window is 0 wide, which is the phone
    fireEvent.change(within(sheet).getByLabelText("layout"), { target: { value: "auto" } });
    // the desk has turned into the phone, whose Settings opens at its list
    if (arrangement === "desk") {
      fireEvent.click(await screen.findByRole("button", { name: "Look" }));
    }
    expect(icon(sampleOf(screen.getByRole("dialog", { name: "Settings" }), "layout"))).toBe(drawn.phone);
  });

  it("of a colour is drawn by the page's own tokens, so it follows the choice", async () => {
    const { sheet } = await openSettings(arrangement, "Look");
    const arrows = sampleOf(sheet, "up / down colours").querySelectorAll("[data-direction]");
    expect([...arrows].map((a) => a.getAttribute("data-direction"))).toEqual(["up", "down"]);
    // the very chip the book draws, which `data-entry` on the page recolours
    expect(sampleOf(sheet, "entry signal colour").querySelector('[data-attention="entry"]')).toBeTruthy();
    // the samples sit inside what carries the page's choice, which its stylesheet colours by
    const page = document.querySelector<HTMLElement>(".nx")!;
    expect(page.dataset.up).toBe("green");
    fireEvent.change(within(sheet).getByLabelText("up / down colours"), { target: { value: "red" } });
    expect(page.dataset.up).toBe("red");
    fireEvent.change(within(sheet).getByLabelText("entry signal colour"), { target: { value: "risk" } });
    expect(page.dataset.entry).toBe("risk");
  });
});

describe.each(arrangements)("on the %s, the page's own cadence", (arrangement) => {
  const box = (sheet: HTMLElement) => within(sheet).getByLabelText<HTMLSelectElement>("this page refreshes every");

  it("is offered and shown when it is no preset, not the list's first", async () => {
    // the service sweeps every 20s and nobody has chosen: a list of presets alone would say 5s
    const { sheet } = await openSettings(arrangement, "Refresh", (svc) => svc.alter.set("/health", (h) => {
      const health = h as { settings: object };
      return { ...health, settings: { ...health.settings, sweep_seconds: 20 } };
    }));
    await waitFor(() => expect(box(sheet).selectedOptions[0]!.textContent).toBe("20s"));
    expect([...box(sheet).options].map((o) => o.textContent))
      .toEqual(["5s", "10s", "15s", "20s", "30s", "60s", "120s"]);
  });

  it("is offered once when it is a preset", async () => {
    const { sheet } = await openSettings(arrangement, "Refresh");
    expect([...box(sheet).options].map((o) => o.textContent)).toEqual(["5s", "10s", "15s", "30s", "60s", "120s"]);
  });
});

describe.each(arrangements)("on the %s, the service's line", (arrangement) => {
  const dots = () => [...screen.getByTestId("service").querySelectorAll(".nx-dot")].map((d) => d.getAttribute("data-dot"));
  const health = (provider: boolean, bad: boolean) => (svc: PageService) => svc.alter.set("/health", (h) => {
    const was = h as { provider: object; monitor: object };
    return {
      ...was, provider: { ...was.provider, ok: provider },
      monitor: { ...was.monitor, alarms: { label: bad ? "degraded" : "active", bad } },
    };
  });

  it("draws a dot only once the alarms have been checked", async () => {
    const { sheet } = await openSettings(arrangement, "Service", (svc) => svc.alter.set("/health", (h) => {
      const health = h as { monitor: object };
      return { ...health, monitor: { ...health.monitor, last_sweep_at: null, alarms: { label: "starting", bad: false } } };
    }));
    const line = within(sheet).getByText(/alarms starting/);
    // the Provider's dot, then the alarms': nothing checked yet is no colour, not green
    expect([...line.querySelectorAll(".nx-dot")].map((d) => d.getAttribute("data-dot"))).toEqual(["ok", "waiting"]);
  });

  it.each([
    [true, false, ["ok", "ok"], "moomoo up · alarms active"],
    [false, false, ["failed", "ok"], "moomoo down · alarms active"],
    [true, true, ["ok", "failed"], "moomoo up · alarms degraded"],
  ] as const)("with the Provider ok %s and the alarms bad %s", async (provider, bad, drawn, words) => {
    await openSettings(arrangement, "Service", health(provider, bad));
    await waitFor(() => expect(screen.getByTestId("service").textContent).toContain(words));
    expect(dots()).toEqual(drawn);
  });

  it("claims nothing before the service has answered", async () => {
    await openSettings(arrangement, "Service", (svc) => svc.refuse.add("/health"));
    expect(screen.getByTestId("service").textContent).toBe("provider unknown");
    expect(dots()).toEqual(["waiting"]);
  });
});
