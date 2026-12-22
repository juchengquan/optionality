/** The desk's inspector made wider or narrower by its edge (the owner, 2026-12-22), MEASURED in a
 *  real layout engine with a real mouse (Chrome's own events, through CDP) and real keys: how far it
 *  goes, that the table's columns are fitted again to the room it leaves, that nothing is pushed
 *  sideways at either end, and that the width is remembered. The arithmetic of the bounds is the
 *  jsdom suite's (`__tests__/InspectorWidth.test.ts`). */
/// <reference types="@vitest/browser/providers/playwright" />
import { cdp, page, userEvent } from "@vitest/browser/context";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Next } from "../Next";
import { HOLDINGS, MONITORS, payoffAnswer, QUOTES, samplesAnswer, volAnswer } from "../testing/ownerBook";
import { headerBottom, overflowsSideways, settle } from "./nextBook";

const health = {
  db: true, provider: { name: "moomoo", ok: true },
  monitor: { last_sweep_at: "2026-11-10 23:14:05+08:00", alarms: { label: "active", bad: false },
    fetched_at: "2026-11-10 23:14:05+08:00" },
  settings: { sweep_seconds: 15, expired_retention_days: 7, manage_by_dte: 21, display_tz: "Asia/Singapore" },
};

/** The owner-shaped book, every write refused. */
function serveOwnerBook(): void {
  window.fetch = ((url: string, init?: RequestInit) => {
    const path = String(url).replace(/^.*\/api/, "");
    const read = payoffAnswer(path) ?? samplesAnswer(path) ?? volAnswer(path);
    if (read) return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(read) });
    if (init?.method && init.method !== "GET") {
      return Promise.resolve({ ok: false, status: 409, json: () => Promise.resolve({ detail: "refused" }) });
    }
    const body = path === "/quotes" ? QUOTES : path === "/monitors" ? MONITORS
      : path === "/health" ? health : path === "/positions/values" ? HOLDINGS : [];
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
  }) as unknown as typeof fetch;
}

afterEach(async () => {
  // a test that failed in the middle of a drag would leave the button down for every test after it
  if (held) await mouse("mouseReleased", 0, 0);
  cleanup();
  document.documentElement.style.fontSize = "";
  await page.viewport(1280, 900);
});

const inspector = () => document.querySelector<HTMLElement>(".nxd-inspector")!;
const table = () => document.querySelector<HTMLElement>(".nxd-table")!;
const desk = () => document.querySelector<HTMLElement>(".nxd")!;
const handle = () => screen.getByRole("separator", { name: /inspector/ });
const width = () => inspector().getBoundingClientRect().width;
const valuenow = () => Number(handle().getAttribute("aria-valuenow"));
const columns = () => [...document.querySelectorAll<HTMLElement>(".nxd-head [data-col]")].map((c) => c.dataset.col!);
const cookie = () => document.cookie.split("; ").find((c) => c.startsWith("ui_inspector_width="))?.split("=")[1];

/** What today's inspector draws with nothing chosen: 28% of the window, 17rem to 28rem. */
const asItAlwaysWas = (w: number) => Math.min(448, Math.max(272, w * 0.28));

async function open(w: number, id = "h-calls") {
  await page.viewport(w, 900);
  serveOwnerBook();
  render(<Next />);
  await settle();
  await inspect(id);
}

async function inspect(id: string) {
  const row = [...document.querySelectorAll<HTMLElement>(".nxd-row[data-ref]")].find((r) => r.dataset.ref === id)!;
  fireEvent.click(within(row).getByRole("button", { name: /./ }));
  await settle();
}

/** The button as the last event left it: a move says it is still held, as a real mouse's does, or
 *  Chrome takes the pointer's capture away. */
let held = false;
/** A mouse event where the test's frame has `x`, `y`, sent as the browser's own. */
function mouse(type: "mouseMoved" | "mousePressed" | "mouseReleased", x: number, y: number, clickCount = 1) {
  if (type !== "mouseMoved") held = type === "mousePressed";
  const f = window.frameElement?.getBoundingClientRect();
  const scale = f ? f.width / window.innerWidth : 1;
  return cdp().send("Input.dispatchMouseEvent", {
    type, x: (f?.left ?? 0) + x * scale, y: (f?.top ?? 0) + y * scale, clickCount,
    button: type === "mouseMoved" && !held ? "none" : "left", buttons: held ? 1 : 0,
  });
}
const grip = () => {
  const r = handle().getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + 60 };
};
async function press() {
  const at = grip();
  await mouse("mouseMoved", at.x, at.y);
  await mouse("mousePressed", at.x, at.y);
  return at;
}
/** The edge taken and moved `dx`, in steps, then let go. */
async function drag(dx: number) {
  const at = await press();
  for (let i = 1; i <= 8; i += 1) await mouse("mouseMoved", at.x + (dx * i) / 8, at.y);
  await mouse("mouseReleased", at.x + dx, at.y);
  await settle();
}

/** The page as it must be at every width of the inspector: nothing sideways, the inspector beside
 *  the table and not over it, no cell cut or past the table's edge, and the separator's own account
 *  of itself the width that is drawn. */
function faults(): string[] {
  const out: string[] = [];
  if (overflowsSideways()) out.push("the page scrolls sideways");
  if (table().scrollWidth > table().clientWidth) out.push("the table scrolls sideways");
  if (inspector().scrollWidth > inspector().clientWidth) out.push("the inspector scrolls sideways");
  const [t, i] = [table().getBoundingClientRect(), inspector().getBoundingClientRect()];
  if (i.left < t.right) out.push(`the inspector is over the table: ${i.left} < ${t.right}`);
  if (i.right > document.documentElement.clientWidth) out.push("the inspector is past the window");
  const flexible = columns().includes("alarm") ? "alarm" : "name";
  for (const row of document.querySelectorAll<HTMLElement>(".nxd-row, .nxd-head")) {
    for (const cell of row.querySelectorAll<HTMLElement>(":scope > [data-col]")) {
      const what = `${row.dataset.ref ?? "header"} ${cell.dataset.col}`;
      if (cell.getBoundingClientRect().right > t.right + 0.5) out.push(`${what} past the edge`);
      if (cell.dataset.col !== flexible && cell.scrollWidth > cell.clientWidth + 1) out.push(`${what} cut`);
    }
  }
  if (Math.abs(valuenow() - width()) > 0.5) out.push(`aria-valuenow ${valuenow()}, drawn ${width()}`);
  return out;
}

describe("the inspector's edge", () => {
  it("is not there while the inspector is shut, and goes with it", async () => {
    await page.viewport(1280, 900);
    serveOwnerBook();
    render(<Next />);
    await settle();
    expect(screen.queryByRole("separator", { name: /inspector/ })).toBeNull();
    await inspect("h-calls");
    expect(handle()).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "close the inspector" }));
    await settle();
    expect(screen.queryByRole("separator", { name: /inspector/ })).toBeNull();
  });

  for (const w of [900, 1280, 2560]) {
    it(`draws the inspector as it always was at ${w}px, nothing chosen, and says how wide that is`, async () => {
      await open(w);
      expect(width()).toBeCloseTo(asItAlwaysWas(w), 0);
      expect(faults()).toEqual([]);
      const h = handle();
      expect(h.getAttribute("aria-orientation")).toBe("vertical");
      expect(h.getAttribute("aria-controls")).toBe(inspector().id);
      expect(Number(h.getAttribute("aria-valuemin"))).toBe(272);
      expect(Number(h.getAttribute("aria-valuemax"))).toBe(Math.round(Math.min(720, desk().clientWidth * 0.6)));
      expect(cookie()).toBeUndefined();
    });
  }

  it("is beside the inspector for its whole height, and stays there as it and the page scroll", async () => {
    await open(1280);
    // a window lower than the table, so the inspector sticks under the header as the page scrolls
    await page.viewport(1280, 500);
    await settle();
    const beside = () => {
      const [h, i] = [handle().getBoundingClientRect(), inspector().getBoundingClientRect()];
      expect(h.top).toBeCloseTo(i.top, 0);
      expect(h.bottom).toBeCloseTo(i.bottom, 0);
      expect(h.right).toBeCloseTo(i.left, 0);
      // what is under the pointer there is the edge, not the table
      const at = grip();
      expect(handle().contains(document.elementFromPoint(at.x, at.y))).toBe(true);
    };
    beside();
    inspector().scrollTop = 300;
    await settle();
    expect(inspector().scrollTop, "the inspector did not scroll").toBeGreaterThan(100);
    beside();
    window.scrollTo(0, 150);
    await settle();
    expect(window.scrollY, "the page did not scroll").toBe(150);
    expect(inspector().getBoundingClientRect().top).toBeCloseTo(headerBottom() + 12, 0);
    beside();
  });
});

describe("dragging the edge", () => {
  it("moves as much as the mouse, left wider and right narrower, remembered as it is let go", async () => {
    await open(1440);
    const was = width();
    const at = await press();
    for (let i = 1; i <= 8; i += 1) await mouse("mouseMoved", at.x - i * 15, at.y);
    await settle();
    expect(width(), "follows the mouse").toBeCloseTo(was + 120, 0);
    expect(valuenow()).toBe(Math.round(width()));
    expect(cookie(), "written before it was let go").toBeUndefined();
    await mouse("mouseReleased", at.x - 120, at.y);
    await settle();
    expect(cookie()).toBe(String(Math.round(width())));
    const wide = width();
    await drag(80);
    expect(width()).toBeCloseTo(wide - 80, 0);
    expect(cookie()).toBe(String(Math.round(width())));
    expect(faults()).toEqual([]);
  });

  it("takes the focus as it is pressed, and the press selects nothing in any browser", async () => {
    await open(1440);
    expect(document.activeElement).not.toBe(handle());
    // Safari selects through a drag unless the press itself is refused; this suite has Chromium only,
    // so what is held is the refusal, and the focus that goes with it
    let refused: boolean | undefined;
    const seen = (e: MouseEvent) => { refused = e.defaultPrevented; };
    window.addEventListener("mousedown", seen);
    const at = await press();
    window.removeEventListener("mousedown", seen);
    expect(refused).toBe(true);
    expect(document.activeElement).toBe(handle());
    await mouse("mouseReleased", at.x, at.y);
    await settle();
  });

  it("selects no text on the way", async () => {
    await open(1440);
    const at = await press();
    // over the table's text and back
    await mouse("mouseMoved", at.x - 200, at.y + 200);
    await mouse("mouseMoved", at.x - 60, at.y + 40);
    expect(String(document.getSelection())).toBe("");
    await mouse("mouseReleased", at.x - 60, at.y + 40);
    await settle();
    expect(String(document.getSelection())).toBe("");
  });

  for (const w of [900, 1280, 2560]) {
    it(`stops at both ends at ${w}px, with nothing overflowing at either`, async () => {
      await open(w);
      await drag(-w);
      expect(width()).toBeCloseTo(Math.min(720, desk().clientWidth * 0.6), 0);
      expect(faults()).toEqual([]);
      await drag(w);
      expect(width()).toBeCloseTo(272, 0);
      expect(faults()).toEqual([]);
    });
  }

  it("fits the table's columns to the room it leaves, dropping them and bringing them back", async () => {
    await open(1440);
    const before = columns();
    await drag(-1440);
    const narrow = columns();
    expect(narrow.length).toBeLessThan(before.length);
    expect(faults()).toEqual([]);
    await drag(1440);
    expect(columns().length).toBeGreaterThan(narrow.length);
    expect(columns()).toEqual(expect.arrayContaining(before));
    expect(faults()).toEqual([]);
  });

  it("ends when the pointer is taken away, and the mouse then moves nothing", async () => {
    await open(1440);
    const at = await press();
    await mouse("mouseMoved", at.x - 50, at.y);
    await settle();
    const reached = width();
    expect(reached, "the edge was not being dragged").toBeCloseTo(asItAlwaysWas(1440) + 50, 0);
    handle().dispatchEvent(new PointerEvent("pointercancel", { pointerId: 1, bubbles: true }));
    expect(cookie(), "what it had reached is not remembered").toBe(String(Math.round(reached)));
    await mouse("mouseMoved", at.x - 200, at.y);
    await settle();
    expect(width()).toBeCloseTo(reached, 0);
    await mouse("mouseReleased", at.x - 200, at.y);
    await settle();
    expect(width()).toBeCloseTo(reached, 0);
  });

  it("remembers the width it reached when the inspector is shut in the middle of it", async () => {
    await open(1440);
    const was = width();
    const at = await press();
    await mouse("mouseMoved", at.x - 50, at.y);
    fireEvent.click(screen.getByRole("button", { name: "close the inspector" }));
    await settle();
    expect(Number(cookie())).toBe(Math.round(was + 50));
    await mouse("mouseReleased", at.x - 50, at.y);
  });
});

describe("the edge from the keyboard", () => {
  it("moves 16px an arrow, left wider and right narrower, each remembered", async () => {
    await open(1440);
    const was = width();
    handle().focus();
    await userEvent.keyboard("{ArrowLeft}");
    await settle();
    expect(width()).toBeCloseTo(was + 16, 0);
    expect(cookie()).toBe(String(Math.round(was + 16)));
    await userEvent.keyboard("{ArrowLeft}{ArrowRight}{ArrowRight}{ArrowRight}");
    await settle();
    expect(width()).toBeCloseTo(was - 16, 0);
    expect(cookie()).toBe(String(Math.round(was - 16)));
    expect(faults()).toEqual([]);
  });

  it.each(["Alt", "Control", "Meta"])("leaves an arrow held with %s to the browser", async (key) => {
    await open(1440);
    const was = width();
    handle().focus();
    // dispatched, since the browser's own answer to it may be to leave the page
    const mine = !fireEvent.keyDown(handle(), {
      key: "ArrowLeft", altKey: key === "Alt", ctrlKey: key === "Control", metaKey: key === "Meta",
    });
    await settle();
    expect(mine, "the page took it").toBe(false);
    expect(width()).toBeCloseTo(was, 0);
    expect(cookie()).toBeUndefined();
  });

  it("goes to its narrowest with Home and its widest with End, and no further", async () => {
    await open(1440);
    handle().focus();
    await userEvent.keyboard("{Home}");
    await settle();
    expect(width()).toBeCloseTo(272, 0);
    expect(valuenow()).toBe(Number(handle().getAttribute("aria-valuemin")));
    await userEvent.keyboard("{ArrowRight}");
    await settle();
    expect(width()).toBeCloseTo(272, 0);
    await userEvent.keyboard("{End}");
    await settle();
    expect(width()).toBeCloseTo(720, 0);
    expect(valuenow()).toBe(Number(handle().getAttribute("aria-valuemax")));
    await userEvent.keyboard("{ArrowLeft}");
    await settle();
    expect(width()).toBeCloseTo(720, 0);
    expect(faults()).toEqual([]);
  });

  it("is reached by Tab, and draws a ring when it is", async () => {
    await open(1280);
    const ring = () => {
      const all = [handle(), ...handle().querySelectorAll<HTMLElement>("*")].map((el) => getComputedStyle(el));
      return all.map((s) => `${s.boxShadow} ${s.outlineStyle} ${s.outlineWidth}`).join("|");
    };
    const plain = ring();
    // the inspector's heading has the focus as it opens: the edge is the stop before it
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    expect(document.activeElement).toBe(handle());
    await settle();
    expect(ring()).not.toBe(plain);
  });
});

describe("the width chosen", () => {
  it("goes back to the page's own on a double-click, and is forgotten", async () => {
    await open(1440);
    await drag(-150);
    expect(cookie()).toBeDefined();
    const at = grip();
    for (const n of [1, 2]) {
      await mouse("mousePressed", at.x, at.y, n);
      await mouse("mouseReleased", at.x, at.y, n);
    }
    await settle();
    expect(width()).toBeCloseTo(asItAlwaysWas(1440), 0);
    expect(cookie()).toBeUndefined();
    expect(faults()).toEqual([]);
  });

  it("is not made by a click that moves nothing, nor by a key at the end it is already at", async () => {
    await open(1440);
    await drag(0);
    expect(cookie()).toBeUndefined();
    document.cookie = "ui_inspector_width=700;path=/";
    cleanup();
    // 60% of a 1000px window's desk is less than 700: drawn at its widest, the 700 still kept
    await open(1000);
    expect(width()).toBeLessThan(650);
    handle().focus();
    await userEvent.keyboard("{ArrowLeft}{End}");
    await drag(0);
    expect(cookie()).toBe("700");
  });

  it("is the same whatever the inspector shows, and after the page is loaded again", async () => {
    await open(1440);
    await drag(-100);
    const chosen = width();
    expect(chosen).toBeCloseTo(asItAlwaysWas(1440) + 100, 0);
    await inspect("w-dec18");
    expect(width()).toBeCloseTo(chosen, 0);
    cleanup();
    await open(1440, "h-ic");
    expect(width()).toBeCloseTo(chosen, 0);
    expect(faults()).toEqual([]);
  });

  it("gives way to a smaller window and comes back with a larger one, through the phone too", async () => {
    await open(1600);
    await drag(-1600);
    expect(width()).toBeCloseTo(720, 0);
    await page.viewport(950, 900);
    await settle();
    expect(width()).toBeCloseTo(desk().clientWidth * 0.6, 0);
    expect(faults()).toEqual([]);
    expect(cookie()).toBe("720");
    await page.viewport(600, 900);
    await settle();
    expect(document.querySelector<HTMLElement>(".nx")!.dataset.arrangement).toBe("phone");
    expect(screen.queryByRole("separator", { name: /inspector/ })).toBeNull();
    await page.viewport(1600, 900);
    await settle();
    if (!document.querySelector(".nxd-inspector")) await inspect("h-calls");
    expect(width()).toBeCloseTo(720, 0);
  });

  it("is held to the reader's own text size", async () => {
    document.documentElement.style.fontSize = "20px";
    await open(1600);
    handle().focus();
    await userEvent.keyboard("{Home}");
    await settle();
    expect(width()).toBeCloseTo(340, 0);
    await userEvent.keyboard("{End}");
    await settle();
    expect(width()).toBeCloseTo(Math.min(900, desk().clientWidth * 0.6), 0);
    expect(faults()).toEqual([]);
  });

  for (const [junk, drawn] of [
    ["wide", asItAlwaysWas(1440)], ["-5", asItAlwaysWas(1440)], ["7", 272], ["99999", 720],
  ] as const) {
    it(`breaks nothing when the cookie says "${junk}"`, async () => {
      document.cookie = `ui_inspector_width=${junk};path=/`;
      await open(1440);
      expect(width()).toBeCloseTo(drawn, 0);
      expect(faults()).toEqual([]);
    });
  }
});
