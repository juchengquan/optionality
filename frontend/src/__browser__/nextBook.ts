/** One book for the page's layout suites, shaped like the owner's: spreads on three
 *  expiries with a short leg's delta rule under one of them, a holding with a risk rule, a rule
 *  that fired, and one the service quarantined — so the needs-you line has something to say. */
const health = {
  db: true, provider: { name: "moomoo", ok: true },
  monitor: { last_sweep_at: "2026-11-10 23:14:05+08:00", alarms: { label: "active", bad: false },
    fetched_at: "2026-11-10 23:14:05+08:00" },
  settings: { sweep_seconds: 15, expired_retention_days: 7, manage_by_dte: 21, display_tz: "Asia/Singapore",
    sweep_source: "env", sweep_default_seconds: 15, sweep_presets: [5, 10, 15, 30, 60], sweep_refused: null },
};

function spread(id: string, date: string, short: number, long: number, over: object = {}) {
  return {
    id, code: `${date.slice(5, 7)}${date.slice(8)}_${short}P`, strike_date: date, option_type: "CMB",
    field: "mid_price", threshold: 6.01, direction: "above", compare: "abs", triggered: false,
    quote: null,
    legs: [{ sign: -1, option_type: "PUT", strike: short }, { sign: 1, option_type: "PUT", strike: long }],
    combo_value: 2.35, combo_greeks: {}, dte: 38, scope: null, positions: [], cost_to_close: null,
    entry: null, pnl: null, fill: 39, schedule: null, watched: 2.35, distance: 3.66, in_combos: [],
    held: false, spx: null, spx_reason: null,
    ...over,
  };
}

const quotes = [
  spread("w1", "2026-12-04", 6900, 6850),
  spread("w2", "2026-12-18", 7150, 7100, { triggered: true, watched: 6.2, distance: -0.19 }),
  spread("w3", "2026-12-31", 7000, 6950),
  {
    ...spread("w4", "2026-12-18", 7150, 7100), code: "US.SPXW261218P7150000", option_type: "PUT",
    field: "option_delta", threshold: 0.2, legs: undefined, combo_value: undefined,
    quote: { name: "SPXW 261218 7150.00P", option_delta: -0.1684 }, watched: -0.1684,
    distance: 0.0316, in_combos: ["w2"],
  },
  {
    ...spread("r1", "2026-12-31", 7000, 6950), code: "1231_7000P", field: "option_delta",
    threshold: 0.3, positions: [{ id: "p1", name: "1231_7000P" }], scope: "all", held: true,
    watched: 0.22, distance: 0.08,
  },
];

const monitors = [{
  id: "q1", code: "US.SPXW261211C8300000", strike_date: "2026-12-11", option_type: "CALL",
  strike: 8300, field: "option_delta", threshold: 0.1, direction: "above", compare: "abs",
  legs: null, enabled: false, scope: null, positions: [], disabled_reason: "unknown-contract",
  triggered: false, last_value: null, last_checked_at: null, created_at: null,
}];

const holdings = [{
  id: "p1", name: "1231_7000P", strategy: null, strike_date: "2026-12-31", contracts: 1, entry: 3,
  legs: [{ side: "short", option_type: "PUT", strike: 7000 }, { side: "long", option_type: "PUT", strike: 6950 }],
  created_at: null, opened_at: "2026-11-03", closed_on: null, exit: null, realized_points: null,
  cost_to_close: 1.2, pnl: 180, contract_size: 100, greeks: {}, fetched_at: "x", dte: 51,
  schedule: null, captured: 0.6, spx: null, spx_reason: null,
}];

const references = [
  { id: "r", code: "US..SPX", label: "S&P 500", source: "moomoo", figure: 7612.25, change: 0.0042,
    field: "mid_price", name: "S&P 500", error: null, last_known: false },
];

declare module "vitest/browser" {
  interface BrowserCommands {
    colorScheme: (scheme: "light" | "dark") => Promise<void>;
    reducedMotion: (value: "reduce" | "no-preference") => Promise<void>;
  }
}

/** Spreads on later expiries, so the page is longer than a phone's screen; the last one has fired,
 *  so its banner leads to a row that starts out of view. */
export function longBook(n: number): object[] {
  const rows = Array.from({ length: n }, (_, i) =>
    spread(`f${i}`, `2027-0${1 + (i % 6)}-${String(10 + (i % 18))}`, 6000 + i * 10, 5950 + i * 10));
  rows.push(spread("late", "2027-09-17", 5800, 5750, { triggered: true, watched: 6.2, distance: -0.19 }));
  return rows;
}

/** A put spread's payoff at expiry, as `/positions/{id}/payoff` answers (#291). Written out here
 *  rather than taken from `testing/ownerBook.ts`, which this module may not import: it is not a
 *  test file itself (`make check-test-support`). */
const payoff = {
  at_strikes: [{ spx: 6950, pnl: -47 }, { spx: 7000, pnl: 3 }],
  slope_below: 0, slope_above: 0, breakevens: [6997], max_profit: 3, max_loss: -47,
};

/** A holding's daily samples, as `/positions/{id}/samples` answers (#295): a few days of p1's put
 *  spread, one of them filled that evening rather than at the close, against its plan. Written out
 *  here for the reason the payoff above is. */
const samples = {
  levels: { dte_at_open: 58, target: 1.5, stop: 6, target_dte: 15, manage_by_dte: 21 },
  plan: Array.from({ length: 59 }, (_, i) => ({ dte: 58 - i, on_pace: 3 * Math.sqrt((58 - i) / 58) })),
  samples: [
    ["2026-11-03", 58, 2.9, "after-close"], ["2026-11-04", 57, 2.7, "close"],
    ["2026-11-05", 56, 2.4, "close"], ["2026-11-06", 55, 2.2, "close"],
  ].map(([on, dte, cost, timing]) => ({
    observed_on: on, observed_at: "2026-11-07 05:00:00+08:00", timing, dte, cost_to_close: cost,
    on_pace: 3 * Math.sqrt(Number(dte) / 58), legs_iv: { "US.SPXW261231P7000000": 18.5,
      "US.SPXW261231P6950000": 19.25 }, legs_vega: null, legs_delta: null, spx: null,
    before_correction: false,
  })),
  // as the service answers since #359: none of these days was summed before a correction. Missing,
  // the burndown read `undefined` as a correction and threw — unseen while this suite ran in
  // session, where the history is drawn only when opened by hand
  qty_corrected_at: null,
};

/** Every write is refused, as the service refuses one it will not take: a layout suite never
 *  changes the book, and a refusal is how a toast gets onto the page to be measured. */
export function serveBook(extra: object[] = []): void {
  const book = [...quotes, ...extra];
  window.fetch = ((url: string, init?: RequestInit) => {
    // the payoff (#291) is a read, its POST included: any one will do for a layout
    if (/\/payoff$/.test(String(url))) {
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(payoff) });
    }
    // and so are a holding's samples (#295): an empty list in their place would break the page
    if (/\/samples$/.test(String(url))) {
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(samples) });
    }
    if (init?.method && init.method !== "GET") {
      return Promise.resolve({
        ok: false, status: 409, json: () => Promise.resolve({ detail: "refused by the test service" }),
      });
    }
    const path = String(url).replace(/^.*\/api/, "");
    const body = path === "/quotes" ? book : path === "/monitors" ? monitors
      : path === "/health" ? health : path === "/references" ? references
        : path === "/positions/values" ? holdings : [];
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
  }) as unknown as typeof fetch;
}

/** Until the page is ready, not for a fixed time (`settle.ts`). */
export { settle } from "./settle";

/** Anything that pushes the page sideways: a phone page that scrolls horizontally is broken. */
export function overflowsSideways(): boolean {
  const root = document.documentElement;
  return root.scrollWidth > root.clientWidth;
}

/** Every value a loaded stylesheet DECLARES for `property` on a rule whose selector contains
 *  `selector`, @media and @supports included. For what no computed style can show: an
 *  `env(safe-area-inset-*)` computes to 0px everywhere but a notched screen, so only the rule
 *  itself says whether the page asked for the inset (#410). */
export function declared(selector: string, property: string): string[] {
  const found: string[] = [];
  const walk = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if (rule instanceof CSSStyleRule && rule.selectorText.includes(selector)) {
        const v = rule.style.getPropertyValue(property);
        if (v) found.push(v);
      }
      if ("cssRules" in rule && rule.cssRules) walk(rule.cssRules as CSSRuleList);
    }
  };
  for (const sheet of document.styleSheets) {
    try { walk(sheet.cssRules); } catch { /* a sheet from another origin is not this page's */ }
  }
  return found;
}

/** The bottom of the page's sticky header: what a row brought into view must land below (#410). */
export function headerBottom(): number {
  return document.querySelector<HTMLElement>(".nx-head")!.getBoundingClientRect().bottom;
}

/** A colour token as the page resolved it, followed through any `var()` it names. */
export function token(el: Element, name: string): string {
  let value = getComputedStyle(el).getPropertyValue(name).trim();
  for (let i = 0; i < 4; i++) {
    const ref = /^var\((--[\w-]+)\)$/.exec(value);
    if (!ref) break;
    value = getComputedStyle(el).getPropertyValue(ref[1]!).trim();
  }
  return value;
}

/** OKLCH as written in next.css, as OKLab: lightness and the two opponent axes. */
export function oklab(value: string): { L: number; a: number; b: number } {
  const m = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)$/.exec(value);
  if (!m) throw new Error(`not an oklch() colour: "${value}"`);
  const [L, C, h] = [Number(m[1]), Number(m[2]), Number(m[3]) * Math.PI / 180];
  return { L, a: C * Math.cos(h), b: C * Math.sin(h) };
}

/** An oklch() colour as linear sRGB, through OKLab — or a `#rrggbb` one, as the ground's tokens
 *  are written (flock's palette). */
function linear(value: string): [number, number, number] {
  const decode = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  const hex = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(value);
  if (hex) return [1, 2, 3].map((i) => decode(parseInt(hex[i]!, 16) / 255)) as [number, number, number];
  // and as the browser computes a hex colour: opaque rgb()
  const rgb = /^rgb\(\s*(\d+),\s*(\d+),\s*(\d+)\s*\)$/.exec(value);
  if (rgb) return [1, 2, 3].map((i) => decode(Number(rgb[i]) / 255)) as [number, number, number];
  const { L, a, b } = oklab(value);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  return [clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
}

const toLuminance = ([R, G, B]: [number, number, number]) => 0.2126 * R + 0.7152 * G + 0.0722 * B;

/** WCAG relative luminance of an oklch() colour, through OKLab and linear sRGB. */
export function luminance(value: string): number {
  return toLuminance(linear(value));
}

/** The contrast of a colour's text against a tint of itself — `share` of it over `ground`, as a
 *  translucent fill composites, in gamma-encoded sRGB — as a leg type's pair button draws it (#391). */
export function contrastOnTint(colour: string, ground: string, share: number): number {
  const encode = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
  const decode = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  const [c, g] = [linear(colour).map(encode), linear(ground).map(encode)];
  const tint = toLuminance(c.map((x, i) => decode(share * x + (1 - share) * g[i]!)) as [number, number, number]);
  const [hi, lo] = [luminance(colour), tint].sort((p, q) => q - p);
  return (hi! + 0.05) / (lo! + 0.05);
}

export function contrast(x: string, y: string): number {
  const [hi, lo] = [luminance(x), luminance(y)].sort((p, q) => q - p);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** A draft's payoff at expiry, worked out here as the service would (`payoffAtExpiry`) — enough
 *  of it for a curve that turns over when a leg's side does. */
export function draftPayoff(body: {
  legs: { side: string; option_type: string; strike: number; qty?: number }[]; entry: number; contracts?: number;
}): object {
  const n = body.contracts ?? 1;
  const pnl = (s: number) => n * body.legs.reduce((sum, l) => {
    const worth = (l.option_type === "CALL" ? Math.max(0, s - l.strike) : Math.max(0, l.strike - s)) * (l.qty ?? 1);
    return sum + (l.side === "long" ? worth : -worth);
  }, body.entry);
  const ks = [...new Set(body.legs.map((l) => l.strike))].sort((a, b) => a - b);
  const at = ks.map((k) => ({ spx: k, pnl: pnl(k) }));
  const below = pnl(ks[0]!) - pnl(ks[0]! - 1);
  const above = pnl(ks.at(-1)! + 1) - pnl(ks.at(-1)!);
  const pnls = at.map((a) => a.pnl);
  return {
    at_strikes: at, slope_below: below, slope_above: above, breakevens: [],
    max_profit: above > 0 || below < 0 ? null : Math.max(...pnls),
    max_loss: above < 0 || below > 0 ? null : Math.min(...pnls),
  };
}

/** The page's every route, for the add form's suites (#293): the book empty, the draft payoff
 *  worked out, and `POST /spreads` answered as `spreads` says — every body it was sent is kept.
 *  Any route not named is a 404 in the error shape, never an empty list a page could crash on. */
export function serveAdding(spreads: { status: number; body: object }): unknown[] {
  const sent: unknown[] = [];
  const reply = (status: number, body: unknown) =>
    Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
  window.fetch = ((url: string, init?: RequestInit) => {
    const path = String(url).replace(/^.*\/api/, "");
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) as never : null;
    if (method === "POST" && path === "/positions/payoff") return reply(200, draftPayoff(body!));
    if (method === "POST" && path === "/spreads") { sent.push(body); return reply(spreads.status, spreads.body); }
    if (method === "GET") {
      if (path === "/health") return reply(200, health);
      if (["/quotes", "/monitors", "/positions/values", "/references"].includes(path)) return reply(200, []);
    }
    return reply(404, { detail: `${method} ${path} is not served here` });
  }) as unknown as typeof fetch;
  return sent;
}

/** The page's every route, for the one-contract suites (#331): the book empty until a holding is
 *  recorded, the draft payoff worked out, and `POST /spreads` answered as `spreads` says (what was
 *  made, by default). A held spread posted is then served by `/positions/values`, valued, so a suite
 *  can see it reach the book — built from what was POSTED, which is enough to draw it; what the
 *  route itself does with the body is the door scenarios'. Every write is kept, as `METHOD path`
 *  and its body. Any route not named is a 404 in the error shape. */
export function serveContract(spreads?: { status: number; body: object }): { what: string; body: unknown }[] {
  const writes: { what: string; body: unknown }[] = [];
  const held: object[] = [];
  const reply = (status: number, body: unknown) =>
    Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
  window.fetch = ((url: string, init?: RequestInit) => {
    const path = String(url).replace(/^.*\/api/, "");
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) as never : null;
    if (method === "POST" && path === "/positions/payoff") return reply(200, draftPayoff(body!));
    if (method !== "GET") writes.push({ what: `${method} ${path}`, body });
    if (method === "POST" && path === "/spreads") {
      const sent = body as unknown as {
        strike_date: string;
        spreads: { name: string; held: boolean; legs: object[]; entry?: number | null; contracts?: number;
          opened_at?: string | null; monitors: { field?: string }[] }[];
      };
      const s = sent.spreads[0]!;
      const answer = spreads ?? {
        status: 201,
        body: {
          positions: s.held ? [{ id: "p9", name: s.name }] : [],
          monitors: s.monitors.map((m, i) => ({ id: `m${writes.length}-${i}`, code: s.name, field: m.field ?? "option_delta" })),
        },
      };
      if (answer.status < 400 && s.held) {
        held.push({
          id: "p9", name: s.name, strategy: null, strike_date: sent.strike_date, contracts: s.contracts ?? 1,
          entry: s.entry ?? null, legs: s.legs, created_at: null, opened_at: s.opened_at ?? null, closed_on: null,
          exit: null, realized_points: null, cost_to_close: 2.1, pnl: 30, contract_size: 100, greeks: {},
          fetched_at: "x", dte: 36, schedule: null, captured: 0.125,
        });
      }
      return reply(answer.status, answer.body);
    }
    if (method === "GET") {
      if (path === "/health") return reply(200, health);
      if (path === "/positions/values") return reply(200, held);
      // `/positions` is the closed trades (#296), which the page reads when their fold is opened (#373)
      if (["/quotes", "/monitors", "/references", "/positions"].includes(path)) return reply(200, []);
    }
    return reply(404, { detail: `${method} ${path} is not served here` });
  }) as unknown as typeof fetch;
  return writes;
}

/** A computed colour — `oklch(L C h / a)`, `oklab(L a b / a)`, `rgb()`/`rgba()` or
 *  `color(srgb r g b / a)`, as Chromium serializes one — as gamma-encoded sRGB and its alpha. */
function srgbOf(computed: string): { rgb: [number, number, number]; alpha: number } {
  const n = (x: string) => (x === "none" ? 0 : x.endsWith("%") ? Number(x.slice(0, -1)) / 100 : Number(x));
  const ok = /^oklch\(\s*([\d.%]+|none)\s+([\d.%]+|none)\s+([\d.]+|none)\s*(?:\/\s*([\d.%]+))?\s*\)$/.exec(computed);
  if (ok) {
    const [L, C, h] = [n(ok[1]!), n(ok[2]!), n(ok[3]!)];
    const encode = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
    return { rgb: linear(`oklch(${L} ${C} ${h})`).map(encode) as [number, number, number], alpha: ok[4] ? n(ok[4]) : 1 };
  }
  const lab = /^oklab\(\s*([\d.]+|none)\s+(-?[\d.e-]+|none)\s+(-?[\d.e-]+|none)\s*(?:\/\s*([\d.%]+))?\s*\)$/.exec(computed);
  if (lab) return { rgb: fromOklab([n(lab[1]!), n(lab[2]!), n(lab[3]!)]), alpha: lab[4] ? n(lab[4]) : 1 };
  const rgb = /^rgba?\(\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\s*\)$/.exec(computed);
  if (rgb) return { rgb: [1, 2, 3].map((i) => Number(rgb[i]) / 255) as [number, number, number], alpha: rgb[4] ? Number(rgb[4]) : 1 };
  const srgb = /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.%]+))?\s*\)$/.exec(computed);
  if (srgb) return { rgb: [1, 2, 3].map((i) => Number(srgb[i])) as [number, number, number], alpha: srgb[4] ? n(srgb[4]) : 1 };
  throw new Error(`not a colour this reads: "${computed}"`);
}

/** A colour as painted: gamma-encoded sRGB and its alpha. */
export type Fill = { rgb: [number, number, number]; alpha: number };
type RGB = [number, number, number];

/** `s` split at its commas outside any parentheses (a computed value's list), each trimmed. */
function splitTop(s: string, by = ","): string[] {
  const out: string[] = [];
  let depth = 0, from = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")") depth--;
    else if (depth === 0 && s[i] === by) { out.push(s.slice(from, i)); from = i + 1; }
  }
  out.push(s.slice(from));
  return out.map((x) => x.trim()).filter((x) => x !== "");
}

/** functions a gradient's arguments may hold that are lengths or positions, never a colour */
const NOT_COLOURS = new Set(["calc", "min", "max", "clamp", "var", "env"]);

/** The colour an argument of a gradient names, or null for one naming none (a direction, a hint, an
 *  interpolation space). A computed value writes every colour as a function, so a function that is
 *  not a length's is a colour, and one this cannot read throws (`srgbOf`). */
function stopColour(arg: string): Fill | null {
  const fns = splitTop(arg, " ").filter((t) => /^[a-z-]+\(/i.test(t) && !NOT_COLOURS.has(t.slice(0, t.indexOf("("))));
  return fns.length === 0 ? null : srgbOf(fns[0]!);
}

const encodeX = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
const decodeX = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);

/** gamma-encoded sRGB as OKLab, and back */
function toOklab(rgb: RGB): RGB {
  const [r, g, b] = rgb.map(decodeX) as RGB;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromOklab([L, a, b]: RGB): RGB {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map((x) => encodeX(clamp(x))) as RGB;
}

/** how many colours are sampled between two stops, in each space */
const STEPS = 8;

/** Every colour a gradient may paint between two stops: each a share `t` of the way, premultiplied,
 *  in sRGB and in OKLab alike — the space a browser picks depends on the colours and the syntax, and
 *  a hint only moves where along the line each colour falls, never which colours the line holds. */
function between(a: Fill, b: Fill): Fill[] {
  const out: Fill[] = [];
  for (let i = 0; i <= STEPS; i++) {
    const t = i / STEPS;
    const alpha = a.alpha * (1 - t) + b.alpha * t;
    if (alpha === 0) { out.push({ rgb: a.rgb, alpha: 0 }); continue; }
    for (const [into, back] of [[(c: RGB) => c, (c: RGB) => c], [toOklab, fromOklab]] as const) {
      const [pa, pb] = [into(a.rgb), into(b.rgb)];
      const mixed = pa.map((x, k) => (x * a.alpha * (1 - t) + pb[k]! * b.alpha * t) / alpha) as RGB;
      out.push({ rgb: back(mixed), alpha });
    }
  }
  return out;
}

/** A computed `background-image` as the fills each of its layers may paint, TOPMOST first: a
 *  gradient's stops and every colour between them. Never optimistic: an image that is no gradient,
 *  or a colour this cannot read, throws rather than being skipped. */
export function backgroundFills(image: string): Fill[][] {
  if (image === "none") return [];
  return splitTop(image).map((layer) => {
    const m = /^(?:repeating-)?(?:linear|radial|conic)-gradient\((.*)\)$/s.exec(layer);
    if (!m) throw new Error(`cannot measure the ground under an image: "${layer}"`);
    const args = splitTop(m[1]!);
    // the spaces `between` samples in; any other (a polar one with its hue path, srgb-linear, …)
    // could paint colours neither holds, so it is refused rather than measured short
    for (const space of args.flatMap((arg) => stopColour(arg) ? [] : [...arg.matchAll(/(?:^|\s)in\s+([a-z0-9-]+)/gi)].map((x) => x[1]!))) {
      if (space !== "srgb" && space !== "oklab") throw new Error(`cannot measure a gradient's interpolation in ${space}: "${layer}"`);
    }
    const stops = args.map(stopColour).filter((c): c is Fill => c !== null);
    if (stops.length === 0) throw new Error(`cannot measure a gradient with no colour read: "${layer}"`);
    return stops.length === 1 ? stops : stops.slice(1).flatMap((b, i) => between(stops[i]!, b));
  });
}

/** Every ground the layers may composite to, over `base`, the layers listed BOTTOM first. A layer
 *  that `covers` paints one of its fills everywhere (a background colour); one that does not (a
 *  gradient) may leave what is under it as it was, which is a ground too. */
export function groundsUnder(layers: readonly { fills: readonly Fill[]; covers: boolean }[], base: RGB): RGB[] {
  const over = (g: RGB, { rgb, alpha }: Fill) => g.map((x, i) => alpha * rgb[i]! + (1 - alpha) * x) as RGB;
  let grounds: RGB[] = [base];
  for (const { fills, covers } of layers) {
    const next = grounds.flatMap((g) => [...(covers ? [] : [g]), ...fills.map((f) => over(g, f))]);
    // one ground per distinct colour, so stacked gradients stay a handful
    grounds = [...new Map(next.map((g) => [g.map((x) => x.toFixed(4)).join(), g])).values()];
  }
  return grounds;
}

/** The grounds `el` may be drawn on, as the browser composites them: every background from the page
 *  up to `el` itself, each over the ones beneath it (gamma-encoded sRGB, as a translucent fill is),
 *  an element's gradients over its colour (2026-12-17: an alert row's wash is one). */
function groundsOf(el: Element): RGB[] {
  const layers: { fills: Fill[]; covers: boolean }[] = [];
  for (let e: Element | null = el; e; e = e.parentElement) {
    const s = getComputedStyle(e);
    // topmost first, as listed; reversed below with everything else
    for (const fills of backgroundFills(s.backgroundImage)) layers.push({ fills, covers: false });
    const c = srgbOf(s.backgroundColor);
    if (c.alpha > 0) layers.push({ fills: [c], covers: true });
    if (c.alpha >= 1) break;
  }
  return groundsUnder(layers.reverse(), [1, 1, 1]);
}

const decodedLuminance = (rgb: [number, number, number]) =>
  toLuminance(rgb.map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)) as [number, number, number]);

/** The contrast of `el`'s text against the ground it is actually drawn on (WCAG): the least, where a
 *  gradient under it gives it more than one. */
export function contrastInSitu(el: Element): number {
  const text = srgbOf(getComputedStyle(el).color);
  return Math.min(...groundsOf(el).map((ground) => {
    const ink = ground.map((g, i) => text.alpha * text.rgb[i]! + (1 - text.alpha) * g) as [number, number, number];
    const [hi, lo] = [decodedLuminance(ink), decodedLuminance(ground)].sort((p, q) => q - p);
    return (hi! + 0.05) / (lo! + 0.05);
  }));
}

/** The contrast of `el`'s text as it reaches the eye, FADING included: `contrastInSitu` reads the
 *  colours as written, and an `opacity` on `el` or anything around it mixes both its words and their
 *  ground with what is behind the faded box (a disabled control). Each faded box is
 *  composited whole over its own backdrop, from the page inward, as the browser does. SVG text is
 *  read by its fill. `ink` measures another colour in the words' place: a placeholder's. */
export function contrastSeen(el: Element, ink?: string): number {
  const chain: Element[] = [];
  for (let e: Element | null = el; e; e = e.parentElement) chain.unshift(e);
  const s = getComputedStyle(el);
  const text = srgbOf(ink ?? (el instanceof SVGElement ? s.fill : s.color));
  const over = (g: RGB, rgb: RGB, alpha: number) => g.map((x, i) => alpha * rgb[i]! + (1 - alpha) * x) as RGB;
  /** every [ground, words] pair `chain` from `i` in may paint over `backdrop` */
  const paint = (i: number, backdrop: RGB): [RGB, RGB][] => {
    const e = chain[i];
    if (!e) return [[backdrop, over(backdrop, text.rgb, text.alpha)]];
    const c = getComputedStyle(e);
    const layers: { fills: Fill[]; covers: boolean }[] =
      backgroundFills(c.backgroundImage).map((fills) => ({ fills, covers: false }));
    const colour = srgbOf(c.backgroundColor);
    if (colour.alpha > 0) layers.push({ fills: [colour], covers: true });
    const faded = Number(c.opacity);
    return groundsUnder(layers.reverse(), backdrop).flatMap((g) => paint(i + 1, g))
      .map(([g, t]) => [over(backdrop, g, faded), over(backdrop, t, faded)]);
  };
  return Math.min(...paint(0, [1, 1, 1]).map(([ground, words]) => {
    const [hi, lo] = [decodedLuminance(words), decodedLuminance(ground)].sort((p, q) => q - p);
    return (hi! + 0.05) / (lo! + 0.05);
  }));
}

/** Why `el` is not drawn as a chip — a filled pill whose ink reads on its fill — or null where it is.
 *  The `held` tag is one (2026-11-17): it was small muted text after the name, and the owner wanted it
 *  to stand out. */
export function notAChip(el: Element): string | null {
  const s = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  if (s.backgroundColor === "rgba(0, 0, 0, 0)" || s.backgroundColor === "transparent") return "no fill";
  if (parseFloat(s.borderTopLeftRadius) < r.height / 2 - 1) return `radius ${s.borderTopLeftRadius} on ${r.height}px`;
  const c = contrast(s.color, s.backgroundColor);
  if (c < 4.5) return `ink contrast ${c.toFixed(2)}`;
  return null;
}

/** The book as `serveBook` serves it, but for the Provider, which is down: the one kind of thing the
 *  desk's needs-you line still says (the owner, 2026-12-24). Called after it. */
export function providerDown(): void {
  const book = window.fetch;
  window.fetch = ((url: string, init?: RequestInit) => (String(url).endsWith("/health")
    ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ...health, provider: { name: "moomoo", ok: false } }) })
    : book(url, init))) as typeof fetch;
}
